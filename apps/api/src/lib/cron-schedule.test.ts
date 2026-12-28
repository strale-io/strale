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
    ["every other day from Monday, not Sunday", "0 0 * * 1/2", ["2026-12-25T00:00", "2026-12-28T00:00", "2026-12-30T00:00"]],
    ["every other day of the week", "0 0 * * */2", ["2026-12-26T00:00", "2026-12-27T00:00", "2026-12-29T00:00"]],
    ["every third day from Thursday", "0 0 * * 4/3", ["2026-12-31T00:00", "2027-01-07T00:00", "2027-01-14T00:00"]],
    ["7 with a step as Sunday", "0 0 * * 7/2", ["2026-12-27T00:00", "2027-01-03T00:00", "2027-01-10T00:00"]],
    ["a step longer than the field", "*/1440 12 * * *", ["2026-12-24T12:00", "2026-12-25T12:00", "2026-12-26T12:00"]],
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
  const run = (input: Record<string, unknown>) => getDirectExecutor("cron-explain")!(input);
  const explain = async (cron_expression: string) => (await run({ cron_expression })).output;
  const refused = { isCapabilityRefusal: true, details: { field: "cron_expression" } };

  it.each([
    ["a zero step", "*/0 * * * *"],
    ["a negative step", "*/-1 * * * *"],
    ["a fractional step", "*/0.5 * * * *"],
    ["an empty step", "*/ * * * *"],
    ["a step that is not a number", "*/x * * * *"],
    ["a zero step in six fields", "0 */0 9 15 1 ?"],
    ["a value out of range", "60 * * * *"],
    ["a negative start", "-999999999/1 * * * *"],
    ["a huge range", "0-999999999 * * * *"],
    ["a reversed range", "30-10 * * * *"],
    ["a long list of values out of range", `${Array(50_000).fill("61").join(",")} * * * *`],
  ])("refuses %s", async (_name, expression) => {
    await expect(explain(expression)).rejects.toMatchObject(refused);
  });

  it("names the field and shows what to send", async () => {
    await expect(explain("0 */0 * * *")).rejects.toMatchObject({
      message: expect.stringMatching(/^'cron_expression' must .*The hour field .*steps of 1 or more/),
      details: { fix: expect.stringMatching(/^Send 'cron_expression' as .*\.$/) },
    });
  });

  it.each(["0 0 L * *", "0 0 15W * *", "0 0 * * 5L", "0 0 * * MON#2", "0 15 9 1 1 ?", "0 15 9 1 1 ? 2027", "0 30 9 15 1 ?", "0 30 9 L 1 ? 2027"])(
    "still explains another cron dialect, without run times: %s", async (expression) => {
      const output = await explain(expression);
      expect(output).toMatchObject({ is_valid: true, explanation: expect.any(String), next_runs: [] });
      expect((output.field_breakdown as unknown[]).length).toBe(5);
    });

  it.each([
    ["0 0 1 * 1", "At 0:00, on day 1 of the month or on Monday"],
    ["0 9 1,15 1 1-5", "At 9:00, on days 1,15 of the month or Monday through Friday, in January"],
    ["0 0 1 * *", "At 0:00, on day 1 of the month"],
    ["0 0 * * 7", "At 0:00, on Sunday"],
  ])("explains the days of %s", async (expression, explanation) => {
    expect(await explain(expression)).toMatchObject({ explanation });
  });

  it("reads long lists in every field", async () => {
    const list = Array(5_000).fill("1").join(",");
    expect((await explain([list, list, list, list, list].join(" "))).next_runs).toHaveLength(5);
  });

  it("answers with no run times for a date that never comes", async () => {
    expect(await explain("0 0 30 2 *")).toMatchObject({ is_valid: true, next_runs: [] });
  });

  it.each([[-1, 0], [1e9, 20], ["x", 0], [null, 5]])("num_next %s gives %s run times", async (num_next, count) => {
    expect((await run({ cron_expression: "* * * * *", num_next })).output.next_runs).toHaveLength(count as number);
  });
});
