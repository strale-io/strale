import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./brazilian-company-data.js";

const exec = getDirectExecutor("brazilian-company-data")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("brazilian-company-data", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input and non-CNPJ company names before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'cnpj' is required/);
    await expect(exec({ company_name: "Petrobras SA" })).rejects.toThrow(/valid CNPJ number is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes formatted CNPJ, fetches ReceitaWS, and maps company fields and partners", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        status: "OK",
        nome: "PETROLEO BRASILEIRO S A PETROBRAS",
        fantasia: "PETROBRAS",
        cnpj: "33.000.167/0001-01",
        tipo: "MATRIZ",
        situacao: "ATIVA",
        logradouro: "AV REPUBLICA DO CHILE",
        numero: "65",
        bairro: "CENTRO",
        cep: "20.031-912",
        municipio: "RIO DE JANEIRO",
        uf: "RJ",
        abertura: "28/09/1966",
        natureza_juridica: "203-8 - Sociedade de Economia Mista",
        porte: "DEMAIS",
        capital_social: "205431960490.52",
        atividade_principal: [{ code: "19.21-7-00", text: "Fabricação de produtos do refino de petróleo" }],
        qsa: [{ nome: "MAGDA MARIA DE REGINA CHAMBRIARD", qual: "16-Presidente" }],
      }),
    );

    const { output, provenance } = await exec({ cnpj: "33.000.167/0001-01" });

    expect(String(fetchMock.mock.calls[0][0])).toBe("https://receitaws.com.br/v1/cnpj/33000167000101");
    expect(output.company_name).toBe("PETROLEO BRASILEIRO S A PETROBRAS");
    expect(output.trade_name).toBe("PETROBRAS");
    expect(output.status).toBe("ATIVA");
    expect(output.address).toBe("AV REPUBLICA DO CHILE, 65, CENTRO, 20.031-912 RIO DE JANEIRO, RJ");
    expect(output.partners).toEqual([{ name: "MAGDA MARIA DE REGINA CHAMBRIARD", role: "16-Presidente" }]);
    expect(provenance.source).toBe("receitaws.com.br");
  });

  it("surfaces ReceitaWS ERROR payloads and HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(ok({ status: "ERROR", message: "CNPJ inválido" }));
    await expect(exec({ cnpj: "11222333000181" })).rejects.toThrow(/CNPJ inválido/);

    fetchMock.mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }));
    await expect(exec({ cnpj: "11222333000181" })).rejects.toThrow(/ReceitaWS returned HTTP 429/);
  });
});
