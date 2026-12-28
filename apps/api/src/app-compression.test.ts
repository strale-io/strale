/**
 * The large public catalogue documents are gzipped, and only those. Also pins
 * that agent-card revalidation survives the weak ETag compression hands out.
 */
import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";

// An empty catalogue: every query, however chained, answers no rows.
vi.mock("./db/index.js", () => {
  const rows = (): unknown =>
    new Proxy(function () {}, {
      get: (_t, key) =>
        key === "then" ? (resolve: (v: unknown[]) => void) => resolve([]) : rows(),
      apply: () => rows(),
    });
  return { getDb: () => rows() };
});

const { app } = await import("./app.js");

const COMPRESSED = [
  "/openapi.json",
  "/v1/capabilities",
  "/v1/solutions",
  "/.well-known/agent-card.json",
  "/.well-known/agent.json",
  "/x402/catalog",
  "/.well-known/x402",
];
const GZIP = { "Accept-Encoding": "gzip" };
const ORIGIN = { Origin: "https://strale.dev" };

const varyOf = (res: Response) =>
  (res.headers.get("Vary") ?? "").split(",").map((v) => v.trim()).filter(Boolean);

describe("compressed catalogue paths", () => {
  it.each(COMPRESSED)("%s is gzipped on request and plain otherwise", async (path) => {
    const plain = await app.request(path, { headers: ORIGIN });
    const zipped = await app.request(path, { headers: { ...ORIGIN, ...GZIP } });
    expect(plain.status).toBe(200);
    expect(plain.headers.get("Content-Encoding")).toBeNull();
    expect(zipped.headers.get("Content-Encoding")).toBe("gzip");
    const body = gunzipSync(Buffer.from(await zipped.arrayBuffer())).toString("utf8");
    expect(body).toBe(await plain.text());

    // Everything else is as it was, on both variants.
    expect(varyOf(zipped)).toEqual(varyOf(plain));
    expect(varyOf(zipped)).toContain("Accept-Encoding");
    for (const header of ["Cache-Control", "Access-Control-Allow-Origin", "Access-Control-Expose-Headers"]) {
      expect(zipped.headers.get(header)).toBe(plain.headers.get(header));
    }
  });

  it("keeps the earlier Vary values", async () => {
    const openapi = await app.request("/openapi.json", { headers: GZIP });
    expect(varyOf(openapi)).toEqual(["Accept", "Accept-Encoding"]);
    const list = await app.request("/v1/capabilities", { headers: { ...ORIGIN, ...GZIP } });
    expect(varyOf(list).sort()).toEqual(["Accept-Encoding", "Origin"]);
  });

  it("answers HEAD with the GET headers and no body", async () => {
    const res = await app.request("/openapi.json", { method: "HEAD", headers: GZIP });
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
    expect(await res.text()).toBe("");
  });

  it.each(["/v1/capabilities/no-such-tool", "/health", "/.well-known/x402.json", "/llms.txt"])(
    "leaves %s alone",
    async (path) => {
      const res = await app.request(path, { headers: GZIP });
      expect(res.headers.get("Content-Encoding")).toBeNull();
      expect(varyOf(res)).not.toContain("Accept-Encoding");
    },
  );
});

describe("agent card revalidation", () => {
  const path = "/.well-known/agent-card.json";

  it("answers 304 to the weak tag the gzipped card carries, and repeats it", async () => {
    const etag = (await app.request(path, { headers: GZIP })).headers.get("ETag")!;
    expect(etag).toMatch(/^W\/"/);
    const res = await app.request(path, { headers: { ...GZIP, "If-None-Match": etag } });
    expect(res.status).toBe(304);
    expect(res.headers.get("ETag")).toBe(etag);
    expect(res.headers.get("Content-Encoding")).toBeNull();
    expect(varyOf(res)).toContain("Accept-Encoding");
  });

  it("answers 304 to the strong tag, alone or in a list", async () => {
    const etag = (await app.request(path)).headers.get("ETag")!;
    expect(etag).toMatch(/^"/);
    for (const value of [etag, `"other", ${etag}`, `"other",W/${etag}`]) {
      const res = await app.request(path, { headers: { "If-None-Match": value } });
      expect(res.status).toBe(304);
    }
  });

  it("answers 200 to a tag that does not match", async () => {
    const res = await app.request(path, { headers: { "If-None-Match": 'W/"other", "older"' } });
    expect(res.status).toBe(200);
  });
});
