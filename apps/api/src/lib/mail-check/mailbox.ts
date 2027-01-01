/**
 * The only door from Strale's code to the mailbox.
 *
 * Every request passes `assertAllowed`, a closed list: read message lists and
 * messages, create a reply draft, and correct the recipients of a draft made in
 * this run. Sending, replying, forwarding, moving, deleting and marking as read
 * are not on the list, so they cannot be reached from here by any argument. The
 * Microsoft permission (Mail.ReadWrite without Mail.Send) is the second lock.
 */
import { readBodyWithLimit, ResourceLimitError } from "../resource-limits.js";
import { MailCheckError } from "./config.js";

const ORIGIN = "https://graph.microsoft.com";
const ROOT = "/v1.0/me";
const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
/** Characters of a mail's text that are kept; the rest is cut and the summary says so. */
export const MAX_BODY_CHARS = 12_000;

export type Folder = "inbox" | "junkemail";

export interface MailHeader {
  id: string;
  conversationId: string;
  folder: Folder;
  receivedAt: string;
  fromName: string;
  fromAddress: string;
  /** Set when an answer would go somewhere else than to the sender. */
  replyToOther: boolean;
  subject: string;
  hasAttachments: boolean;
}

export interface ThreadMessage {
  id: string;
  fromAddress: string;
  isDraft: boolean;
  /** By our mailbox's clock: when it arrived, or when a draft was made. Never the sender's clock. */
  at: string;
}

export interface SentMail { to: string[]; at: string }
export interface SavedDraft { id: string; recipientsCorrect: boolean }

export interface Mailbox {
  list(folder: Folder, since: string, max: number): Promise<{ mails: MailHeader[]; more: boolean }>;
  text(id: string): Promise<{ text: string; cut: boolean }>;
  /** Null when the thread is too long to check in full. */
  thread(conversationId: string): Promise<ThreadMessage[] | null>;
  sentSince(since: string): Promise<SentMail[]>;
  createReplyDraft(mailId: string, to: string, body: string): Promise<SavedDraft>;
}

const ID = "[A-Za-z0-9_=%-]{10,600}";
const ALLOWED: ReadonlyArray<{ method: string; path: RegExp; body?: (body: Record<string, unknown>) => boolean }> = [
  { method: "GET", path: new RegExp(`^${ROOT}/mailFolders/(inbox|junkemail|sentitems)/messages$`, "i") },
  { method: "GET", path: new RegExp(`^${ROOT}/messages$`) },
  { method: "GET", path: new RegExp(`^${ROOT}/messages/${ID}$`) },
  { method: "POST", path: new RegExp(`^${ROOT}/messages/${ID}/createReply$`), body: (b) => onlyKeys(b, ["message"]) },
  { method: "PATCH", path: new RegExp(`^${ROOT}/messages/${ID}$`), body: (b) => onlyKeys(b, ["toRecipients", "ccRecipients", "bccRecipients"]) },
];

function onlyKeys(body: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(body).every((key) => keys.includes(key));
}

/** Throws unless this exact kind of request is on the list. Exported for the no-send test. */
export function assertAllowed(method: string, url: URL, body?: Record<string, unknown>): void {
  const rule = ALLOWED.find((r) => r.method === method && r.path.test(url.pathname));
  if (url.origin !== ORIGIN || url.username || !rule || (body === undefined) !== (rule.body === undefined) || (body && !rule.body!(body))) {
    throw new MailCheckError("mailbox_request_not_allowed");
  }
}

type Json = Record<string, unknown>;
const addressOf = (recipient: unknown): string =>
  String((recipient as { emailAddress?: { address?: unknown } } | undefined)?.emailAddress?.address ?? "").trim().toLowerCase();
const addressesOf = (list: unknown): string[] => (Array.isArray(list) ? list.map(addressOf).filter(Boolean) : []);

export function openMailbox(accessToken: string, deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Mailbox {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const draftsMadeHere = new Set<string>();

  async function request(method: "GET" | "POST" | "PATCH", url: URL, body?: Json): Promise<Json> {
    assertAllowed(method, url, body);
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"',
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        if (method === "GET" && attempt === 1) continue;
        throw new MailCheckError("mailbox_unreachable");
      }
      if (res.ok) {
        const text = await readBodyWithLimit(res, MAX_RESPONSE_BYTES).catch((err: unknown) => {
          throw new MailCheckError(err instanceof ResourceLimitError ? "mailbox_answer_too_large" : "mailbox_unreachable");
        });
        try {
          return JSON.parse(text.toString("utf8")) as Json;
        } catch {
          throw new MailCheckError("mailbox_answer_unreadable");
        }
      }
      // The error body can quote the request, so only its status is kept.
      try {
        await res.body?.cancel();
      } catch {
        // The connection was already gone. The status is what counts.
      }
      // A repeated write could leave two drafts, so only reads are tried again.
      if (method === "GET" && attempt === 1 && (res.status === 429 || res.status >= 500)) {
        await sleep(Math.min(Number(res.headers.get("retry-after")) || 2, 60) * 1000);
        continue;
      }
      throw new MailCheckError(`mailbox_http_${res.status}`);
    }
  }

  /** Follows "next page" links only where the same closed list would allow them. */
  async function pages(path: string, query: Record<string, string>, max: number): Promise<{ rows: Json[]; more: boolean }> {
    let url: URL | null = new URL(`${ORIGIN}${ROOT}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const rows: Json[] = [];
    while (url && rows.length < max) {
      const page: Json = await request("GET", url);
      if (!Array.isArray(page.value)) throw new MailCheckError("mailbox_answer_unreadable");
      rows.push(...(page.value as Json[]));
      const next = page["@odata.nextLink"];
      url = typeof next === "string" ? new URL(next) : null;
    }
    return { rows: rows.slice(0, max), more: url !== null || rows.length > max };
  }

  return {
    async list(folder, since, max) {
      const { rows, more } = await pages(`/mailFolders/${folder}/messages`, {
        $filter: `receivedDateTime ge ${since}`,
        $orderby: "receivedDateTime asc",
        $top: "50",
        $select: "id,conversationId,receivedDateTime,from,replyTo,subject,hasAttachments,isDraft",
      }, max);
      const mails = rows.filter((m) => m.isDraft !== true).map((m): MailHeader => {
        const fromAddress = addressOf(m.from);
        return {
          id: String(m.id),
          conversationId: String(m.conversationId ?? ""),
          folder,
          receivedAt: String(m.receivedDateTime),
          fromName: String((m.from as { emailAddress?: { name?: unknown } } | undefined)?.emailAddress?.name ?? ""),
          fromAddress,
          replyToOther: addressesOf(m.replyTo).some((a) => a !== fromAddress),
          subject: String(m.subject ?? ""),
          hasAttachments: m.hasAttachments === true,
        };
      });
      return { mails, more };
    },

    async text(id) {
      const url = new URL(`${ORIGIN}${ROOT}/messages/${encodeURIComponent(id)}`);
      url.searchParams.set("$select", "body");
      const mail = await request("GET", url);
      const text = String((mail.body as { content?: unknown } | undefined)?.content ?? "").trim();
      return { text: text.slice(0, MAX_BODY_CHARS), cut: text.length > MAX_BODY_CHARS };
    },

    async thread(conversationId) {
      const { rows, more } = await pages("/messages", {
        $filter: `conversationId eq '${conversationId.replaceAll("'", "''")}'`,
        $top: "50",
        $select: "id,from,isDraft,receivedDateTime,createdDateTime",
      }, 200);
      if (more) return null;
      return rows.map((m) => ({
        id: String(m.id),
        fromAddress: addressOf(m.from),
        isDraft: m.isDraft === true,
        at: String((m.isDraft === true ? m.createdDateTime : null) ?? m.receivedDateTime ?? ""),
      }));
    },

    async sentSince(since) {
      // Newest first, so the limit can only leave out old ones; the thread is checked too.
      const { rows } = await pages("/mailFolders/sentitems/messages", {
        $filter: `sentDateTime ge ${since}`,
        $orderby: "sentDateTime desc",
        $top: "100",
        $select: "toRecipients,ccRecipients,sentDateTime",
      }, 1000);
      return rows.map((m) => ({ to: [...addressesOf(m.toRecipients), ...addressesOf(m.ccRecipients)], at: String(m.sentDateTime) }));
    },

    async createReplyDraft(mailId, to, body) {
      const only = { toRecipients: [{ emailAddress: { address: to } }], ccRecipients: [], bccRecipients: [] };
      const correct = (draft: Json) =>
        addressesOf(draft.toRecipients).join() === to && addressesOf(draft.ccRecipients).length === 0 && addressesOf(draft.bccRecipients).length === 0;
      const url = new URL(`${ORIGIN}${ROOT}/messages/${encodeURIComponent(mailId)}/createReply`);
      const draft = await request("POST", url, { message: { ...only, body: { contentType: "html", content: asHtml(body) } } });
      const id = String(draft.id ?? "");
      if (draft.isDraft !== true || !id) throw new MailCheckError("draft_not_confirmed");
      draftsMadeHere.add(id);
      // The draft exists from here on, so a failed correction is a warning, never "no draft".
      return { id, recipientsCorrect: correct(draft) || correct(await correctRecipients(id, only).catch((): Json => ({}))) };
    },
  };

  async function correctRecipients(id: string, only: Json): Promise<Json> {
    if (!draftsMadeHere.has(id)) throw new MailCheckError("mailbox_request_not_allowed");
    return request("PATCH", new URL(`${ORIGIN}${ROOT}/messages/${encodeURIComponent(id)}`), only);
  }
}

/** Plain text as harmless HTML: everything is escaped, only line breaks are added. */
export function asHtml(text: string): string {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  return escaped.split(/\n{2,}/).map((p) => `<p>${p.replaceAll("\n", "<br>")}</p>`).join("\n");
}
