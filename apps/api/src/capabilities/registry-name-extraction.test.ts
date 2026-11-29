/**
 * The five registry capabilities that kept their own copy of the name
 * extraction step (cz, danish, estonian, finnish, norwegian) now use the
 * shared helper. Before 2026-11-29 each passed whatever the model said to the
 * registry search: a prose reply ("Equinor is a Norwegian company, not a
 * Danish company.") became the search term, and an empty reply was a plain
 * Error that counted as a source failure. us-company-data hit the prose case
 * in production on 2026-11-29 (four paid calls).
 *
 * Each case must refuse with the registered "Could not identify a specific "
 * prefix (unbilled, ignored by the breaker and the quality floor) before any
 * registry request is made.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

let replyWith = "";

vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@anthropic-ai/sdk")>()),
  default: class {
    messages = {
      create: async () => ({ content: [{ type: "text", text: replyWith }] }),
    };
  },
}));

import "./cz-company-data.js";
import "./danish-company-data.js";
import "./estonian-company-data.js";
import "./finnish-company-data.js";
import "./norwegian-company-data.js";
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal, isRefusalMessage } from "../lib/capability-refusal.js";

const CASES: Array<{ slug: string; country: string; input: Record<string, string> }> = [
  { slug: "cz-company-data", country: "Czech", input: { company_name: "find the car maker for me" } },
  { slug: "danish-company-data", country: "Danish", input: { query: "find Equinor for me" } },
  { slug: "estonian-company-data", country: "Estonian", input: { query: "find INDV for me" } },
  { slug: "finnish-company-data", country: "Finnish", input: { query: "find INDV for me" } },
  { slug: "norwegian-company-data", country: "Norwegian", input: { query: "find INDV for me" } },
];

const REPLIES = [
  "Equinor is a Norwegian company, not a Danish company. There is no company name to extract here.",
  'I cannot determine a company name from "INDV" alone.',
  "NONE",
  "N/A",
  "   ",
];

const fetchSpy = vi.fn(async () => {
  throw new Error("no registry request may be made for a refused name");
});

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("registry name extraction refuses a non-name reply", () => {
  for (const { slug, country, input } of CASES) {
    for (const reply of REPLIES) {
      it(`${slug}: ${JSON.stringify(reply.slice(0, 40))}`, async () => {
        replyWith = reply;
        const err = await getDirectExecutor(slug)!(input).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        const message = (err as Error).message;
        expect(message).toMatch(new RegExp(`^Could not identify a specific ${country} company name`));
        expect(isCapabilityRefusal(err)).toBe(true);
        expect(isRefusalMessage(message)).toBe(true);
        expect(message).not.toMatch(/I cannot|not a Danish/);
        expect(fetchSpy).not.toHaveBeenCalled();
      });
    }
  }
});
