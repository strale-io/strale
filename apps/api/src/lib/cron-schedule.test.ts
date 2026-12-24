import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "../capabilities/index.js";
import { nextCronRuns, parseCronSchedule } from "./cron-schedule.js";
import "../capabilities/cron-explain.js";

/** A Thursday. */
const FROM = new Date("2026-12-24T10:07:30Z");

function runs(expression: string, count = 5): string[] {
  const read = parseCronSchedule(expression.split(" "));
  if ("problem" in read) throw new Error(read.problem);
  return nextCronRuns(read.schedule, count, FROM).map((d) => d.toISOString().slice(0, 16));
}

describe("nextCronRuns", () => {
  it.each([
    ["every 15 minutes", "*/15 * * * *", ["2026-12-24T10:15", "2026-12-24T10:30", "2026-12-24T10:45"]],
    ["the next minute, never the current one", "* * * * *", ["2026-12-24T10:08", "2026-12-24T10:09", "2026-12-24T10:10"]],
    ["weekdays, over a weekend", "0 9 * * 1-5", ["2026-12-25T09:00", "2026-12-28T09:00", "2026-12-29T09:00"]],
    ["weekdays by name", "0 9 * * MON-FRI", ["2026-12-25T09:00", "2026-12-28T09:00", "2026-12-29T09:00"]],
    ["7 as Sunday", "0 0 * * 7", ["2026-12-27T00:00", "2027-01-03T00:00", "2027-01-10T00:00"]],
    ["a stepped range", "0-30/10 12 * * *", ["2026-12-24T12:00", "2026-12-24T12:10", "2026-12-24T12:20"]],
    ["a start with a step", "40/10 12 * * *", ["2026-12-24T12:40", "2026-12-24T12:50", "2026-12-25T12:40"]],
    ["either day field when both are set", "0 0 1 * 1", ["2026-12-28T00:00", "2027-01-01T00:00", "2027-01-04T00:00"]],
    ["both day fields when one starts with *", "0 0 */2 * 1", ["2027-01-11T00:00", "2027-01-25T00:00", "2027-02-01T00:00"]],
    ["29 February only in leap years", "0 0 29 2 *", ["2028-02-29T00:00", "2032-02-29T00:00", "2036-02-29T00:00"]],
    ["a month by name", "0 0 1 mar ?", ["2027-03-01T00:00", "2028-03-01T00:00", "2029-03-01T00:00"]],
  ])("%s", (_name, expression, expected) => {
    expect(runs(expression, 3)).toEqual(expected);
  });

  it("returns no runs for a date that never comes", () => {
    expect(runs("0 0 31 2 *")).toEqual([]);
  });
});

describe("parseCronSchedule refuses what is not standard cron", () => {
  it.each(["*/0 * * * *", "*/-1 * * * *", "*/0.00001 * * * *", "60 * * * *", "0 24 * * *", "0 0 0 * *", "0 0 * 13 *", "0 0 * * 8", "30-10 * * * *", "*-5 * * * *", "a * * * *", "1,,2 * * * *", "0 0 L * *", "* * *"])(
    "%s", (expression) => {
      expect(parseCronSchedule(expression.split(" "))).toHaveProperty("problem");
    });
});

describe("cron-explain", () => {
  const explain = async (cron_expression: string) => (await getDirectExecutor("cron-explain")!({ cron_expression })).output;

  // These three used to loop for ever and stop the whole process.
  it.each(["*/0 * * * *", "*/-1 * * * *", "0 */0 * * *"])("answers a step below 1 instead of never returning: %s", async (expression) => {
    expect(await explain(expression)).toMatchObject({ is_valid: false, explanation: null, next_runs: [], field_breakdown: [], error: expect.stringContaining("steps of 1 or more") });
  });

  it("returns for a very long list of values", async () => {
    expect((await explain(`${Array(50_000).fill("1").join(",")} 0 31 2 *`)).next_runs).toEqual([]);
  });

  it("still explains six fields it cannot place in time, without run times", async () => {
    expect(await explain("0 30 9 15 1 ?")).toMatchObject({ is_valid: true, next_runs: [] });
  });
});
