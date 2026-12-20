/**
 * Regression: the health-monitor event log is not public.
 *
 * `/v1/public/ops/events` was on the anonymous allowlist until 2026-12-20.
 * Its alert_sent rows carry dedupe keys such as
 * `revenue-heartbeat:user:v1:<account id>:<time>`, so anyone could read
 * internal account ids and which accounts had gone quiet. Re-adding the
 * pattern to PUBLIC_OPS_ALLOWLIST in app.ts makes this test fail.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { additionalPublicPaths } from "../openapi-public-paths.js";

const appSource = readFileSync(fileURLToPath(new URL("../app.ts", import.meta.url)), "utf8");
const allowlist = appSource.slice(
  appSource.indexOf("const PUBLIC_OPS_ALLOWLIST"),
  appSource.indexOf("];", appSource.indexOf("const PUBLIC_OPS_ALLOWLIST")),
);

describe("public ops allowlist", () => {
  it("was found in app.ts", () => {
    expect(allowlist).toContain("onboarding");
  });

  it("does not expose the health-monitor event log", () => {
    expect(allowlist).not.toMatch(/ops\\\/events/);
    expect(Object.keys(additionalPublicPaths)).not.toContain("/v1/public/ops/events");
  });
});
