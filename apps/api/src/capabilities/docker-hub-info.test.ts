import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./docker-hub-info.js";

const exec = getDirectExecutor("docker-hub-info")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("docker-hub-info", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only image input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'image' .* is required/);
    await expect(exec({ image: "  " })).rejects.toThrow(/'image' .* is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes official images under library/ and maps repository metadata and tags", async () => {
    fetchMock
      .mockResolvedValueOnce(
        ok({
          name: "nginx",
          namespace: "library",
          description: "Official build of Nginx.",
          star_count: 20000,
          pull_count: 1000000000,
          is_automated: false,
          is_private: false,
          last_updated: "2026-12-19T10:00:00Z",
        }),
      )
      .mockResolvedValueOnce(
        ok({
          results: [
            {
              name: "1.27-alpine",
              last_updated: "2026-12-19T10:00:00Z",
              full_size: 12345678,
              digest: "sha256:abcdef1234567890abcdef",
              images: [{ os: "linux", architecture: "amd64" }],
            },
          ],
        }),
      );

    const { output, provenance } = await exec({ image: "nginx" });

    expect(String(fetchMock.mock.calls[0][0])).toBe("https://hub.docker.com/v2/repositories/library/nginx/");
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      "https://hub.docker.com/v2/repositories/library/nginx/tags/?page_size=10&ordering=last_updated",
    );
    expect(output.full_name).toBe("library/nginx");
    expect(output.is_official).toBe(true);
    expect(output.hub_url).toBe("https://hub.docker.com/_/nginx");
    expect(output.recent_tags).toEqual([
      {
        name: "1.27-alpine",
        last_updated: "2026-12-19T10:00:00Z",
        full_size_bytes: 12345678,
        digest: "sha256:abcdef123456",
        os_arch: ["linux/amd64"],
      },
    ]);
    expect(provenance.source).toBe("hub.docker.com");
  });

  it("handles namespaced repositories and tolerates non-critical tags fetch failure", async () => {
    fetchMock
      .mockResolvedValueOnce(
        ok({
          name: "redis",
          namespace: "bitnami",
          description: "Bitnami Redis",
          star_count: 500,
          pull_count: 5000000,
          is_automated: false,
          is_private: false,
          last_updated: "2026-12-01T00:00:00Z",
        }),
      )
      .mockRejectedValueOnce(new Error("tags timeout"));

    const { output } = await exec({ repository: "bitnami/redis" });

    expect(output.full_name).toBe("bitnami/redis");
    expect(output.is_official).toBe(false);
    expect(output.hub_url).toBe("https://hub.docker.com/r/bitnami/redis");
    expect(output.recent_tags).toEqual([]);
  });

  it("throws clear errors on 404 and upstream 5xx responses", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
    await expect(exec({ image: "doesnotexist/nope" })).rejects.toThrow(
      /Docker Hub image "doesnotexist\/nope" not found/,
    );

    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    await expect(exec({ image: "nginx" })).rejects.toThrow(/Docker Hub returned HTTP 502/);
  });
});
