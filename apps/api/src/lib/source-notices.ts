/**
 * The source notices a bundle owes for its steps.
 *
 * A single call returns its tool's `provenance`, and with it the notice the
 * source's licence asks for ("Källa: Bolagsverket", CC BY 4.0). A bundle keeps
 * only each step's output, so those notices were lost. They are returned, and
 * stored for replays, as the bundle's own `provenance.attributions`.
 */

/** The provenance keys tools use for a notice, each with its licence keys. */
const NOTICE_KEYS = [
  { notice: "attribution", license: "license", licenseUrl: "license_url" },
  { notice: "data_attribution", license: "license", licenseUrl: "license_url" },
  { notice: "tier_2_attribution", license: "tier_2_license", licenseUrl: "tier_2_license_url" },
] as const;

export interface SourceNotice {
  /** The step's capability slug. */
  tool: string;
  attribution: string;
  license?: string;
  license_url?: string;
}

/**
 * `source` and `fetched_at` are here because published clients read both from
 * any provenance object that is present (straleio `transaction()`).
 */
export interface BundleProvenance {
  /** The sources of the steps in `attributions`. */
  source: string;
  /** When the oldest of them was fetched, or the time of this run when none of them says. */
  fetched_at: string;
  attributions: SourceNotice[];
  // The provenance column and the settlement record take any JSON object.
  [key: string]: unknown;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

/** The notices in one tool's provenance. */
function noticesIn(value: unknown): Omit<SourceNotice, "tool">[] {
  if (!value || typeof value !== "object") return [];
  const provenance = value as Record<string, unknown>;
  const own = NOTICE_KEYS.flatMap((keys) => {
    const license = text(provenance[keys.license]);
    const licenseUrl = text(provenance[keys.licenseUrl]);
    return [provenance[keys.notice]].flat().flatMap((entry) => {
      const attribution = text(entry);
      return attribution ? [{ attribution, ...(license ? { license } : {}), ...(licenseUrl ? { license_url: licenseUrl } : {}) }] : [];
    });
  });
  // breach-exposure-check states its whole notice in `license`.
  const licenseOnly = own.length === 0 ? text(provenance.license) : undefined;
  if (licenseOnly) own.push({ attribution: licenseOnly });
  // invoice-counterparty-check runs other tools and keeps their provenance in `signals`.
  const signals = Array.isArray(provenance.signals) ? provenance.signals : [];
  return [...own, ...signals.flatMap((signal) => noticesIn((signal as { provenance?: unknown } | null)?.provenance))];
}

/**
 * Collects the notices, each once per tool, in the bundle's step order.
 * Undefined when no step owes one, so such a bundle answers as before.
 */
export function bundleProvenance(
  stepOrder: readonly string[],
  provenanceByTool: Readonly<Record<string, unknown>>,
): BundleProvenance | undefined {
  const attributions = new Map<string, SourceNotice>();
  const sources = new Set<string>();
  const fetched: string[] = [];
  for (const tool of new Set(stepOrder)) {
    const p = provenanceByTool[tool];
    if (!p || typeof p !== "object") continue;
    const provenance = p as Record<string, unknown>;
    const notices = noticesIn(p);
    if (notices.length === 0) continue;
    for (const notice of notices) attributions.set(`${tool}\n${notice.attribution}`, { tool, ...notice });
    const source = text(provenance.source);
    if (source) sources.add(source);
    const at = text(provenance.fetched_at);
    if (at && !Number.isNaN(Date.parse(at))) fetched.push(new Date(at).toISOString());
  }
  if (attributions.size === 0) return undefined;
  return {
    source: [...sources].join("; ") || "bundle steps",
    fetched_at: fetched.sort()[0] ?? new Date().toISOString(),
    attributions: [...attributions.values()],
  };
}

/** The bundle provenance of a stored run. Undefined for rows from before it was stored. */
export function storedBundleProvenance(stored: unknown): BundleProvenance | undefined {
  const p = stored as BundleProvenance | null | undefined;
  return p && typeof p === "object" && Array.isArray(p.attributions) ? p : undefined;
}
