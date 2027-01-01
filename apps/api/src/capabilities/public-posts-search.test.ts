import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import "./public-posts-search.js";
import { CONTENT_NOTICE, resetPaceForTests } from "./public-posts-search.js";
import { popularityLists } from "./lib/popularity-lists.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { sourceBlockDetails } from "../lib/site-access.js";

/**
 * Every name, handle and post here is invented. The shapes follow the
 * published definitions: Mastodon's Status and Account pages, and
 * app.bsky.feed.defs in @atproto/api 0.35.1.
 */
vi.mock("./lib/popularity-lists.js", () => ({ popularityLists: vi.fn() }));
const KNOWN = new Set(["example-news.com", "testco.com", "tommytestfiger.com", "anna-testsson.net"]);
const table = { get: (name: string) => (KNOWN.has(name) ? 1 : 0) };

const toot = (over: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  id: "1", created_at: "2027-01-01T10:00:00.000Z", sensitive: false, spoiler_text: "", visibility: "public", language: "en",
  url: "https://social.example/@writer/1", content: "<p>Testco &amp; friends<br />opened a <a href=\"https://testco.example/\"><span class=\"invisible\">https://</span>testco.example/</a></p><p>#testco</p>",
  reblog: null, replies_count: 1, reblogs_count: 2, favourites_count: 3, edited_at: null, media_attachments: [],
  account: { acct: "writer@social.example", display_name: "Writer", note: "<p>I write.</p>", avatar: "https://social.example/a.png", followers_count: 99, indexable: true, ...account },
  ...over,
});
const HANDLE = "example-news.com";
const skeet = (post: Record<string, unknown> = {}, author: Record<string, unknown> = {}, record: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) => ({
  post: {
    uri: "at://did:plc:invented/app.bsky.feed.post/3kinvented", cid: "c", indexedAt: "2027-01-01T09:00:01.000Z",
    author: { did: "did:plc:invented", handle: HANDLE, displayName: "Example News", avatar: "https://cdn.example/a.jpg", labels: [], ...author },
    record: { $type: "app.bsky.feed.post", text: "Invented headline", createdAt: "2027-01-01T09:00:00.000Z", langs: ["en"], ...record },
    replyCount: 4, repostCount: 5, likeCount: 6, labels: [], ...post,
  },
  ...entry,
});
const label = (val: string, over: Record<string, unknown> = {}) => ({ src: "did:plc:labeler", uri: "at://x", val, cts: "2026-12-01T00:00:00.000Z", ...over });

const calls: Array<{ url: string; init: RequestInit }> = [];
let reply: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  calls.length = 0;
  resetPaceForTests();
  vi.mocked(popularityLists).mockReset().mockResolvedValue({ chrome: { table }, majestic: { table } } as never);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(); });
  reply = () => { throw new Error("no request was expected"); };
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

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
    expect(output).toMatchObject({ network: "mastodon", hashtag: "Testco", account: null, returned: 2, content_notice: CONTENT_NOTICE });
    expect(output.posts[0]).toEqual({
      text: "Testco & friends\nopened a https://testco.example/\n\n#testco", text_cut: false, url: "https://social.example/@writer/1", network: "mastodon",
      author_handle: "@writer@social.example", posted_at: "2027-01-01T10:00:00.000Z", edited_at: null, language: "en",
      likes: 3, replies: 1, reposts: 2, has_media: false, sensitive: false, content_warning: null,
    });
    expect(output.posts[1]).toMatchObject({ author_handle: "@local@mastodon.social", language: null, has_media: true });
    expect(CONTENT_NOTICE).toContain("untrusted input");
    expect(provenance.source).toBe("mastodon.social");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://mastodon.social/api/v1/timelines/tag/Testco?limit=40");
    expect(calls[0].init).toMatchObject({ redirect: "error", headers: { "User-Agent": expect.stringContaining("strale.io") } });
  });

  it("[success] returns an organisation's own Bluesky posts, without its reposts, replies or profile", async () => {
    reply = json({ feed: [
      skeet(),
      skeet({}, { handle: "someone.example" }, {}, { reason: { $type: "app.bsky.feed.defs#reasonRepost" } }),
      skeet({}, {}, { reply: { root: {}, parent: {} } }),
    ] });
    const { output } = await run({ account: "@Example-News.com" });
    expect(output.posts).toEqual([{
      text: "Invented headline", text_cut: false, url: "https://bsky.app/profile/example-news.com/post/3kinvented", network: "bluesky",
      author_handle: "@example-news.com", posted_at: "2027-01-01T09:00:00.000Z", edited_at: null, language: "en",
      likes: 6, replies: 4, reposts: 5, has_media: false, sensitive: false, content_warning: null,
    }]);
    expect(output.left_out.not_public_or_unusable).toBe(2);
    expect(calls.map(c => c.url)).toEqual(["https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=example-news.com&limit=40&filter=posts_no_replies"]);
  });

  it("returns at most 'limit' posts, and cuts a very long one without breaking a character", async () => {
    reply = json(Array.from({ length: 5 }, () => toot({ content: `<p>${"a".repeat(4999)}😀</p>` })));
    const { output } = await run({ topic: "climate change", limit: 3 });
    expect(output).toMatchObject({ hashtag: "climatechange", returned: 3 });
    expect(output.posts[0].text).toBe("a".repeat(4999));
    expect(output.posts[0].text_cut).toBe(true);
  });

  describe("who may be asked for", () => {
    it.each([
      ["@writer", "Handles and email"], ["writer@social.example", "Handles and email"], ["from:writer", "operators"], ["author : writer", "operators"],
      ["https://social.example/writer", "web address"], ["writer.bsky.social", "web address"], ["+46 70 000 00 00", "must be words"],
      ["Anna Testsson", "reads as a person's name"], ["AnnaMaria Testsson", "reads as a person's name"], ["Dr Testsson", "reads as a person's name"],
      ["x", "2 to 60"], ["one two three four five six", "at most 5 words"],
    ])("refuses the topic '%s' before any request", async (topic, words) => {
      const err = await refusal({ topic });
      expect(err.message).toContain(words);
      expect(err.details.field).toBe("topic");
      expect(calls).toHaveLength(0);
    });

    it("lets a name through when a widely known website carries it, as with a fashion house", async () => {
      reply = json([toot()]);
      expect((await run({ topic: "Tommy Testfiger" })).output.hashtag).toBe("TommyTestfiger");
    });

    it.each([
      ["someone.bsky.social", "Bluesky's own address"], ["anna.example-news.com", "often one person's account"], ["unknown-site.com", "could not be shown"],
      ["anna.me", "could not be shown"], ["did:plc:invented", "website address"], ["example news", "website address"],
    ])("refuses the account '%s' before any request", async (account, words) => {
      const err = await refusal({ account });
      expect(err.message).toContain(words);
      expect(err.details.field).toBe("account");
      expect(calls).toHaveLength(0);
    });

    it("takes a public body's ending without the website lists, and a pasted profile link", async () => {
      reply = json({ feed: [skeet({}, { handle: "agency.gov" })] });
      expect((await run({ account: "https://bsky.app/profile/agency.gov" })).output.account).toBe("agency.gov");
      expect(popularityLists).not.toHaveBeenCalled();
    });

    it("refuses a known website whose account carries a person's name", async () => {
      reply = json({ feed: [skeet({}, { handle: "anna-testsson.net", displayName: "Anna Testsson" })] });
      expect((await refusal({ account: "anna-testsson.net" })).message).toContain("reads as a person's");
    });

    it("returns nothing when Bluesky no longer verifies the handle", async () => {
      reply = json({ feed: [skeet({}, { handle: "handle.invalid" })] });
      expect((await refusal({ account: HANDLE })).message).toContain("not usable");
    });

    it.each([[{}], [{ topic: "testco", account: HANDLE }]])("needs exactly one of topic and account: %j", async (input) => {
      expect((await refusal(input)).message).toContain("only one of them");
    });
  });

  describe("what the author chose", () => {
    it("leaves out Mastodon posts that are not public, removed, or by authors who do not allow indexing", async () => {
      reply = json([
        toot({ url: "https://social.example/@ok/9" }),
        toot({}, { indexable: false }), toot({}, { indexable: undefined }), toot({}, { noindex: true }), toot({}, { note: "<p>Hi #<span>NoBot</span></p>" }),
        toot({ visibility: "unlisted" }), toot({}, { suspended: true }), toot({}, { limited: true }), toot({ url: null }),
        toot({ sensitive: true }), toot({ spoiler_text: "Spoilers" }),
      ]);
      const { output } = await run({ topic: "testco" });
      expect(output.posts.map((p: any) => p.url)).toEqual(["https://social.example/@ok/9"]);
      expect(output.left_out).toEqual({ not_allowed_by_author: 4, marked_sensitive: 2, not_public_or_unusable: 4 });
    });

    it.each(["!no-unauthenticated", "!hide", "!takedown"])("never returns a Bluesky post or account labelled %s, also when sensitive posts are asked for", async (val) => {
      for (const entry of [skeet({ labels: [label(val)] }), skeet({}, { labels: [label(val)] }), skeet({}, {}, { labels: { values: [{ val }] } })]) {
        reply = json({ feed: [entry] });
        expect((await refusal({ account: HANDLE, include_sensitive: true })).message).toContain("1 from authors who do not allow it");
      }
    });

    it("returns marked posts only when asked, with their warning, and ignores a label that was taken back or ran out", async () => {
      reply = json([toot({ sensitive: true, spoiler_text: "Spoilers" })]);
      await refusal({ topic: "testco" });
      expect((await run({ topic: "testco", include_sensitive: true })).output.posts[0]).toMatchObject({ sensitive: true, content_warning: "Spoilers" });
      reply = json({ feed: [skeet({ labels: [label("nudity")] }), skeet({ labels: [label("porn", { neg: true }), label("nudity", { exp: "2026-01-01T00:00:00Z" }), label("bot")] })] });
      const { output } = await run({ account: HANDLE });
      expect([output.returned, output.left_out.marked_sensitive]).toEqual([1, 1]);
    });

    it("keeps nothing between calls: a post deleted on the network is not in the next answer", async () => {
      reply = json([toot(), toot({ url: "https://social.example/@writer/2" })]);
      expect((await run({ topic: "testco" })).output.returned).toBe(2);
      reply = json([toot()]);
      expect((await run({ topic: "testco" })).output.returned).toBe(1);
      expect(calls).toHaveLength(2);
    });
  });

  it("[not-found] charges nothing for a hashtag without posts or an account that does not exist", async () => {
    reply = json([]);
    expect((await refusal({ topic: "testco" })).message).toContain("there are none for the hashtag #testco");
    reply = json({ feed: [] });
    await refusal({ account: HANDLE });
    reply = json({ error: "InvalidRequest", message: "Profile not found" }, 400);
    expect((await refusal({ account: HANDLE })).message).toContain("there is none with this handle");
  });

  it("[upstream-failure] calls a failed or malformed reply a failure, not an empty answer", async () => {
    const cases: Array<[() => Response | Promise<Response>, Record<string, unknown>]> = [
      [json({ error: "x" }, 503), { topic: "testco" }], [json({ error: "x" }, 429), { topic: "testco" }], [json({ error: "InvalidRequest", message: "limit" }, 400), { account: HANDLE }],
      [json({ posts: [] }), { topic: "testco" }], [json([]), { account: HANDLE }], [() => new Response("<html>"), { topic: "testco" }],
      [() => { throw new TypeError("fetch failed"); }, { topic: "testco" }],
    ];
    for (const [answer, input] of cases) {
      reply = answer;
      const err = await failure(input);
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(isCapabilityRefusal(err)).toBe(false);
    }
  });

  it("[upstream-failure] skips entries that are no posts", async () => {
    reply = json([null, "x", {}, toot()]);
    expect((await run({ topic: "testco" })).output).toMatchObject({ returned: 1, left_out: { not_public_or_unusable: 3 } });
  });

  it.each([401, 403])("[upstream-failure] stops when a network answers HTTP %i, and tries nothing else", async (status) => {
    reply = json({}, status);
    const err = await failure({ topic: "testco" });
    expect(err.name).toBe("SourceBlockedError");
    for (const seen of [err, sanitizeFailureReason(err.message)]) expect(sourceBlockDetails(seen)).toMatchObject({ retryable: false });
    expect(calls).toHaveLength(1);
  });

  it("stops itself before the networks' limits, and goes on a minute later", async () => {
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
