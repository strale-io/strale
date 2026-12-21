import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  alertOnce: vi.fn(async () => true),
  execute: vi.fn(async () => ({ count: 0, rowCount: 0, rows: [] })),
}));
vi.mock("./alert-once.js", () => ({ alertOnce: h.alertOnce }));
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute: h.execute }) }));

import { recordVendorHttpFailure, reportVendorKeyRefusal } from "./vendor-control-tower.js";

beforeEach(() => {
  h.alertOnce.mockClear();
  h.execute.mockClear();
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
