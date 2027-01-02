/**
 * Stand-ins for the daily mail check's tests: a mailbox that answers like
 * Microsoft Graph, Microsoft's token endpoint, a memory in place of the database
 * and a model whose answer the test writes. Every name and address is made up.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { MailCheckKeys, type MailCheckConfig } from "../lib/mail-check/config.js";
import { openMailbox } from "../lib/mail-check/mailbox.js";
import type { RunDeps } from "../lib/mail-check/run.js";
import { redeemCode, renewTokens } from "../lib/mail-check/sign-in.js";
import type { MailCheckStore, MarkedState, MessageState } from "../lib/mail-check/store.js";
import { suggest, type Ask } from "../lib/mail-check/suggest.js";

export const OWNER = "owner@strale.example";
export const config: MailCheckConfig = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  clientId: "22222222-2222-4222-8222-222222222222",
  mailbox: OWNER,
  keys: new MailCheckKeys("a-made-up-key-that-is-long-enough-for-tests"),
};
export const FACTS = "Tools on sale: 290.\nPrices start at €0.02 per call. Each tool's own price is on its page at https://strale.io/tools.\n- [Docs](https://strale.io/docs): connect and make a first call";

export interface FakeMail {
  id: string;
  folder: "inbox" | "junkemail" | "sentitems" | "drafts";
  conversationId: string;
  from: string;
  name?: string;
  to?: string[];
  cc?: string[];
  replyTo?: string[];
  subject?: string;
  text?: string;
  at: string;
  /** What the sender's own clock said. */
  sentAt?: string;
  isDraft?: boolean;
  hasAttachments?: boolean;
}

const person = (address: string, name = "") => ({ emailAddress: { address, name } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Graph, as far as the mail check uses it. Anything else answers 500 and is remembered. */
export class FakeGraph {
  mails: FakeMail[] = [];
  requests: Array<{ method: string; path: string; body: Record<string, unknown> | undefined }> = [];
  /** Set to make a request fail: return a Response, or throw. */
  before: (method: string, path: string) => Response | undefined = () => undefined;
  /** Runs after a draft has been saved and before the answer gets back. */
  afterDraft: () => void = () => {};

  add(mail: Partial<FakeMail> & Pick<FakeMail, "id" | "from">): FakeMail {
    const full: FakeMail = { folder: "inbox", conversationId: `thread-${mail.id}`, at: "2027-01-10T09:00:00Z", subject: "A question", text: "Hello", ...mail };
    full.id = full.id.padEnd(12, "_");
    this.mails.push(full);
    return full;
  }

  get drafts(): FakeMail[] {
    return this.mails.filter((m) => m.isDraft);
  }

  fetch = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const path = decodeURIComponent(url.pathname).replace("/v1.0/me", "");
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    this.requests.push({ method, path, body });
    const early = this.before(method, path);
    if (early) return early;
    const filter = url.searchParams.get("$filter") ?? "";
    const since = filter.match(/DateTime ge (\S+)/)?.[1];
    const folder = path.match(/^\/mailFolders\/(\w+)\/messages$/)?.[1];
    if (method === "GET" && folder) {
      const rows = this.mails.filter((m) => m.folder === folder && (!since || Date.parse(m.at) >= Date.parse(since))).sort((a, b) => a.at.localeCompare(b.at));
      const skip = Number(url.searchParams.get("$skip") ?? 0);
      const top = Number(url.searchParams.get("$top"));
      const next = new URL(url);
      next.searchParams.set("$skip", String(skip + top));
      return json({ value: rows.slice(skip, skip + top).map(this.shape), ...(rows.length > skip + top ? { "@odata.nextLink": next.toString() } : {}) });
    }
    if (method === "GET" && path === "/messages") {
      const thread = filter.match(/conversationId eq '(.*)'/)?.[1];
      return json({ value: this.mails.filter((m) => m.conversationId === thread).map(this.shape) });
    }
    const one = this.mails.find((m) => path.startsWith(`/messages/${m.id}`));
    if (method === "GET" && one) return json({ body: { contentType: "text", content: one.text } });
    if (method === "POST" && one && path.endsWith("/createReply")) {
      const message = body!.message as { toRecipients: Array<{ emailAddress: { address: string } }>; body: { content: string } };
      const draft = this.add({
        id: `draft-${this.mails.length}-of-reply`, folder: "drafts", conversationId: one.conversationId, from: OWNER, isDraft: true,
        to: message.toRecipients.map((r) => r.emailAddress.address), text: message.body.content, at: "2027-01-11T06:10:00Z",
      });
      this.afterDraft();
      return json(this.shape(draft), 201);
    }
    if (method === "PATCH" && one) {
      one.to = (body!.toRecipients as Array<{ emailAddress: { address: string } }>).map((r) => r.emailAddress.address);
      one.cc = [];
      return json(this.shape(one));
    }
    return json({ error: { message: `unexpected ${path}` } }, 500);
  }) as typeof fetch;

  private shape = (m: FakeMail) => ({
    id: m.id, conversationId: m.conversationId, from: person(m.from, m.name), subject: m.subject, isDraft: m.isDraft ?? false,
    hasAttachments: m.hasAttachments ?? false, receivedDateTime: m.at, sentDateTime: m.sentAt ?? m.at, createdDateTime: m.at,
    toRecipients: (m.to ?? []).map((a) => person(a)), ccRecipients: (m.cc ?? []).map((a) => person(a)), bccRecipients: [],
    replyTo: (m.replyTo ?? []).map((a) => person(a)),
  });
}

/** The database, in memory. Same rules as store.ts, which has its own test on a real one. */
export class MemoryStore implements MailCheckStore {
  runs: Array<{ id: number; day: string; status: string; code?: string; readThrough?: string; summaryAt?: string }> = [];
  known = new Map<string, MessageState>();
  spend = { held: 0, spent: 0, calls: 0 };
  sealed: string | null = null;
  link: { state: string; code: string | null } | null = null;
  constructor(private readonly now: () => Date) {}

  async noteOff(day: string) { this.runs.push({ id: this.runs.length + 1, day, status: "off" }); }
  async doneOn(day: string) { return this.runs.some((r) => r.day === day && r.status === "ok"); }
  async begin(day: string) {
    if (this.runs.some((r) => r.status === "running")) return null;
    return this.runs.push({ id: this.runs.length + 1, day, status: "running" });
  }
  async beat() {}
  async finish(id: number, r: { readThrough: string; summarySent: boolean }) {
    Object.assign(this.runs[id - 1]!, { status: "ok", readThrough: r.readThrough, summaryAt: r.summarySent ? this.now().toISOString() : undefined });
  }
  async fail(id: number, day: string, code: string) {
    Object.assign(this.runs[id - 1]!, { status: "failed", code });
    return this.runs.filter((r) => r.day === day && r.status === "failed").length;
  }
  async readThrough() { return this.runs.filter((r) => r.status === "ok").at(-1)?.readThrough ?? null; }
  async lastSummaryAt() { return this.runs.filter((r) => r.summaryAt).at(-1)?.summaryAt ?? null; }
  async messages(keys: string[]) { return new Map([...this.known].filter(([k]) => keys.includes(k)).map(([k, v]) => [k, { ...v }])); }
  async mark(key: string, state: MarkedState) { this.known.set(key, { state, reported: this.known.get(key)?.reported ?? false }); }
  async markReported(keys: string[]) { for (const k of keys) this.known.set(k, { state: this.known.get(k)?.state ?? "listed", reported: true }); }
  async token() { return this.sealed; }
  async saveToken(sealed: string | null) { this.sealed = sealed; }
  async openLink(state: string) { this.link = { state, code: null }; }
  async takeCode(state: string) {
    if (this.link?.state !== state || !this.link.code) return null;
    const { code } = this.link;
    this.link = null;
    return code;
  }
  cleanUps = 0;
  cleanUpError: Error | null = null;
  async cleanUp() {
    this.cleanUps++;
    if (this.cleanUpError) throw this.cleanUpError;
  }
  async take(_month: string, amount: number, cap: number) {
    if (this.spend.held + this.spend.spent + amount > cap) return false;
    this.spend.held += amount;
    this.spend.calls++;
    return true;
  }
  async settle(_month: string, taken: number, cost: number) {
    this.spend.held -= taken;
    this.spend.spent += cost;
  }
}

export const tokenAnswer = (extra: Record<string, unknown> = {}) => json({
  access_token: "made-up-access", refresh_token: "made-up-refresh-2", scope: "openid profile email https://graph.microsoft.com/Mail.ReadWrite", ...extra,
});

export type Form = { category?: string; reason?: string; recommendation?: string; language?: string; reply?: string };
export const GOOD_REPLY = "Hi Anna,\n\nThanks for writing. Prices start at €0.02 per call, and each tool shows its own price at https://strale.io/tools.\n\nWe hope that helps.";

/** Everything a run needs, with the real mailbox, sign-in, suggestion and summary code on top of the fakes. */
export function setUp(answer: (mail: { from_address: string; text: string; subject: string }) => Form = () => ({})) {
  const clock = { now: new Date("2027-01-11T06:10:00Z") }; // 07:10 in Stockholm
  const graph = new FakeGraph();
  const store = new MemoryStore(() => clock.now);
  store.sealed = config.keys.seal("made-up-refresh-1", "refresh-token");
  const world = {
    clock, graph, store,
    mails: [] as Array<{ subject: string; text: string }>,
    alerts: [] as Array<{ key: string; subject: string; body: string }>,
    asked: [] as Anthropic.Messages.MessageCreateParamsNonStreaming[],
    sendWorks: true,
    onSleep: () => {},
    tokens: (async () => tokenAnswer()) as typeof fetch,
    ask: (async (params, allowance) => {
      await allowance.assertAllowed();
      world.asked.push(params);
      const mail = JSON.parse(params.messages[0]!.content as string) as Parameters<typeof answer>[0];
      const form = { category: "reply", reason: "Asks what a call costs.", recommendation: "", language: "en", reply: GOOD_REPLY, ...answer(mail) };
      const usage = { input_tokens: 3_000, output_tokens: 600 };
      allowance.record(params.model, usage);
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(form) }], usage } as unknown as Anthropic.Messages.Message;
    }) as Ask,
  };
  const deps: RunDeps = {
    settings: { state: "on", config },
    store,
    openMailbox: (token) => openMailbox(token, { fetch: graph.fetch, sleep: async () => {} }),
    renew: (c, token) => renewTokens(c, token, world.tokens),
    redeem: (c, code, verifier) => redeemCode(c, code, verifier, world.tokens),
    facts: async () => FACTS,
    suggest: (mail, context) => suggest(mail, { ...context, ask: world.ask }),
    send: () => async (mail) => {
      if (world.sendWorks) world.mails.push(mail);
      return world.sendWorks;
    },
    alert: async (key, _cooldown, opts) => {
      world.alerts.push({ key, subject: opts.subject, body: opts.body });
      return true;
    },
    now: () => clock.now,
    sleep: async (ms) => {
      clock.now = new Date(clock.now.getTime() + ms);
      world.onSleep();
    },
  };
  return { ...world, world, deps };
}
