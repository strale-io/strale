/**
 * Tolerant JSON extraction for LLM responses.
 *
 * Models asked for "ONLY valid JSON" comply most of the time, but the
 * failure modes are predictable: a ```json fence around the object, prose
 * before it ("Here is the extracted data:"), or — most commonly when the
 * page yielded nothing — a note appended *after* the closing fence
 * explaining what could not be found.
 *
 * The naive strip-the-fence-and-parse approach only survives the first of
 * those. A 2026-08-14 company-enrich call on openai.com returned a
 * well-formed fenced object and still 500'd, because anchored fence
 * stripping (/```\s*$/) can't remove a fence that isn't last.
 *
 * Brace matching here is a real scanner rather than /\{[\s\S]*\}/ — the
 * greedy regex runs to the last `}` in the string, which over-captures
 * whenever trailing prose contains one.
 */

/**
 * Return the first balanced `{...}` span in `text`, respecting string
 * literals and escapes. Returns null when there is no `{`, or when the
 * object never closes (i.e. the model output was cut off mid-object).
 */
function sliceBalancedObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null; // unbalanced — truncated output, nothing safe to salvage
}

/**
 * Escape raw control characters (newline, tab, ...) that appear inside JSON
 * string literals. Only characters inside string literals are touched.
 */
function escapeControlCharsInStrings(span: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const ch of span) {
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
    } else if (escaped) {
      escaped = false;
      out += ch;
    } else if (ch === "\\") {
      escaped = true;
      out += ch;
    } else if (ch === '"') {
      inString = false;
      out += ch;
    } else if (ch.charCodeAt(0) < 0x20) {
      if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else out += "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * What is between the first ``` and the next one, or null without a pair. A
 * language tag stays in: the scan for the object starts at the first `{`.
 */
function fencedBlock(text: string): string | null {
  const open = text.indexOf("```");
  const close = open === -1 ? -1 : text.indexOf("```", open + 3);
  return close === -1 ? null : text.slice(open + 3, close);
}

/**
 * Parse a JSON object out of a raw LLM response.
 *
 * Tries the contents of a fenced block first (the fence is the model's own
 * delimiter, so it beats brace-scanning the whole string when commentary
 * surrounds it), then falls back to the raw text.
 *
 * Returns null when no complete object can be recovered — callers should
 * treat that as an extraction failure, never as an empty result.
 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  if (!text) return null;

  const candidates: string[] = [];

  const fenced = fencedBlock(text);
  if (fenced !== null) candidates.push(fenced);

  candidates.push(text);

  for (const candidate of candidates) {
    const span = sliceBalancedObject(candidate);
    if (!span) continue;
    try {
      // `span` always starts at `{` and is brace-balanced, so a successful
      // parse is necessarily a plain object.
      return JSON.parse(span) as Record<string, unknown>;
    } catch {
      // Strict parse failed. Retry once with raw line breaks inside string
      // literals escaped (a common model slip with multi-line text fields),
      // then try the next candidate.
      try {
        return JSON.parse(escapeControlCharsInStrings(span)) as Record<string, unknown>;
      } catch {
        // Try the next candidate.
      }
    }
  }

  return null;
}

/** True when `value` carries no information at all, recursively. */
function hasAnyValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.some(hasAnyValue);
  if (typeof value === "object") return Object.values(value).some(hasAnyValue);
  // Numbers and booleans are information — 0 and false included.
  return true;
}

/**
 * True when an extraction produced a well-formed but entirely empty result:
 * every field null, every string blank, every array empty.
 *
 * Tolerant parsing creates a billing hazard. Before it, a model that found
 * nothing usually also appended an explanatory note, and that note broke the
 * parse — so the call threw and, per DEC-14, was never charged. Now it parses
 * cleanly, and the shell of nulls would bill as a success.
 *
 * This deliberately does not consult the manifest's `guaranteed` fields:
 * invoice-extract declares none (every field is `common` or `rare`), so a
 * manifest-derived rule would not fire there at all. "Nothing anywhere" is
 * both stricter to trip and universal. company-enrich keeps its own narrower,
 * manifest-aware guard.
 */
export function isEmptyExtraction(parsed: Record<string, unknown>): boolean {
  return !hasAnyValue(parsed);
}
