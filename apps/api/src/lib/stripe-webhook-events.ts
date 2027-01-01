/**
 * Does Stripe send us the events card money depends on?
 *
 * Which events reach POST /webhooks/stripe is a Stripe dashboard setting, not
 * code, so a deploy cannot see it. Without `charge.dispute.created` a card
 * dispute takes back no credit and pages nobody; without `charge.refunded` a
 * refunded top-up stays spendable; without
 * `payment_intent.succeeded` the auto top-up backup path is silent. So the
 * auto top-up job reads the endpoint list once at boot and pages when an
 * event is missing.
 */
import type Stripe from "stripe";

import { alertOnce } from "./alert-once.js";
import { log, logError } from "./log.js";
import { plansMode } from "./plans/config.js";

/** What monthly plans need besides, once they are open (lib/plans/webhook.ts). */
export const PLAN_WEBHOOK_EVENTS = [
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;

export const REQUIRED_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "payment_intent.succeeded",
  "charge.dispute.created",
  "charge.refunded",
] as const;

const WEBHOOK_PATH = "/webhooks/stripe";
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface EndpointLike {
  url: string;
  status: string;
  enabled_events: string[];
}

/** The required events no enabled endpoint on our webhook path receives. Pure. */
export function missingWebhookEvents(endpoints: EndpointLike[], required: readonly string[] = REQUIRED_WEBHOOK_EVENTS): string[] {
  const ours = endpoints.filter((e) => e.status === "enabled" && new URL(e.url).pathname === WEBHOOK_PATH);
  const received = new Set(ours.flatMap((e) => e.enabled_events));
  if (received.has("*")) return [];
  return required.filter((event) => !received.has(event));
}

export async function checkStripeWebhookEvents(stripe: Pick<Stripe, "webhookEndpoints">): Promise<string[] | null> {
  try {
    const list = await stripe.webhookEndpoints.list({ limit: 100 });
    const required = plansMode() === "off" ? REQUIRED_WEBHOOK_EVENTS : [...REQUIRED_WEBHOOK_EVENTS, ...PLAN_WEBHOOK_EVENTS];
    const missing = missingWebhookEvents(list.data as EndpointLike[], required);
    if (missing.length === 0) {
      log.info({ label: "stripe-webhook-events-ok", endpoints: list.data.length }, "stripe-webhook-events-ok");
      return missing;
    }
    log.warn({ label: "stripe-webhook-events-missing", missing }, "stripe-webhook-events-missing");
    await alertOnce("stripe-webhook-events-missing", ALERT_COOLDOWN_MS, {
      subject: "Stripe is not sending events that card top-ups need",
      severity: "critical",
      body:
        `The Stripe webhook endpoint for ${WEBHOOK_PATH} does not receive:\n\n` +
        missing.map((e) => `  ${e}`).join("\n") +
        `\n\nIn the Stripe dashboard, open Developers, Webhooks, the api.strale.io endpoint, ` +
        `and add these events. Without charge.dispute.created a card dispute pages nobody; without charge.refunded a refunded top-up stays spendable.` +
        (missing.some((e) => (PLAN_WEBHOOK_EVENTS as readonly string[]).includes(e)) ? ` Without the invoice and subscription events a paid plan does not start or renew.` : ""),
    });
    return missing;
  } catch (err) {
    // A key without permission to read endpoints, or Stripe down: say so, never block boot.
    logError("stripe-webhook-events-check-failed", err);
    return null;
  }
}
