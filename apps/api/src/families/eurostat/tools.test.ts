/**
 * Every Eurostat tool, on what Eurostat answered when it was made. A new
 * settings file is picked up by itself and needs no test of its own.
 */
import { describe, expect, it } from "vitest";
import { familyExecutor, loadSource, loadTool, toolFiles } from "../registry.js";
import { loadRecording, replay, unlimited } from "../recordings.js";
import { createSourceFetch } from "../source-fetch.js";

const slugs = toolFiles("eurostat").map((file) => file.replace(".yaml", ""));
const source = loadSource("eurostat");

it("finds the tools", () => expect(slugs.length).toBeGreaterThan(0));

describe.each(slugs)("%s", (slug) => {
  const tool = loadTool("eurostat", slug);
  const recording = loadRecording("eurostat", slug)!;
  const call = familyExecutor(tool, replay(source, recording).fetch);

  it("[success] gives the figures Eurostat shows, each with its unit, date, source and terms", async () => {
    for (const { input, expect: figure } of tool.settings.known_answers) {
      const { output, provenance } = await call(input);
      expect(output).toMatchObject(figure);
      for (const field of tool.engine.guaranteed(tool.config)) expect(output[field], field).not.toBeUndefined();
      expect(output.licence_note).toMatch(/Eurostat/);
      expect(provenance.source).toBe("Eurostat");
    }
  });

  it("[not-found] says so when Eurostat has no figure, and never answers zero", async () => {
    await expect(call(tool.settings.not_found.input)).rejects.toThrow(/^Not found: Eurostat has no figure/);
  });

  it("[upstream-failure] says Eurostat is unavailable, so the call is not charged", async () => {
    const down = createSourceFetch(source, { takeSlot: unlimited, request: async () => new Response("", { status: 503 }) });
    await expect(familyExecutor(tool, down)(tool.settings.known_answers[0].input)).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
  });
});
