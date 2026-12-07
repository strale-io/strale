import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  installProcessGuards,
  onUnhandledRejection,
  getUnhandledRejectionCount,
  _resetProcessGuardsForTests,
} from "./process-guards.js";

describe("process guards (2026-12-07 unhandled-rejection crash)", () => {
  beforeEach(() => _resetProcessGuardsForTests());
  afterEach(() => _resetProcessGuardsForTests());

  it("installs exactly one unhandledRejection listener, idempotently", () => {
    const before = process.listenerCount("unhandledRejection");
    installProcessGuards();
    installProcessGuards();
    expect(process.listenerCount("unhandledRejection")).toBe(before + 1);
    expect(process.listeners("unhandledRejection")).toContain(onUnhandledRejection);
  });

  it("logs the rejection without exiting, for Error and non-Error reasons", () => {
    const exit = process.exit;
    let exited = false;
    process.exit = ((() => { exited = true; }) as unknown) as typeof process.exit;
    try {
      const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
      expect(() => onUnhandledRejection(timeout)).not.toThrow();
      expect(() => onUnhandledRejection("plain string")).not.toThrow();
    } finally {
      process.exit = exit;
    }
    expect(exited).toBe(false);
    expect(getUnhandledRejectionCount()).toBe(2);
  });

  it("an actual stray AbortSignal.timeout rejection reaches the guard instead of crashing", async () => {
    // Vitest installs its own listener; remove them all for this test so only
    // ours can see the rejection, then restore.
    const others = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    try {
      installProcessGuards();
      const signal = AbortSignal.timeout(1);
      void new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      await new Promise((r) => setTimeout(r, 50));
      expect(getUnhandledRejectionCount()).toBe(1);
    } finally {
      _resetProcessGuardsForTests();
      for (const l of others) process.on("unhandledRejection", l as NodeJS.UnhandledRejectionListener);
    }
  });
});
