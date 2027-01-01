/** Who the tool returns as a legal representative. Every person here is invented. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eeDirectors } from "../db/schema.js";

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  lastSuccessAt: null as Date | null,
  warnings: [] as unknown[][],
}));

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: () => table === eeDirectors
          ? Promise.resolve(state.rows)
          : { limit: async () => (state.lastSuccessAt ? [{ lastSuccessAt: state.lastSuccessAt }] : []) },
      }),
    }),
  }),
}));
vi.mock("../lib/log.js", async (original) => ({
  ...(await original<typeof import("../lib/log.js")>()),
  logWarn: (...args: unknown[]) => { state.warnings.push(args); },
}));

const { getExecutor } = await import("./index.js");
await import("./estonian-company-data.js");

const READ_OLD = new Date("2026-12-21T12:00:00Z");
const READ_NEW = new Date("2026-12-24T12:00:00Z");

function row(roleCode: string, lastName: string, extra: Record<string, unknown> = {}) {
  return { personType: "F", roleCode, roleText: `label ${roleCode}`, firstName: "Example", lastName, startDate: "2024-01-02", lastSyncedAt: READ_NEW, ...extra };
}

async function run() {
  const { output } = await getExecutor("estonian-company-data")!({ registry_code: "17449106" });
  return output as {
    legal_representatives: Array<{ name: string; role_code: string; role_group: string }>;
    total_legal_representatives: number; tier_2_available: boolean; tier_2_available_reason: string;
  };
}

beforeEach(() => {
  state.rows = [];
  state.lastSuccessAt = READ_NEW;
  state.warnings = [];
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: [{ name: "Example OÜ", reg_code: 17449106, status: "R" }] }), {
    status: 200, headers: { "content-type": "application/json" },
  }));
});

describe("legal_representatives", () => {
  it("returns every representing role, with its group", async () => {
    const groups: Record<string, string> = {
      JUHL: "management_board", JUHE: "management_board", JUHA: "management_board", JUHJ: "management_board",
      PROK: "procuration", LIKV: "liquidation", LIKVJ: "liquidation", AJPH: "liquidation", PANKR: "bankruptcy",
      TOSAN: "partnership", EUSOS: "partnership", EUSOS2: "partnership", FIE: "sole_proprietor", ETTEV: "sole_proprietor",
      VFILJ: "branch_management", SJESI: "foreign_company", VALIT: "association_management", HNKL: "administrative_council",
      ASES: "authorised_representative", ESIS: "authorised_representative", ESIS2: "authorised_representative",
    };
    state.rows = Object.keys(groups).map((code) => row(code, code));
    const out = await run();
    expect(Object.fromEntries(out.legal_representatives.map((r) => [r.role_code, r.role_group]))).toEqual(groups);
    expect(out.total_legal_representatives).toBe(21);
  });

  it("leaves out people in other roles", async () => {
    const others = ["KISIK", "ORP", "ARP", "UOSAN", "KOAS", "MDKPI", "FV", "AJUTPH", "JPNKR", "YHL", "YHLLV", "RKL", "DOKH"];
    state.rows = [row("JUHL", "Director"), ...others.map((code) => row(code, code))];
    const out = await run();
    expect(out.legal_representatives.map((r) => r.name)).toEqual(["Example Director"]);
    expect(out.total_legal_representatives).toBe(1);
    expect(out.tier_2_available_reason).toContain("does not return the register's rules on acting alone or jointly");
    expect(state.warnings).toEqual([]);
  });

  it("does not read other roles alone as a company without directors", async () => {
    state.rows = [row("KISIK", "Contact")];
    const out = await run();
    expect(out.legal_representatives).toEqual([]);
    expect(out.tier_2_available).toBe(false);
    expect(out.tier_2_available_reason).toContain("lists 1 active entry");
    expect(out.tier_2_available_reason).toContain("does not mean that the company has no representatives");
    expect(out.tier_2_available_reason).not.toMatch(/newly registered|resigned/);
  });

  it("leaves out an unknown code and logs it once, without the name", async () => {
    state.rows = [row("NEWCODE", "Unknown"), row("constructor", "Inherited")];
    expect((await run()).legal_representatives).toEqual([]);
    await run();
    expect(state.warnings.map((w) => [w[0], (w[2] as { role_code: string }).role_code])).toEqual([
      ["ee-register-unknown-role", "NEWCODE"],
      ["ee-register-unknown-role", "constructor"],
    ]);
    expect(JSON.stringify(state.warnings)).not.toContain("Unknown\"");
  });

  it("does not call loaded rows a completed refresh before an import has completed", async () => {
    state.lastSuccessAt = null;
    state.rows = [row("JUHL", "Director"), row("JUHL", "Earlier", { lastSyncedAt: READ_OLD })];
    const reason = (await run()).tier_2_available_reason;
    expect(reason).toContain("No import of the file has completed yet; these entries were read on or after 2026-12-21T12:00:00.000Z");
    expect(reason).not.toContain("Last cache refresh");
  });

  it("dates the answer by the last completed import, not by rows a later run wrote", async () => {
    state.lastSuccessAt = READ_OLD;
    state.rows = [row("JUHL", "Director")];
    expect((await run()).tier_2_available_reason).toContain("Last cache refresh: 2026-12-21T12:00:00.000Z");
  });
});
