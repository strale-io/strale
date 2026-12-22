/**
 * Regression harness for the Cobalt name matcher (fourth review, round four).
 *
 * Compares the current matcher with a frozen copy of it at f3a1f26f
 * (__fixtures__/cobalt-match-f3a1f26f.ts) over the fixed name/result sets in
 * __fixtures__/cobalt-name-cases.ts, and over generated names:
 *
 *   1. No rival is lost: every row f3a1f26f's rival check called a rival of
 *      a pick is still a rival, and no answer f3a1f26f gave as ambiguous is
 *      now found. No exceptions.
 *   2. No match is lost: every name f3a1f26f found is still found (the same
 *      row, the same label), or is now ambiguous for one of the listed,
 *      deliberate reasons. None becomes a plain miss.
 *
 * Pure functions only: no Cobalt call, no fetch, no database.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../db/index.js", () => ({ getDb: () => ({ execute: vi.fn() }) }));

import * as OLD from "./__fixtures__/cobalt-match-f3a1f26f.js";
import { NAME_CASES, type NameCaseRow } from "./__fixtures__/cobalt-name-cases.js";
import { matchingForTest as NEW } from "./us-company-data-cobalt.js";

const row = ([title, sosId]: NameCaseRow) => ({ title, sosId });
type Answer = { row: { title: string; sosId: string } | null; nameMatch?: string | null; candidates?: Array<{ title: string }> };
const show = (m: Answer) =>
  m.row ? `FOUND ${m.row.title} (${m.row.sosId}) ${m.nameMatch}` : m.candidates!.length > 0 ? `AMBIGUOUS ${m.candidates!.map((c) => c.title).join(" | ")}` : "miss";

function both(request: string, results: NameCaseRow[], alternatives: NameCaseRow[] = []) {
  return {
    old: OLD.pickMatch(results.map(row), "", request, alternatives.map(row)) as Answer,
    now: NEW.pickMatch(results.map(row), "", request, alternatives.map(row)) as Answer,
  };
}

/**
 * Names f3a1f26f found that are now deliberately ambiguous: another row, in
 * the results or the alternatives, is the same name in a spelling the
 * earlier matcher read as different (spaces, "&", a leading The, Co for
 * Company, an apostrophe). The answer lists both and asks for company_id.
 */
const NOW_AMBIGUOUS: Array<[string, string]> = [
  ["A B C Inc", "ABC INC | A B C INC"],
  ["The Home Depot Inc", "THE HOME DEPOT INC | HOME DEPOT INC"],
  ["The Company Store", "THE COMPANY STORE INC | COMPANY STORE LLC"],
  ["A&B Roofing LLC", "A&B ROOFING LLC | AB ROOFING LLC"],
  ["AB Roofing LLC", "AB ROOFING LLC | A&B ROOFING LLC"],
  ["JPMorgan Chase & Co", "JPMORGAN CHASE & CO. | J P MORGAN CHASE & CO INC"],
  ["Mike's Roofing LLC", "MIKE'S ROOFING LLC | MIKES ROOFING LLC"],
  ["X-Ray Labs LLC", "X RAY LABS LLC | XRAY LABS LLC"],
  ["A 1 Plumbing Inc", "A-1 PLUMBING INC | A1 PLUMBING INC"],
  ["J.P. Morgan Inc", "J P MORGAN INC | JP MORGAN CORP"],
  ["Acme Co", "ACME CO LLC | ACME COMPANY LLC"],
  ["Acme Co", "ACME CO | ACME COMPANY LLC"],
  ["The Company", "THE COMPANY | COMPANY INC"],
  ["Acme", "ACME LLC | THE ACME LLC"],
  ["H & R Block Inc", "H&R BLOCK, INC. | HR BLOCK INC"],
  ["Toys R Us Inc", "TOYS R US INC | TOYSRUS INC"],
  ["Orange Co Roofing", "ORANGE CO ROOFING LLC | ORANGE COMPANY ROOFING LLC"],
  ["AT&T Inc", "AT&T INC | ATT INC"],
  ["Amazon.com Inc", "AMAZON COM INC | AMAZONCOM INC"],
];

describe("Cobalt name matcher against f3a1f26f (round four)", () => {
  it("runs over at least 100 fixed name/result sets", () => {
    expect(NAME_CASES.length).toBeGreaterThanOrEqual(100);
  });

  it("loses no rival: every row f3a1f26f's rival check found is still a rival", () => {
    const lost: string[] = [];
    let checked = 0;
    for (const [request, results, alternatives = []] of NAME_CASES) {
      const pool = [...results, ...alternatives].map(row);
      const askedOld = OLD.legalFormOf(request).family;
      for (const picked of results.map(row)) {
        for (const other of pool) {
          if (other.sosId === picked.sosId) continue;
          checked++;
          const pair = [picked, other];
          const oldRival = OLD.withoutCloseRival({ row: picked, nameMatch: "exact" }, pair, askedOld).row === null;
          const newRival = NEW.withoutCloseRival({ row: picked, nameMatch: "exact" }, pair, request).row === null;
          if (oldRival && !newRival) lost.push(`${request}: ${picked.title} beside ${other.title}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(lost).toEqual([]);
  });

  it("loses no rival end to end: nothing f3a1f26f answered as ambiguous is now found", () => {
    const lost = NAME_CASES.flatMap(([request, results, alternatives]) => {
      const { old, now } = both(request, results, alternatives);
      return old.row === null && old.candidates!.length > 0 && now.row !== null ? [`${request}: ${show(now)}`] : [];
    });
    expect(lost).toEqual([]);
  });

  it("loses no match: every name f3a1f26f found is still found, or is ambiguous for a listed reason", () => {
    const changed: Array<[string, string]> = [];
    const different: string[] = [];
    for (const [request, results, alternatives] of NAME_CASES) {
      const { old, now } = both(request, results, alternatives);
      if (old.row === null) continue;
      if (now.row === null) {
        expect(now.candidates!.length, `${request} became a plain miss`).toBeGreaterThan(0);
        changed.push([request, now.candidates!.map((c) => c.title).sort().join(" | ")]);
      } else if (now.row.sosId !== old.row.sosId || now.nameMatch !== old.nameMatch) {
        different.push(`${request}: ${show(old)} -> ${show(now)}`);
      }
    }
    expect(different).toEqual([]);
    const listed = NOW_AMBIGUOUS.map(([request, rows]): [string, string] => [request, rows.split(" | ").sort().join(" | ")]);
    expect(changed.sort()).toEqual(listed.sort());
  });

  it("loses no rival over generated names, against both f3a1f26f's reading and nameWords", () => {
    // Seeded, so a failure reproduces. A triple (request, pick, other) where
    // either earlier rule calls `other` a rival of `pick` must be one now.
    const parts = ["A", "B", "J.", "P.", "&", "and", "The", "Co", "Company", "Co.", "Acme", "Smith", "-", "'s", "Inc", "LLC", "L.L.C.", "Corp", "LP", "Café", "x.y", ".com", "L", "C", "Joe's", "D", "R"];
    const seps = [" ", "", ", ", "-", "&"];
    let seed = 1;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
    const name = () => Array.from({ length: 1 + Math.floor(rand() * 3) }, () => pick(parts)).reduce((s, w) => s + pick(seps) + w);
    const ok = (f: { family: string | null }, asked: string | null) => asked === null || f.family === null || f.family === asked;
    let sameRoot = 0;
    const lost: string[] = [];
    for (let i = 0; i < 60_000; i++) {
      const [request, a, b] = [name(), name(), name()];
      const pair = [{ title: a, sosId: "1" }, { title: b, sosId: "2" }];
      const oldRule = OLD.legalFormOf(a).root === OLD.legalFormOf(b).root && ok(OLD.legalFormOf(b), OLD.legalFormOf(request).family);
      const wordsRule = NEW.legalFormOf(a).root === NEW.legalFormOf(b).root && ok(NEW.legalFormOf(b), NEW.legalFormOf(request).family);
      if (!oldRule && !wordsRule) continue;
      sameRoot++;
      if (NEW.withoutCloseRival({ row: pair[0], nameMatch: "exact" }, pair, request).row !== null) lost.push(JSON.stringify([request, a, b]));
    }
    expect(sameRoot).toBeGreaterThan(200);
    expect(lost).toEqual([]);
  });
});

describe("round four: each named pair (fourth review)", () => {
  // HIGH: a rival that differs only by "&", spaces or "and" keeps the answer ambiguous.
  it.each([
    ["Smith & Jones LLC", [["SMITH & JONES LLC", "1"]], [["SMITH JONES LLC", "2"]]],
    ["Smith & Jones LLC", [["SMITH & JONES LLC", "1"], ["SMITH JONES LLC", "2"]], []],
    ["AT&T Inc", [["AT&T INC", "1"]], [["AT T INC", "2"]]],
    ["A&B Roofing LLC", [["A&B ROOFING LLC", "1"]], [["A B ROOFING LLC", "2"]]],
    ["Johnson & Johnson", [["JOHNSON & JOHNSON", "1"]], [["JOHNSON JOHNSON INC", "2"]]],
    ["Barnes & Noble Inc", [["BARNES & NOBLE, INC.", "1"]], [["BARNES NOBLE INC", "2"]]],
  ] as Array<[string, NameCaseRow[], NameCaseRow[]]>)("%s beside a rival spelled without the & is ambiguous", (request, results, alternatives) => {
    const { old, now } = both(request, results, alternatives);
    expect(show(old)).toMatch(/^AMBIGUOUS/);
    expect(show(now)).toMatch(/^AMBIGUOUS/);
  });

  // MEDIUM: found under f3a1f26f, found again.
  it.each([
    ["Amazon com Inc", "AMAZON.COM INC", "exact"],
    ["Amazon.com Inc", "AMAZON COM INC", "exact"],
    ["Example.io LLC", "EXAMPLE IO LLC", "exact"],
    ["J.P.Morgan Inc", "J P MORGAN INC", "exact"],
    ["Johnson Johnson", "JOHNSON & JOHNSON", "exact"],
    ["Smith Jones LLC", "SMITH & JONES LLC", "exact"],
    ["Smith & Jones", "SMITH JONES LLC", "legal_form_variant"],
    ["AT&T Inc", "AT T INC", "exact"],
  ])("%s finds %s (%s)", (request, title, label) => {
    const { old, now } = both(request, [[title, "1"]]);
    expect(show(old)).toBe(`FOUND ${title} (1) ${label}`);
    expect(show(now)).toBe(`FOUND ${title} (1) ${label}`);
  });

  // LOW-MEDIUM: Co is Company only as the name's last word before any legal form.
  it.each([
    ["Orange Co Roofing", "ORANGE COMPANY ROOFING LLC"],
    ["CO Roofing Inc", "COMPANY ROOFING INC"],
    ["Co Op Services", "COMPANY OP SERVICES INC"],
  ])("%s is not %s", (request, title) => {
    expect(show(both(request, [[title, "1"]]).now)).toBe("miss");
  });

  it.each([
    ["Ford Motor Co", "FORD MOTOR COMPANY"],
    ["Bain and Company", "BAIN & COMPANY, INC."],
    ["Acme Group Company", "ACME GROUP CO INC"],
  ])("%s, ending in Co or Company, still finds %s", (request, title) => {
    expect(show(both(request, [[title, "1"]]).now)).toBe(`FOUND ${title} (1) legal_form_variant`);
  });

  it("reads Co as Company only at the end: nameWords", () => {
    expect(NEW.nameWords("Orange Company Roofing LLC")).toEqual(["orange", "company", "roofing", "llc"]);
    expect(NEW.nameWords("Orange Roofing Company LLC")).toEqual(["orange", "roofing", "co", "llc"]);
    expect(NEW.nameWords("Orange Roofing Company")).toEqual(["orange", "roofing", "co"]);
    expect(NEW.nameWords("Company")).toEqual(["company"]);
  });

  // LOW: a possessive 's stays on its word.
  it("Joe's A C Repair is Joes AC Repair, never Joe SAC Repair", () => {
    expect(NEW.nameWords("Joe's A C Repair")).toEqual(["joes", "ac", "repair"]);
    expect(show(both("Joe's A C Repair", [["JOE SAC REPAIR LLC", "1"]]).now)).toBe("miss");
    expect(show(both("Joe's AC Repair", [["JOE SAC REPAIR LLC", "1"]]).now)).toBe("miss");
    expect(show(both("Joe's A C Repair", [["JOES AC REPAIR LLC", "1"]]).now)).toBe("FOUND JOES AC REPAIR LLC (1) legal_form_variant");
  });

  // Other apostrophe-like marks before the s: left single quote, backtick,
  // modifier-letter apostrophe and acute accent.
  it.each(["\u2018", "\u0060", "\u02BC", "\u00B4"])("Joe%ss A C Repair is Joes AC Repair, never Joe SAC Repair", (mark) => {
    const request = `Joe${mark}s A C Repair`;
    expect(show(both(request, [["JOE SAC REPAIR LLC", "1"]]).now)).toBe("miss");
    expect(show(both(request, [["JOES AC REPAIR LLC", "1"]]).now)).toBe("FOUND JOES AC REPAIR LLC (1) legal_form_variant");
  });

  // Known limitations, documented in the manifest: initials read alike
  // however they are spaced, so these two pairs match.
  it.each([
    ["Dr. Pepper Co", "D R PEPPER CO"],
    ["Vitamin C D Inc", "VITAMIN CD INC"],
  ])("known limitation: %s finds %s", (request, title) => {
    expect(show(both(request, [[title, "1"]]).now)).toBe(`FOUND ${title} (1) legal_form_variant`);
  });
});
