import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  alertOnce: vi.fn(async () => true),
  execute: vi.fn(async () => ({ count: 0, rowCount: 0, rows: [] })),
}));
vi.mock("./alert-once.js", () => ({ alertOnce: h.alertOnce }));
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute: h.execute }) }));

import { recordVendorHttpFailure, reportVendorKeyRefusal, resetKeyRefusalCounts } from "./vendor-control-tower.js";

beforeEach(() => {
  h.alertOnce.mockClear();
  h.execute.mockClear();
  resetKeyRefusalCounts();
  vi.useRealTimers();
});

describe("first refused key per paid vendor raises one alert", () => {
  it.each([401, 403])("HTTP %i alerts, even when the vendor has no vendor_accounts row", async (status) => {
    await recordVendorHttpFailure("cobalt", status);
    expect(h.alertOnce).toHaveBeenCalledTimes(1);
    const [key, cooldown, msg] = h.alertOnce.mock.calls[0] as unknown as [string, number, { severity: string; subject: string }];
    expect(key).toBe("vendor-control:cobalt:auth_error");
    expect(cooldown).toBe(12 * 60 * 60 * 1000);
    expect(msg.severity).toBe("critical");
    expect(msg.subject).toContain("cobalt");
  });

  it("does not alert for statuses that are not a refused key", async () => {
    await recordVendorHttpFailure("cobalt", 500);
    await recordVendorHttpFailure("cobalt", 404);
    expect(h.alertOnce).not.toHaveBeenCalled();
  });

  it("reportVendorKeyRefusal ignores other statuses and never throws", async () => {
    await reportVendorKeyRefusal("sec-api", 200);
    await reportVendorKeyRefusal("sec-api", 500);
    expect(h.alertOnce).not.toHaveBeenCalled();
    h.alertOnce.mockRejectedValueOnce(new Error("db down"));
    await expect(reportVendorKeyRefusal("sec-api", 401)).resolves.toBeUndefined();
  });
});

describe("a plain-fetch vendor is blocked only after repeated refusals", () => {
  it.each(["cobalt", "einsearch", "sec-api", "openapi"])("%s: one refusal alerts and does not block", async (p) => {
    await reportVendorKeyRefusal(p, 403);
    expect(h.alertOnce).toHaveBeenCalledTimes(1);
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("two refusals still do not block; the third does", async () => {
    await reportVendorKeyRefusal("cobalt", 401);
    await reportVendorKeyRefusal("cobalt", 403);
    expect(h.execute).not.toHaveBeenCalled();
    await reportVendorKeyRefusal("cobalt", 401);
    expect(h.execute).toHaveBeenCalledTimes(1);
  });

  it("refusals more than 15 minutes apart do not add up", async () => {
    vi.useFakeTimers();
    await reportVendorKeyRefusal("sec-api", 401);
    vi.advanceTimersByTime(16 * 60 * 1000);
    await reportVendorKeyRefusal("sec-api", 401);
    vi.advanceTimersByTime(16 * 60 * 1000);
    await reportVendorKeyRefusal("sec-api", 401);
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("counts are kept per vendor", async () => {
    await reportVendorKeyRefusal("cobalt", 401);
    await reportVendorKeyRefusal("einsearch", 401);
    await reportVendorKeyRefusal("sec-api", 401);
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("alertOnly (openapi token endpoint) alerts every time and never blocks", async () => {
    for (let i = 0; i < 6; i++) await reportVendorKeyRefusal("openapi", 403, { alertOnly: true });
    expect(h.alertOnce).toHaveBeenCalledTimes(6);
    expect(h.execute).not.toHaveBeenCalled();
  });
});
