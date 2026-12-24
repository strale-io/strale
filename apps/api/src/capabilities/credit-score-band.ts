import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

interface ScoreBand {
  band: string;
  min: number;
  max: number;
  universal_risk: string;
  /** Share of US consumers at or below the band. Published for FICO only (FICO Score 8, September 2025, from the page above). */
  percentile?: string;
  characteristics: string;
}

/**
 * Bands as each publisher states them, checked on SCORING_SYSTEMS_CHECKED_ON:
 * - FICO: experian.com, "What Is the Average Credit Score in the U.S.?"
 * - VantageScore: the cut-offs 601, 661 and 781 are VantageScore's own tiers
 *   (vantagescore.com). The five labels, and the split at 500, are the ones
 *   lenders print for VantageScore 3.0 (chase.com, "VantageScore 3.0").
 * - Experian UK: experian.co.uk, "What is a good credit score?", scale 0-1250
 *   (0-999 until the change of 2025).
 * - Equifax UK: equifax.co.uk, "Credit score", scale 0-1000.
 */
export const SCORING_SYSTEMS_CHECKED_ON = "2026-12-24";
const SCORING_SYSTEMS: Record<string, { name: string; min: number; max: number; bands: ScoreBand[] }> = {
  fico: {
    name: "FICO Score",
    min: 300,
    max: 850,
    bands: [
      { band: "Exceptional", min: 800, max: 850, universal_risk: "very_low", percentile: "77-100th", characteristics: "Best rates, highest approval odds" },
      { band: "Very Good", min: 740, max: 799, universal_risk: "low", percentile: "50-77th", characteristics: "Better than average rates" },
      { band: "Good", min: 670, max: 739, universal_risk: "moderate", percentile: "30-50th", characteristics: "Acceptable to most lenders" },
      { band: "Fair", min: 580, max: 669, universal_risk: "elevated", percentile: "15-30th", characteristics: "Subprime rates, limited options" },
      { band: "Poor", min: 300, max: 579, universal_risk: "high", percentile: "0-15th", characteristics: "Difficulty getting approved" },
    ],
  },
  vantagescore: {
    name: "VantageScore",
    min: 300,
    max: 850,
    bands: [
      { band: "Excellent", min: 781, max: 850, universal_risk: "very_low", characteristics: "Best terms available" },
      { band: "Good", min: 661, max: 780, universal_risk: "low", characteristics: "Favorable terms" },
      { band: "Fair", min: 601, max: 660, universal_risk: "moderate", characteristics: "Standard terms" },
      { band: "Poor", min: 500, max: 600, universal_risk: "elevated", characteristics: "Limited options, higher rates" },
      { band: "Very Poor", min: 300, max: 499, universal_risk: "high", characteristics: "Very limited options" },
    ],
  },
  experian: {
    name: "Experian (UK)",
    min: 0,
    max: 1250,
    bands: [
      { band: "Excellent", min: 1121, max: 1250, universal_risk: "very_low", characteristics: "Best rates and terms" },
      { band: "Very Good", min: 1001, max: 1120, universal_risk: "low", characteristics: "Good rates" },
      { band: "Good", min: 861, max: 1000, universal_risk: "moderate", characteristics: "Average terms" },
      { band: "Fair", min: 641, max: 860, universal_risk: "elevated", characteristics: "Limited options" },
      { band: "Low", min: 0, max: 640, universal_risk: "high", characteristics: "Significant difficulty" },
    ],
  },
  equifax: {
    name: "Equifax (UK)",
    min: 0,
    max: 1000,
    bands: [
      { band: "Excellent", min: 811, max: 1000, universal_risk: "very_low", characteristics: "Best rates" },
      { band: "Very Good", min: 671, max: 810, universal_risk: "low", characteristics: "Good terms" },
      { band: "Good", min: 531, max: 670, universal_risk: "moderate", characteristics: "Average terms" },
      { band: "Fair", min: 439, max: 530, universal_risk: "elevated", characteristics: "Limited options" },
      { band: "Poor", min: 0, max: 438, universal_risk: "high", characteristics: "Significant difficulty" },
    ],
  },
};

registerCapability("credit-score-band", async (input: CapabilityInput) => {
  const score = input.score as number;
  if (typeof score !== "number") throw inputRefusal("'score' is required and must be a number.", "score", "Send 'score' as a number, for example 720.");

  const system = ((input.system as string) ?? "fico").toLowerCase();
  if (!Object.hasOwn(SCORING_SYSTEMS, system)) {
    throw inputRefusal("'system' must be one of the scoring systems this tool knows.", "system", "Send 'system' as fico, vantagescore, experian or equifax, or omit it for fico.");
  }
  const scoring = SCORING_SYSTEMS[system]!;

  if (!Number.isInteger(score)) {
    throw inputRefusal("'score' must be a whole number.", "score", "Send 'score' without decimals, as the credit bureau gives it.");
  }
  if (score < scoring.min || score > scoring.max) {
    throw inputRefusal(
      `'score' must be between ${scoring.min} and ${scoring.max} for ${scoring.name}.`,
      "score",
      "Send 'score' as a number within that range, and 'system' as the scale it belongs to: fico, vantagescore, experian or equifax.",
    );
  }

  const band = scoring.bands.find((b) => score >= b.min && score <= b.max)!;
  const bandIdx = scoring.bands.indexOf(band);
  const nextBand = bandIdx > 0 ? scoring.bands[bandIdx - 1] : null;

  return {
    output: {
      score,
      system,
      system_name: scoring.name,
      band: band.band,
      universal_risk_level: band.universal_risk,
      percentile_estimate: band.percentile ?? null,
      typical_characteristics: band.characteristics,
      next_band_threshold: nextBand ? nextBand.min : null,
      next_band_name: nextBand?.band ?? null,
      points_to_next: nextBand ? nextBand.min - score : 0,
      score_range: { min: scoring.min, max: scoring.max },
    },
    provenance: { source: "strale-credit-reference", fetched_at: new Date().toISOString() },
  };
});
