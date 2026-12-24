// The client of .github/workflows/account-notice.yml. Its output is public, so
// it prints only this file's own sentences: never the server's words, a
// number, the text or an address.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { curlRequest } from "./onboard-capability.mjs";

const ENVIRONMENT = "account-notice";

const DONE = {
  check: { ready: "The date, the text and the mail service are in place. Nothing was sent. Next: run it again with test." },
  test: { sent_to_petter: "Two emails are on their way to Petter only: the notice as it will look, and the figures with the code. Nobody else was written to." },
  send: { started: "The sending has started. Petter gets an email now and another when it stops. This page does not show progress, on purpose." },
};

const REFUSALS = {
  date_invalid: "The date must be written as YYYY-MM-DD.",
  text_missing: "The secret ACCOUNT_NOTICE_TEXT is missing in the environment production-onboarding.",
  text_invalid: 'The text must start with a line "Subject: ...", then an empty line, then the message, with no square or curly brackets and no TODO left in it.',
  mail_not_configured: "The server has no key for the mail service.",
  mail_refused: "The mail service did not take the test email. The reason is in the server log.",
  busy: "A run is already going on. Wait for the email that says it stopped.",
  code_missing: "send needs the code from the test email. Run test first.",
  text_or_date_changed: "The text or the date is not the one in the test email. Nothing was sent. Run test again.",
  accounts_changed: "The number of accounts has changed since the test email. Nothing was sent. Run test again.",
  not_configured: "The server has no ONBOARDING_RUN_SECRET. See docs/operations/run-onboarding.md.",
  misconfigured: "ONBOARDING_RUN_SECRET must differ from the admin secret.",
  unauthorized: "The secret in GitHub does not match the one in Railway.",
  invalid_body: "The server refused the request.",
  failed: "The action failed on the server. The reason is in the server log.",
};
const known = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined);

/** GitHub creates a missing environment without any approval rule, so the approval is checked, not assumed. */
export function wasApproved(approvals) {
  return Array.isArray(approvals) && approvals.some((a) =>
    a?.state === "approved" && Array.isArray(a.environments) && a.environments.some((e) => e?.name === ENVIRONMENT));
}

/** `config`: action, cutoff, code, text, secretLength, summaryPath. */
export async function runNotice(config, { approvals, request }, print = console.log) {
  const say = (line) => {
    print(line);
    if (config.summaryPath) appendFileSync(config.summaryPath, line + "\n");
  };
  try {
    const { action, cutoff, code, text } = config;
    if (!Object.hasOwn(DONE, action)) throw new Error("Choose check, test or send.");
    if (!(config.secretLength >= 32)) throw new Error("ONBOARDING_RUN_SECRET is missing in the environment production-onboarding.");
    if (!wasApproved(await approvals().catch(() => null)))
      throw new Error(`Nobody approved this run. In GitHub: Settings, Environments, ${ENVIRONMENT}, tick Required reviewers and add Petter.`);
    if (!text) throw new Error(REFUSALS.text_missing);
    const { http, body } = await request("POST", "/v1/internal/account-notice", { action, cutoff, text, ...(action === "send" ? { code } : {}) });
    const done = http === 200 || http === 202 ? known(DONE[action], body?.state) : undefined;
    if (!done) throw new Error(known(REFUSALS, body?.error?.code) ?? "Unexpected answer from the server.");
    say(done);
    return 0;
  } catch (error) {
    // Only this file's and curlRequest's fixed sentences reach here.
    say(`Stopped: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secret = process.env.ONBOARDING_RUN_SECRET ?? "";
  const transport = { ONBOARDING_RUN_SECRET: secret, STRALE_API_URL: process.env.STRALE_API_URL };
  const thisRun = `${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const headers = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" };
  process.exitCode = await runNotice(
    {
      action: process.env.INPUT_ACTION,
      cutoff: process.env.INPUT_CUTOFF,
      code: process.env.INPUT_CODE,
      text: process.env.ACCOUNT_NOTICE_TEXT,
      secretLength: secret.length,
      summaryPath: process.env.GITHUB_STEP_SUMMARY,
    },
    {
      approvals: async () => {
        const answer = await fetch(`${thisRun}/approvals`, { headers });
        return answer.ok ? answer.json() : null;
      },
      request: async (method, path, body) => curlRequest(transport, method, path, body),
    },
  );
}
