import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./fr-bodacc-lookup.js";

const exec = getDirectExecutor("fr-bodacc-lookup")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("fr-bodacc-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing input, invalid SIREN, and invalid since_date before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'siren' or 'company_name' is required/);
    await expect(exec({ siren: "12345" })).rejects.toThrow(/Invalid SIREN/);
    await expect(exec({ siren: "552032534", since_date: "2026/01/01" })).rejects.toThrow(/Invalid since_date/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries BODACC by SIREN with since_date and elevates insolvency notices", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        total_count: 2,
        results: [
          {
            id: "A-1",
            dateparution: "2026-03-10",
            familleavis: "collective",
            familleavis_lib: "Procédures collectives",
            tribunal: "TRIBUNAL DE COMMERCE DE PARIS",
            commercant: "EXEMPLE SAS",
            ville: "PARIS",
            cp: "75001",
            registre: ["552 032 534", "552032534"],
            jugement: JSON.stringify({
              type: "initial",
              nature: "Jugement d'ouverture de liquidation judiciaire",
              date: "2026-03-01",
              complementJugement: "Liquidation ouverte",
            }),
            url_complete: "https://www.bodacc.fr/annonce/A-1",
          },
          {
            id: "A-2",
            dateparution: "2025-11-01",
            familleavis: "modification",
            familleavis_lib: "Modifications diverses",
            commercant: "EXEMPLE SAS",
            registre: ["552032534"],
            jugement: "not-json",
          },
        ],
      }),
    );

    const { output, provenance } = await exec({ siren: "552 032 534", since_date: "2025-01-01", limit: 10 });

    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]).replace(/\+/g, " "));
    expect(url).toContain('registre like "552032534"');
    expect(url).toContain('dateparution >= "2025-01-01"');
    expect(output.siren).toBe("552032534");
    expect(output.total_announcements).toBe(2);
    expect(output.insolvency_count).toBe(1);
    expect(output.has_insolvency_filing).toBe(true);
    expect(output.most_recent_announcement_date).toBe("2026-03-10");
    expect(output.most_recent_insolvency).toEqual({
      date: "2026-03-10",
      court: "TRIBUNAL DE COMMERCE DE PARIS",
      judgment_type: "initial",
      judgment_nature: "Jugement d'ouverture de liquidation judiciaire",
      judgment_date: "2026-03-01",
      summary: "Liquidation ouverte",
      url: "https://www.bodacc.fr/annonce/A-1",
    });
    expect(provenance.source).toBe("bodacc-datadila.opendatasoft.com");
  });

  it("resolves SIREN by company_name and throws when no announcement is found", async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ total_count: 1, results: [{ registre: ["552 032 534", "552032534"] }] }))
      .mockResolvedValueOnce(ok({ total_count: 0, results: [] }));

    const { output } = await exec({ company_name: "EXEMPLE SAS" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(output.siren).toBe("552032534");
    expect(output.has_insolvency_filing).toBe(false);

    fetchMock.mockResolvedValueOnce(ok({ total_count: 0, results: [] }));
    await expect(exec({ company_name: "GHOST CORP" })).rejects.toThrow(
      /No BODACC announcement found for company name "GHOST CORP"/,
    );
  });

  it("surfaces BODACC HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ siren: "552032534" })).rejects.toThrow(/BODACC API returned HTTP 503/);
  });
});
