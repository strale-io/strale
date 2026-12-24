import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import "./secret-scan.js";

// Assembled here, so that no token-shaped literal stands in the repository.
const TOKEN = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJleGFtcGxlIn0", "c2lnbmF0dXJlLWV4YW1wbGU"].join(".");
const jwts = async (text: string) => {
  const out = (await getExecutor("secret-scan")!({ text })).output as { findings: { type: string; line_number: number }[] };
  return out.findings.filter((f) => f.type === "jwt_token");
};

describe("secret-scan finds a JWT wherever it stands", () => {
  it.each([
    ["alone", TOKEN], ["after an equals sign", `token=${TOKEN}`], ["in quotes", `{"t":"${TOKEN}"}`], ["in a URL", `https://example.com/?t=${TOKEN}&x=1`],
    ["behind a word and an underscore", `session_${TOKEN}`], ["behind a dash", `id-${TOKEN}`], ["behind letters", `abc${TOKEN}`],
    ["as the end of a dotted name", `cookie.${TOKEN}`],
  ])("%s", async (_l, text) => expect(await jwts(text)).toHaveLength(1));

  it("counts two on a line and names the line", async () => {
    expect(await jwts(`first\n${TOKEN} ${TOKEN}`)).toMatchObject([{ line_number: 2 }, { line_number: 2 }]);
  });

  it.each([["two parts only", TOKEN.split(".").slice(0, 2).join(".")], ["a short first part", TOKEN.replace(/^\w+/, "eyJhbGci")]])(
    "%s is not one", async (_l, text) => expect(await jwts(text)).toEqual([]),
  );

  it("reads a long text in one pass", async () => {
    const started = performance.now();
    expect(await jwts("eyJ".repeat(80_000))).toEqual([]);
    expect(await jwts(`${"eyJ".repeat(80_000)}.eyJ`)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 60_000);
});
