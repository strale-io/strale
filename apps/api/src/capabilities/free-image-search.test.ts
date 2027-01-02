/**
 * free-image-search on pages recorded from Wikimedia Commons on 2027-01-01
 * (no network): two public domain paintings, CC BY, CC BY-SA, CC0, a GFDL
 * picture, credit wording of several kinds, and the "too busy" reply that
 * Commons sends with status 200.
 */
import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./free-image-search.js";
import { getExecutor } from "./index.js";
import type { Manifest } from "../lib/capability-manifest-types.js";
import { validateManifest } from "../lib/onboarding-gates.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { readCredit, readLicence, readPicture } from "./free-image-search.js";
import { resetWikimediaForTests } from "./lib/wikimedia.js";

const live = JSON.parse(readFileSync(new URL("./__fixtures__/free-image-search.live.json", import.meta.url), "utf8")) as { pages: any[]; none: unknown; too_busy: unknown };

const calls: URL[] = [];
let reply: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  resetWikimediaForTests();
  calls.length = 0;
  reply = () => json({ batchcomplete: true, query: { pages: live.pages } });
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url));
    return reply();
  });
});
afterEach(() => vi.unstubAllGlobals());

const run = async (input: Record<string, unknown>) => ((await getExecutor("free-image-search")!(input)) as { output: Record<string, any> }).output;
const failure = async (input: Record<string, unknown>) => {
  const err = await run(input).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  return err as Error & Record<string, any>;
};

describe("free-image-search", () => {
  it("[success] gives links, licence and a credit ready to paste, best match first", async () => {
    const out = await run({ query: "lighthouse at sunset", limit: 3 });
    expect(out.images[0]).toEqual({
      title: "Cape May Lighthouse September 2020 002",
      file_url: expect.stringMatching(/^https:\/\/upload\.wikimedia\.org\/[^?]+\.jpg$/),
      file_page_url: "https://commons.wikimedia.org/wiki/File:Cape_May_Lighthouse_September_2020_002.jpg",
      preview_url: expect.stringMatching(/^https:\/\/thumb\.wikimedia\.org\/[^?]+500px[^?]+$/),
      width: expect.any(Number),
      height: expect.any(Number),
      bytes: expect.any(Number),
      file_type: "image/jpeg",
      licence: "CC BY-SA 4.0",
      licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      credit_required: true,
      author: "King of Hearts",
      credit_text:
        '"Cape May Lighthouse September 2020 002" by King of Hearts, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), via Wikimedia Commons (https://commons.wikimedia.org/wiki/File:Cape_May_Lighthouse_September_2020_002.jpg)',
      conditions: "Give the credit, link the licence and say if you changed the picture. Share a changed picture under the same licence.",
      other_restrictions: [],
    });
    expect(out).toMatchObject({ returned: 3, looked_at: 8, usable_found: 7, left_out_licence: 1, left_out_no_credit_name: 0 });
  });

  it("[success] leaves out the picture whose only licence is not on the list", async () => {
    const out = await run({ query: "x", limit: 30 });
    expect(live.pages.map((p) => p.title)).toContain("File:Air Asia Taylor Swift logojet.jpg");
    expect(out.images.map((i: any) => i.title)).not.toContain("Air Asia Taylor Swift logojet");
    expect(new Set(out.images.map((i: any) => i.licence))).toEqual(new Set(["CC BY-SA 4.0", "CC BY-SA 3.0 ee", "CC BY-SA 2.0", "CC BY 4.0", "CC0 1.0", "Public domain"]));
  });

  it("asks Commons for pictures only, in words only, and wide enough", async () => {
    await run({ query: 'cat -dog "insource:/x/" filetype:pdf', min_width: 2000 });
    expect(calls).toHaveLength(1);
    expect(calls[0].origin + calls[0].pathname).toBe("https://commons.wikimedia.org/w/api.php");
    expect(calls[0].searchParams.get("gsrsearch")).toBe("cat dog insource x filetype pdf filetype:bitmap|drawing filew:>2000");
  });

  // The words count: the stored error is how health checks and the caller's advice tell a refusal from a fault.
  it("[not-found] refuses, uncharged, when nothing matches", async () => {
    reply = () => json(live.none);
    const err = await failure({ query: "qzxvwkjh" });
    expect(err).toMatchObject({ isCapabilityRefusal: true, message: "'query' must be words that match pictures on Wikimedia Commons; none matched." });
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    await expect(run({ query: "qzxvwkjh", min_width: 4000 })).rejects.toThrow("none at least 4000 pixels wide matched");
  });

  it("[not-found] refuses, uncharged, when no picture found may be offered, and says why", async () => {
    const unusable = live.pages.filter((p) => p.title === "File:Air Asia Taylor Swift logojet.jpg");
    expect(unusable).toHaveLength(1);
    reply = () => json({ batchcomplete: true, query: { pages: unusable } });
    const err = await failure({ query: "swift" });
    expect(err.message).toContain("None of the 1 that were looked at can be offered: 1 have no licence on this tool's list, 0 need a credit");
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });

  it.each([
    ["the search is too busy, told with status 200", () => json(live.too_busy), /too-busy/],
    ["Commons is down", () => json({}, 503), /HTTP 503/],
    ["the reply has no result and no end marker", () => json({}), /unexpected shape/],
  ])("[upstream-failure] does not call it 'no pictures' when %s", async (_, answer, message) => {
    reply = answer;
    const error = await failure({ query: "cat" });
    expect(error.name).toBe("UpstreamUnavailableError");
    expect(error.message).toMatch(message);
  });

  it.each([
    [{}, "query"],
    [{ query: " -- " }, "query"],
    [{ query: "a".repeat(151) }, "query"],
    [{ query: "cat", limit: 31 }, "limit"],
    [{ query: "cat", min_width: "wide" }, "min_width"],
  ])("refuses %j before asking", async (input, field) => {
    const error = await failure(input);
    expect(error.details).toMatchObject({ field, fix: expect.stringMatching(new RegExp(`^Send '${field}' `)) });
    expect(calls).toHaveLength(0);
  });
});

describe("licences", () => {
  it.each([
    ["cc-by-2.0", "CC BY 2.0", "https://creativecommons.org/licenses/by/2.0", "https://creativecommons.org/licenses/by/2.0/"],
    ["cc-by-sa-3.0-ee", "CC BY-SA 3.0 ee", "https://creativecommons.org/licenses/by-sa/3.0/ee/deed.en", "https://creativecommons.org/licenses/by-sa/3.0/ee/"],
    ["cc0", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", "https://creativecommons.org/publicdomain/zero/1.0/"],
    ["pd", "Public domain", "", null],
  ])("accepts %s", (code, name, url, link) => expect(readLicence(code, name, url)?.url).toBe(link));

  it.each([
    ["non-commercial", "cc-by-nc-2.0", "CC BY-NC 2.0", "https://creativecommons.org/licenses/by-nc/2.0"],
    ["no changes allowed", "cc-by-nd-4.0", "CC BY-ND 4.0", "https://creativecommons.org/licenses/by-nd/4.0"],
    ["code and address disagree", "cc-by-4.0", "CC BY 4.0", "https://creativecommons.org/licenses/by-nc/4.0"],
    ["versions disagree", "cc-by-3.0", "CC BY 4.0", "https://creativecommons.org/licenses/by/3.0"],
    ["name and code disagree", "cc-by-sa-4.0", "CC BY 4.0", "https://creativecommons.org/licenses/by-sa/4.0"],
    ["address elsewhere", "cc-by-4.0", "CC BY 4.0", "https://creativecommons.org.example/licenses/by/4.0"],
    ["another licence", "", "GFDL 1.2", "http://www.gnu.org/licenses/old-licenses/fdl-1.2.html"],
    ["none at all", "", "", ""],
  ])("leaves out: %s", (_, code, name, url) => expect(readLicence(code, name, url)).toBeNull());
});

describe("credits", () => {
  const page = live.pages.find((p) => p.title.includes("Cape May"));
  const with_ = (fields: Record<string, string>) => {
    const info = structuredClone(page.imageinfo[0]);
    for (const [k, value] of Object.entries(fields)) info.extmetadata[k] = { value };
    return readPicture(page.title, info) as any;
  };

  it("reads a name out of markup, and no name out of none", () => {
    expect(readCredit('<bdi><a href="https://x.test"><span title="p">Eva Rinaldi &amp; Co</span></a></bdi>')).toBe("Eva Rinaldi & Co");
    for (const none of ["", "<span></span>", "Unknown author", "<i>anonymous</i>", "Ask me: jo@example.test", "x".repeat(201)]) expect(readCredit(none)).toBeNull();
  });

  // As Commons sends it: the name a second time, hidden.
  const unknownAuthor = 'Unknown author<span style="display: none;">Unknown author</span>';

  it("does not take an unknown author for a name", () => {
    for (const none of [
      unknownAuthor,
      `<div class="fn value">\n${unknownAuthor}</div>`,
      "Unknown photographer", "Unknown artist", "unknown maker", "Unidentified painter", "Anonymous (Netherlands)",
      '<ul><li>Unknown<span style="display: none;">Unknown </span></li>\n<li>Restored by <a href="//commons.wikimedia.org/wiki/User:Wcamp9" title="User:Wcamp9">Wcamp9</a></li></ul>',
    ]) expect(readCredit(none), none).toBeNull();
    expect(readCredit('<b>Ann Hall</b><span style="DISPLAY:none">Ann Hall</span> &amp; <i>Unknown Pleasures Ltd</i>')).toBe("Ann Hall & Unknown Pleasures Ltd");
    expect(with_({ Artist: unknownAuthor })).toEqual({ left_out: "credit" });
  });

  it.each([
    "Photographer unknown", "Author unknown", "Author: unknown", "(unknown)", "Not known", "Author not known", "Not provided", "See description", "Own work", "Unbekannt", "Unbekannter Fotograf", "Fotograf: unbekannt", "Auteur inconnu",
    "No machine-readable author provided. Foo~commonswiki assumed (based on copyright claims).",
    "<table><tr><td>Photographer</td><td>Unknown</td></tr></table>",
  ])("does not take %j for a name", (none) => {
    expect(readCredit(none)).toBeNull();
    expect(with_({ Artist: none })).toEqual({ left_out: "credit" });
  });

  it("keeps people on lines of their own apart", () => {
    for (const markup of [
      "Ann Hall<br>Bo Lind", "Ann Hall<br />\nBo Lind", "<p>Ann Hall</p><p>Bo Lind</p>", "<ul><li>Ann Hall</li><li>Bo Lind</li></ul>",
      "<table><tr><td>Ann Hall</td><td>Bo Lind</td></tr></table>", "<div>Ann\n Hall</div>Bo Lind", "Ann Hall,<br>Bo Lind",
    ]) expect(readCredit(markup), markup).toBe("Ann Hall, Bo Lind");
    expect(readCredit("Photo:<br>Ann <b>Ha</b>ll")).toBe("Photo: Ann Hall");
    // One of the two is named.
    expect(readCredit("Ann Hall<br>Unknown")).toBe("Ann Hall, Unknown");
    expect(readCredit("Own work by Ann Hall")).toBe("Own work by Ann Hall");
    expect(readCredit("Анна Иванова<br>佐藤")).toBe("Анна Иванова, 佐藤");
  });

  it("names the licence once when the wording the author asks for has it", () => {
    const line = (Attribution: string) => with_({ Attribution }).image.credit_text.replace(/, via .*/, "");
    expect(line("Ann Hall, CC BY-SA 4.0")).toBe("Ann Hall, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)");
    expect(line("Ann Hall / CC-BY-SA-4.0")).toBe("Ann Hall / CC-BY-SA-4.0 (https://creativecommons.org/licenses/by-sa/4.0/)");
    expect(line("Ann Hall, CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0")).toBe("Ann Hall, CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0");
    // Another licence than the one that holds: both are told.
    expect(line("Ann Hall, GFDL")).toBe("Ann Hall, GFDL, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)");
  });

  it("asks for the credit when Commons says a free picture needs one", () => {
    const free = { License: "pd", LicenseShortName: "Public domain", LicenseUrl: "", AttributionRequired: "true" };
    expect(with_({ ...free, Attribution: "Agency X" }).image).toMatchObject({ credit_required: true, conditions: expect.stringMatching(/^Commons says this picture needs the credit\./) });
    expect(with_({ ...free, Artist: unknownAuthor })).toEqual({ left_out: "credit" });
    expect(with_({ ...free, AttributionRequired: "false", Artist: unknownAuthor }).image).toMatchObject({ credit_required: false, author: null });
  });

  it("uses the wording the author asks for, and adds the title to a bare name", () => {
    expect(with_({ Attribution: "<i>The light</i> by A. Keeper" }).image.credit_text).toMatch(/^The light by A\. Keeper, CC BY-SA 4\.0/);
    expect(with_({ Attribution: "A. Keeper", Artist: "A. Keeper" }).image.credit_text).toMatch(/^"Cape May Lighthouse September 2020 002" by A\. Keeper, /);
  });

  it("leaves out what cannot be credited, is marked not free or is up for deletion", () => {
    expect(with_({ Artist: "Unknown author" })).toEqual({ left_out: "credit" });
    expect(with_({ Attribution: "Write to jo@example.test first" })).toEqual({ left_out: "credit" });
    expect(with_({ NonFree: "true" })).toEqual({ left_out: "licence" });
    expect(with_({ DeletionReason: "Copyright violation" })).toEqual({ left_out: "licence" });
  });

  it("passes on Commons' own warnings", async () => {
    const out = await run({ query: "x", limit: 30 });
    expect(out.images.find((i: any) => i.title.includes("CMA")).other_restrictions).toEqual(["personality"]);
  });
});

describe("manifest", () => {
  const manifest = yaml.load(readFileSync(new URL("../../../../manifests/free-image-search.yaml", import.meta.url), "utf8")) as Manifest & Record<string, any>;

  it("[success] passes the onboarding checks, and its example and a real answer fit the schema", async () => {
    expect(validateManifest(manifest, false)).toEqual([]);
    const { example, ...schema } = manifest.output_schema as any;
    const fits = new Ajv({ strict: false }).compile(schema);
    expect(fits(example), JSON.stringify(fits.errors)).toBe(true);
    // The tool page prints the known-answer input above the example: they have to belong together.
    expect(example.images).toHaveLength((manifest.test_fixtures as any).known_answer.input.limit);
    expect(example.returned).toBe(example.images.length);
    const output = await run({ query: "lighthouse" });
    expect(fits(output), JSON.stringify(fits.errors)).toBe(true);
    for (const fields of [schema.properties, example, manifest.output_field_reliability]) expect(Object.keys(fields).sort()).toEqual(Object.keys(output).sort());
    expect(Object.keys(schema.properties.images.items.properties)).toEqual(Object.keys(output.images[0]));
  });
});
