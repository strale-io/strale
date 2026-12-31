/**
 * brazilian-company-data reads OpenCNPJ and keeps the output formats it had
 * before (uppercase status and type, dd/mm/yyyy, punctuated codes). The reply
 * below has the shape api.opencnpj.org returned on 2026-12-23, with a made-up
 * partner, email address and phone number.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getDirectExecutor } from "./index.js";
import { resetCnpjCooldownForTests } from "./brazilian-company-data.js";

const CNPJ = "11222333000181";
const REPLY = {
  cnpj: CNPJ,
  razao_social: "CAIXA ESCOLAR DA ESCOLA ESTADUAL DE ENSINO FUNDAMENTAL JOSEFINA JACQUES NORONHA",
  nome_fantasia: "CAIXA ESCOLA DA ESCOLA ESTADUAL DE ENSINO FUNDAMENTAL J",
  situacao_cadastral: "Ativa",
  matriz_filial: "Matriz",
  data_inicio_atividade: "2009-09-02",
  cnaes: [
    { codigo: "8550301", descricao: "Administração de caixas escolares", is_principal: true },
    { codigo: "8550302", descricao: "Atividades de apoio à educação, exceto caixas escolares", is_principal: false },
  ],
  codigo_natureza_juridica: "3999",
  natureza_juridica: "Associacao Privada",
  tipo_logradouro: "RUA",
  logradouro: "GARIBALDI",
  numero: "070",
  complemento: "",
  bairro: "VILA RICA",
  cep: "95760000",
  uf: "RS",
  municipio: "SAO SEBASTIAO DO CAI",
  email: "contato@example.com",
  telefones: [{ ddd: "51", numero: "00000000", is_fax: false }],
  capital_social: "1.234.567,89",
  porte_empresa: "Empresa de Pequeno Porte (EPP)",
  QSA: [{ nome_socio: "EXEMPLO PRIMEIRO SOCIO", cnpj_cpf_socio: "***000000**", qualificacao_socio: "Presidente", faixa_etaria: "51 a 60 anos" }],
  updated_at: "2026-12-16T07:46:48.6243370Z",
};

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const run = (cnpj = CNPJ) => getDirectExecutor("brazilian-company-data")!({ cnpj });
const failure = () => run().then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);

beforeEach(() => {
  resetCnpjCooldownForTests();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("brazilian-company-data on OpenCNPJ", () => {
  it("asks OpenCNPJ and returns the documented output, without contact details or tax numbers", async () => {
    reply(REPLY);
    const { output, provenance } = await run("11.222.333/0001-81");
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["https://api.opencnpj.org/11222333000181"]);
    expect(output).toEqual({
      company_name: REPLY.razao_social,
      trade_name: REPLY.nome_fantasia,
      cnpj: "11.222.333/0001-81",
      type: "MATRIZ",
      status: "ATIVA",
      address: "RUA GARIBALDI, 070, VILA RICA, 95.760-000 SAO SEBASTIAO DO CAI, RS",
      opening_date: "02/09/2009",
      legal_nature: "399-9 - Associacao Privada",
      size: "EMPRESA DE PEQUENO PORTE",
      share_capital: "1234567.89",
      activity_codes: [{ code: "85.50-3-01", description: "Administração de caixas escolares" }],
      partners: [{ name: "EXEMPLO PRIMEIRO SOCIO", role: "Presidente" }],
      data_as_of: "2026-12-16",
    });
    expect(JSON.stringify(output)).not.toMatch(/example\.com|00000000|\*\*\*|51 a 60/);
    expect(provenance).toMatchObject({
      source: "opencnpj.org",
      upstream_vendor: "opencnpj.org",
      attribution: expect.stringMatching(/Receita Federal do Brasil.*OpenCNPJ/),
      license: expect.stringContaining("Decreto 8.777/2016"),
      source_note: expect.stringContaining("Monthly snapshot"),
    });
  });

  it.each([["Baixada", "BAIXADA"], ["Inapta", "INAPTA"], ["Suspensa", "SUSPENSA"], ["Nula", "NULA"]])(
    "keeps the register status %s in the form consumers read", async (from, to) => {
      reply({ ...REPLY, situacao_cadastral: from });
      expect((await run()).output.status).toBe(to);
    },
  );

  it("leaves out what the register does not hold", async () => {
    reply({ cnpj: CNPJ, razao_social: "EMPRESA TESTE", nome_fantasia: "", situacao_cadastral: "Baixada", data_inicio_atividade: "", capital_social: "0,00" });
    expect((await run()).output).toMatchObject({
      trade_name: null, type: null, address: "", opening_date: null, legal_nature: null, size: null, share_capital: "0.00", activity_codes: [], partners: [], data_as_of: null,
    });
  });

  it("an unknown CNPJ is not billed, and the message says the copy is monthly", async () => {
    reply({ error: "not found" }, 404);
    const err = await failure();
    expect(err.message).toMatch(/^CNPJ 11222333000181 not found .*updated monthly/);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
  });

  it.each([[{ ...REPLY, cnpj: "33000167000101" }], [{ ...REPLY, razao_social: "" }], [{}], [null]])(
    "a reply that is not the requested record is an unbilled provider failure", async (body) => {
      reply(body);
      expect(outcomeFromError(await failure())).toMatchObject({ billable: false, failure_class: "provider_unavailable", fault: "provider" });
    },
  );
});
