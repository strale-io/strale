import { registerCapability, type CapabilityInput } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { discardBody } from "../lib/safe-fetch.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * Brazilian company data via OpenCNPJ (opencnpj.org), a public non-profit API
 * over the CNPJ open-data files that Receita Federal publishes each month.
 *
 * Terms, read 2026-12-23: OpenCNPJ's FAQ answers "Posso usar o serviço
 * gratuitamente na minha empresa ou serviço?" with "Sim. O uso é gratuito,
 * inclusive para fins comerciais." No key, no sign-up and no fixed quota for
 * lookups of single CNPJs; a sustained very high volume can get HTTP 429. The
 * register files underneath are free to reuse under Decreto 8.777/2016, art. 4.
 *
 * The answer is a monthly snapshot, not the live register: `data_as_of` says
 * when OpenCNPJ last updated the record. The API also returns phone numbers,
 * an email address and masked personal tax numbers; none of those are passed on.
 */
const OPENCNPJ_API = "https://api.opencnpj.org";

// CNPJ: 14 digits (formatted: xx.xxx.xxx/xxxx-xx)
const CNPJ_RE = /^\d{14}$/;

function findCnpj(input: string): string | null {
  const cleaned = input.replace(/[\s.\-/]/g, "");
  if (CNPJ_RE.test(cleaned)) return cleaned;
  const match = input.replace(/[\s]/g, "").match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/);
  if (match) return match[0].replace(/[\.\-/]/g, "");
  return null;
}

const UPSTREAM = "OpenCNPJ";

/*
 * HTTP 429 (failed-calls round 3, DEC-20261220-B layer 1).
 *
 * A 429 OpenCNPJ actually returned throws UpstreamUnavailableError (unbilled,
 * fault "provider", counted against the tool). It stays counted on purpose: if
 * OpenCNPJ blocks Strale for good, the quality floor has to see it (PR #1257
 * review). Until the wait it named (Retry-After) or, without a usable one,
 * DEFAULT_COOLDOWN_MS has passed, further calls are not sent at all: those get
 * an `ownBudget` refusal (unbilled, fault "strale", not counted, since nothing
 * was asked of OpenCNPJ) with the seconds left, plus up to RETRY_JITTER_S so
 * queued callers do not all come back in the same second. A Retry-After of
 * RETRY_AFTER_MAX_S or less is put on the error as `retryAfterSeconds`, and the
 * rail's single retry (lib/retry.ts withRetry) waits that long, inside the call
 * budget, before trying once more. A longer or missing wait is not retried.
 */
const DEFAULT_COOLDOWN_MS = 20_000;
const MAX_COOLDOWN_MS = 120_000;
const RETRY_AFTER_MAX_S = 10;
const RETRY_JITTER_S = 2;

let cooldownUntil = 0;

/** Tests only: forget a 429 cooldown. */
export function resetCnpjCooldownForTests(): void {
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

function sourceUnavailable(
  detail: string,
  code: string,
  retryAfter: number | null,
  ownBudget: boolean,
): UpstreamUnavailableError {
  const retryable = retryAfter !== null && retryAfter <= RETRY_AFTER_MAX_S;
  const err = new UpstreamUnavailableError(UPSTREAM, detail, { code, retryable, ownBudget });
  if (retryable) Object.assign(err, { retryAfterSeconds: retryAfter });
  return err;
}

/** The digits of a code with separators put back: "8550301" with "####.."; unchanged when the length differs. */
function punctuate(code: string, pattern: string): string {
  if (code.length !== pattern.replace(/[^#]/g, "").length) return code;
  let i = 0;
  return pattern.replace(/#/g, () => code[i++]);
}

/** Company sizes without the abbreviation OpenCNPJ adds; other sizes are only uppercased. */
const SIZES: Record<string, string> = {
  "Microempresa (ME)": "MICRO EMPRESA",
  "Empresa de Pequeno Porte (EPP)": "EMPRESA DE PEQUENO PORTE",
};

/** OpenCNPJ's reply for one company: the fields this tool reads. */
interface OpenCnpjCompany {
  cnpj: string;
  razao_social: string;
  nome_fantasia?: string;
  situacao_cadastral?: string;
  matriz_filial?: string;
  data_inicio_atividade?: string;
  cnaes?: Array<{ codigo: string; descricao: string; is_principal: boolean }>;
  codigo_natureza_juridica?: string;
  natureza_juridica?: string;
  tipo_logradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cep?: string;
  municipio?: string;
  uf?: string;
  capital_social?: string;
  porte_empresa?: string;
  QSA?: Array<{ nome_socio: string; qualificacao_socio: string }>;
  updated_at?: string;
}

async function fetchByCnpj(cnpj: string): Promise<Record<string, unknown>> {
  const now = Date.now();
  if (now < cooldownUntil) {
    // Spread the queued callers' return over a couple of seconds.
    const wait = Math.ceil((cooldownUntil - now) / 1000) + Math.floor(Math.random() * (RETRY_JITTER_S + 1));
    // Not sent: OpenCNPJ asked us to wait. Sending would only add to the refusal.
    throw sourceUnavailable(
      `Strale's share of OpenCNPJ's request allowance is used for now, so the call was not sent; retry in ${wait} seconds.`,
      "rate_budget_spent",
      wait,
      true,
    );
  }

  const response = await fetch(`${OPENCNPJ_API}/${cnpj}`, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429) {
    const after = retryAfterSeconds(response.headers.get("retry-after"), Date.now());
    const cooldownMs = after === null
      ? DEFAULT_COOLDOWN_MS
      : Math.min(after * 1000, MAX_COOLDOWN_MS);
    cooldownUntil = Date.now() + cooldownMs;
    await discardBody(response, "brazilian-company-data: OpenCNPJ 429");
    // OpenCNPJ refused a request Strale sent: the provider's answer, so it
    // counts against the tool (a lasting block must reach the quality floor).
    throw sourceUnavailable(
      `rate-limited (HTTP 429): OpenCNPJ refused the request for now; retry in ${Math.ceil(cooldownMs / 1000)} seconds.`,
      "HTTP 429",
      after,
      false,
    );
  }
  if (response.status === 404) {
    await discardBody(response, "brazilian-company-data: OpenCNPJ 404");
    throw new Error(
      `CNPJ ${cnpj} not found in OpenCNPJ's copy of the Receita Federal register. The copy is updated monthly, so a company registered in the last few weeks can be missing.`,
    );
  }
  if (!response.ok) throw new Error(`OpenCNPJ returned HTTP ${response.status}`);
  const data = (await response.json()) as Partial<OpenCnpjCompany> | null;
  if (data?.cnpj !== cnpj || !data.razao_social || !data.situacao_cadastral) {
    throw new UpstreamUnavailableError(UPSTREAM, "the reply is not a company record for the requested CNPJ.", {
      code: "unexpected_reply",
      retryable: false,
    });
  }

  const address = [
    [data.tipo_logradouro, data.logradouro].filter(Boolean).join(" "),
    data.numero,
    data.complemento,
    data.bairro,
    [data.cep && punctuate(data.cep, "##.###-###"), data.municipio].filter(Boolean).join(" "),
    data.uf,
  ].filter(Boolean).join(", ").replace(/\s+/g, " ");

  return {
    company_name: data.razao_social,
    trade_name: data.nome_fantasia || null,
    cnpj: punctuate(cnpj, "##.###.###/####-##"),
    type: data.matriz_filial?.toUpperCase() || null,
    status: data.situacao_cadastral.toUpperCase(),
    address,
    opening_date: data.data_inicio_atividade?.split("-").reverse().join("/") || null,
    legal_nature: [data.codigo_natureza_juridica && punctuate(data.codigo_natureza_juridica, "###-#"), data.natureza_juridica].filter(Boolean).join(" - ") || null,
    size: data.porte_empresa ? (SIZES[data.porte_empresa] ?? data.porte_empresa.toUpperCase()) : null,
    share_capital: data.capital_social?.replace(/\./g, "").replace(",", ".") || null,
    activity_codes: (data.cnaes ?? []).filter((a) => a.is_principal).map((a) => ({
      code: punctuate(a.codigo, "##.##-#-##"),
      description: a.descricao,
    })),
    partners: (data.QSA ?? []).map((q) => ({ name: q.nome_socio, role: q.qualificacao_socio })),
    data_as_of: data.updated_at?.slice(0, 10) || null,
  };
}

registerCapability("brazilian-company-data", async (input: CapabilityInput) => {
  const raw = (input.cnpj as string) ?? (input.company_name as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error(
      "'cnpj' is required. Provide a CNPJ number (14 digits, e.g. 11222333000181). Neither OpenCNPJ nor Brazil's official registry supports name search — the CNPJ is printed on the company's invoices, contracts, or NF-e documents; verify a candidate at Receita Federal's public consultation page: https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp.",
    );
  }

  const trimmed = raw.trim();
  const cnpj = findCnpj(trimmed);

  if (!cnpj) {
    throw new Error(
      "A valid CNPJ number is required (14 digits, e.g. 11222333000181). Name search is not supported by OpenCNPJ or Brazil's official registry — find the CNPJ on the company's invoices/contracts, or verify a candidate at Receita Federal's public consultation page: https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp.",
    );
  }

  const output = await fetchByCnpj(cnpj);

  return {
    output,
    provenance: {
      source: "opencnpj.org",
      source_url: `${OPENCNPJ_API}/${cnpj}`,
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "opencnpj.org",
      primary_source_reference: "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/cadastros/cnpj",
      attribution:
        "Receita Federal do Brasil, Cadastro Nacional da Pessoa Jurídica (CNPJ) open data, via OpenCNPJ (opencnpj.org).",
      license: "Brazilian federal open data (Decreto 8.777/2016, art. 4)",
      license_url: "https://www2.camara.leg.br/legin/fed/decret/2016/decreto-8777-11-maio-2016-783082-normaatualizada-pe.html",
      source_note:
        "Monthly snapshot of the register, not a live read. data_as_of is the day OpenCNPJ last updated this record.",
    },
  };
});
