import { describe, expect, it } from "vitest";

import {
  TOPUP_BONUS_TIER1_MIN_CENTS,
  TOPUP_BONUS_TIER2_MIN_CENTS,
  TOPUP_OFFERS_LIVE,
} from "./pricing-constants.js";
import { topUpBonusCents, topUpOffersLive } from "./topup-bonus.js";

describe("topUpBonusCents", () => {
  it("earns nothing below the first tier", () => {
    expect(topUpBonusCents(TOPUP_BONUS_TIER1_MIN_CENTS - 1, true)).toBe(0);
    expect(topUpBonusCents(1000, true)).toBe(0);
  });

  it("earns 10% from €100 and 15% from €500", () => {
    expect(topUpBonusCents(TOPUP_BONUS_TIER1_MIN_CENTS, true)).toBe(1000);
    expect(topUpBonusCents(25_000, true)).toBe(2500);
    expect(topUpBonusCents(TOPUP_BONUS_TIER2_MIN_CENTS - 1, true)).toBe(4999);
    expect(topUpBonusCents(TOPUP_BONUS_TIER2_MIN_CENTS, true)).toBe(7500);
    expect(topUpBonusCents(1_000_000, true)).toBe(150_000);
  });

  it("rounds down, so it never exceeds the stated percentage", () => {
    expect(topUpBonusCents(10_009, true)).toBe(1000);
    expect(topUpBonusCents(50_003, true)).toBe(7500);
  });

  it("earns nothing for invalid amounts", () => {
    for (const bad of [0, -10_000, 10_000.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(topUpBonusCents(bad, true)).toBe(0);
    }
  });

  it("earns nothing while the launch switch is off", () => {
    expect(topUpBonusCents(TOPUP_BONUS_TIER2_MIN_CENTS, false)).toBe(0);
  });

  it("defaults to the launch switch, which stays off until the terms wording is approved", () => {
    expect(topUpOffersLive()).toBe((TOPUP_OFFERS_LIVE as number) === 1);
    if (!topUpOffersLive()) expect(topUpBonusCents(TOPUP_BONUS_TIER2_MIN_CENTS)).toBe(0);
  });
});
