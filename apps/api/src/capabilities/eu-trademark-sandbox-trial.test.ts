/**
 * The EUIPO sandbox trial (.github/scripts/euipo-sandbox-trial.mjs) and its
 * workflow, against an invented register: what counts as a pass, and what may
 * reach a public Actions log.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../lib/log.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../lib/log.js")>()), logError: () => {} }));
// @ts-expect-error plain Node workflow script
import { runTrial } from "../../../../.github/scripts/euipo-sandbox-trial.mjs";
import { forgetEuipoLogins } from "./lib/euipo-client.js";

// Invented records. Anything marked PRIVATE must never be printed.
const OWNER = "PRIVATE Owner GmbH";
const mark = (applicationNumber: string, verbalElement: string, applicationDate: string, change = {}) => ({
  applicationNumber, markFeature: "WORD", niceClasses: [33], status: "REGISTERED", wordMarkSpecification: { verbalElement }, applicationDate,
  applicants: [{ office: "EM", identifier: "PRIVATE-1516", name: OWNER }], ...change,
});
const REGISTER = [
  mark("018000003", "Hot Dog PRIVATE", "2024-03-03", { niceClasses: [30] }),
  mark("018000002", "Dog", "2023-02-02", { status: "EXPIRED" }),
  mark("018000001", "White wine PRIVATE", "2022-01-01"),
  mark("000984401", "White wine", "1997-02-10"),
];

type Condition = (r: (typeof REGISTER)[number]) => boolean;
/** Reads the search expressions the trial sends. `fold` is how the register compares text; `literal` makes * inside quotes a plain character. */
function register(query: string, { fold = (s: string) => s.toLowerCase(), literal = false } = {}) {
  const conditions = query.split(/ and (?=\w+(?:\.\w+)?=)/).map((part): Condition => {
    const [, field, wanted] = /^([\w.]+)=(?:all)?=(.*)$/.exec(part)!;
    const quoted = wanted.startsWith('"');
    const text = quoted ? wanted.slice(1, -1) : wanted;
    const wild = text.startsWith("*") && !(quoted && literal);
    const fits = (v: string) => (wild ? fold(v).includes(fold(text.slice(1, -1))) : fold(v) === fold(text));
    if (field === "wordMarkSpecification.verbalElement") return (r) => fits(r.wordMarkSpecification.verbalElement);
    if (field === "applicants.name") return (r) => r.applicants.some((a) => fits(a.name ?? ""));
    if (field === "niceClasses") return (r) => r.niceClasses.includes(Number(text.slice(1, -1)));
    return (r) => (r as unknown as Record<string, unknown>)[field] === text;
  });
  return REGISTER.filter((r) => conditions.every((c) => c(r)));
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const page = (url: string, rows: unknown[], total = rows.length) => json({ trademarks: rows, totalElements: total, totalPages: total ? 1 : 0, page: 0, size: Number(new URL(url).searchParams.get("size")) });
const query = (url: string) => new URL(url).searchParams.get("query")!;
const token = () => json({ access_token: "PRIVATE-token", expires_in: 28800 });

async function trial(search: (url: string) => Response, login: () => Response = token) {
  const lines: string[] = [];
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push(url);
    return init?.method === "POST" ? login() : search(url);
  });
  const code = await runTrial((line: string) => lines.push(line));
  return { code, text: lines.join("\n"), sent };
}

beforeEach(() => {
  vi.stubEnv("EUIPO_CLIENT_ID", "PRIVATE-client-id");
  vi.stubEnv("EUIPO_CLIENT_SECRET", "PRIVATE-client-secret");
  vi.stubEnv("EUIPO_ENVIRONMENT", "sandbox");
  forgetEuipoLogins();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the verdict", () => {
  it("passes when the register behaves as the tool expects, and prints nothing from a record", async () => {
    const r = await trial((url) => page(url, register(query(url))));
    expect(r.text).not.toMatch(/FAIL|STOPPED|NOT PROVEN/);
    expect(r.text).toContain("Dog, contains: SEARCH ANSWERED, HTTP 200, 2 counted, 2 returned; with a name 2, application date 2, owner 2, owner's name 2");
    expect(r.text).toContain("PASS  a trade mark is found by its owner");
    expect(r.text.split("\n").at(-1)).toBe("DONE: every check passed.");
    expect(r.code).toBe(0);
    expect(r.text).not.toMatch(/PRIVATE|018000|1997/);
    expect(new Set(r.sent.map((u) => new URL(u).host))).toEqual(new Set(["auth-sandbox.euipo.europa.eu", "api-sandbox.euipo.europa.eu"]));
  });

  it("fails when the register answers 0 to everything", async () => {
    const r = await trial((url) => page(url, []));
    expect(r.code).toBe(1);
    for (const what of ["number 000984401", "name Dog", "name White wine"]) expect(r.text).toMatch(new RegExp(`FAIL  the published ${what} is found`));
    expect(r.text).not.toContain("DONE");
  });

  it.each([
    ["the published number is not found", (url: string) => page(url, query(url).startsWith("applicationNumber") ? [] : register(query(url))), /^FAIL {2}the published number/m],
    ["a wildcard inside quotes is read as a plain asterisk", (url: string) => page(url, register(query(url), { literal: true })), /^FAIL {2}White wine is found with contains[^]*^FAIL {2}a wildcard inside quotes/m],
    ["case matters", (url: string) => page(url, register(query(url), { fold: (s) => s })), /^FAIL {2}lower case counts the same/m],
    ["the oldest come first", (url: string) => page(url, register(query(url)).reverse()), /^FAIL {2}the newest applications come first/m],
    ["an empty answer has another shape", (url: string) => (register(query(url)).length ? page(url, register(query(url))) : json({ trademarks: [], totalElements: 0, page: 0, size: 25 })), /^FAIL {2}an empty answer is read as none/m],
    ["the owner is not applied", (url: string) => page(url, register(query(url)).map((m) => (query(url).includes("applicants.name") ? { ...m, applicants: [{ office: "EM", identifier: "2", name: "PRIVATE Other" }] } : m))), /^FAIL {2}a trade mark is found by its owner/m],
  ])("fails when %s", async (_what, search, message) => {
    const r = await trial(search);
    expect(r.text).toMatch(message);
    expect(r.text).not.toContain("PRIVATE");
    expect(r.code).toBe(1);
  });

  it("says that the owner search is not proven when no record names its owner", async () => {
    const r = await trial((url) => page(url, register(query(url)).map((m) => ({ ...m, applicants: [{ office: "EM", identifier: "1516" }] }))));
    expect(r.text).toMatch(/NOT PROVEN: the search by owner\.\nDONE: every check passed, except what is not proven\.$/);
    expect(r.code).toBe(0);
  });
});

describe("which step failed", () => {
  const leaky = { error: "PRIVATE unknown_error", detail: "PRIVATE-client-secret" };
  it.each<[string, () => Response, () => Response, string, number]>([
    ["login refused", () => json(leaky, 401), token, "LOGIN REFUSED, HTTP 401, error code login_refused", 1],
    ["login server error", () => json(leaky, 500), token, "LOGIN SERVER ERROR, HTTP 500, error code HTTP 500", 1],
    ["no token in the login reply", () => json(leaky), token, "LOGIN ANSWERED WITHOUT A USABLE TOKEN, HTTP 200, error code malformed", 1],
    ["login not reached", () => { throw new TypeError("PRIVATE", { cause: { code: "ENOTFOUND" } }); }, token, "LOGIN GOT NO ANSWER, HTTP none, error code ENOTFOUND", 1],
    ["login redirected", () => new Response(null, { status: 302 }), token, "LOGIN NOT COMPLETED, HTTP 302, error code HTTP 302", 1],
    ["keys refused at the search, after one new login", token, () => json(leaky, 401), "KEYS REFUSED AT THE SEARCH, HTTP 401, error code access_refused", 4],
    ["subscription refused", token, () => json(leaky, 403), "SUBSCRIPTION REFUSED, HTTP 403, error code access_refused", 2],
  ])("%s: named with its HTTP status, and nothing more is sent", async (_what, login, search, line, requests) => {
    const r = await trial(search, login);
    expect(r.text).toContain(`number 000984401: ${line}`);
    expect(r.text).toMatch(/\nSTOPPED: [^\n]+ The other searches were not tried\.$/);
    expect(r.sent).toHaveLength(requests);
    expect(r.text).not.toContain("PRIVATE");
    expect(r.code).toBe(1);
  });

  it("search refused, and the other searches still run", async () => {
    const r = await trial((url) => (query(url).includes("White") ? json(leaky, 400) : page(url, register(query(url)))));
    expect(r.text).toContain("White wine, exact: SEARCH REFUSED, HTTP 400, error code HTTP 400");
    expect(r.text).toContain("PASS  the published name Dog is found");
    expect(r.text).not.toContain("PRIVATE");
    expect(r.code).toBe(1);
  });

  it("sends nothing without the keys, or outside the sandbox", async () => {
    vi.stubEnv("EUIPO_CLIENT_SECRET", "");
    const noKey = await trial((url) => page(url, []));
    expect(noKey.text).toContain("NOT SENT (a key is not set in the environment euipo-sandbox)");
    vi.stubEnv("EUIPO_CLIENT_SECRET", "PRIVATE-client-secret");
    vi.stubEnv("EUIPO_ENVIRONMENT", "production");
    const live = await trial((url) => page(url, []));
    expect(live.text).toContain("this trial is for the sandbox only");
    for (const r of [noKey, live]) expect(r).toMatchObject({ code: 1, sent: [] });
  });
});

describe("the workflow", () => {
  const yml = readFileSync(resolve(import.meta.dirname, "../../../../.github/workflows/euipo-sandbox-trial.yml"), "utf8");
  it("starts only by hand, from main, behind its own environment, with no input", () => {
    expect(yml).toMatch(/^on:\n {2}workflow_dispatch:\npermissions:\n {2}contents: read\n/m);
    expect(yml).not.toMatch(/inputs|schedule:|push:|pull_request|upload-artifact/);
    expect(yml).toContain("if: github.ref == 'refs/heads/main'");
    expect(yml).toContain("environment: euipo-sandbox\n");
  });

  it("gives the keys only to the step that runs the script, after npm ci, and no other secret to anything", () => {
    const [before, step] = yml.split("      - name: Try the searches\n");
    expect(before).toContain("      - run: npm ci\n");
    expect(before).not.toMatch(/secrets\.|vars\.|env:/);
    expect(step.match(/\$\{\{.*?\}\}/g)).toEqual(["${{ secrets.EUIPO_CLIENT_ID }}", "${{ secrets.EUIPO_CLIENT_SECRET }}"]);
    expect(step).toContain("EUIPO_ENVIRONMENT: sandbox\n          LOG_LEVEL: silent\n");
    expect(step.split("run: ")[1]).toBe("npx --no-install tsx .github/scripts/euipo-sandbox-trial.mjs\n");
  });

  it("uses only actions pinned to a commit", () => {
    const uses = yml.match(/uses: .*/g)!;
    expect(uses).toHaveLength(2);
    for (const u of uses) expect(u).toMatch(/^uses: actions\/(checkout|setup-node)@[0-9a-f]{40} # v\d+$/);
  });
});
