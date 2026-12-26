/**
 * OpenAI project, service-account and admin keys. Key-shaped values are built
 * at run time so no scanner reads one in this file.
 */
import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./secret-scan.js";

type Finding = { type: string; line_number: number; masked_value: string };

async function scan(text: string): Promise<Finding[]> {
  const { output } = await getDirectExecutor("secret-scan")!({ text });
  return (output as { findings: Finding[] }).findings;
}

const body = "aB3_dE6-gH9j".repeat(13);
const key = (kind: string) => ["sk", kind, body].join("-");

describe("secret-scan reads OpenAI keys with a prefix", () => {
  it.each(["proj", "svcacct", "admin"])("reports an sk-%s key once", async (kind) => {
    const findings = await scan(`first line\nvalue: ${key(kind)}`);
    expect(findings.map((f) => [f.type, f.line_number])).toEqual([["openai_api_key", 2]]);
    expect(findings[0]!.masked_value).toBe(`sk-${kind.slice(0, 1)}...${body.slice(-4)}`);
  });

  it("reads a key after an escaped newline in a log line", async () => {
    const findings = await scan(`{"env":"A=1\\n${key("proj")}"}`);
    expect(findings.map((f) => f.type)).toEqual(["openai_api_key"]);
  });

  it.each([
    ["a percent escape", "https://example.test/cb?key%3D"],
    ["a lower-case percent escape", "q=%22key%22%3a%22"],
    ["a unicode escape", "{\\u0022key\\u0022:\\u0022"],
    ["a hex escape", "value=\\x22"],
    ["a written colour code", "\\x1b[32m"],
    ["a colour code with its escape character", "\x1b[1;32m"],
    ["a reset code", "\x1b[m"],
  ])("reads a key right after %s", async (_label, before) => {
    const findings = await scan(`log ${before}${key("proj")}`);
    expect(findings.map((f) => [f.type, f.masked_value])).toEqual([["openai_api_key", `sk-p...${body.slice(-4)}`]]);
  });

  it.each(["%3D", "\\u0022", "\\x22", "[32m"])("still skips a longer word after %s", async (before) => {
    const word = ["task", "admin", "Dashboard-Sidebar-Navigation-Item-Wrapper-Version-2-Active"].join("-");
    expect(await scan(`${before}${word}`)).toEqual([]);
  });

  it.each(["%20sk-proj-", "\\u0022sk-proj-", "[32msk-proj-", "[1;1;1;1;1;1;1;1;"])("reads a long line of repeated %s", async (unit) => {
    expect(await scan(unit.repeat(20_000))).toEqual([]);
  });

  it("still reports an unprefixed key once", async () => {
    const findings = await scan(`value: ${"sk-" + "aB3d".repeat(12)}`);
    expect(findings.map((f) => f.type)).toEqual(["openai_api_key"]);
  });

  it("reports an Anthropic key as Anthropic only", async () => {
    const findings = await scan(`value: ${["sk", "ant", "api03", body].join("-")}`);
    expect(findings.map((f) => f.type)).toEqual(["anthropic_api_key"]);
  });

  it.each([
    "sk-project-management-dashboard-component",
    "sk-proj-management-dashboard-component",
    "sk-admin-dashboard-sidebar-navigation-item-wrapper-active-state",
    "sk-svcacct_settings_panel_header_title_container_is_collapsed",
    "task-admin-Dashboard-Sidebar-Navigation-Item-Wrapper-Version-2-Active",
    ["sk", "proj", "aB3_dE6-gH9j"].join("-"),
  ])("does not report %s", async (text) => {
    expect(await scan(`<div class="${text}">`)).toEqual([]);
  });

  it("reads a long line of repeated prefixes and reports nothing", async () => {
    expect(await scan("sk-proj-".repeat(20_000))).toEqual([]);
  });
});
