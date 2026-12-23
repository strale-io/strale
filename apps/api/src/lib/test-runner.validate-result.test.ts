/**
 * The runner's verdict on a known answer whose fields may be absent for other
 * inputs. entity-resolve marks `entity` as `common`; its by-value checks were
 * skipped for that reason, so a run naming the wrong company passed.
 */
import { describe, expect, it } from "vitest";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { validateResult } from "./test-runner.js";
import { judgeKnownAnswer, loadManifest } from "../test-helpers/known-answer-contract.js";

const manifest = loadManifest("entity-resolve");
const checks = expectedFieldsToChecks(manifest.test_fixtures!.known_answer!.expected_fields!);
const LEI = "HWUPKR0MPOU8FGXBT394";
const answer = (entity: unknown) => ({ resolved: true, as_of: "2026-12-23T00:00:00Z", ...(entity === undefined ? {} : { entity }) });
const judge = (output: Record<string, unknown>, testType = "known_answer") => validateResult(
  { testType, capabilitySlug: "entity-resolve", validationRules: { checks } } as unknown as Parameters<typeof validateResult>[0],
  { output, provenance: { source: "GLEIF", fetched_at: "2026-12-23T00:00:00Z" } },
  null,
  manifest.output_field_reliability,
);

describe("known answer on a field that may be absent (entity-resolve)", () => {
  it("does not mark entity as guaranteed", () => {
    expect(manifest.output_field_reliability!.entity).toBe("common");
  });

  it("passes the right company", () => {
    const right = answer({ legal_name: "Apple Inc.", lei: LEI });
    expect(judge(right)).toEqual({ passed: true, failureReason: null });
    expect(judgeKnownAnswer(manifest, right)).toEqual([]);
  });

  it.each([
    ["another company", { legal_name: "Other Ltd", lei: "549300MLUDYVRQOOXS22" }, "entity.legal_name"],
    ["the right name with another LEI", { legal_name: "Apple Inc.", lei: "549300MLUDYVRQOOXS22" }, "entity.lei"],
    ["no entity at all", undefined, "entity.legal_name"],
  ])("fails on %s", (_label, entity, field) => {
    const wrong = answer(entity);
    expect(judge(wrong)).toMatchObject({ passed: false, failureReason: expect.stringContaining(field) });
    expect(judgeKnownAnswer(manifest, wrong).join(" ")).toContain(field);
  });

  it("keeps other suite types lenient about the field", () => {
    expect(judge(answer(undefined), "schema_check").passed).toBe(true);
  });
});
