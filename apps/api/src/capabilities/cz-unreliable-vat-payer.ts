import { registerCapability, type CapabilityInput } from "./index.js";
import { UpstreamUnavailableError, httpUnavailable } from "../lib/upstream-result.js";

/**
 * MF ČR — Unreliable VAT payer + published bank accounts lookup.
 *
 * Critical for Czech invoice verification: under §109 of the CZ VAT Act,
 * the purchaser can become jointly liable for VAT if they pay an unreliable
 * payer, or pay to a bank account the payer has not registered as published.
 *
 * Source: SOAP web service "rozhraniCRPDPH" (Czech Ministry of Finance).
 * Auth: none. Free. No known rate limit.
 */

const MFCR_SERVICE = "MF ČR unreliable-VAT register";

const MFCR_SOAP_ENDPOINT =
  "https://adisrws.mfcr.cz/dpr/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP";

function buildRequest(dic: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tns="http://adis.mfcr.cz/rozhraniCRPDPH/">
  <soapenv:Body>
    <tns:StatusNespolehlivyPlatceRozsirenyRequest>
      <tns:dic>${dic}</tns:dic>
    </tns:StatusNespolehlivyPlatceRozsirenyRequest>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function normalizeDic(raw: string): string | null {
  const cleaned = raw.replace(/[\s.-]/g, "").toUpperCase();
  const m = cleaned.match(/^(CZ)?(\d{8,10})$/);
  if (!m) return null;
  return m[2];
}

type PublishedAccount = {
  published_at: string;
  account_number: string;
  bank_code: string | null;
  is_standard: boolean;
};

function parseResponse(xml: string): {
  dic: string | null;
  is_unreliable_payer: boolean | null;
  status_not_registered: boolean;
  financial_office_code: string | null;
  response_generated_at: string | null;
  published_accounts: PublishedAccount[];
  raw_fault: string | null;
} {
  const fault = xml.match(/<(?:soapenv:)?Fault[^>]*>([\s\S]*?)<\/(?:soapenv:)?Fault>/);
  if (fault) {
    return {
      dic: null,
      is_unreliable_payer: null,
      status_not_registered: false,
      financial_office_code: null,
      response_generated_at: null,
      published_accounts: [],
      raw_fault: fault[1].trim(),
    };
  }

  const statusCode = xml.match(/statusCode="(\d+)"/)?.[1];
  if (statusCode && statusCode !== "0") {
    const statusText = xml.match(/statusText="([^"]+)"/)?.[1] ?? "Unknown status";
    return {
      dic: null,
      is_unreliable_payer: null,
      status_not_registered: false,
      financial_office_code: null,
      response_generated_at: null,
      published_accounts: [],
      raw_fault: `statusCode=${statusCode}: ${statusText}`,
    };
  }

  // Only a reply whose status says OK carries a verdict. A maintenance page or
  // a proxy's block page served with HTTP 200 has no status element, and
  // reading it as "no statusPlatceDPH, so not registered" billed a wrong answer
  // (promise-audit T1 wave 3).
  if (!/<status\b[^>]*\bstatusCode="/.test(xml)) {
    throw new UpstreamUnavailableError(MFCR_SERVICE, "the reply carried no status.", { code: "unparseable" });
  }

  const generated = xml.match(/odpovedGenerovana="([^"]+)"/)?.[1] ?? null;

  const platceBlock = xml.match(/<statusPlatceDPH\b[^>]*>/)?.[0];
  if (!platceBlock) {
    throw new UpstreamUnavailableError(MFCR_SERVICE, "the reply carried no payer status.", { code: "unparseable" });
  }

  // The register answers an unknown DIČ with nespolehlivyPlatce="NENALEZEN"
  // ("not found"), checked live 2026-11-12. It was read as a registered payer
  // whose reliability is unknown.
  if (/\bnespolehlivyPlatce="NENALEZEN"/.test(platceBlock)) {
    return {
      dic: null,
      is_unreliable_payer: null,
      status_not_registered: true,
      financial_office_code: null,
      response_generated_at: generated,
      published_accounts: [],
      raw_fault: null,
    };
  }

  const dic = xml.match(/<statusPlatceDPH[^>]*\bdic="([^"]+)"/)?.[1] ?? null;
  // The schema allows only ANO, NE or NENALEZEN (handled above). Anything else
  // is a malformed reply; reading it as "reliability unknown" produced a billed
  // "Payer is reliable" risk text (promise-audit T1 wave 3 review).
  const nespolehlivy = platceBlock.match(/\bnespolehlivyPlatce="([^"]+)"/)?.[1];
  if (nespolehlivy !== "ANO" && nespolehlivy !== "NE") {
    throw new UpstreamUnavailableError(MFCR_SERVICE, "the reply carried no reliability status.", { code: "unparseable" });
  }
  const isUnreliable = nespolehlivy === "ANO";
  const fu = xml.match(/\bcisloFu="([^"]+)"/)?.[1] ?? null;

  const accounts: PublishedAccount[] = [];
  const accountRegex = /<ucet\s+datumZverejneni="([^"]+)">([\s\S]*?)<\/ucet>/g;
  for (const m of xml.matchAll(accountRegex)) {
    const publishedAt = m[1];
    const body = m[2];
    const std = body.match(/<standardniUcet\s+cislo="([^"]+)"\s+kodBanky="([^"]+)"/);
    if (std) {
      accounts.push({
        published_at: publishedAt,
        account_number: std[1],
        bank_code: std[2],
        is_standard: true,
      });
      continue;
    }
    const nstd = body.match(/<nestandardniUcet\s+cislo="([^"]+)"/);
    if (nstd) {
      accounts.push({
        published_at: publishedAt,
        account_number: nstd[1],
        bank_code: null,
        is_standard: false,
      });
    }
  }

  return {
    dic,
    is_unreliable_payer: isUnreliable,
    status_not_registered: false,
    financial_office_code: fu,
    response_generated_at: generated,
    published_accounts: accounts,
    raw_fault: null,
  };
}

registerCapability("cz-unreliable-vat-payer", async (input: CapabilityInput) => {
  const raw = (input.dic as string) ?? (input.ico as string) ?? (input.vat_id as string) ?? "";
  if (!raw || !raw.trim()) {
    throw new Error("'dic' is required. Provide a Czech DIČ (CZ + 8-10 digits) or bare IČO (8 digits).");
  }

  const dic = normalizeDic(raw);
  if (!dic) {
    throw new Error(`'${raw}' is not a valid Czech DIČ format (expected 'CZ' + 8-10 digits, or bare IČO).`);
  }

  let resp: Response;
  try {
    resp = await fetch(MFCR_SOAP_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: '"http://adis.mfcr.cz/rozhraniCRPDPH/getStatusNespolehlivyPlatceRozsireny"',
      },
      body: buildRequest(dic),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    // A bare "fetch failed" is classified unclassified, so it counted against
    // the tool's correctness floor. A network failure is the upstream's.
    throw new UpstreamUnavailableError(MFCR_SERVICE, "the register could not be reached (network error); retry shortly.", {
      cause: err,
      retryable: true,
    });
  }

  if (!resp.ok) {
    throw httpUnavailable(MFCR_SERVICE, resp.status);
  }

  const xml = await resp.text();
  const parsed = parseResponse(xml);

  if (parsed.raw_fault) {
    throw new Error(`MF ČR SOAP fault: ${parsed.raw_fault}`);
  }

  if (parsed.status_not_registered) {
    return {
      output: {
        input_dic: dic,
        dic: null,
        is_registered_vat_payer: false,
        is_unreliable_payer: null,
        financial_office_code: null,
        published_accounts: [],
        published_account_count: 0,
        response_generated_at: parsed.response_generated_at,
        joint_liability_risk:
          "This DIČ is not in the Czech register of VAT payers. If the invoice charges Czech VAT, check the DIČ the supplier is registered under.",
      },
      provenance: {
        source: "MF ČR rozhraniCRPDPH SOAP",
        fetched_at: new Date().toISOString(),
      },
    };
  }

  const jointLiability = parsed.is_unreliable_payer
    ? "HIGH RISK: Payer is flagged unreliable. Under §109 of the CZ VAT Act, the purchaser may become jointly liable for unpaid VAT."
    : parsed.published_accounts.length === 0
      ? "MEDIUM: Payer is reliable but has no published bank accounts. Paying to any account creates joint-liability risk under §109."
      : "LOW: Payer is reliable. Pay only to one of the published accounts to avoid §109 joint liability.";

  return {
    output: {
      input_dic: dic,
      dic: parsed.dic,
      is_registered_vat_payer: true,
      is_unreliable_payer: parsed.is_unreliable_payer,
      financial_office_code: parsed.financial_office_code,
      published_accounts: parsed.published_accounts,
      published_account_count: parsed.published_accounts.length,
      response_generated_at: parsed.response_generated_at,
      joint_liability_risk: jointLiability,
    },
    provenance: {
      source: "MF ČR rozhraniCRPDPH SOAP",
      fetched_at: new Date().toISOString(),
    },
  };
});
