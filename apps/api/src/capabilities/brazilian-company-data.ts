import { registerCapability, type CapabilityInput } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { discardBody } from "../lib/safe-fetch.js";

/**
 * Brazilian company data via ReceitaWS, a third-party JSON wrapper of the
 * official Receita Federal CNPJ register.
 *
 * acquisition_method: vendor_aggregation. ReceitaWS re-publishes public
 * register data; underlying records are statutory public records published
 * by the Receita Federal do Brasil.
 *
 * Long-term migration target: direct ingest of Receita Federal's published
 * CNPJ open-data files (full bulk dataset on dados.gov.br). Tracked
 * separately when BR enters v1.x scope.
 */
const RECEITAWS_API = "https://receitaws.com.br/v1/cnpj";

// CNPJ: 14 digits (formatted: xx.xxx.xxx/xxxx-xx)
const CNPJ_RE = /^\d{14}$/;

function findCnpj(input: string): string | null {
  const cleaned = input.replace(/[\s.\-/]/g, "");
  if (CNPJ_RE.test(cleaned)) return cleaned;
  const match = input.replace(/[\s]/g, "").match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/);
  if (match) return match[0].replace(/[\.\-/]/g, "");
  return null;
}

const UPSTREAM = "ReceitaWS";

/*
 * ReceitaWS's public API allows a few requests a minute per client address
 * (3 a minute on the free tier) and answers HTTP 429 beyond that. Failed-calls
 * round 3 (DEC-20261220-B layer 1): the 429 went out as a plain
 * "ReceitaWS returned HTTP 429", which the rail filed as the provider failing
 * and counted against this tool, and every queued call was still sent into
 * the same refusal.
 *
 * Now: a 429 ReceitaWS actually returned throws UpstreamUnavailableError
 * (unbilled, fault "provider", counted against the tool). It stays counted on
 * purpose: if ReceitaWS blocks Strale for good, the quality floor has to see
 * it (PR #1257 review). Until the wait ReceitaWS named (Retry-After) or,
 * without a usable one, RECEITAWS_DEFAULT_COOLDOWN_MS has passed, further calls
 * are not sent at all: those get an `ownBudget` refusal (unbilled, fault
 * "strale", not counted, since nothing was asked of ReceitaWS) with the
 * seconds left, plus up to RECEITAWS_RETRY_JITTER_S so queued callers do not
 * all come back in the same second. A Retry-After of
 * RECEITAWS_RETRY_AFTER_MAX_S or less is put on the error as
 * `retryAfterSeconds`, and the rail's single retry (lib/retry.ts withRetry)
 * waits that long, inside the call budget, before trying once more. A longer
 * or missing wait is not retried. Other statuses are unchanged.
 */
const RECEITAWS_DEFAULT_COOLDOWN_MS = 20_000;
const RECEITAWS_MAX_COOLDOWN_MS = 120_000;
const RECEITAWS_RETRY_AFTER_MAX_S = 10;
const RECEITAWS_RETRY_JITTER_S = 2;

let cooldownUntil = 0;

/** Tests only: forget a 429 cooldown. */
export function resetReceitawsCooldownForTests(): void {
  cooldownUntil = 0;
}

/**
 * Whole seconds from a Retry-After header (delta-seconds or an HTTP date), or
 * null when it was not sent or is not usable. Zero, negative, fractional and
 * other number-like values are not usable ("-1" and "1.5" would otherwise
 * reach Date.parse, which reads them as dates in 2001), and neither is a
 * date that has already passed: all of those mean the default wait.
 */
export function retryAfterSeconds(header: string | null, now: number): number | null {
  if (!header) return null;
  const v = header.trim();
  if (/^\d+$/.test(v)) return Number(v) > 0 ? Number(v) : null;
  if (/^[\d\s.,+-]*$/.test(v)) return null;
  const at = Date.parse(v);
  if (!Number.isFinite(at)) return null;
  const seconds = Math.ceil((at - now) / 1000);
  return seconds > 0 ? seconds : null;
}

function receitawsUnavailable(
  detail: string,
  code: string,
  retryAfter: number | null,
  ownBudget: boolean,
): UpstreamUnavailableError {
  const retryable = retryAfter !== null && retryAfter <= RECEITAWS_RETRY_AFTER_MAX_S;
  const err = new UpstreamUnavailableError(UPSTREAM, detail, { code, retryable, ownBudget });
  if (retryable) Object.assign(err, { retryAfterSeconds: retryAfter });
  return err;
}

async function fetchByCnpj(cnpj: string): Promise<Record<string, unknown>> {
  const now = Date.now();
  if (now < cooldownUntil) {
    // Spread the queued callers' return over a couple of seconds.
    const wait = Math.ceil((cooldownUntil - now) / 1000) + Math.floor(Math.random() * (RECEITAWS_RETRY_JITTER_S + 1));
    // Not sent: ReceitaWS asked us to wait. Sending would only add to the refusal.
    throw receitawsUnavailable(
      `Strale's share of ReceitaWS's request allowance is used for now, so the call was not sent; retry in ${wait} seconds.`,
      "rate_budget_spent",
      wait,
      true,
    );
  }

  const response = await fetch(`${RECEITAWS_API}/${cnpj}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429) {
    const after = retryAfterSeconds(response.headers.get("retry-after"), Date.now());
    const cooldownMs = after === null
      ? RECEITAWS_DEFAULT_COOLDOWN_MS
      : Math.min(after * 1000, RECEITAWS_MAX_COOLDOWN_MS);
    cooldownUntil = Date.now() + cooldownMs;
    await discardBody(response, "brazilian-company-data: ReceitaWS 429");
    // ReceitaWS refused a request Strale sent: the provider's answer, so it
    // counts against the tool (a lasting block must reach the quality floor).
    throw receitawsUnavailable(
      `rate-limited (HTTP 429): ReceitaWS refused the request for now; retry in ${Math.ceil(cooldownMs / 1000)} seconds.`,
      "HTTP 429",
      after,
      false,
    );
  }
  if (!response.ok) throw new Error(`ReceitaWS returned HTTP ${response.status}`);
  const data = (await response.json()) as any;

  if (data.status === "ERROR") {
    throw new Error(data.message || `CNPJ ${cnpj} not found.`);
  }

  const address = [
    data.logradouro,
    data.numero,
    data.complemento,
    data.bairro,
    [data.cep, data.municipio].filter(Boolean).join(" "),
    data.uf,
  ].filter(Boolean).join(", ");

  return {
    company_name: data.nome || "",
    trade_name: data.fantasia || null,
    cnpj: data.cnpj || cnpj,
    type: data.tipo || null,
    status: data.situacao || null,
    address,
    opening_date: data.abertura || null,
    legal_nature: data.natureza_juridica || null,
    size: data.porte || null,
    share_capital: data.capital_social || null,
    activity_codes: (data.atividade_principal || []).map((a: any) => ({
      code: a.code,
      description: a.text,
    })),
    partners: (data.qsa || []).map((q: any) => ({
      name: q.nome,
      role: q.qual,
    })),
  };
}

registerCapability("brazilian-company-data", async (input: CapabilityInput) => {
  const raw = (input.cnpj as string) ?? (input.company_name as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error(
      "'cnpj' is required. Provide a CNPJ number (14 digits, e.g. 11222333000181). Neither ReceitaWS nor Brazil's official registry supports name search — the CNPJ is printed on the company's invoices, contracts, or NF-e documents; verify a candidate at Receita Federal's public consultation page: https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp.",
    );
  }

  const trimmed = raw.trim();
  const cnpj = findCnpj(trimmed);

  if (!cnpj) {
    throw new Error(
      "A valid CNPJ number is required (14 digits, e.g. 11222333000181). Name search is not supported by ReceitaWS or Brazil's official registry — find the CNPJ on the company's invoices/contracts, or verify a candidate at Receita Federal's public consultation page: https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp.",
    );
  }

  const output = await fetchByCnpj(cnpj);

  return {
    output,
    provenance: {
      source: "receitaws.com.br",
      source_url: "https://receitaws.com.br/",
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "receitaws.com.br",
      primary_source_reference: `https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/cadastros/cnpj/${cnpj}`,
      attribution:
        "Data sourced from ReceitaWS, a third-party JSON wrapper of the Brazilian Receita Federal CNPJ register. Underlying records are statutory public records published by Receita Federal do Brasil.",
      source_note:
        "Vendor-mediated public records. ReceitaWS's resale terms are not yet recorded by Strale. Long-term migration to first-party ingest of Receita Federal CNPJ open data (dados.gov.br) is queued for when BR enters v1.x scope.",
    },
  };
});
