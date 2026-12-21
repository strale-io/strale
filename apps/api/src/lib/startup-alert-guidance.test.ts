import { describe, expect, it } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { startupAlertGuidance, classifyStartupFailure } from "./startup-alert-guidance.js";
import { StartupFatalError } from "./startup-fatal.js";

function pgError(code: string, message: string): Error {
  const e = new Error(message);
  Object.assign(e, { code, name: "PostgresError", severity: "ERROR" });
  return e;
}
function connectError(): Error {
  const e = new Error("write CONNECT_TIMEOUT postgres.railway.internal:5432");
  (e as Error & { code: string }).code = "CONNECT_TIMEOUT";
  return e;
}

describe("startupAlertGuidance", () => {
  it("transient connect: points at Postgres", () => {
    const g = startupAlertGuidance(connectError());
    expect(g).toContain("TRANSIENT DB CONNECTIVITY");
  });

  it("lock contention (bare 55P03): no rollback advice", () => {
    const err = pgError("55P03", "canceling statement due to lock timeout");
    expect(classifyStartupFailure(err)).toBe("lock-contention");
    const g = startupAlertGuidance(err);
    expect(g).toContain("LOCK CONTENTION");
    expect(g).toContain("overlapping deploys");
    expect(g).toContain("do NOT roll back");
    expect(g).toContain("/health");
    expect(g).not.toContain("does NOT look like a transient DB issue");
  });

  it("lock contention (40P01 wrapped in DrizzleQueryError)", () => {
    const wrapped = new DrizzleQueryError("ALTER TABLE capabilities ADD COLUMN IF NOT EXISTS x int", [], pgError("40P01", "deadlock detected"));
    const g = startupAlertGuidance(wrapped);
    expect(g).toContain("LOCK CONTENTION");
    expect(g).not.toContain("roll back: Railway dashboard");
  });

  it("other: keeps the broken-deploy diagnosis", () => {
    const g = startupAlertGuidance(new Error("Cannot find module './x.js'"));
    expect(g).toContain("does NOT look like a transient DB issue");
    expect(g).toContain("roll back");
    const other = startupAlertGuidance(pgError("42703", "column does not exist"));
    expect(other).toContain("does NOT look like a transient DB issue");
  });

  it("StartupFatalError guidance is passed through", () => {
    expect(startupAlertGuidance(new StartupFatalError("m", "custom guidance"))).toBe("custom guidance");
  });
});
