import { describe, expect, it } from "vitest";
import { pickByName, nameCandidateRefusal } from "./company-name-match.js";
import { CapabilityRefusalError, MAX_REFUSAL_CANDIDATES, refusalDetails } from "./capability-refusal.js";

type Item = { title?: string; company_number?: string };
const opts = { subjectLabel: "UK company", disambiguationHint: "Provide the number.", idField: "company_number" };
const pick = (q: string, items: Item[], o: Partial<typeof opts> = opts) =>
  pickByName(q, items, (i) => i.title, (i) => i.company_number, { ...opts, ...o });

function refusalOf(fn: () => unknown): CapabilityRefusalError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    return err as CapabilityRefusalError;
  }
  throw new Error("expected a refusal");
}

describe("ambiguous company names carry candidates as data", () => {
  const twins: Item[] = [
    { title: "ACME LIMITED", company_number: "00000001" },
    { title: "Acme Ltd", company_number: "00000002" },
    { title: "Unrelated Bakery Ltd", company_number: "00000003" },
  ];

  it("lists each tied entity with its id and the field to resend it in", () => {
    const err = refusalOf(() => pick("Acme", twins));
    expect(err.message).toMatch(/^Ambiguous UK company name "Acme": 2 distinct/);
    expect(err.details?.field).toBe("company_number");
    expect(err.details?.candidates).toEqual([
      { name: "ACME LIMITED", id: "00000001", id_field: "company_number", match: "exact" },
      { name: "Acme Ltd", id: "00000002", id_field: "company_number", match: "exact" },
    ]);
  });

  it("reaches the caller through refusalDetails, the path every paid rail uses", () => {
    const err = refusalOf(() => pick("Acme", twins));
    const details = refusalDetails(err) as { retryable: boolean; candidates: unknown[] };
    expect(details.retryable).toBe(false);
    expect(details.candidates).toHaveLength(2);
  });

  it("offers no candidates to pick from when nothing matches confidently", () => {
    // Unrelated hits are named in the message only: a fix telling an agent to
    // resend one would produce a confident answer about the wrong company.
    const err = refusalOf(() => pick("Globex", twins));
    expect(err.message).toMatch(/^No confident UK company match for "Globex"/);
    expect(err.details).toBeUndefined();
  });

  it("keeps the old shape for a caller that names no id field", () => {
    const err = refusalOf(() => pick("Acme", twins, { idField: undefined }));
    expect(err.details).toBeUndefined();
  });

  it("caps the list and drops duplicate or id-less entries", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `Acme ${i}`, id: i % 2 ? `id${i}` : "", match: "close" as const }));
    many.push({ name: "Acme dup", id: "id1", match: "close" });
    const err = nameCandidateRefusal("Ambiguous test", "company_id", [...many, ...many]);
    const ids = err.details?.candidates?.map((c) => c.id) ?? [];
    expect(ids).toEqual(["id1", "id3", "id5", "id7"]);
    const full = Array.from({ length: 9 }, (_, i) => ({ name: `Acme ${i}`, id: `n${i}`, match: "close" as const }));
    expect(nameCandidateRefusal("Ambiguous test", "company_id", full).details?.candidates).toHaveLength(MAX_REFUSAL_CANDIDATES);
  });
});
