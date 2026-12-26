import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { IBAN_LENGTHS } from "../lib/iban-registry.js";
import { MAX_NESTING } from "../lib/json-shape.js";
import { withinOneCall } from "../lib/time-limit.js";
import { parseXmlTree, XmlSyntaxError, type XmlElement } from "./lib/xml-tree.js";

// ─── SEPA XML validation — pure algorithmic, no XML library ─────────────────
// Validates pain.001 (credit transfer) and pain.008 (direct debit). The document
// is read once into a tree, and every field is read from its own path.

/** IBAN shape, country length where the registry has one, and mod-97 check digits. */
function isValidIban(iban: string): boolean {
  const cleaned = iban.replace(/\s/g, "");
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{4,30}$/.test(cleaned)) return false;
  const length = IBAN_LENGTHS[cleaned.slice(0, 2)];
  if (length && cleaned.length !== length) return false;
  let remainder = 0;
  for (const character of cleaned.slice(4) + cleaned.slice(0, 4)) {
    const value = parseInt(character, 36);
    remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97;
  }
  return remainder === 1;
}

/**
 * Validate BIC/SWIFT format (4 letters + 2 letters + 2 alphanumeric + optional 3 alphanumeric).
 */
function isValidBicFormat(bic: string): boolean {
  const cleaned = bic.replace(/\s/g, "").toUpperCase();
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(cleaned);
}

/**
 * Validate that an amount is a plain decimal number (no comma, exponent or
 * other text), positive, with at most 2 decimal places.
 */
function isValidAmount(amountStr: string): boolean {
  return /^\+?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(amountStr) && Number(amountStr) > 0 && Number.isFinite(Number(amountStr));
}

/** A real calendar date written as YYYY-MM-DD. */
function isCalendarDate(year: string, month: string, day: string): boolean {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
}

function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  return match !== null && isCalendarDate(match[1]!, match[2]!, match[3]!);
}

function isIsoDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  return match !== null && isCalendarDate(match[1]!, match[2]!, match[3]!);
}

interface ValidationError {
  path: string;
  message: string;
}

const childrenOf = (element: XmlElement | undefined, name: string) => element?.children.filter((c) => c.name === name) ?? [];

/**
 * The element at `route` below `from`. Each step occurs at most once in these
 * messages, so a repeat is reported and the first one is read.
 */
function at(from: XmlElement | undefined, route: string, path: string, errors: ValidationError[]): XmlElement | undefined {
  let element = from;
  const walked: string[] = [];
  for (const name of route.split("/")) {
    const found = childrenOf(element, name);
    // Empty repeats such as <Nm/> are passed over.
    const filled = found.filter((e) => e.children.length > 0 || e.text.trim() !== "");
    walked.push(name);
    if (filled.length > 1) errors.push({ path: `${path}/${walked.join("/")}`, message: `More than one ${name} element.` });
    element = filled[0] ?? found[0];
  }
  return element;
}

const textOf = (element: XmlElement | undefined) => (element ? element.text.trim() : null);

/** A party that must be present with a name. */
function checkParty(parent: XmlElement, tag: string, path: string, errors: ValidationError[]): string | null {
  const party = at(parent, tag, path, errors);
  const name = textOf(at(party, "Nm", `${path}/${tag}`, errors)) || null;
  if (!party) errors.push({ path: `${path}/${tag}`, message: `Missing ${tag}.` });
  else if (!name) errors.push({ path: `${path}/${tag}`, message: `Missing ${tag}/Nm (name).` });
  return name;
}

/** An account that must be given as an IBAN. */
function checkIban(parent: XmlElement, tag: string, path: string, errors: ValidationError[], label = ""): string | null {
  const iban = textOf(at(parent, `${tag}/Id/IBAN`, path, errors)) || null;
  if (!iban) errors.push({ path: `${path}/${tag}/IBAN`, message: `Missing ${tag} IBAN.` });
  else if (!isValidIban(iban)) errors.push({ path: `${path}/${tag}/IBAN`, message: `Invalid ${label}IBAN: '${iban}'. Check the format and check digits.` });
  return iban;
}

/** A bank code is optional in SEPA; one that is given must have the BIC shape. */
function checkBic(parent: XmlElement, tag: string, path: string, errors: ValidationError[], label = ""): string | null {
  const institution = at(parent, `${tag}/FinInstnId`, path, errors);
  const bic = textOf(at(institution, "BIC", `${path}/${tag}`, errors) ?? at(institution, "BICFI", `${path}/${tag}`, errors));
  if (bic !== null && !isValidBicFormat(bic)) errors.push({ path: `${path}/${tag}/BIC`, message: `Invalid ${label}BIC format: '${bic}'.` });
  return bic;
}

/** NbOfTxs and CtrlSum as written in the group header or a payment block. */
function readTotals(element: XmlElement | undefined, path: string, errors: ValidationError[]) {
  const countText = textOf(at(element, "NbOfTxs", path, errors));
  const sumText = textOf(at(element, "CtrlSum", path, errors));
  let count: number | null = null;
  let sum: number | null = null;
  if (countText) {
    if (/^\d+$/.test(countText)) count = Number(countText);
    else errors.push({ path: `${path}/NbOfTxs`, message: `Invalid NbOfTxs: '${countText}'. Must be a whole number.` });
  }
  if (sumText !== null) {
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(sumText)) sum = Number(sumText);
    else errors.push({ path: `${path}/CtrlSum`, message: `Invalid CtrlSum: '${sumText}'. Must be a plain decimal number.` });
  }
  return { countText, count, sum };
}

function compareTotals(declared: { count: number | null; sum: number | null }, count: number, total: number, path: string, errors: ValidationError[]) {
  if (declared.count !== null && declared.count !== count) {
    errors.push({
      path: `${path}/NbOfTxs`,
      message: `Transaction count mismatch: NbOfTxs declares ${declared.count}, but found ${count} transactions.`,
    });
  }
  if (declared.sum !== null && Math.round(declared.sum * 100) !== Math.round(total * 100)) {
    errors.push({
      path: `${path}/CtrlSum`,
      message: `Control sum mismatch: CtrlSum declares ${Math.round(declared.sum * 100) / 100}, but computed total is ${Math.round(total * 100) / 100}.`,
    });
  }
}

const unreadable = () => inputRefusal("'xml' must be a payment file that can be checked in one call.", "xml", "Send 'xml' as well-formed XML, with every element closed, or in smaller files.");

registerCapability("sepa-xml-validate", async (input: CapabilityInput) => withinOneCall(() => validate(input), unreadable));

function validate(input: CapabilityInput) {
  const rawXml =
    (input.xml as string) ??
    (input.xml_string as string) ??
    (input.task as string) ??
    "";

  if (typeof rawXml !== "string" || !rawXml.trim()) {
    throw new Error(
      "'xml' or 'xml_string' is required. Provide a SEPA XML string (pain.001 or pain.008).",
    );
  }

  const errors: ValidationError[] = [];
  const warnings: { path: string; message: string }[] = [];

  let root: XmlElement | undefined;
  try {
    // trim() also removes a byte order mark.
    root = parseXmlTree(rawXml.trim(), MAX_NESTING, unreadable);
  } catch (err) {
    // degraded-ok: no upstream here; broken XML is this check's finding, returned as valid false. Everything else rethrows.
    if (!(err instanceof XmlSyntaxError)) throw err;
    errors.push({ path: "Document", message: `Not well-formed XML: ${err.message}.` });
  }

  // ── 1. Message type, from the root's namespace and the element under Document ──
  const document = root?.name === "Document" ? root : undefined;
  const namespace = document?.attributes.get(document.prefix ? `xmlns:${document.prefix}` : "xmlns") ?? "";
  const schemaId = /^urn:iso:std:iso:20022:tech:xsd:(pain\.\d{3}\.\d{3}\.\d{2})$/.exec(namespace)?.[1];
  const namespaceType = schemaId?.startsWith("pain.001.") ? "pain.001" : schemaId?.startsWith("pain.008.") ? "pain.008" : null;
  const transfers = childrenOf(document, "CstmrCdtTrfInitn");
  const debits = childrenOf(document, "CstmrDrctDbtInitn");
  const elementType = transfers.length ? "pain.001" : debits.length ? "pain.008" : null;
  const messageType = elementType ?? namespaceType;
  const initiation = transfers[0] ?? debits[0];

  let groupHeader: XmlElement | undefined;
  if (root) {
    if (!namespace.startsWith("urn:iso:std:iso:20022")) {
      errors.push({
        path: "Document/@xmlns",
        message: "Missing or invalid SEPA namespace. Expected urn:iso:std:iso:20022:tech:xsd:pain.001.001.03 or pain.008.001.02.",
      });
    }
    if (!messageType) {
      errors.push({
        path: "Document",
        message: "Cannot determine SEPA message type. Expected pain.001 (credit transfer) or pain.008 (direct debit).",
      });
    } else if (!initiation) {
      errors.push({ path: "Document", message: `Missing ${messageType === "pain.001" ? "CstmrCdtTrfInitn" : "CstmrDrctDbtInitn"} under Document.` });
    } else if (transfers.length + debits.length > 1) {
      errors.push({ path: "Document", message: "More than one message element under Document." });
    } else if (namespace.startsWith("urn:iso:std:iso:20022") && !namespaceType) {
      errors.push({ path: "Document/@xmlns", message: "The namespace does not name a readable pain.001 or pain.008 version." });
    } else if (namespaceType && namespaceType !== elementType) {
      errors.push({ path: "Document", message: `The ${initiation.name} element does not belong to the namespace ${schemaId}.` });
    }
    groupHeader = at(initiation, "GrpHdr", "Document", errors);
  }

  // ── 2. Group Header (GrpHdr) ──
  const messageId = textOf(at(groupHeader, "MsgId", "GrpHdr", errors));
  const creationDate = textOf(at(groupHeader, "CreDtTm", "GrpHdr", errors));
  const declared = readTotals(groupHeader, "GrpHdr", errors);

  if (root) {
    if (!messageId) {
      errors.push({ path: "GrpHdr/MsgId", message: "Missing MsgId (Message Identification)." });
    } else if (messageId.length > 35) {
      errors.push({ path: "GrpHdr/MsgId", message: `MsgId exceeds 35 characters (${messageId.length}).` });
    }

    if (!creationDate) {
      errors.push({ path: "GrpHdr/CreDtTm", message: "Missing CreDtTm (Creation Date Time)." });
    } else if (!isIsoDateTime(creationDate)) {
      errors.push({ path: "GrpHdr/CreDtTm", message: `Invalid CreDtTm: '${creationDate}'. Must be a real date and time as YYYY-MM-DDThh:mm:ss.` });
    }

    if (!declared.countText) {
      errors.push({ path: "GrpHdr/NbOfTxs", message: "Missing NbOfTxs (Number of Transactions)." });
    }
  }

  // ── 3. Payment Information blocks ──
  const pmtInfBlocks = childrenOf(initiation, "PmtInf");
  if (root && pmtInfBlocks.length === 0) {
    errors.push({ path: "PmtInf", message: "No PmtInf (Payment Information) blocks found." });
  }

  const isTransfer = messageType === "pain.001";
  const txTag = isTransfer ? "CdtTrfTxInf" : "DrctDbtTxInf";
  // The party that pays or collects the block, and the one in each transaction.
  const ownParty = isTransfer ? "Dbtr" : "Cdtr";
  const otherParty = isTransfer ? "Cdtr" : "Dbtr";
  const dateTag = isTransfer ? "ReqdExctnDt" : "ReqdColltnDt";
  const dateLabel = isTransfer ? "Requested Execution Date" : "Requested Collection Date";

  let totalTransactions = 0;
  let totalAmount = 0;
  const debtorInfo: { name: string | null; iban: string | null; bic: string | null } = {
    name: null, iban: null, bic: null,
  };
  let creditorCount = 0;

  for (let pi = 0; pi < pmtInfBlocks.length; pi++) {
    const pmtBlock = pmtInfBlocks[pi]!;
    const path = `PmtInf[${pi}]`;

    if (!textOf(at(pmtBlock, "PmtInfId", path, errors))) {
      errors.push({ path: `${path}/PmtInfId`, message: "Missing PmtInfId (Payment Information Identification)." });
    }

    // Execution or collection date. Newer versions nest it in <Dt> or <DtTm>.
    const dateElement = at(pmtBlock, dateTag, path, errors);
    const nested = at(dateElement, "Dt", `${path}/${dateTag}`, errors);
    const nestedTime = at(dateElement, "DtTm", `${path}/${dateTag}`, errors);
    const date = textOf(nested ?? nestedTime ?? dateElement);
    if (!date) {
      errors.push({ path: `${path}/${dateTag}`, message: `Missing ${dateTag} (${dateLabel}).` });
    } else if (!(nestedTime && !nested ? isIsoDateTime(date) : isIsoDate(date))) {
      errors.push({ path: `${path}/${dateTag}`, message: `Invalid ${dateTag}: '${date}'. Must be a real date as YYYY-MM-DD.` });
    }

    const name = checkParty(pmtBlock, ownParty, path, errors);
    const iban = checkIban(pmtBlock, `${ownParty}Acct`, path, errors);
    const bic = checkBic(pmtBlock, `${ownParty}Agt`, path, errors);
    // Reported as "debtor" for both message types; the BIC only for a transfer.
    if (pi === 0) Object.assign(debtorInfo, { name, iban, bic: isTransfer ? bic : null });

    const txBlocks = childrenOf(pmtBlock, txTag);
    if (txBlocks.length === 0) {
      errors.push({ path: `${path}/${txTag}`, message: `No ${txTag} (transaction) in this PmtInf block.` });
    }
    let blockAmount = 0;

    for (let ti = 0; ti < txBlocks.length; ti++) {
      const txBlock = txBlocks[ti]!;
      const txPath = `${path}/${txTag}[${ti}]`;
      totalTransactions++;

      if (!textOf(at(txBlock, "PmtId/EndToEndId", txPath, errors))) {
        errors.push({ path: `${txPath}/EndToEndId`, message: "Missing EndToEndId." });
      }

      const amount = at(txBlock, isTransfer ? "Amt/InstdAmt" : "InstdAmt", txPath, errors);
      if (!amount) {
        errors.push({ path: `${txPath}/InstdAmt`, message: "Missing InstdAmt (Instructed Amount)." });
      } else {
        const currency = amount.attributes.get("Ccy");
        if (currency !== "EUR") {
          errors.push({
            path: `${txPath}/InstdAmt/@Ccy`,
            message: currency === undefined
              ? "Missing Ccy attribute on InstdAmt. Currency must be EUR for SEPA."
              : `Currency must be EUR for SEPA, found '${currency}'.`,
          });
        }
        const amountStr = amount.text.trim();
        if (!isValidAmount(amountStr)) {
          errors.push({
            path: `${txPath}/InstdAmt`,
            message: `Invalid amount: '${amountStr}'. Must be positive with at most 2 decimal places.`,
          });
        } else {
          blockAmount += Number(amountStr);
        }
      }

      // Counts creditors in a transfer and debtors in a direct debit.
      if (checkParty(txBlock, otherParty, txPath, errors)) creditorCount++;
      checkIban(txBlock, `${otherParty}Acct`, txPath, errors, isTransfer ? "creditor " : "debtor ");
      checkBic(txBlock, `${otherParty}Agt`, txPath, errors, isTransfer ? "creditor " : "debtor ");
      const signed = textOf(at(txBlock, "DrctDbtTx/MndtRltdInf/DtOfSgntr", txPath, errors));
      if (signed !== null && !isIsoDate(signed)) {
        errors.push({ path: `${txPath}/DtOfSgntr`, message: `Invalid DtOfSgntr: '${signed}'. Must be a real date as YYYY-MM-DD.` });
      }
    }

    totalAmount += blockAmount;
    compareTotals(readTotals(pmtBlock, path, errors), txBlocks.length, blockAmount, path, errors);
  }

  // Round total amount to 2 decimal places
  totalAmount = Math.round(totalAmount * 100) / 100;

  // ── 4. Cross-checks against the group header ──
  compareTotals(declared, totalTransactions, totalAmount, "GrpHdr", errors);

  const valid = errors.length === 0;

  return {
    output: {
      valid,
      message_type: messageType,
      schema: schemaId ?? (messageType === "pain.001" ? "pain.001 (Credit Transfer)" : messageType === "pain.008" ? "pain.008 (Direct Debit)" : null),
      message_id: messageId,
      creation_date: creationDate,
      payment_count: totalTransactions,
      total_amount: totalAmount,
      currency: "EUR",
      debtor: {
        name: debtorInfo.name,
        iban: debtorInfo.iban,
        bic: debtorInfo.bic,
      },
      creditor_count: creditorCount,
      errors,
      warnings,
    },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
}
