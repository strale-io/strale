import { describe, expect, it } from "vitest";

import { missingWebhookEvents, REQUIRED_WEBHOOK_EVENTS } from "./stripe-webhook-events.js";

const ours = (enabled_events: string[], status = "enabled", url = "https://api.strale.io/webhooks/stripe") => ({ url, status, enabled_events });

describe("missingWebhookEvents", () => {
  it("is empty when our endpoint receives every required event, or all events", () => {
    expect(missingWebhookEvents([ours([...REQUIRED_WEBHOOK_EVENTS, "invoice.paid"])])).toEqual([]);
    expect(missingWebhookEvents([ours(["*"])])).toEqual([]);
  });

  it("names the events our endpoint does not receive", () => {
    expect(missingWebhookEvents([ours(["checkout.session.completed", "checkout.session.async_payment_succeeded"])]))
      .toEqual(["payment_intent.succeeded", "charge.dispute.created", "charge.refunded"]);
  });

  it("ignores disabled endpoints and endpoints on other paths", () => {
    const all = [...REQUIRED_WEBHOOK_EVENTS];
    expect(missingWebhookEvents([ours(all, "disabled")])).toEqual(all);
    expect(missingWebhookEvents([ours(all, "enabled", "https://example.com/other")])).toEqual(all);
    expect(missingWebhookEvents([])).toEqual(all);
  });

  it("combines the events of two enabled endpoints on our path", () => {
    expect(missingWebhookEvents([
      ours(["checkout.session.completed", "checkout.session.async_payment_succeeded"]),
      ours(["payment_intent.succeeded", "charge.dispute.created", "charge.refunded"]),
    ])).toEqual([]);
  });
});
