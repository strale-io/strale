/** html-to-pdf html mode must not let caller markup load external resources (audit 2026-12-21). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../lib/metered-vendor-fetch.js", async (orig) => ({ ...(await orig<typeof import("../lib/metered-vendor-fetch.js")>()), browserlessFetch: h.fetch }));
vi.mock("./lib/browserless-extract.js", async (orig) => ({ ...(await orig<typeof import("./lib/browserless-extract.js")>()), getBrowserlessConfig: () => ({ url: "https://bl.example", key: "k" }) }));

import { getDirectExecutor } from "./index.js";
import { HTML_MODE_REJECT_PATTERN } from "./html-to-pdf.js";

describe("html-to-pdf html mode", () => {
  beforeEach(() => {
    h.fetch.mockReset();
    h.fetch.mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }));
  });

  it("asks the renderer to reject every non-inline request and disable scripts", async () => {
    await getDirectExecutor("html-to-pdf")!({ html: '<img src="http://169.254.169.254/x">' });
    const body = JSON.parse(String(h.fetch.mock.calls[0][1].body));
    expect(body.rejectRequestPattern).toEqual([HTML_MODE_REJECT_PATTERN]);
    expect(body.setJavaScriptEnabled).toBe(false);
    const re = new RegExp(HTML_MODE_REJECT_PATTERN);
    expect(re.test("http://169.254.169.254/x")).toBe(true);
    expect(re.test("https://example.com/a.css")).toBe(true);
    expect(re.test("data:image/png;base64,AAAA")).toBe(false);
  });
});
