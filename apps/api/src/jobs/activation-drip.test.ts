import { describe, expect, it, vi } from "vitest";

const wheres: unknown[] = [];
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn({
      execute: async () => [{ acquired: true }],
      select: () => ({ from: () => ({ where: (w: unknown) => { wheres.push(w); return Promise.resolve([]); } }) }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
    }),
  }),
}));
vi.mock("../lib/activation-emails.js", () => ({ sendDay2NudgeEmail: vi.fn(), sendDay5ReminderEmail: vi.fn() }));
vi.mock("../lib/job-coordinator.js", () => ({ registerJobSync: vi.fn() }));
vi.mock("../lib/job-run-context.js", () => ({ noteJobFailure: vi.fn() }));

import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import * as mod from "./activation-drip.js";

describe("activation drip skips closed accounts", () => {
  it("both candidate queries exclude deleted_at and the redacted sentinel address", async () => {
    const run = (mod as Record<string, unknown>).runActivationDrip as (() => Promise<void>) | undefined;
    expect(run, "runActivationDrip must be exported for this test").toBeTypeOf("function");
    await run!();
    expect(wheres).toHaveLength(2);
    for (const w of wheres) {
      const { sql: text, params } = new PgDialect().sqlToQuery(w as SQL);
      expect(text).toMatch(/"deleted_at" is null/i);
      expect(text).toMatch(/"email" not like/i);
      expect(params).toContain("%@deleted.local");
    }
  });
});
