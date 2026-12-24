/** Which numbers the Swedish lookup sends to Bolagsverket, and which it refuses before any call. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";

beforeAll(async () => {
  process.env.BOLAGSVERKET_CLIENT_ID = "test";
  process.env.BOLAGSVERKET_CLIENT_SECRET = "test";
  await import("./swedish-company-data.js");
});
afterEach(() => vi.unstubAllGlobals());

/** The number the register was asked for, or the refusal. */
async function ask(org_number: string) {
  const asked: string[] = [];
  const fetched = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).includes("/token")) return Response.json({ access_token: "test", expires_in: 3600 });
    asked.push(JSON.parse(String(init?.body)).identitetsbeteckning);
    return Response.json({
      organisationer: [{
        organisationsidentitet: { identitetsbeteckning: asked[0] },
        organisationsnamn: { organisationsnamnLista: [{ namn: "Exempel Test AB", organisationsnamntyp: { kod: "FORETAGSNAMN" } }] },
        verksamOrganisation: { kod: "JA" },
      }],
    });
  });
  vi.stubGlobal("fetch", fetched);
  try {
    const { output } = await getExecutor("swedish-company-data")!({ org_number });
    return { asked, output, calls: fetched.mock.calls.length };
  } catch (error) {
    return { asked, error: error as Error, calls: fetched.mock.calls.length };
  }
}

describe("swedish-company-data reads the number it is sent", () => {
  it.each([
    ["with a hyphen", "556703-7485", "5567037485"],
    ["without one", "5567037485", "5567037485"],
    ["with spaces", " 556703 7485 ", "5567037485"],
    ["as a VAT number", "SE556703748501", "5567037485"],
    ["inside a sentence", "Volvo (556012-5790), Gothenburg", "5560125790"],
    ["with the century digits 16", "16556703-7485", "5567037485"],
    ["of an authority", "202100-5489", "2021005489"],
    ["of a sole trader, a constructed personal number", "800101-1231", "8001011231"],
    ["of a sole trader with the century", "19800101-1231", "8001011231"],
    ["that Bolagsverket issued itself (302), check digit unknown", "302000-0001", "3020000001"],
    ["the example in Bolagsverket's specification", "5299999994", "5299999994"],
  ])("%s", async (_label, sent, asked) => {
    const got = await ask(sent);
    expect(got.error).toBeUndefined();
    expect(got.asked).toEqual([asked]);
    expect(got.output!.org_number).toBe(`${asked.slice(0, 6)}-${asked.slice(6)}`);
  });

  it.each([
    ["a Polish tax number", "5260001246"],
    ["a Polish KRS number", "0000028860"],
    ["a Norwegian number", "923609016"],
    ["a Norwegian VAT number", "NO923609016MVA"],
    ["a UK number", "00445790"],
    ["a mistyped last digit", "556703-7486"],
    ["ten digits inside a longer number", "81793146560556"],
    ["a company name", "Volvo AB"],
  ])("refuses %s before any call", async (_label, sent) => {
    const { error, calls } = await ask(sent);
    expect(calls).toBe(0);
    expect(error!.message).toContain("is not a valid Swedish organisationsnummer");
    expect(isCapabilityRefusal(error)).toBe(true);
    expect((error as Error & { details: unknown }).details).toMatchObject({ field: "org_number", fix: expect.stringContaining("556703-7485") });
  });
});
