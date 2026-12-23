/**
 * The one place web3-assurance may reach DefiLlama.
 *
 * Terms gate (2026-12-23): DefiLlama's terms (https://defillama.com/terms)
 * license its service, public API included, for personal, non-commercial
 * purposes, and no permission is on record. The source's terms do not cover
 * this use (DEC-20261023-A never lane), so every call refuses before a request.
 * A constant, not an environment switch: only a recorded permission or a new
 * source changes it, and both are code changes with a vendor-terms record.
 */
const BASES = {
  protocols: "https://api.llama.fi/protocols",
  protocol: "https://api.llama.fi/protocol",
  hacks: "https://api.llama.fi/hacks",
  bridges: "https://bridges.llama.fi/bridges",
} as const;
const TIMEOUT_MS = 8000;

export function defillamaUsePermitted(): boolean {
  return false;
}

export async function defillamaFetch(endpoint: keyof typeof BASES, slug?: string): Promise<Response> {
  if (!defillamaUsePermitted()) {
    throw new Error("Protocol data is unavailable: the source's terms do not cover this use.");
  }
  const url = slug === undefined ? BASES[endpoint] : `${BASES[endpoint]}/${encodeURIComponent(slug)}`;
  return fetch(url, {
    headers: { "User-Agent": "Strale/1.0" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}
