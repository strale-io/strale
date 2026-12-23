import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";

/** Indentation makes the text grow with every level, so both are bounded. */
export const MAX_DEPTH = 128;
export const MAX_RESULT_CHARS = 5_000_000;

registerCapability("json-repair", async (input: CapabilityInput) => {
  const raw = ((input.json as string) ?? (input.data as string) ?? (input.text as string) ?? (input.content as string) ?? "").trim();
  if (!raw) throw new Error("'json' is required. Provide a broken JSON string to repair.");

  const fixes: string[] = [];
  let repaired = raw;

  // 1. Extract JSON from markdown code blocks
  // trim() removes the whitespace around the block.
  const codeBlockMatch = repaired.match(/```(?:json)?([\s\S]*?)```/);
  if (codeBlockMatch) {
    repaired = codeBlockMatch[1].trim();
    fixes.push("Extracted JSON from markdown code block");
  }

  // 2. Strip leading/trailing non-JSON text
  const firstBrace = Math.min(
    repaired.indexOf("{") === -1 ? Infinity : repaired.indexOf("{"),
    repaired.indexOf("[") === -1 ? Infinity : repaired.indexOf("["),
  );
  const lastBrace = Math.max(repaired.lastIndexOf("}"), repaired.lastIndexOf("]"));

  if (firstBrace !== Infinity && lastBrace > firstBrace) {
    const stripped = repaired.slice(firstBrace, lastBrace + 1);
    if (stripped !== repaired) {
      repaired = stripped;
      fixes.push("Stripped non-JSON text before/after");
    }
  }

  // 3. Remove comments (// and /* */)
  const beforeComments = repaired;
  repaired = removeComments(repaired);
  if (repaired !== beforeComments) fixes.push("Removed comments");

  // 4. Replace single quotes with double quotes (outside of already-double-quoted strings)
  const beforeQuotes = repaired;
  repaired = fixQuotes(repaired);
  if (repaired !== beforeQuotes) fixes.push("Fixed quote style (single → double)");

  // 5. Add quotes to unquoted keys
  const beforeKeys = repaired;
  repaired = repaired.replace(/([{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '$1"$2":');
  if (repaired !== beforeKeys) fixes.push("Quoted unquoted keys");

  // 6. Remove trailing commas
  const beforeTrailing = repaired;
  repaired = repaired.replace(/,\s*([}\]])/g, "$1");
  if (repaired !== beforeTrailing) fixes.push("Removed trailing commas");

  // 7. Fix truncated JSON — add missing closing brackets/braces
  const beforeClose = repaired;
  repaired = closeBrackets(repaired);
  if (repaired !== beforeClose) fixes.push("Added missing closing brackets/braces");

  // 8. Replace undefined/NaN with null
  const beforeNull = repaired;
  repaired = repaired.replace(/:\s*undefined\b/g, ": null");
  repaired = repaired.replace(/:\s*NaN\b/g, ": null");
  if (repaired !== beforeNull) fixes.push("Replaced undefined/NaN with null");

  // 9. Fix missing values (e.g., "key": } → "key": null })
  const beforeMissing = repaired;
  repaired = repaired.replace(/:\s*([,}\]])/g, ": null$1");
  if (repaired !== beforeMissing) fixes.push("Added null for missing values");

  // 10. Fix empty values with trailing content (e.g., ", }" → "}")
  repaired = repaired.replace(/,\s*([}\]])/g, "$1");

  // Try parsing. Integers beyond Number.MAX_SAFE_INTEGER would be rounded by
  // JSON.parse, so they are quoted first and come back as strings in `parsed`.
  // The `json` text below is re-indented from the repaired source and keeps
  // every number exactly as written.
  const { text: parseable, count: unsafeIntegers } = quoteUnsafeIntegers(repaired);
  let parsed: unknown;
  try {
    parsed = JSON.parse(parseable);
  } catch {
    // Provide a helpful error with the attempted repair state
    const snippet = repaired.length > 120 ? repaired.slice(0, 120) + "..." : repaired;
    throw new Error(
      `Could not fully repair the JSON. The input has structural issues beyond what automated repair can fix. ` +
      `Partial repair attempted: ${snippet}. ` +
      `Tip: ensure every key has a value (e.g., "key": "value" not "key": ) and all strings are properly quoted.`,
    );
  }

  if (unsafeIntegers > 0) {
    fixes.push(
      `Kept ${unsafeIntegers} integer(s) larger than 2^53 as strings in parsed, so no digits are lost; json keeps them as numbers`,
    );
  }

  return {
    output: {
      json: formatJson(repaired),
      parsed,
      valid: true,
      fixes_applied: fixes,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});

function removeComments(s: string): string {
  let result = "";
  let inString = false;
  let stringChar = "";

  for (let i = 0; i < s.length; i++) {
    if (inString) {
      result += s[i];
      if (s[i] === stringChar && s[i - 1] !== "\\") inString = false;
    } else if (s[i] === '"') {
      result += s[i];
      inString = true;
      stringChar = '"';
    } else if (s[i] === "/" && s[i + 1] === "/") {
      // Skip to end of line
      while (i < s.length && s[i] !== "\n") i++;
      result += "\n";
    } else if (s[i] === "/" && s[i + 1] === "*") {
      // Skip to */
      i += 2;
      while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++;
      i++; // Skip past /
    } else {
      result += s[i];
    }
  }
  return result;
}

function fixQuotes(s: string): string {
  let result = "";
  let inDouble = false;
  let inSingle = false;

  for (let i = 0; i < s.length; i++) {
    if (inDouble) {
      result += s[i];
      if (s[i] === '"' && s[i - 1] !== "\\") inDouble = false;
    } else if (inSingle) {
      if (s[i] === "'") {
        result += '"';
        inSingle = false;
      } else if (s[i] === '"') {
        result += '\\"';
      } else {
        result += s[i];
      }
    } else if (s[i] === '"') {
      result += '"';
      inDouble = true;
    } else if (s[i] === "'") {
      result += '"';
      inSingle = true;
    } else {
      result += s[i];
    }
  }
  return result;
}

function closeBrackets(s: string): string {
  const stack: string[] = [];
  let inString = false;

  for (let i = 0; i < s.length; i++) {
    if (inString) {
      if (s[i] === '"' && s[i - 1] !== "\\") inString = false;
    } else if (s[i] === '"') {
      inString = true;
    } else if (s[i] === "{") {
      stack.push("}");
    } else if (s[i] === "[") {
      stack.push("]");
    } else if (s[i] === "}" || s[i] === "]") {
      if (stack.length > 0 && stack[stack.length - 1] === s[i]) {
        stack.pop();
      }
    }
  }

  // Add missing closers
  while (stack.length > 0) {
    s += stack.pop();
  }
  return s;
}

/**
 * Quotes integer literals outside strings that a JavaScript number cannot
 * hold exactly (beyond 2^53 - 1), so JSON.parse keeps their digits.
 */
export function quoteUnsafeIntegers(s: string): { text: string; count: number } {
  let out = "";
  let count = 0;
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += s[i + 1] ?? "";
        i++;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === "-" || (c >= "0" && c <= "9")) {
      const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (m) {
        const lit = m[0];
        const isInteger = /^-?\d+$/.test(lit);
        if (isInteger && !Number.isSafeInteger(Number(lit))) {
          out += `"${lit}"`;
          count++;
        } else {
          out += lit;
        }
        i += lit.length - 1;
        continue;
      }
    }
    out += c;
  }
  return { text: out, count };
}

/**
 * Pretty-prints already-valid JSON text with two-space indentation, copying
 * strings and numbers verbatim (JSON.stringify(JSON.parse(x)) would round
 * large integers). Refuses text nested deeper than MAX_DEPTH or a result longer
 * than MAX_RESULT_CHARS, before it has built more than that.
 */
export function formatJson(s: string): string {
  let out = "";
  let depth = 0;
  let inString = false;
  const nl = () => {
    if (out.length > MAX_RESULT_CHARS) {
      throw inputRefusal(`'json' must be smaller: indented, the repaired text is over ${MAX_RESULT_CHARS.toLocaleString("en")} characters.`,
        "json", "Send 'json' in smaller parts, one call for each.");
    }
    return "\n" + "  ".repeat(depth);
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += s[i + 1] ?? "";
        i++;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === " " || c === "\t" || c === "\n" || c === "\r") continue;
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "{" || c === "[") {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      const close = c === "{" ? "}" : "]";
      if (s[j] === close) {
        out += c + close;
        i = j;
      } else {
        if (++depth > MAX_DEPTH) {
          throw inputRefusal(`'json' must be nested at most ${MAX_DEPTH} levels deep.`,
            "json", "Send the inner part on its own as 'json'.");
        }
        out += c + nl();
      }
    } else if (c === "}" || c === "]") {
      depth--;
      out += nl() + c;
    } else if (c === ",") {
      out += "," + nl();
    } else if (c === ":") {
      out += ": ";
    } else {
      out += c;
    }
  }
  return out;
}
