import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./french-insolvency-check.js";

const exec = getDirectExecutor("french-insolvency-check")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("french-insolvency-check", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input and non-9-digit SIREN before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'siren' .* or 'company_name' is required/);
    await expect(exec({ siren: "12345678" })).rejects.toThrow(/'siren' must be exactly 9 digits/);
    await expect(exec({ siren: "ABC123456" })).rejects.toThrow(/'siren' must be exactly 9 digits/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries BODACC collective notices by SIREN and parses judgment JSON safely", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        results: [
          {
            id: "B-100",
            dateparution: "2026-04-12",
            commercant: "ACME FRANCE",
            registre: ["443 061 841", "443061841"],
            tribunal: "TC LYON",
            numerodepartement: "69",
            departement_nom_officiel: "Rhône",
            typeavis_lib: "Avis initial",
            jugement: JSON.stringify({
              famille: "Extrait de jugement",
              nature: "Redressement judiciaire",
              date: "2026-04-02",
              type: "initial",
              complementJugement: "Période d'observation",
            }),
            url_complete: "https://www.bodacc.fr/annonce/B-100",
          },
          {
            id: "B-101",
            dateparution: "2026-01-10",
            commercant: "ACME FRANCE",
            registre: ["443061841"],
            jugement: "{malformed-json",
          },
        ],
      }),
    );

    const { output, provenance } = await exec({ siren: "443 061 841" });

    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]).replace(/\+/g, " "));
    expect(url).toContain('familleavis="collective" and registre="443061841"');
    expect(output.query).toEqual({ siren: "443061841", company_name: null });
    expect(output.result_count).toBe(2);
    const notices = output.insolvency_notices as Array<Record<string, unknown>>;
    expect(notices[0].siren).toBe("443061841");
    expect((notices[0].judgment as Record<string, unknown>).nature).toBe("Redressement judiciaire");
    expect(notices[1].judgment).toBeNull();
    expect(provenance.source).toBe("bodacc.fr");
  });

  it("escapes quotes and backslashes in company_name queries and handles empty results", async () => {
    fetchMock.mockResolvedValueOnce(ok({ results: [] }));

    const { output } = await exec({ company_name: 'ACME "Test" \\ Co' });

    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]).replace(/\+/g, " "));
    expect(url).toContain('commercant like "ACME \\"Test\\" \\\\ Co"');
    expect(output.result_count).toBe(0);
    expect(output.insolvency_notices).toEqual([]);
  });

  it("surfaces BODACC HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    await expect(exec({ siren: "443061841" })).rejects.toThrow(/BODACC API returned HTTP 502/);
  });
});
