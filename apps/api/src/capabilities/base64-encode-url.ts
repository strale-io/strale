import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { validateUrl } from "../lib/url-validator.js";
import { MAX_DECODED_DOCUMENT_BYTES, readBodyWithLimit } from "../lib/resource-limits.js";
import { toFetchUrl } from "../lib/target-input.js";

registerCapability("base64-encode-url", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const fullUrl = toFetchUrl(url);
  await validateUrl(fullUrl);

  // The caller's own file: its failures are the target's (unbilled, not
  // counted against this tool), and a site that refuses automated access is
  // an honest refusal rather than a bare "HTTP 400".
  const site = `website ${new URL(fullUrl).hostname}`;
  let response: Response;
  try {
    response = await safeFetch(fullUrl, {
      headers: { "User-Agent": "Strale/1.0 (encoder; admin@strale.io)" },
      // safeFetch follows up to 3 hops with per-hop re-validation
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }

  if (!response.ok) {
    await discardBody(response, "base64-encode-url: non-2xx");
    assertNotBlockStatus(fullUrl, response.status);
    throw targetUnavailable(site, response.status);
  }

  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  // #426: streamed with a cap, not arrayBuffer() — this capability fetches
  // ANY caller URL, so an unbounded read let one call buffer an arbitrarily
  // large remote file. 8 MiB is the platform's document-class input cap.
  // The site can still stall or drop the connection halfway through the file.
  const buffer = await readBodyWithLimit(response, MAX_DECODED_DOCUMENT_BYTES, "url", "a fetched file of").catch((err: unknown) => {
    throw isCapabilityRefusal(err) ? err : targetUnavailable(site, err);
  });
  const base64 = buffer.toString("base64");

  return {
    output: {
      base64,
      content_type: contentType,
      size_bytes: buffer.length,
      url: fullUrl,
      data_uri: `data:${contentType};base64,${base64}`,
    },
    provenance: { source: "http-get", fetched_at: new Date().toISOString() },
  };
});
