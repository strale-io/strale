// The client of .github/workflows/monitors-trial.yml. Its output is public, so
// it prints only fields it knows, each checked for its shape: a changed or
// unexpected answer can never put an id, an address or a balance in the log.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { curlRequest } from "./onboard-capability.mjs";

// Letters only: every id, key and amount has a digit. http_500 is an outcome.
const WORD = /^(?:[a-z][a-z_-]{0,31}|http_[1-5]\d\d)$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const word = (v) => (typeof v === "string" && WORD.test(v) ? v : "?");
const count = (v) => (Number.isInteger(v) && v >= 0 && v < 100_000 ? String(v) : "?");
const yesNo = (v) => (v === true ? "yes" : v === false ? "no" : "?");
const words = (v) => (Array.isArray(v) && v.length ? v.map(word).join(", ") : "none");
const counts = (v) =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length
    ? Object.entries(v).map(([k, n]) => `${word(k)} ${count(n)}`).join(", ")
    : "none";

// Known refusals; the server's own message is not echoed.
const REFUSALS = {
  account_missing: "The trial account does not exist, or has no wallet.",
  account_closed: "The trial account is closed.",
  balance_too_low: "The trial account's balance does not cover the trial's limit. Top it up first.",
  too_many_keys: "The trial account has too many active keys.",
  trial_ended: "The trial has already run and ended. It cannot be started again.",
  not_started: "No trial was ever started.",
  not_configured: "The server has no ONBOARDING_RUN_SECRET. See docs/operations/run-onboarding.md.",
  misconfigured: "ONBOARDING_RUN_SECRET must differ from the admin secret.",
  unauthorized: "The secret in GitHub does not match the one in Railway.",
  invalid_body: "The server refused the request.",
  failed: "The action failed on the server. The reason is in the server log.",
};

/** In Stockholm time, as every time shown to Petter. */
function localTime(v) {
  if (typeof v !== "string" || !TIME.test(v)) return "?";
  return `${new Date(v).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm", dateStyle: "short", timeStyle: "short" })} (Swedish time)`;
}

export function describeSummary(s) {
  if (!s || typeof s !== "object") throw new Error("The server's answer has no counts.");
  const lines = [
    `- State: ${word(s.state)}`,
    `- Switched on in Railway: ${yesNo(s.switch_on)}`,
    `- Ends or ended: ${s.ends_at === null ? "not set" : localTime(s.ends_at)}`,
    `- Runs due ${count(s.slots_due)}, missing ${count(s.slots_missing)}, recorded ${count(s.runs)}, in progress ${count(s.runs_in_progress)}`,
    `- Results: ${counts(s.outcomes)}`,
    `- Spent by the trial, in cents: ${count(s.debited_cents)} of at most ${count(s.cap_cents)} (the runs say ${count(s.billed_cents)})`,
    `- Charged twice ${count(s.charged_twice)}, charges without a run ${count(s.charges_without_run)}`,
    `- Alerts: ${counts(s.alerts)}`,
    `- Everything adds up: ${yesNo(s.reconciles)}`,
  ];
  if (Array.isArray(s.monitors) && s.monitors.length) {
    lines.push("", "| Tool | Status | Paused because | Due | Missing | Runs | Changes | Cents |", "|---|---|---|---|---|---|---|---|");
    for (const m of s.monitors) {
      lines.push(`| ${[word(m?.tool), word(m?.status), m?.pause_reason ? word(m.pause_reason) : "", count(m?.slots_due),
        count(m?.slots_missing), count(m?.runs), count(m?.changes), count(m?.billed_cents)].join(" | ")} |`);
    }
  }
  return lines.join("\n");
}

/** `config`: action, secretLength, summaryPath. The secret itself stays in `request`. */
export async function runTrial(config, request, print = console.log) {
  const say = (text) => {
    print(text);
    if (config.summaryPath) appendFileSync(config.summaryPath, text + "\n");
  };
  try {
    const action = config.action;
    if (!["start", "status", "stop"].includes(action)) throw new Error("Choose start, status or stop.");
    if (!(config.secretLength >= 32))
      throw new Error("Add a secret of at least 32 characters to the production-onboarding environment.");
    say(`# Monitors trial: ${action}\n`);
    const { http, body } = await request("POST", "/v1/internal/monitors-trial", { action });
    if (http !== 200) {
      const code = typeof body?.error?.code === "string" ? body.error.code : "";
      throw new Error(`${Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : "Unexpected answer."} (HTTP ${count(http)})`);
    }
    if (action === "start") {
      say(`- Created: ${words(body.created)}`);
      say(`- Already there: ${words(body.already_there)}`);
    }
    say(describeSummary(body.summary));
    if (action === "start") {
      const failed = Array.isArray(body.not_created) ? body.not_created : [];
      if (failed.length)
        throw new Error(`Not created: ${failed.map((f) => `${word(f?.tool)} (${word(f?.reason)})`).join(", ")}. Running start again tries only these.`);
      say("\nSetup is done. Nothing runs until STRALE_MONITORS_ENABLED is set in Railway. The value to set is in the server log, not here.");
    }
    return 0;
  } catch (error) {
    // Only this file's and curlRequest's fixed texts reach here.
    say(`\nStopped: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secret = process.env.ONBOARDING_RUN_SECRET ?? "";
  const transport = { ONBOARDING_RUN_SECRET: secret, STRALE_API_URL: process.env.STRALE_API_URL };
  process.exitCode = await runTrial(
    { action: process.env.INPUT_ACTION, secretLength: secret.length, summaryPath: process.env.GITHUB_STEP_SUMMARY },
    (method, path, body) => curlRequest(transport, method, path, body),
  );
}
