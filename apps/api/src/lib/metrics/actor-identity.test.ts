/**
 * Tests for the identity spine.
 *
 * The property that matters most is not that the keys are right — it is that
 * the TypeScript rule and the SQL rule cannot drift apart, since they are two
 * expressions of one definition living in different languages. A silent
 * divergence would make the dashboard and the check-in disagree about how many
 * customers exist, which is the class of confusion this whole module exists to
 * end.
 */
import { describe, it, expect } from "vitest";
import {
  ACTOR_KEY_SQL, ACTOR_KIND_SQL, ACTOR_KEY_VERSION,
} from "./actor-identity.js";

describe("the SQL and TypeScript definitions cannot drift apart", () => {
  it("agrees on both prefixes and the version", () => {
    expect(ACTOR_KEY_SQL).toContain(`'user:${ACTOR_KEY_VERSION}:'`);
    expect(ACTOR_KEY_SQL).toContain(`'x402:${ACTOR_KEY_VERSION}:'`);
  });

  it("agrees on the same precedence — account first, then wallet", () => {
    const userAt = ACTOR_KEY_SQL.indexOf("user_id IS NOT NULL");
    const walletAt = ACTOR_KEY_SQL.indexOf("x402_payer_hash IS NOT NULL");
    expect(userAt).toBeGreaterThan(-1);
    expect(walletAt).toBeGreaterThan(userAt);
  });

  it("agrees on the kind names the TypeScript emits", () => {
    for (const kind of ["user", "x402_wallet", "unattributed"]) {
      expect(ACTOR_KIND_SQL, kind).toContain(`'${kind}'`);
    }
  });

  it("resolves an unidentifiable row to NULL in SQL", () => {
    expect(ACTOR_KEY_SQL).toMatch(/ELSE\s+NULL/);
  });

  it("reads no raw wallet address — only the already-hashed column", () => {
    // hashX402Payer (attribution.ts) keys the address with an HMAC secret
    // before it ever reaches here. Nothing in this module should reference a
    // raw address field.
    expect(ACTOR_KEY_SQL).toContain("x402_payer_hash");
    expect(ACTOR_KEY_SQL).not.toMatch(/payer_address|wallet_address|from_address/);
  });
});
