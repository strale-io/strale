/** The account-notice workflow and its client: who can start it, and what may reach a public Actions log. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain Node workflow script; the transports are injected here
import { runNotice, wasApproved } from "../../../../.github/scripts/account-notice.mjs";

const TEXT = "Subject: A change\n\nThe secret draft.";
const APPROVED = [{ state: "approved", environments: [{ name: "account-notice" }] }];

async function run(config: Record<string, unknown>, answer: { http: number; body: unknown }, approvals: unknown = APPROVED) {
  const printed: string[] = [];
  const sent: unknown[] = [];
  const code = await runNotice(
    { action: "check", cutoff: "2026-12-29", code: "", text: TEXT, secretLength: 40, attempt: "1", ...config },
    { approvals: async () => approvals, request: async (...args: unknown[]) => { sent.push(args); return answer; } },
    (t: string) => printed.push(t),
  );
  return { code, text: printed.join("\n"), sent };
}

describe("account-notice client", () => {
  it("passes the text and the code on, and says in its own words what happened", async () => {
    const r = await run({ action: "send", code: "0123abcd-0123abcd" }, { http: 202, body: { state: "started" } });
    expect(r.code).toBe(0);
    expect(r.sent).toEqual([["POST", "/v1/internal/account-notice", { action: "send", cutoff: "2026-12-29", text: TEXT, code: "0123abcd-0123abcd" }]]);
    expect(r.text).toContain("The sending has started");
  });

  it("asks the server for nothing without a recorded approval, an action it knows, a secret and a text", async () => {
    const ok = { http: 200, body: { state: "ready" } };
    const other = [{ state: "approved", environments: [{ name: "production-onboarding" }] }];
    const rejected = [{ state: "rejected", environments: [{ name: "account-notice" }] }];
    for (const approvals of [[], null, other, rejected]) {
      expect(wasApproved(approvals)).toBe(false);
      const r = await run({}, ok, approvals);
      expect([r.code, r.sent]).toEqual([1, []]);
      expect(r.text).toContain("Nobody approved this run");
    }
    for (const bad of [{ action: "constructor" }, { secretLength: 8 }, { text: "" }, { attempt: "2" }, { attempt: undefined }]) {
      const r = await run(bad, ok);
      expect([r.code, r.sent]).toEqual([1, []]);
    }
  });

  it("prints nothing the server says, whatever it says", async () => {
    for (const leak of ["1234", "someone@customer.test", "0f0e0d0c-1111-4222-8333-444455556666", "The secret draft."]) {
      for (const answer of [
        { http: 200, body: { state: leak, accounts: leak } },
        { http: 200, body: { state: "ready", accounts: leak } },
        { http: 409, body: { error: { code: "accounts_changed", message: leak } } },
        { http: 500, body: { error: { code: leak, message: leak } } },
        { http: 200, body: leak },
        { http: 400, body: { error: { code: "text_invalid", line: leak, cause: "bracket" } } },
        { http: 400, body: { error: { code: "text_invalid", line: 1234, cause: "bracket" } } },
        { http: 400, body: { error: { code: "text_invalid", line: 1, cause: leak } } },
      ]) expect((await run({}, answer)).text).not.toContain(leak);
    }
    expect((await run({ action: "send" }, { http: 409, body: { error: { code: "accounts_changed" } } })).text).toContain("Run test again");
    expect((await run({}, { http: 400, body: { error: { code: "text_invalid", line: 4, cause: "bracket" } } })).text).toContain("Line 4: it has a square or curly bracket");
  });
});

describe("account-notice workflow", () => {
  const yml = readFileSync(resolve(import.meta.dirname, "../../../../.github/workflows/account-notice.yml"), "utf8");
  it("starts only by hand, from main, after the approval, and defaults to the action that sends nothing", () => {
    expect(yml).not.toMatch(/schedule:|push:|pull_request|upload-artifact|workflow_call/);
    // Petter sees the action when approving, and a waiting run holds up no other.
    expect(yml).toContain('run-name: "Account notice: ${{ inputs.action }}"');
    expect(yml).not.toMatch(/^\s*concurrency:/m);
    expect(yml).toMatch(/options: \[check, test, send\]\n {8}default: check\n/);
    expect(yml.match(/if: github\.ref == 'refs\/heads\/main'/g)).toHaveLength(2);
    expect(yml).toMatch(/approve:\n[^]*environment: account-notice\n[^]*notice:\n {4}needs: approve\n[^]*environment: production-onboarding\n/);
    expect(yml).toMatch(/permissions:\n {2}contents: read\n {2}actions: read\n/);
    // Inputs and the text reach the script as data, never as shell text.
    expect(yml.split("run: ").slice(1).map((s) => s.split("\n")[0])).toEqual(['echo "This step waits for approval."', "node .github/scripts/account-notice.mjs"]);
  });
});
