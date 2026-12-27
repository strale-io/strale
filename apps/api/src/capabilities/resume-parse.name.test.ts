/** hr-candidate-screen screens and charges for the name read here, so only a real one may come out. */
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    "Anonymous", "Full Name", "(redacted)", null, undefined, [], ["Jane Smith"], { first: "Jane" }, 7,
  ])("is null for %j", async (name) => {
    expect(await parse({ name, skills: ["Java"] })).toEqual({ name: null, skills: ["Java"] });
  });

  it.each([
    "Jane Smith", "Bo Li", "Ng", "王伟", "Åsa Öberg", "Nadia N/A-Karim", "J. R. R. Tolkien", "O'Neil", "Unknown Mortal", "Nona Null", "Ana", "محمد علي",
  ])("stays %s", async (name) => {
    expect((await parse({ name: ` ${name} ` })).name).toBe(name);
  });

  it("may be left out: the prompt offers null, so a resume without one invites no placeholder", async () => {
    await parse({ name: null });
    expect(JSON.stringify(create.mock.lastCall)).toContain("or null if the text gives none");
  });
});
