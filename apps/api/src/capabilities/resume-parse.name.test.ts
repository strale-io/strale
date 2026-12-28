/** hr-candidate-screen screens and charges for the name read here, so only a real one may come out. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertBillableOutput } from "../lib/execution-outcome.js";

const create = vi.hoisted(() => vi.fn());
vi.mock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({ messages: { create } }) }));

await import("./resume-parse.js");
const { getExecutor } = await import("./index.js");

const parse = async (parsed: Record<string, unknown>) => {
  create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(parsed) }] });
  return (await getExecutor("resume-parse")!({ text: "a resume" })).output as Record<string, unknown>;
};
beforeEach(() => { process.env.ANTHROPIC_API_KEY ??= "test-key-never-sent"; });

describe("the candidate name", () => {
  it.each([
    "N/A", "n/a", "NA", "-", "—", "J", "J.", "\u200b", "", "  ", "Unknown", "[Not provided]", "Name not provided", "Not specified.",
    "Anonymous", "Full Name", "(redacted)", "No name provided", "No name", "Not applicable", "Candidate Name",
    "[Your Name]", "Name", "Unnamed", "Unspecified", "Name withheld", "Confidential", "Candidate's name", "First Last Name", null, [], ["Jane Smith"], { first: "Jane" }, 7,
  ])("is null for %j", async (name) => {
    expect(await parse({ name, skills: ["Java"] })).toEqual({ name: null, skills: ["Java"] });
  });

  it.each([
    "Jane Smith", "Bo Li", "Ng", "王伟", "Åsa Öberg", "Nadia N/A-Karim", "J. R. R. Tolkien", "O'Neil", "Unknown Mortal", "Nona Null", "Jennifer Null", "Noname Jane", "Na Li", "Ana", "محمد علي",
  ])("stays %s", async (name) => {
    expect((await parse({ name: ` ${name} ` })).name).toBe(name);
  });

  it("reads a very long value without stalling", async () => {
    const long = `ab${".".repeat(64_000)}c`;
    const started = performance.now();
    expect((await parse({ name: long })).name).toBe(long);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("is not added when the reply has none, so a refused read stays a failure and is not charged", async () => {
    const refused = await parse({ error: "This is not a resume" });
    expect(refused).toEqual({ error: "This is not a resume" });
    expect(() => assertBillableOutput("resume-parse", refused)).toThrow();
    expect(await parse({ skills: ["Java"] })).toEqual({ skills: ["Java"] });
  });

  it("may be left out: the prompt offers null, so a resume without one invites no placeholder", async () => {
    await parse({ name: null });
    expect(JSON.stringify(create.mock.lastCall)).toContain("or null if the text gives none");
  });
});
