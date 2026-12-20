/**
 * The Terms version stamped on every signup must be the version the public
 * Terms page shows. Until 2026-12-20 the page said "20 December 2026" while
 * signups were still stamped "2026-04-30", so the audit trail named a Terms
 * version that no longer existed (audit batch 0.4).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STATIC_FACTS } from "./platform-facts.js";
import { CURRENT_TOS_VERSION } from "../routes/auth.js";

const TERMS_PAGE = fileURLToPath(
  new URL("../../../web/src/pages/terms.astro", import.meta.url),
);

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pageDate(): string {
  const src = readFileSync(TERMS_PAGE, "utf8");
  const m = src.match(/const LAST_UPDATED = "(\d{1,2}) ([A-Za-z]+) (\d{4})";/);
  if (!m) throw new Error("LAST_UPDATED not found in terms.astro");
  const month = MONTHS.indexOf(m[2]) + 1;
  if (month === 0) throw new Error(`Unknown month in LAST_UPDATED: ${m[2]}`);
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

describe("Terms version", () => {
  it("signups are stamped with the date the Terms page shows", () => {
    expect(STATIC_FACTS.tos_version_current).toBe(pageDate());
  });

  it("the signup stamp and the public fact are one value", () => {
    expect(CURRENT_TOS_VERSION).toBe(STATIC_FACTS.tos_version_current);
  });
});
