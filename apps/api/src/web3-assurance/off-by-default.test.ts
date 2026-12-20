/**
 * Regression: POST /v1/web3-assurance is off unless an operator turns it on.
 *
 * It ran paid upstream checks on Strale's account without debiting the
 * caller and wrote no audit record (audit 2026-12-20). Removing the guard
 * in routes.ts makes the first case fail: the request reaches auth (401)
 * instead of answering 503 before any work.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types.js";

const compose = vi.hoisted(() => vi.fn());
vi.mock("./index.js", () => ({ compose, computeVerdict: vi.fn() }));

import { web3AssuranceRoute } from "./routes.js";

function app() {
  const a = new Hono<AppEnv>();
  a.route("/v1/web3-assurance", web3AssuranceRoute);
  return a;
}

afterEach(() => vi.unstubAllEnvs());

describe("POST /v1/web3-assurance", () => {
  it("answers 503 by default and runs no checks", async () => {
    vi.stubEnv("WEB3_ASSURANCE_ENABLED", "");
    const res = await app().request("/v1/web3-assurance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "0x0000000000000000000000000000000000000000" }),
    });
    expect(res.status).toBe(503);
    expect(compose).not.toHaveBeenCalled();
  });

  it("goes on to auth when an operator turns it on", async () => {
    vi.stubEnv("WEB3_ASSURANCE_ENABLED", "true");
    const res = await app().request("/v1/web3-assurance", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});
