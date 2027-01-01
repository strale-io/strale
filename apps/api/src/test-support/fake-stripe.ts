/**
 * A small Stripe in memory, for tests of monthly plans.
 *
 * It keeps the objects lib/plans reads, in the shape of the API version the SDK
 * pins, and moves them the way Stripe does: a completed checkout makes a
 * subscription and a paid invoice, a month passing makes the next invoice, and
 * so on. Each move returns the events Stripe would send, for the test to
 * deliver in the order, and as often, as it wants.
 *
 * Unknown ids, a second use of an idempotency key with other parameters, and
 * expiring a session that is not open fail here as they do at Stripe.
 */
import { randomUUID } from "node:crypto";

type Obj = Record<string, any>;
export interface FakeEvent { id: string; object: "event"; type: string; data: { object: Obj } }

const MONTH = 30 * 24 * 60 * 60;
export const unixNow = (): number => Math.floor(Date.now() / 1000);

export class FakeStripe {
  readonly store = {
    customers: new Map<string, Obj>(), prices: new Map<string, Obj>(), sessions: new Map<string, Obj>(),
    subscriptions: new Map<string, Obj>(), invoices: new Map<string, Obj>(), charges: new Map<string, Obj>(),
    intents: new Map<string, Obj>(), portals: new Map<string, Obj>(),
  };
  /** Every API call made, e.g. "subscriptions.retrieve". */
  calls: string[] = [];
  /** Runs before each call; throw to make that call fail. */
  before: (call: string, id?: string) => void | Promise<void> = () => {};
  private idempotent = new Map<string, { params: string; result: Obj }>();

  private id(prefix: string) { return `${prefix}_${randomUUID().replaceAll("-", "")}`; }
  private async seen(call: string, id?: string) { this.calls.push(call); await this.before(call, id); }
  private get(kind: keyof FakeStripe["store"], id: string): Obj {
    const found = this.store[kind].get(id);
    if (!found) throw Object.assign(new Error(`No such ${kind}: '${id}'`), { statusCode: 404, code: "resource_missing" });
    return found;
  }
  private create(kind: keyof FakeStripe["store"], prefix: string, params: Obj, key: string | undefined, extra: Obj): Obj {
    const text = JSON.stringify(params);
    const earlier = key ? this.idempotent.get(key) : undefined;
    if (earlier) {
      if (earlier.params !== text) throw new Error("Keys for idempotent requests can only be used with the same parameters they were first used with.");
      return structuredClone(earlier.result);
    }
    const made = { id: this.id(prefix), metadata: {}, ...structuredClone(params), ...extra };
    this.store[kind].set(made.id, made);
    if (key) this.idempotent.set(key, { params: text, result: structuredClone(made) });
    return structuredClone(made);
  }
  private list(rows: Obj[], limit = 10) { return { data: structuredClone(rows.slice(0, limit)) }; }
  private newest = (kind: keyof FakeStripe["store"]) => [...this.store[kind].values()].reverse();

  customers = {
    create: async (p: Obj, o?: Obj) => { await this.seen("customers.create"); return this.create("customers", "cus", p, o?.idempotencyKey, {}); },
    del: async (id: string) => {
      await this.seen("customers.del", id);
      this.get("customers", id);
      this.store.customers.delete(id);
      for (const s of this.store.subscriptions.values()) if (s.customer === id) this.end(s);
      return { id, deleted: true };
    },
  };
  prices = {
    list: async (p: Obj) => { await this.seen("prices.list"); return this.list(this.newest("prices").filter((x) => p.lookup_keys.includes(x.lookup_key)), p.limit); },
    create: async (p: Obj, o?: Obj) => { await this.seen("prices.create"); return this.create("prices", "price", p, o?.idempotencyKey, { product: this.id("prod") }); },
  };
  checkout = {
    sessions: {
      create: async (p: Obj, o?: Obj) => {
        await this.seen("checkout.sessions.create");
        this.get("customers", p.customer);
        const s = this.create("sessions", "cs", p, o?.idempotencyKey, { object: "checkout.session", status: "open", payment_status: "unpaid" });
        const url = `https://checkout.stripe.com/c/${s.id}`;
        this.get("sessions", s.id).url = url;
        return { ...s, url };
      },
      list: async (p: Obj) => {
        await this.seen("checkout.sessions.list");
        return this.list(this.newest("sessions").filter((s) =>
          (!p.customer || s.customer === p.customer) && (!p.status || s.status === p.status) && (!p.payment_intent || s.payment_intent === p.payment_intent)), p.limit);
      },
      expire: async (id: string) => {
        await this.seen("checkout.sessions.expire", id);
        const s = this.get("sessions", id);
        if (s.status !== "open") throw new Error("Only Checkout Sessions with a status in [\"open\"] can be expired.");
        s.status = "expired";
        return structuredClone(s);
      },
    },
  };
  subscriptions = {
    retrieve: async (id: string) => { await this.seen("subscriptions.retrieve", id); return structuredClone(this.get("subscriptions", id)); },
    list: async (p: Obj) => { await this.seen("subscriptions.list"); return this.list(this.newest("subscriptions").filter((s) => s.customer === p.customer), p.limit); },
    cancel: async (id: string, _p?: Obj) => { await this.seen("subscriptions.cancel", id); return structuredClone(this.end(this.get("subscriptions", id))); },
    update: async (id: string, p: Obj) => { await this.seen("subscriptions.update", id); return structuredClone(Object.assign(this.get("subscriptions", id), p)); },
  };
  invoices = {
    retrieve: async (id: string, p?: Obj) => {
      await this.seen("invoices.retrieve", id);
      const invoice = structuredClone(this.get("invoices", id));
      if (p?.expand?.includes("charge") && invoice.charge) invoice.charge = structuredClone(this.get("charges", invoice.charge));
      return invoice;
    },
    list: async (p: Obj) => { await this.seen("invoices.list"); return this.list(this.newest("invoices").filter((i) => i.customer === p.customer && (!p.status || i.status === p.status)), p.limit); },
  };
  paymentIntents = {
    retrieve: async (id: string) => { await this.seen("paymentIntents.retrieve", id); return structuredClone(this.get("intents", id)); },
  };
  billingPortal = {
    configurations: {
      list: async (p: Obj) => { await this.seen("billingPortal.configurations.list"); return this.list(this.newest("portals"), p.limit); },
      create: async (p: Obj, o?: Obj) => { await this.seen("billingPortal.configurations.create"); return this.create("portals", "bpc", p, o?.idempotencyKey, {}); },
    },
    sessions: {
      create: async (p: Obj) => {
        await this.seen("billingPortal.sessions.create");
        this.get("customers", p.customer);
        this.get("portals", p.configuration);
        return { id: this.id("bps"), url: `https://billing.stripe.com/p/${p.customer}` };
      },
    },
  };

  // ─── What happens at Stripe, as the events it sends ───────────────────────

  event(type: string, object: Obj): FakeEvent {
    return { id: this.id("evt"), object: "event", type, data: { object: structuredClone(object) } };
  }

  private end(sub: Obj): Obj {
    if (!sub.ended_at) Object.assign(sub, { status: "canceled", ended_at: unixNow() });
    return sub;
  }

  private invoice(sub: Obj, start: number, paidCents: number | null): Obj {
    const price = sub.items.data[0].price;
    const id = this.id("in");
    const intent = this.id("pi");
    const charge = this.id("ch");
    this.store.intents.set(intent, { id: intent, object: "payment_intent", invoice: id, metadata: {} });
    const paid = paidCents !== null;
    if (paid) this.store.charges.set(charge, { id: charge, object: "charge", amount: paidCents, amount_refunded: 0, refunded: false, disputed: false, payment_intent: intent, currency: "eur" });
    const made = {
      id, object: "invoice", customer: sub.customer, subscription: sub.id, currency: "eur", status: paid ? "paid" : "open",
      amount_paid: paidCents ?? 0, payment_intent: intent, charge: paid ? charge : null,
      lines: { data: [{ id: this.id("il"), amount: price.unit_amount, proration: false, price: structuredClone(price), period: { start, end: start + MONTH } }] },
    };
    this.store.invoices.set(id, made);
    sub.latest_invoice = id;
    return made;
  }

  /** The customer pays on the hosted page. */
  pay(sessionUrlOrId: string, opts: { startedAt?: number; paidCents?: number } = {}): { subscription: Obj; invoice: Obj; events: FakeEvent[] } {
    const session = this.get("sessions", sessionUrlOrId.split("/").at(-1)!);
    if (session.status !== "open") throw new Error(`session is ${session.status}`);
    const start = opts.startedAt ?? unixNow();
    const price = structuredClone(this.get("prices", session.line_items[0].price));
    const subscription = {
      id: this.id("sub"), object: "subscription", customer: session.customer, status: "active", metadata: session.subscription_data.metadata,
      items: { data: [{ price }] }, current_period_end: start + MONTH, cancel_at_period_end: false, ended_at: null,
    };
    this.store.subscriptions.set(subscription.id, subscription);
    const invoice = this.invoice(subscription, start, opts.paidCents ?? price.unit_amount);
    Object.assign(session, { status: "complete", payment_status: "paid", subscription: subscription.id, invoice: invoice.id, currency: "eur", amount_total: invoice.amount_paid });
    return {
      subscription, invoice,
      events: [this.event("customer.subscription.created", subscription), this.event("invoice.paid", invoice), this.event("checkout.session.completed", session)],
    };
  }

  /** The next month begins; `paid` says whether the card works. */
  renew(subscriptionId: string, paid = true): { invoice: Obj; events: FakeEvent[] } {
    const sub = this.get("subscriptions", subscriptionId);
    const start = sub.current_period_end;
    Object.assign(sub, { current_period_end: start + MONTH, status: paid ? "active" : "past_due" });
    const invoice = this.invoice(sub, start, paid ? sub.items.data[0].price.unit_amount : null);
    return { invoice, events: [this.event("customer.subscription.updated", sub), this.event(paid ? "invoice.paid" : "invoice.payment_failed", invoice)] };
  }

  /** A failed invoice is paid after all. */
  payLate(invoiceId: string): FakeEvent[] {
    const invoice = this.get("invoices", invoiceId);
    const charge = this.id("ch");
    const cents = invoice.lines.data[0].amount;
    this.store.charges.set(charge, { id: charge, object: "charge", amount: cents, amount_refunded: 0, refunded: false, disputed: false, payment_intent: invoice.payment_intent, currency: "eur" });
    Object.assign(invoice, { status: "paid", amount_paid: cents, charge });
    const sub = this.get("subscriptions", invoice.subscription);
    sub.status = "active";
    return [this.event("invoice.paid", invoice), this.event("customer.subscription.updated", sub)];
  }

  refund(invoiceId: string, cents: number): FakeEvent {
    const charge = this.get("charges", this.get("invoices", invoiceId).charge);
    charge.amount_refunded += cents;
    charge.refunded = charge.amount_refunded >= charge.amount;
    return this.event("charge.refunded", charge);
  }

  dispute(invoiceId: string): FakeEvent {
    const charge = this.get("charges", this.get("invoices", invoiceId).charge);
    charge.disputed = true;
    return this.event("charge.dispute.created", { id: this.id("dp"), object: "dispute", amount: charge.amount, currency: "eur", charge: charge.id, payment_intent: charge.payment_intent, reason: "fraudulent", status: "needs_response" });
  }
}
