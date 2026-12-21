/** youtube-summarize: renderer or caption-track failures are unbilled upstream errors, not "no captions" (audit 2026-12-21). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ safe: vi.fn(), render: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (orig) => ({ ...(await orig<typeof import("../lib/safe-fetch.js")>()), safeFetch: h.safe }));
vi.mock("../lib/robots-txt.js", async (orig) => ({ ...(await orig<typeof import("../lib/robots-txt.js")>()), assertRobotsAllowed: vi.fn() }));
vi.mock("./lib/browserless-extract.js", async (orig) => ({ ...(await orig<typeof import("./lib/browserless-extract.js")>()), fetchRenderedHtml: h.render }));

import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./youtube-summarize.js";

const run = () => getDirectExecutor("youtube-summarize")!({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });

describe("youtube-summarize upstream failures", () => {
  beforeEach(() => { h.safe.mockReset(); h.render.mockReset(); process.env.ANTHROPIC_API_KEY = "k"; });
  afterEach(() => vi.unstubAllGlobals());

  it("throws an upstream error when the direct page has no captions and the renderer fails", async () => {
    h.safe.mockResolvedValue(new Response("<html>no</html>", { status: 200, headers: { "content-type": "text/html" } }));
    h.render.mockRejectedValue(new TypeError("fetch failed"));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toMatch(/captions/i);
  });

  it("throws an upstream error when the caption track answers 503", async () => {
    const html = `<html>"captions": {"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=x\\u0026lang=en"}]}}</html>`;
    h.safe.mockResolvedValue(new Response(html, { status: 200, headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});
