import { describe, expect, it } from "vitest";
import { signupDomainSummary } from "./analyze.js";
import { snapshotForStorage } from "./snapshots.js";
import type { DigestData } from "./types.js";

describe("digest sends and stores no signup addresses", () => {
  it("the prompt form is domain counts only", () => {
    const out = signupDomainSummary(["alice@gmail.com", "bob@gmail.com", "cto@Acme.se", "weird"]);
    expect(out).toBe(" — domains: 2 gmail.com, 1 acme.se, 1 unknown");
    expect(out).not.toMatch(/alice|bob|cto/);
    expect(signupDomainSummary([])).toBe("");
  });

  it("the stored snapshot drops external and internal addresses and keeps the counts", () => {
    const data = {
      platformActivity: { signups: { count: 2, delta: 1, emails: ["alice@gmail.com"], internalEmails: ["me@strale.io"] } },
      scoreboard: { totalUsers: 5 },
    } as unknown as DigestData;
    const stored = snapshotForStorage(data);
    expect(JSON.stringify(stored)).not.toMatch(/alice|me@strale/);
    expect(stored.platformActivity.signups).toMatchObject({ count: 2, delta: 1, emails: [], internalEmails: [] });
    expect(stored.scoreboard).toEqual({ totalUsers: 5 });
    // the live object is untouched: the founder's email still lists them
    expect(data.platformActivity.signups.emails).toEqual(["alice@gmail.com"]);
  });
});
