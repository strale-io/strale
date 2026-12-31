/**
 * The recorded register answers in capabilities/__fixtures__/registry-status
 * keep only what decides a company's status, so the identifier that a real
 * answer always carries was left out. The register tools refuse an answer
 * without one, so this puts a made-up number back where each register sends it.
 */
const PUT: Record<string, (answer: any) => unknown> = {
  "polish-company-data": (a) => { a.odpis.naglowekP.numerKRS = "0009999999"; return a; },
  "finnish-company-data": (a) => { a.companies[0].businessId = { value: "9999999-9" }; return a; },
  "greek-company-data": (a) => ({ ...a, arGemi: "999999999999" }),
  "singapore-company-data": (a) => { a.result.records[0].uen = "999999999Z"; return a; },
  "irish-company-data": (a) => { a.result.records[0].company_num = 999999; return a; },
  "canadian-company-data": (a) => { a[0].corporationId = "9999999"; return a; },
  "au-company-data": (a) => a.replace("<businessEntity>", "<businessEntity><ABN><identifierValue>99999999999</identifierValue></ABN>"),
};

export function withIdentifier(slug: string, answer: unknown): unknown {
  return PUT[slug]?.(answer) ?? answer;
}
