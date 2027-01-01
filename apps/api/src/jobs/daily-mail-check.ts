/**
 * Entry point of the Railway cron service `strale-mail-check`
 * (`node apps/api/dist/jobs/daily-mail-check.js`). The API process never loads it.
 *
 * Railway's clock is UTC, so the schedule starts it three times each morning and
 * the run itself decides, by Stockholm time, whether it is due. The later starts
 * are second tries. Setup, cost and the stop switch: docs/operations/daily-mail-check.md.
 */
import { alertOnce } from "../lib/alert-once.js";
import { closeToolsAllowance } from "../lib/anthropic-client.js";
import { log } from "../lib/log.js";
import { errorCode, readMailCheckSettings } from "../lib/mail-check/config.js";
import { publicFacts } from "../lib/mail-check/facts.js";
import { openMailbox } from "../lib/mail-check/mailbox.js";
import { runMailCheck } from "../lib/mail-check/run.js";
import { redeemCode, renewTokens } from "../lib/mail-check/sign-in.js";
import { databaseStore } from "../lib/mail-check/store.js";
import { suggest } from "../lib/mail-check/suggest.js";
import { sendToOwner } from "../lib/mail-check/summary.js";

// Node would print the whole error, and an error can quote a mail.
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (err: unknown) => {
    log.error({ label: "mail-check-crashed", code: errorCode(err) }, "mail-check-crashed");
    process.exit(1);
  });
}

closeToolsAllowance(); // every AI call here counts against the EUR 10 or is refused

const outcome = await runMailCheck({
  settings: readMailCheckSettings(),
  store: databaseStore,
  openMailbox,
  renew: renewTokens,
  redeem: redeemCode,
  facts: publicFacts,
  suggest,
  send: (config) => sendToOwner(config.mailbox),
  alert: alertOnce,
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}).catch((err: unknown) => {
  log.error({ label: "mail-check-crashed", code: errorCode(err) }, "mail-check-crashed");
  return "failed" as const;
});
log.info({ label: "mail-check-exit", outcome }, "mail-check-exit");
process.exit(outcome === "failed" ? 1 : 0);
