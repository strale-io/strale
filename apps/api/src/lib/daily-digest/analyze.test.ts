import { beforeEach, describe, expect, it, vi } from "vitest";

const { create, alertOnce } = vi.hoisted(() => ({ create: vi.fn(), alertOnce: vi.fn(async () => true) }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));
vi.mock("../alert-once.js", () => ({ alertOnce }));

import { analyzeDigest, parseDigestAnalysis, resetDigestFallbackCount } from "./analyze.js";
import { MODELS } from "../models.js";
import type { DigestData } from "./types.js";

const data = {
  platformActivity: { signups: { count: 0, delta: 0, emails: [] }, apiCalls: { total: 0, delta: 0, byCapability: [] }, uniqueUsers: { count: 0 }, transactions: { count: 0 }, revenue: { cents: 0 }, zeroActivity: true },
  platformHealth: { circuitBreakers: [], testPassRate: { rate: 100, passed: 1, total: 1 } },
  shipLog: { journalEntries: [], githubCommits: [], socialPosts: [], notionActivity: [] },
  beaconActivity: { scansLast24h: 0, scanDomains: [], newSubscribers: 0, totalScans: 0 },
  ecosystem: { repos: [], npmDownloads: {}, pypiDownloads: {} },
  distributionSurfaces: [],
  priorities: { unreviewedDecisions: [], actionRequired: [] },
  scoreboard: { totalCapabilities: 1, totalSolutions: 1, totalUsers: 1, totalApiCalls: 1, totalBeaconScans: 1 },
} as unknown as DigestData;

const good = { situation_assessment: "Quiet day.", recommended_actions: [{ action: "Do x", why: "y", link: null, impact: "high" }] };
const answer = (v: unknown) => create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });

describe("digest analysis", () => {
  beforeEach(() => {
    create.mockReset();
    alertOnce.mockClear();
    resetDigestFallbackCount();
    process.env.ANTHROPIC_API_KEY = "test-key";
  });

  it("runs on a current model, not the retired one", () => {
    expect(MODELS.digest.id).not.toMatch(/20250514/);
    expect(MODELS.digest.decision).not.toBe("unrecorded");
  });

  it("tells the model nothing false about revenue stage", async () => {
    answer(good);
    await analyzeDigest(data);
    const body = create.mock.calls[0][0];
    expect(body.messages[0].content).not.toMatch(/pre-revenue/i);
    expect(body.system).toBeTruthy();
  });

  it("still returns the fallback when the double-fallback alert itself throws", async () => {
    alertOnce.mockRejectedValue(new Error("alert down"));
    answer("not json");
    await analyzeDigest(data);
    answer("not json");
    await expect(analyzeDigest(data)).resolves.toBeDefined();
    alertOnce.mockImplementation(async () => true);
  });

  it("accepts a valid answer and fills defaults", async () => {
    answer("```json\n" + JSON.stringify(good) + "\n```");
    const a = await analyzeDigest(data);
    expect(a.situationAssessment).toBe("Quiet day.");
    expect(a.anomalies).toEqual([]);
    expect(a.recommendedActions[0].impact).toBe("high");
  });

  it("rejects wrong shapes without echoing model text", () => {
    expect(() => parseDigestAnalysis('{"situation_assessment": 5, "x":"LEAK"}')).toThrow(/wrong shape/);
    try { parseDigestAnalysis("LEAK not json"); } catch (e) { expect((e as Error).message).not.toContain("LEAK"); }
  });

  it("alerts only on the second fallback in a row, and a good run resets it", async () => {
    answer("not json");
    await analyzeDigest(data);
    expect(alertOnce).not.toHaveBeenCalled();
    answer(good);
    await analyzeDigest(data);
    answer("not json");
    await analyzeDigest(data);
    expect(alertOnce).not.toHaveBeenCalled();
    answer("not json");
    await analyzeDigest(data);
    expect(alertOnce).toHaveBeenCalledTimes(1);
  });
});
