/**
 * Notices when the daily mail check has stopped. The check runs as its own
 * service and cannot report its own absence, so the API process looks at when it
 * last finished. Silent while the check is switched off or was never started.
 */
import { alertOnce } from "../lib/alert-once.js";
import { registerJobSync } from "../lib/job-coordinator.js";
import { noteJobFailure } from "../lib/job-run-context.js";
import { log, logWarn } from "../lib/log.js";
import { errorCode } from "../lib/mail-check/config.js";
import { hoursWithoutSuccess } from "../lib/mail-check/store.js";

const HOUR_MS = 3_600_000;
/** A day, and the morning's second and third tries. */
export const ALERT_AFTER_HOURS = 28;

/** One hourly look. Exported for tests. */
export async function tick(): Promise<void> {
  try {
    const state = await hoursWithoutSuccess();
    if (!state || state.hours < ALERT_AFTER_HOURS) return;
    await alertOnce("mail-check-missed", 24 * HOUR_MS, {
      severity: "warning",
      subject: `The daily mail check has not finished for ${state.hours} hours`,
      body: `New mail is not being read and no replies are being suggested. Last error code: ${state.lastCode ?? "none"}.\n\n`
        + "If the code is sign_in_not_done, the mailbox owner has a sign-in link waiting in their inbox. "
        + "Otherwise look at the last run of the strale-mail-check service. "
        + "If the check was stopped on purpose, set MAIL_CHECK_ENABLED to false on that service and let it run once. "
        + "See docs/operations/daily-mail-check.md.",
    });
  } catch (err) {
    noteJobFailure();
    logWarn("mail-check-watch-failed", "could not read when the mail check last ran", { code: errorCode(err) });
  }
}

export function startMailCheckWatch(): void {
  log.info({ label: "mail-check-watch-start" }, "mail-check-watch-start");
  registerJobSync({ name: "mail-check-watch", intervalMs: HOUR_MS, handler: tick });
}
