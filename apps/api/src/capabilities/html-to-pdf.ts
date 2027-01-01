import { registerCapability, type CapabilityInput } from "./index.js";
import { assertTargetAllowed } from "../lib/tos-blocklist.js";
import { getBrowserlessConfig } from "./lib/browserless-extract.js";
import { buildBrowserlessRequestUrl } from "../lib/browserless-launch.js";
import { validateUrl } from "../lib/url-validator.js";
import { assertRobotsAllowed } from "../lib/robots-txt.js";
import { STRALE_USER_AGENT } from "../lib/site-access.js";
import { assertPlainPreflightAllowed, assertRenderedTargetAllowed, netErrorMessage } from "./lib/web-provider.js";
import { browserlessFetch } from "../lib/metered-vendor-fetch.js";
import { MAX_RENDERED_PDF_BYTES, readBodyWithLimit, readErrorTextTruncated } from "../lib/resource-limits.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { toFetchUrl } from "../lib/target-input.js";

/** Matches every request URL except inline data:, blob: and about: ones. */
export const HTML_MODE_REJECT_PATTERN = "^(?!data:|blob:|about:).*";

registerCapability("html-to-pdf", async (input: CapabilityInput) => {
  const html = (input.html as string) ?? undefined;
  const url = (input.url as string) ?? undefined;

  if (!html && !url) throw new Error("'html' or 'url' is required.");

  const paperSize = ((input.paper_size as string) ?? "A4").toUpperCase();
  const landscape = input.landscape === true;
  const margins = (input.margins as Record<string, string>) ?? { top: "1cm", right: "1cm", bottom: "1cm", left: "1cm" };

  const { url: blessUrl, key } = getBrowserlessConfig();
  // buildBrowserlessRequestUrl appends ?launch= per-request, required by
  // Browserless v2 (LAUNCH_ARGS env var is deprecated). See lib/browserless-launch.ts.
  const endpoint = buildBrowserlessRequestUrl(blessUrl, "/pdf", key);

  const bodyObj: Record<string, unknown> = {
    // DEC-20261023-A: honest identification on the Browserless route, for a
    // URL and for any resource caller-supplied markup pulls in.
    userAgent: STRALE_USER_AGENT,
    options: {
      format: paperSize,
      landscape,
      printBackground: true,
      margin: margins,
    },
  };

  if (url) {
    const fullUrl = toFetchUrl(url);
    // F-0-006: Browserless fetches the URL from its own network; validateUrl
    // refuses private-IP / bad-scheme URLs before the forward.
    await validateUrl(fullUrl);
    // ToS gate before forwarding to Browserless /pdf (it fetches from its own
    // network — safeFetch cannot cover this path; legal audit 2026-08-12).
    assertTargetAllowed(fullUrl);
    // DEC-20261023-A: robots.txt before Browserless is asked for the page.
    await assertRobotsAllowed(fullUrl);
    // Chrome can get through a JavaScript challenge before the PDF is
    // printed; a plain look first stops at the block instead. A PDF cannot
    // be read for a challenge afterwards, so a site the plain look cannot
    // reach ends the call unbilled (promise-audit T1 follow-up 49).
    await assertPlainPreflightAllowed(fullUrl, { opaqueRender: true });
    bodyObj.url = fullUrl;
    bodyObj.gotoOptions = { waitUntil: "networkidle0", timeout: 25000 };
  } else {
    bodyObj.html = html;
    // Caller markup runs in Browserless's own network, where our SSRF guard
    // cannot see the requests it makes. Refuse every subresource that is not
    // inline (data:, blob:, about:), so markup cannot make the renderer call
    // internal, link-local or metadata addresses, and turn scripts off. The
    // manifest states the limitation (executor safety audit, 2026-12-21).
    bodyObj.rejectRequestPattern = [HTML_MODE_REJECT_PATTERN];
    bodyObj.setJavaScriptEnabled = false;
  }

  // unguarded-fetch-ok: our Browserless /pdf endpoint; caller URL gated by assertTargetAllowed above
  const response = await browserlessFetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bodyObj),
    signal: AbortSignal.timeout(40000),
  });

  if (!response.ok) {
    const err = await readErrorTextTruncated(response);
    // The caller's page did not open: the target's failure, as in screenshot-url.
    const host = url ? new URL(bodyObj.url as string).hostname : "";
    const notOpened = url ? netErrorMessage(err, ` (${host})`) : null;
    if (notOpened) throw new UpstreamUnavailableError(`website ${host}`, notOpened, { code: "navigation", retryable: false, targetFault: true });
    throw new Error(`Browserless PDF returned HTTP ${response.status}: ${err.slice(0, 200)}`);
  }
  // DEC-20261023-A: a PDF of a 403 page is not the page (URL mode only —
  // caller markup has no target status).
  if (url) await assertRenderedTargetAllowed(bodyObj.url as string, response);

  // #426: streamed with a cap. Browserless is our vendor, but the PDF's size
  // is caller-shaped (it renders the caller's page/markup), so an unbounded
  // read let one request buffer an arbitrarily large render. 32 MiB is far
  // above any real page PDF; the refusal names the input the caller controls.
  const buffer = await readBodyWithLimit(
    response,
    MAX_RENDERED_PDF_BYTES,
    url ? "url" : "html",
    "a page whose rendered PDF is",
  );
  const base64 = buffer.toString("base64");

  return {
    output: {
      base64_pdf: base64,
      content_type: "application/pdf",
      size_bytes: buffer.length,
      paper_size: paperSize,
      landscape,
    },
    provenance: { source: "browserless", fetched_at: new Date().toISOString() },
  };
});
