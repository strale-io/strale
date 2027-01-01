/**
 * The words of a site-care email. Pure. One email carries everything there is
 * to tell one account at that moment, so an agency whose server stops gets one
 * mail about it and not one per website.
 */
export type AlertKind = "down" | "up" | "certificate";

export interface MailItem {
  kind: AlertKind;
  /** The customer's own name for the site, or its host. */
  site: string;
  reason?: string | null;
  since?: string | null;
  until?: string | null;
  validTo?: string | null;
}

const FOOTER = "You get this email because alerts are on for this website in your Strale account.";

/** "1 January 2027, 14:02 UTC" */
function when(iso: string | null | undefined): string {
  const d = new Date(iso ?? "");
  if (Number.isNaN(d.getTime())) return "an unknown time";
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `${day}, ${d.toISOString().slice(11, 16)} UTC`;
}

function certificateEnds(item: MailItem, now: Date): string {
  const days = Math.floor((new Date(item.validTo ?? "").getTime() - now.getTime()) / 86_400_000);
  if (days < 0) return "has ended";
  if (days === 0) return "ends within a day";
  return `ends in ${days} ${days === 1 ? "day" : "days"}`;
}

function headline(item: MailItem, now: Date): string {
  if (item.kind === "down") return `${item.site} is down`;
  if (item.kind === "up") return `${item.site} is up again`;
  return `The certificate of ${item.site} ${certificateEnds(item, now)}`;
}

function body(item: MailItem): string {
  if (item.kind === "down") {
    return `${item.reason ?? "It could not be reached."} First seen: ${when(item.since)}. We checked twice before writing.`;
  }
  if (item.kind === "up") return `It was down from ${when(item.since)} to ${when(item.until)}.`;
  return `It is valid until ${when(item.validTo)}. After that, browsers show your visitors a warning. ` +
    "If it renews by itself, check that the renewal works.";
}

const LAST_TODAY = "This is the last alert we email you today, because something keeps changing. " +
  "News after this waits until midnight UTC and then comes in one email. GET /v1/sites shows how your websites are now.";

export function composeMail(items: readonly MailItem[], { now = new Date(), lastToday = false } = {}): { subject: string; text: string } {
  const subject = items.length === 1 ? headline(items[0]!, now) : `${items.length} updates about your websites`;
  const parts = items.map((item) => (items.length === 1 ? body(item) : `${headline(item, now)}\n${body(item)}`));
  if (lastToday) parts.push(LAST_TODAY);
  return { subject, text: `${parts.join("\n\n")}\n\n${FOOTER}\n` };
}
