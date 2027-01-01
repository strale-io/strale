/**
 * The mail to the founder after a run, and the sign-in link when one is needed.
 *
 * These do not use `sendAlert`: that route writes its subject to the log and the
 * database and can have several recipients. This one goes to the mailbox owner
 * only, has a subject made of counts, and logs nothing but whether it was accepted.
 */
import { Resend } from "resend";
import { suppressionReason } from "../alerting.js";
import { logWarn } from "../log.js";
import { MAX_BODY_CHARS } from "./mailbox.js";
import { stockholm } from "./config.js";

export interface Listed {
  /** `claimed`: it says it comes from our own domain, and we know no reason why it should. */
  outcome: "draft" | "decision" | "skipped" | "claimed";
  /** Name and address, already made safe. */
  who: string;
  subject: string;
  line: string;
  recommendation?: string;
  junk: boolean;
  hasAttachments: boolean;
  cut: boolean;
}

/** Mails that say they are Strale's own automatic ones, with the same sender and subject. A sender can be forged. */
export interface Automatic { who: string; subject: string; count: number }

export interface SummaryInput {
  at: Date;
  listed: Listed[];
  automatic: Automatic[];
  /** More mail was waiting than one run reads. */
  more: boolean;
  limitReached: boolean;
}

export function buildSummary(input: SummaryInput): { subject: string; text: string } {
  const of = (outcome: Listed["outcome"]) => input.listed.filter((m) => m.outcome === outcome);
  const [drafts, decisions, skipped, claimed] = [of("draft"), of("decision"), of("skipped"), of("claimed")];
  const line = (m: Listed) =>
    `- ${m.who}${m.junk ? " (was in Junk)" : ""}, "${m.subject}": ${m.line}${m.recommendation ? `\n  Suggestion: ${m.recommendation}` : ""}`;
  const section = (title: string, rows: string[]) => (rows.length ? [`${title}\n${rows.join("\n")}`] : []);
  const automaticCount = input.automatic.reduce((sum, a) => sum + a.count, 0);
  const cut = input.listed.filter((m) => m.cut).length;
  const attached = input.listed.filter((m) => m.hasAttachments).length;

  const notes = [
    input.limitReached && "- This month's AI limit of EUR 10 is used up. New mail is listed here but not read by the AI until next month.",
    input.more && "- More mail was waiting than one run reads. The rest comes in the next summary.",
    cut > 0 && `- ${cut === 1 ? "One mail was" : `${cut} mails were`} longer than ${MAX_BODY_CHARS} characters. Only the first part was read.`,
    `- Attachments are never opened.${attached > 0 ? ` ${attached === 1 ? "One mail" : `${attached} mails`} had one.` : ""}`,
    "- The lines above are based on what the sender wrote. Check the mail itself before you act on it.",
  ].filter((n): n is string => typeof n === "string");

  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return {
    subject: `Mail check: ${count(drafts.length, "draft", "drafts")}, ${decisions.length} for you to decide, ${skipped.length + claimed.length + automaticCount} skipped`,
    text: [
      `Mail check, ${stockholm(input.at).day} ${stockholm(input.at).time}. Nothing has been sent.`,
      ...section(`DRAFTS WRITTEN (${drafts.length}). Read, change and send them in Outlook.`, drafts.map(line)),
      ...section(`FOR YOU TO DECIDE (${decisions.length}). No draft was written.`, decisions.map(line)),
      ...section(`FROM OUR OWN DOMAIN, BUT NOT AUTOMATIC (${claimed.length}). The sender can be forged. Trust these only if you know them.`, claimed.map(line)),
      ...section(`SKIPPED (${skipped.length + automaticCount})`, [
        ...skipped.map(line),
        ...input.automatic.map((a) => `- ${a.who}, "${a.subject}"${a.count > 1 ? `, ${a.count} mails` : ""}: it says it is one of Strale's own automatic mails.`),
      ]),
      `Good to know\n${notes.join("\n")}`,
    ].join("\n\n"),
  };
}

export const quietSummary = {
  subject: "Mail check: nothing new",
  text: "The daily mail check is running. No new mail has arrived since the last summary.",
};

export function signInMail(url: string, hours: number): { subject: string; text: string } {
  return {
    subject: "Mail check: please sign in",
    text: [
      "The daily mail check needs you to sign in to the mailbox once.",
      `Open this link on your phone and sign in with your Strale mail account:\n${url}`,
      "Microsoft shows its own page and asks whether the app may read and write your mail. It cannot send mail. Tap Accept.",
      "If there is a box called \"Consent on behalf of your organization\", leave it empty. This is for your mailbox only.",
      `The link works once, for ${hours} hours. If it has run out, a new one comes with the next run.`,
      "Not sure this is real? Do nothing. No harm is done by waiting.",
    ].join("\n\n"),
  };
}

export type SendToOwner = (mail: { subject: string; text: string }) => Promise<boolean>;

/** Sends to the mailbox owner and nobody else. True only when the mail was accepted. */
export function sendToOwner(owner: string): SendToOwner {
  return async ({ subject, text }) => {
    if (suppressionReason()) return false;
    try {
      const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
        from: "Strale Alerts <noreply@strale.io>", to: [owner], subject, text,
      });
      if (!error) return true;
      logWarn("mail-check-summary-refused", "the mail service refused the summary", { error_name: error.name });
    } catch {
      logWarn("mail-check-summary-failed", "the mail service did not answer");
    }
    return false;
  };
}
