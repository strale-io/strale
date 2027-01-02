import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import "./public-posts-search.js";
import { objectionEntry } from "./lib/author-objections.js";
import { CONTENT_NOTICE, resetPaceForTests } from "./public-posts-search.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { sourceBlockDetails } from "../lib/site-access.js";

/**
 * Every name, handle and post here is invented. The shapes follow the
 * published definitions: Mastodon's Status and Account pages.
 */
// The name lookup before each request, so that no test reaches a network.
vi.mock("../lib/url-validator.js", async (real) => ({ ...await real<typeof import("../lib/url-validator.js")>(), validateUrl: async () => {} }));
const toot = (over: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  id: "1", created_at: "2027-01-01T10:00:00.000Z", sensitive: false, spoiler_text: "", visibility: "public", language: "en",
  url: "https://mastodon.social/@writer/1", content: "<p>Testco &amp; friends<br />opened a <a href=\"https://testco.example/\"><span class=\"invisible\">https://</span>testco.example/</a></p><p>#testco</p>",
  reblog: null, replies_count: 1, reblogs_count: 2, favourites_count: 3, edited_at: null, media_attachments: [],
  account: { acct: "writer", display_name: "Writer", note: "<p>I write.</p>", avatar: "https://mastodon.social/a.png", followers_count: 99, indexable: true, ...account },
  ...over,
});
const calls: Array<{ url: string; init: RequestInit }> = [];
let reply: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  calls.length = 0;
  resetPaceForTests();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(); });
  reply = () => { throw new Error("no request was expected"); };
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

const run = async (input: Record<string, unknown>) => (await getExecutor("public-posts-search")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
const failure = async (input: Record<string, unknown>) => {
  const err = await run(input).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  // The caller gets the cleaned text, which has "[service]" where an address was.
  expect(sanitizeFailureReason((err as Error).message)).not.toContain("[");
  return err as Error & Record<string, any>;
};
const refusal = async (input: Record<string, unknown>) => {
  const err = await failure(input);
  expect(isCapabilityRefusal(err)).toBe(true);
  // Recognised from its words too, where only the text survives.
  expect(isCapabilityRefusal(err.message)).toBe(true);
  return err;
};

describe("public-posts-search", () => {
  it("[success] returns posts with a hashtag as plain text, with a link and credit and nothing else about the author", async () => {
    reply = json([toot(), toot({ url: "https://mastodon.social/@local/2", language: null, media_attachments: [{}] }, { acct: "local" })]);
    const { output, provenance } = await run({ topic: "#Testco" });
    expect(output).toMatchObject({ network: "mastodon", topic: "#Testco", hashtag: "Testco", returned: 2, content_notice: CONTENT_NOTICE });
    expect(output.posts[0]).toEqual({
      text: "Testco & friends\nopened a https://testco.example/\n\n#testco", text_cut: false, url: "https://mastodon.social/@writer/1", network: "mastodon",
      author_handle: "@writer@mastodon.social", posted_at: "2027-01-01T10:00:00.000Z", edited_at: null, language: "en",
      likes: 3, replies: 1, reposts: 2, has_media: false,
    });
    expect(output.posts[1]).toMatchObject({ author_handle: "@local@mastodon.social", language: null, has_media: true });
    expect(output).not.toHaveProperty("account");
    expect(CONTENT_NOTICE).toContain("untrusted input");
    expect(provenance.source).toBe("mastodon.social");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://mastodon.social/api/v1/timelines/tag/Testco?local=true&limit=40");
    expect(calls[0].init).toMatchObject({ redirect: "manual", headers: { "User-Agent": expect.stringContaining("strale.io") } });
  });

  it("returns at most 'limit' posts, and cuts a very long one without breaking a character", async () => {
    reply = json(Array.from({ length: 5 }, () => toot({ content: `<p>${"a".repeat(4999)}😀</p>` })));
    const { output } = await run({ topic: "climate change", limit: 3 });
    expect(output).toMatchObject({ hashtag: "climatechange", returned: 3 });
    expect(output.posts[0].text).toBe("a".repeat(4999));
    expect(output.posts[0].text_cut).toBe(true);
  });

  it.each([500, 21, 0, 2.5, "many"])("refuses limit %s before any request instead of returning another number of posts", async (limit) => {
    const err = await refusal({ topic: "testco", limit });
    expect(err.message).toBe("'limit' must be a whole number from 1 to 20.");
    expect(calls).toHaveLength(0);
  });

  describe("what may be asked for", () => {
    it.each([
      ["@writer", "Handles and email"], ["writer@mastodon.social", "Handles and email"], ["from:writer", "operators"], ["author : writer", "operators"],
      ["https://mastodon.social/writer", "web address"], ["writer.bsky.social", "web address"], ["+46 70 000 00 00", "must be words"],
      ["Anna Testsson", "a person's name"], ["AnnaMaria Testsson", "a person's name"], ["Dr Testsson", "a person's name"],
      ["Testsson Anna", "a person's name"], ["ANNATESTSSON", "a person's name"], ["#annatestsson", "a person's name"], ["the Anna Testsson", "a person's name"],
      ["news about Anna Testsson", "a person's name"], ["Anna Testsson news", "a person's name"], ["Testco Anna", "a person's name"],
      ["x", "2 to 60"], ["one two three four five six", "at most 5 words"],
    ])("refuses the topic '%s' before any request", async (topic, words) => {
      const err = await refusal({ topic });
      expect(err.message).toContain(words);
      expect(err.details.field).toBe("topic");
      expect(calls).toHaveLength(0);
    });

    it.each([["San Francisco", "SanFrancisco"], ["São Paulo", "SãoPaulo"], ["Hurricane Ian", "HurricaneIan"], ["HBO Max", "HBOMax"], ["Carlsberg", "Carlsberg"]])("reads the topic '%s' as #%s", async (topic, tag) => {
      reply = json([toot()]);
      expect((await run({ topic })).output.hashtag).toBe(tag);
      expect(calls.map(c => c.url)).toEqual([`https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?local=true&limit=40`]);
    });

    it.each([[{}], [{ topic: " " }], [{ topic: 7 }], [{ account: "example-news.com" }]])("needs a topic: %j", async (input) => {
      const err = await refusal(input);
      expect(err.message).toBe("'topic' must be sent.");
      expect(calls).toHaveLength(0);
    });
  });

  describe("what the author chose", () => {
    it("leaves out Mastodon posts that are not public, removed, or by authors who do not allow indexing", async () => {
      reply = json([
        toot({ url: "https://mastodon.social/@ok/9" }),
        toot({}, { indexable: false }), toot({}, { indexable: undefined }), toot({}, { noindex: true }), toot({}, { note: "<p>Hi #<span>NoBot</span></p>" }),
        toot({ visibility: "unlisted" }), toot({}, { suspended: true }), toot({}, { limited: true }), toot({ url: null }),
        toot({ sensitive: true }), toot({ spoiler_text: "Spoilers" }),
      ]);
      const { output } = await run({ topic: "testco" });
      expect(output.posts.map((p: any) => p.url)).toEqual(["https://mastodon.social/@ok/9"]);
      expect(output.left_out).toEqual({ not_allowed_by_author: 4, marked_sensitive: 2, not_public_or_unusable: 4 });
    });

    it("leaves out posts written on another server, also when the network sends them all the same", async () => {
      reply = json([
        toot(),
        toot({ url: "https://social.example/@other/1" }, { acct: "other@social.example" }),
        toot({ url: "https://mastodon.social/@other@social.example/1" }, { acct: "other@social.example" }),
        toot({ url: "https://social.example/@other/2" }, { acct: "other" }),
        toot({ url: "https://mastodon.social.example/@other/3" }, { acct: "other" }),
        toot({ url: "http://mastodon.social/@other/4" }, { acct: "other" }),
      ]);
      const { output } = await run({ topic: "testco" });
      expect(output.posts.map((p: any) => p.author_handle)).toEqual(["@writer@mastodon.social"]);
      expect(output.left_out.not_public_or_unusable).toBe(5);
    });

    describe("an author who objected", () => {
      const KEY = "k".repeat(32);
      const objected = (...addresses: string[]) => {
        vi.stubEnv("PUBLIC_POSTS_OBJECTION_KEY", KEY);
        vi.stubEnv("PUBLIC_POSTS_OBJECTIONS", addresses.map(address => objectionEntry(address, KEY)).join(","));
      };
      it("is left out, whatever case the address is written in, and others are not", async () => {
        reply = json([toot(), toot({}, { acct: "Objector" }), toot({}, { acct: "second" }), toot({}, { acct: "objector2" })]);
        objected("@objector@mastodon.social", "Second@Mastodon.Social");
        const { output } = await run({ topic: "testco" });
        expect(output.posts.map((p: any) => p.author_handle)).toEqual(["@writer@mastodon.social", "@objector2@mastodon.social"]);
        expect(output.left_out.not_allowed_by_author).toBe(2);
      });

      it.each([
        ["no key", undefined, () => objectionEntry("@objector@mastodon.social", KEY)],
        ["a short key", "short", () => objectionEntry("@objector@mastodon.social", KEY)],
        ["an entry made with another key", KEY, () => objectionEntry("@objector@mastodon.social", "z".repeat(32))],
        ["an address in place of an entry", KEY, () => "@objector@mastodon.social"],
        ["an entry cut short", KEY, () => objectionEntry("@objector@mastodon.social", KEY).slice(0, -1)],
        ["a comma too many", KEY, () => `${objectionEntry("@objector@mastodon.social", KEY)},`],
      ])("stops the tool before any request when the list cannot be read: %s", async (_, key, value) => {
        vi.stubEnv("PUBLIC_POSTS_OBJECTION_KEY", key);
        vi.stubEnv("PUBLIC_POSTS_OBJECTIONS", value());
        const err = await failure({ topic: "testco" });
        expect(err).toMatchObject({ name: "UpstreamUnavailableError", code: "objections_unreadable", retryable: false });
        expect(isCapabilityRefusal(err)).toBe(false);
        expect(calls).toHaveLength(0);
      });

      it("reads as usual with an empty list, with or without a key", async () => {
        reply = json([toot()]);
        vi.stubEnv("PUBLIC_POSTS_OBJECTIONS", " ");
        for (const key of [undefined, KEY]) {
          vi.stubEnv("PUBLIC_POSTS_OBJECTION_KEY", key);
          expect((await run({ topic: "testco" })).output.returned).toBe(1);
        }
      });

      it("has an entry that does not hold the address, and refuses anything but one full address on the server", () => {
        expect(objectionEntry("@objector@mastodon.social", KEY)).toMatch(/^[0-9a-f]{12}\.[0-9a-f]{64}$/);
        for (const wrong of ["objector", "@objector@social.example", "@a@mastodon.social, @b@mastodon.social", ""]) expect(() => objectionEntry(wrong, KEY)).toThrow("one full address");
        expect(() => objectionEntry("@objector@mastodon.social", "short")).toThrow("PUBLIC_POSTS_OBJECTION_KEY");
      });
    });

    it("never returns a marked post, also when the caller asks for it", async () => {
      reply = json([toot({ sensitive: true, spoiler_text: "Spoilers" })]);
      expect((await refusal({ topic: "testco", include_sensitive: true })).message).toContain("1 marked as sensitive");
    });

    it("keeps nothing between calls: a post the network no longer shows is not in the next answer", async () => {
      reply = json([toot(), toot({ url: "https://mastodon.social/@writer/2" })]);
      expect((await run({ topic: "testco" })).output.returned).toBe(2);
      reply = json([toot()]);
      expect((await run({ topic: "testco" })).output.returned).toBe(1);
      expect(calls).toHaveLength(2);
    });
  });

  it("[not-found] charges nothing for a hashtag without posts", async () => {
    reply = json([]);
    expect((await refusal({ topic: "testco" })).message).toContain("there are none for the hashtag #testco");
  });

  it("[upstream-failure] calls a failed or malformed reply a failure, not an empty answer", async () => {
    const cases: Array<() => Response | Promise<Response>> = [
      json({ error: "x" }, 503), json({ posts: [] }), () => new Response("<html>"), () => { throw new TypeError("fetch failed"); },
    ];
    for (const answer of cases) {
      reply = answer;
      const err = await failure({ topic: "testco" });
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(isCapabilityRefusal(err)).toBe(false);
    }
  });

  it("[upstream-failure] skips entries that are no posts", async () => {
    reply = json([null, "x", {}, toot()]);
    expect((await run({ topic: "testco" })).output).toMatchObject({ returned: 1, left_out: { not_public_or_unusable: 3 } });
  });

  it.each([401, 403])("[upstream-failure] stops when Mastodon answers HTTP %i, and tries nothing else", async (status) => {
    reply = json({}, status);
    const err = await failure({ topic: "testco" });
    expect(err.name).toBe("SourceBlockedError");
    for (const seen of [err, sanitizeFailureReason(err.message)]) expect(sourceBlockDetails(seen)).toMatchObject({ retryable: false });
    expect(calls).toHaveLength(1);
  });

  it("[upstream-failure] does not follow a redirect", async () => {
    reply = () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
    expect((await failure({ topic: "testco" })).name).toBe("UpstreamUnavailableError");
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["in seconds", () => "120", 120], ["as a date", () => new Date(Date.now() + 90_000).toUTCString(), 90],
    ["left out", () => null, 300], ["unreadable", () => "soon", 300], ["zero", () => "0", 300], ["in the past", () => new Date(Date.now() - 60_000).toUTCString(), 300],
    ["beyond a day", () => "99999999999", 86_400],
  ])("sends nothing after HTTP 429 until the wait is over: Retry-After %s", async (_, header, seconds) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T12:00:00.000Z"));
    const start = Date.now();
    const value = header();
    reply = () => new Response("{}", { status: 429, headers: value === null ? {} : { "retry-after": value } });
    // Not retried by the rail, which would ask again a second later.
    expect(await failure({ topic: "testco" })).toMatchObject({ code: "asked_to_wait", retryable: false, ownBudget: false });
    reply = json([toot()]);
    vi.setSystemTime(start + (seconds - 1) * 1000);
    const waiting = await failure({ topic: "another" });
    expect(waiting).toMatchObject({ code: "asked_to_wait", retryable: false, ownBudget: true });
    expect(waiting.message).toContain("Try again in 1 second.");
    expect(isCapabilityRefusal(waiting)).toBe(false);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(start + seconds * 1000);
    expect((await run({ topic: "testco" })).output.returned).toBe(1);
  });

  it("stops itself before the network's limit, and goes on a minute later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    reply = json([toot()]);
    for (let i = 0; i < 20; i++) await run({ topic: "testco" });
    const err = await failure({ topic: "testco" });
    expect(err).toMatchObject({ ownBudget: true });
    expect(calls).toHaveLength(20);
    vi.setSystemTime(Date.now() + 61_000);
    await run({ topic: "testco" });
  });
});
