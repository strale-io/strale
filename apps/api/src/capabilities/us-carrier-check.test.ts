/**
 * us-carrier-check against recorded FMCSA rows (no network).
 *
 * Fixtures are trimmed from replies data.transportation.gov gave on
 * 2026-12-21: FedEx Freight (USDOT 239039), RR TRUCKING (3071582, census
 * active but under an out-of-service order in force since 2026-12-20) and
 * OLIVER TIRE & RUBBER CO (80321, a private carrier). The census rows keep
 * the officer, e-mail and phone fields the real dataset carries, so the PII
 * test proves the mapping drops them even if $select were ignored.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import "./us-carrier-check.js";
import { getExecutor } from "./index.js";
import {
  DATASETS,
  ATTRIBUTION,
  normalizeUsdot,
  normalizeDocket,
  normalizeName,
  authorityClass,
  decide,
  mapCensus,
} from "./us-carrier-check.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const LAST_MODIFIED = "Mon, 21 Dec 2026 09:09:05 GMT";

type Reply = { status?: number; body?: unknown };
type Routes = Partial<Record<string, Reply>>;

const calls: string[] = [];

/** Route each Socrata call by its dataset id; a dataset with no route answers []. */
function serve(routes: Routes) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const id = Object.values(DATASETS).find((d) => url.includes(`/resource/${d}.json`));
    const reply = (id && routes[id]) ?? { body: [] };
    const status = reply.status ?? 200;
    return new Response(status === 200 ? JSON.stringify(reply.body ?? []) : "rate limited", {
      status,
      headers: { "content-type": "application/json", "last-modified": LAST_MODIFIED },
    });
  });
}

async function run(input: Record<string, unknown>) {
  const fn = getExecutor("us-carrier-check")!;
  return (await fn(input)) as { output: Record<string, any>; provenance: Record<string, any> };
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

// ─── Recorded rows ───────────────────────────────────────────────────────────

const FEDEX_CENSUS = {
  dot_number: "239039",
  legal_name: "FEDEX FREIGHT INC",
  dba_name: "FEDEX FREIGHT",
  status_code: "A",
  classdef: "AUTHORIZED FOR HIRE",
  carrier_operation: "A",
  business_org_desc: "CORPORATION",
  power_units: "17633",
  truck_units: "17633",
  bus_units: "0",
  total_drivers: "18539",
  hm_ind: "Y",
  safety_rating: "S",
  safety_rating_date: "19970929",
  phy_city: "HARRISON",
  phy_state: "AR",
  phy_country: "US",
  phy_street: "2200 FORWARD DRIVE",
  phy_zip: "72601",
  add_date: "19831025",
  mcs150_date: "20250926",
  docket1prefix: "MC",
  docket1: "121805",
  docket1_status_code: "A",
  company_officer_1: "OFFICER ONE EXAMPLE",
  company_officer_2: "OFFICER TWO EXAMPLE",
  email_address: "officer@example.com",
  phone: "8445215125",
  cell_phone: "5015550123",
  fax: "5015550124",
};

const FEDEX_AUTHORITY = [
  {
    docket_number: "MC121805",
    usdot_number: "239039",
    op_auth_type: "Motor Carrier of Property (Except Household Goods)",
    op_auth_status: "Active",
    min_cov_amount: "1000000.000000000000000000",
    cargo_req: "N",
    bond_req: "N",
    bipd_file: "5000000.000000000000000000",
    cargo_file: "N",
    bond_file: "N",
    legal_name: "FEDEX FREIGHT INC",
    dba_name: "FEDEX FREIGHT",
    bus_city: "HARRISON",
    bus_state_code: "AR",
    bus_ctry_code: "US",
    bus_telno: "8445215125",
  },
  {
    docket_number: "MC121805",
    usdot_number: "239039",
    op_auth_type: "Broker of Property (Except Household Goods)",
    op_auth_status: "Active",
    min_cov_amount: "0.000000000000000000",
    cargo_req: "N",
    bond_req: "Y",
    bipd_file: "75000.000000000000000000",
    cargo_file: "N",
    bond_file: "Y",
    legal_name: "FEDEX FREIGHT INC",
    dba_name: "FEDEX FREIGHT",
    bus_city: "HARRISON",
    bus_state_code: "AR",
    bus_ctry_code: "US",
    bus_telno: "8445215125",
  },
];

const RR_CENSUS = {
  dot_number: "3071582",
  legal_name: "RR TRUCKING LLC",
  status_code: "A",
  classdef: "AUTHORIZED FOR HIRE",
  carrier_operation: "A",
  business_org_desc: "LIMITED LIABILITY COMPANY",
  phy_city: "EXAMPLE CITY",
  phy_state: "TX",
  phy_country: "US",
};

const RR_AUTHORITY = [
  {
    docket_number: "MC1076120",
    usdot_number: "3071582",
    op_auth_type: "Motor Carrier of Property (Except Household Goods)",
    op_auth_status: "Inactive",
  },
];

const RR_OOS = [
  { dot_number: "3071582", oos_date: "2026-12-20", oos_reason: "Unsatisfactory = Unfit", rescind_date: null },
  { dot_number: "3071582", oos_date: "2024-03-01", oos_reason: "90 day failure to pay fine", rescind_date: "2024-03-15" },
];

/** 80321 as recorded (census inactive, private property, sole trader). */
const PRIVATE_CENSUS = {
  dot_number: "80321",
  legal_name: "OLIVER TIRE & RUBBER CO",
  status_code: "I",
  classdef: "PRIVATE PROPERTY",
  carrier_operation: "A",
  business_org_desc: "INDIVIDUAL",
  phy_city: "OAKLAND",
  phy_state: "CA",
  phy_country: "US",
  phy_street: "1200 65TH STREET",
  phone: "4156547711",
};

// ─── Verdicts ────────────────────────────────────────────────────────────────

describe("us-carrier-check verdicts", () => {
  it("[success] an active carrier with active motor-carrier authority may haul", async () => {
    serve({ [DATASETS.census]: { body: [FEDEX_CENSUS] }, [DATASETS.authority]: { body: FEDEX_AUTHORITY } });
    const { output, provenance } = await run({ usdot_number: "USDOT 239039" });

    expect(output.result_type).toBe("verdict");
    expect(output.query).toMatchObject({ input_type: "usdot_number", value: "239039", usdot_number: "239039" });
    expect(output.exists).toBe(true);
    expect(output.active).toBe(true);
    expect(output.may_haul).toBe(true);
    expect(output.for_hire_authority).toBe("active");
    expect(output.carrier.legal_name).toBe("FEDEX FREIGHT INC");
    expect(output.carrier.census_status).toBe("active");
    expect(output.carrier.safety_rating).toBe("satisfactory");
    expect(output.carrier.registered_on).toBe("1983-10-25");
    expect(output.carrier.census_dockets).toEqual([{ docket_number: "MC121805", status_code: "A" }]);
    expect(output.operating_authorities).toHaveLength(2);
    expect(output.operating_authorities[0]).toMatchObject({
      authority_class: "broker",
      bond_on_file: true,
    });
    expect(output.operating_authorities.find((a: any) => a.authority_class === "carrier")).toMatchObject({
      status: "Active",
      bipd_insurance_required_amount: 1000000,
      bipd_insurance_on_file_amount: 5000000,
      cargo_insurance_required: false,
    });
    expect(output.out_of_service).toEqual({ in_force: false, in_force_orders: [], orders: [] });
    expect(output.reasons.join(" ")).toMatch(/Active operating authority: .*Motor Carrier of Property/);
    expect(output.data_as_of).toEqual({
      census: "2026-12-21T09:09:05.000Z",
      operating_authority: "2026-12-21T09:09:05.000Z",
      operating_authority_dataset: DATASETS.authority,
      out_of_service: "2026-12-21T09:09:05.000Z",
    });
    expect(output.attribution).toBe(ATTRIBUTION);
    expect(output.attribution).toMatch(/not an official FMCSA determination/);
    expect(output.attribution).toMatch(/not affiliated with or endorsed by FMCSA/);
    expect(provenance.source).toMatch(/data\.transportation\.gov/);
    expect(typeof provenance.fetched_at).toBe("string");
    expect(provenance.datasets).toEqual([DATASETS.census, DATASETS.authority, DATASETS.outOfService]);
  });

  it("[not-found] an unknown USDOT number is an answer (exists: false), not an error", async () => {
    serve({});
    const { output } = await run({ usdot_number: "99999998" });
    expect(output.exists).toBe(false);
    expect(output.active).toBe(false);
    expect(output.may_haul).toBe(false);
    expect(output.for_hire_authority).toBe("none_on_file");
    expect(output.carrier).toBeNull();
    expect(output.reasons[0]).toMatch(/No carrier with USDOT number 99999998/);
    // The full-history dataset was consulted before concluding.
    expect(output.data_as_of.operating_authority_dataset).toBe(DATASETS.authorityHistory);
  });

  it("an inactive census record is not active and may not haul", async () => {
    serve({ [DATASETS.census]: { body: [PRIVATE_CENSUS] } });
    const { output } = await run({ usdot_number: "80321" });
    expect(output.exists).toBe(true);
    expect(output.active).toBe(false);
    expect(output.may_haul).toBe(false);
    expect(output.reasons.join(" ")).toMatch(/inactive, which means no longer in business/);
  });

  it("an open out-of-service order overrides census-active (RR TRUCKING 3071582)", async () => {
    serve({
      [DATASETS.census]: { body: [RR_CENSUS] },
      [DATASETS.authority]: { body: RR_AUTHORITY },
      [DATASETS.outOfService]: { body: RR_OOS },
    });
    const { output } = await run({ usdot_number: 3071582 });
    expect(output.carrier.census_status).toBe("active");
    expect(output.active).toBe(false);
    expect(output.may_haul).toBe(false);
    expect(output.out_of_service.in_force).toBe(true);
    expect(output.out_of_service.in_force_orders).toEqual([
      { oos_date: "2026-12-20", reason: "Unsatisfactory = Unfit", rescind_date: null, in_force: true },
    ]);
    expect(output.out_of_service.orders).toHaveLength(2);
    expect(output.reasons.join(" ")).toMatch(/out-of-service order dated 2026-12-20 is in force \(reason: Unsatisfactory = Unfit\)/);
  });

  it("an out-of-service order overrides even an active authority", async () => {
    serve({
      [DATASETS.census]: { body: [FEDEX_CENSUS] },
      [DATASETS.authority]: { body: FEDEX_AUTHORITY },
      [DATASETS.outOfService]: { body: [{ dot_number: "239039", oos_date: "2026-12-20", oos_reason: "Imminent hazard" }] },
    });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.for_hire_authority).toBe("active");
    expect(output.may_haul).toBe(false);
    expect(output.active).toBe(false);
  });

  it("an order in force beside an active authority says the sources disagree", async () => {
    serve({
      [DATASETS.census]: { body: [FEDEX_CENSUS] },
      [DATASETS.authority]: { body: FEDEX_AUTHORITY },
      [DATASETS.outOfService]: { body: [{ dot_number: "239039", oos_date: "2025-05-02", oos_reason: "New Entrant Revoked" }] },
    });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.may_haul).toBe(false);
    expect(output.reasons.join(" ")).toMatch(/order and the authority data disagree.*Confirm with FMCSA/);
  });

  it("a Mexico-domiciled private-carrier authority is not for-hire authority", async () => {
    serve({
      [DATASETS.census]: { body: [{ ...PRIVATE_CENSUS, status_code: "A" }] },
      [DATASETS.authority]: {
        body: [
          {
            docket_number: "MX123456",
            usdot_number: "80321",
            op_auth_type: "Mexico Domiciled Private Motor Carrier of Property (Except Household Goods)",
            op_auth_status: "Active",
          },
        ],
      },
    });
    const { output } = await run({ usdot_number: "80321" });
    expect(output.for_hire_authority).toBe("none_active");
    expect(output.may_haul).toBeNull();
    expect(output.reasons.join(" ")).toMatch(/private-carrier authority covers hauling its own goods only/);
    expect(output.reasons.join(" ")).not.toMatch(/None of its operating authority is active/);
  });

  it("a rescinded order is history, not in force", async () => {
    serve({
      [DATASETS.census]: { body: [FEDEX_CENSUS] },
      [DATASETS.authority]: { body: FEDEX_AUTHORITY },
      [DATASETS.outOfService]: { body: [RR_OOS[1]] },
    });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.may_haul).toBe(true);
    expect(output.out_of_service.in_force).toBe(false);
    expect(output.reasons.join(" ")).toMatch(/1 earlier order was rescinded/);
  });

  it("a private carrier with no authority gets a reason, not 'not allowed'", async () => {
    serve({ [DATASETS.census]: { body: [{ ...PRIVATE_CENSUS, status_code: "A" }] } });
    const { output } = await run({ usdot_number: "80321" });
    expect(output.exists).toBe(true);
    expect(output.active).toBe(true);
    expect(output.may_haul).toBeNull();
    expect(output.for_hire_authority).toBe("none_on_file");
    expect(output.reasons.join(" ")).toMatch(/Private carriers hauling their own goods.*need none from FMCSA/);
  });

  it("a for-hire interstate carrier with no authority on file may not haul for hire", async () => {
    serve({ [DATASETS.census]: { body: [{ ...FEDEX_CENSUS, docket1prefix: null, docket1: null }] } });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.may_haul).toBe(false);
    expect(output.reasons.join(" ")).toMatch(/registered as an interstate for-hire carrier, but no operating-authority record/);
  });

  it("broker-only authority does not let a carrier haul", async () => {
    serve({ [DATASETS.census]: { body: [FEDEX_CENSUS] }, [DATASETS.authority]: { body: [FEDEX_AUTHORITY[1]] } });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.for_hire_authority).toBe("broker_or_forwarder_only");
    expect(output.may_haul).toBe(false);
    expect(output.reasons.join(" ")).toMatch(/arranging transport, not hauling/);
  });

  it("falls back to the full-history dataset only when the current one has no row", async () => {
    serve({
      [DATASETS.census]: { body: [FEDEX_CENSUS] },
      [DATASETS.authorityHistory]: { body: [{ ...FEDEX_AUTHORITY[0], cargo_req: "false", bond_file: "true" }] },
    });
    const { output, provenance } = await run({ usdot_number: "239039" });
    expect(output.may_haul).toBe(true);
    expect(output.data_as_of.operating_authority_dataset).toBe(DATASETS.authorityHistory);
    expect(output.operating_authorities[0]).toMatchObject({ cargo_insurance_required: false, bond_on_file: true });
    expect(output.reasons.join(" ")).toMatch(/full-history authority dataset/);
    expect(provenance.datasets).toContain(DATASETS.authorityHistory);
  });

  it("names a carrier from its authority record when the census has none yet", async () => {
    serve({ [DATASETS.authority]: { body: [FEDEX_AUTHORITY[0]] } });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.exists).toBe(true);
    expect(output.active).toBeNull();
    expect(output.may_haul).toBe(true);
    expect(output.carrier).toMatchObject({ legal_name: "FEDEX FREIGHT INC", census_status: null, physical_state: "AR" });
  });

  it("quotes the USDOT number as text for the Motus and out-of-service datasets, a number for the census", async () => {
    serve({});
    await run({ usdot_number: "00239039" });
    const decoded = calls.map((u) => decodeURIComponent(u));
    expect(decoded.find((u) => u.includes(DATASETS.census))).toContain("$where=dot_number=239039&");
    expect(decoded.find((u) => u.includes(DATASETS.authority))).toContain("usdot_number='239039'");
    expect(decoded.find((u) => u.includes(DATASETS.outOfService))).toContain("dot_number='239039'");
  });
});

// ─── Docket and name lookups ─────────────────────────────────────────────────

describe("us-carrier-check docket and name lookups", () => {
  it("resolves a docket number to its USDOT number and gives a verdict", async () => {
    let authorityCalls = 0;
    vi.stubGlobal("fetch", async (input: string) => {
      calls.push(input);
      const headers = { "content-type": "application/json", "last-modified": LAST_MODIFIED };
      if (input.includes(DATASETS.authority)) {
        authorityCalls += 1;
        return new Response(JSON.stringify(FEDEX_AUTHORITY), { headers });
      }
      if (input.includes(DATASETS.census)) return new Response(JSON.stringify([FEDEX_CENSUS]), { headers });
      return new Response("[]", { headers });
    });
    const { output } = await run({ docket_number: "MC-121805" });
    expect(output.result_type).toBe("verdict");
    expect(output.query).toMatchObject({ input_type: "docket_number", value: "MC121805", usdot_number: "239039" });
    expect(output.may_haul).toBe(true);
    expect(authorityCalls).toBe(2);
  });

  it("an unknown docket is exists: false when every source answered", async () => {
    serve({});
    const { output } = await run({ mc_number: "999999999".slice(0, 8) });
    expect(output.exists).toBe(false);
    expect(output.reasons[0]).toMatch(/No carrier with docket number MC99999999/);
  });

  it("an unknown docket with a failed source is unavailable, not a negative", async () => {
    serve({ [DATASETS.census]: { status: 503 } });
    await expect(run({ docket_number: "MC1" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a docket whose Motus leg failed is unavailable, even when the census maps it", async () => {
    let authorityCalls = 0;
    vi.stubGlobal("fetch", async (input: string) => {
      calls.push(input);
      const headers = { "content-type": "application/json", "last-modified": LAST_MODIFIED };
      if (input.includes(DATASETS.authority)) {
        authorityCalls += 1;
        if (authorityCalls === 1) return new Response("unavailable", { status: 503, headers });
        return new Response(JSON.stringify(FEDEX_AUTHORITY), { headers });
      }
      if (input.includes(DATASETS.census)) return new Response(JSON.stringify([FEDEX_CENSUS]), { headers });
      return new Response("[]", { headers });
    });
    await expect(run({ docket_number: "MC121805" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a docket held by several USDOT numbers returns candidates, not a verdict", async () => {
    serve({
      [DATASETS.authority]: {
        body: [
          { docket_number: "MC555", usdot_number: "111", legal_name: "ALPHA HAULING LLC", bus_state_code: "TX", op_auth_status: "Active" },
          { docket_number: "MC555", usdot_number: "222", legal_name: "ALPHA HAULING INC", bus_state_code: "TX", op_auth_status: "Inactive" },
        ],
      },
    });
    const { output } = await run({ docket_number: "MC555" });
    expect(output.result_type).toBe("candidates");
    expect(output.may_haul).toBeNull();
    expect(output.candidates.map((c: { usdot_number: string }) => c.usdot_number)).toEqual(["111", "222"]);
  });

  it("a name search returns candidates, not a verdict", async () => {
    serve({
      [DATASETS.census]: {
        body: [
          { dot_number: "239039", legal_name: "FEDEX FREIGHT INC", dba_name: "FEDEX FREIGHT", phy_city: "HARRISON", phy_state: "AR", phy_country: "US", status_code: "A" },
          { dot_number: "68728", legal_name: "FEDEX FREIGHT EAST INC", phy_city: "HARRISON", phy_state: "AR", phy_country: "US", status_code: "I", phone: "5015550000" },
        ],
      },
    });
    const { output } = await run({ company_name: "FedEx Freight", state: "ar", limit: 5 });
    expect(output.result_type).toBe("candidates");
    expect(output.exists).toBeNull();
    expect(output.active).toBeNull();
    expect(output.may_haul).toBeNull();
    expect(output.for_hire_authority).toBeNull();
    expect(output.out_of_service).toBeNull();
    expect(output.candidates).toEqual([
      { usdot_number: "239039", legal_name: "FEDEX FREIGHT INC", dba_name: "FEDEX FREIGHT", city: "HARRISON", state: "AR", country: "US", census_status: "active" },
      { usdot_number: "68728", legal_name: "FEDEX FREIGHT EAST INC", dba_name: null, city: "HARRISON", state: "AR", country: "US", census_status: "inactive" },
    ]);
    expect(output.reasons[0]).toMatch(/A name search is not a verdict/);
    const url = decodeURIComponent(calls[0]);
    expect(url).toContain("like '%FEDEX FREIGHT%'");
    expect(url).toContain("phy_state='AR'");
    expect(url).toContain("$limit=5");
    expect(calls).toHaveLength(1);
  });

  it("a name with SoQL wildcards and quotes cannot widen or break the query", async () => {
    serve({});
    await run({ company_name: "O'Brien % Sons_" });
    const url = decodeURIComponent(calls[0]);
    expect(url).toContain("like '%O''BRIEN SONS%'");
  });
});

// ─── Input validation (before any call) ──────────────────────────────────────

describe("us-carrier-check input validation", () => {
  const bad: [Record<string, unknown>, RegExp][] = [
    [{}, /^Provide 'usdot_number'/],
    [{ usdot_number: "abc" }, /^'usdot_number' must be/],
    [{ usdot_number: "0" }, /^'usdot_number' must be/],
    [{ usdot_number: "123456789" }, /^'usdot_number' must be/],
    [{ docket_number: "XX12" }, /^'docket_number' must be/],
    [{ company_name: "a!" }, /^'company_name' must be at least 3/],
    [{ company_name: "x".repeat(101) }, /^'company_name' must be at most 100/],
    [{ company_name: "Acme", state: "Texas" }, /^'state' must be a two-letter/],
    [{ company_name: "Acme", limit: "many" }, /^'limit' must be a number/],
  ];

  it.each(bad)("refuses %j without calling upstream", async (input, message) => {
    serve({});
    await expect(run(input)).rejects.toThrow(message);
    expect(calls).toHaveLength(0);
  });

  it("caller-input refusals are not counted against the capability", async () => {
    serve({});
    const err = await run({ usdot_number: "abc" }).catch((e) => e);
    const outcome = outcomeFromError(err);
    expect(outcome.billable).toBe(false);
    expect(outcome.counts_against_capability).toBe(false);
  });

  it("refuses a negative USDOT number", () => {
    expect(() => normalizeUsdot(-239039)).toThrow(/USDOT number/);
    expect(() => normalizeUsdot("-239039")).toThrow(/USDOT number/);
    expect(() => normalizeUsdot(" - 239039")).toThrow(/USDOT number/);
  });

  it("normalises common USDOT and docket spellings", () => {
    expect(normalizeUsdot("DOT# 239039")).toBe("239039");
    expect(normalizeUsdot("US DOT No. 239039")).toBe("239039");
    expect(normalizeUsdot("USDOT-239039")).toBe("239039");
    expect(normalizeUsdot(239039)).toBe("239039");
    expect(normalizeDocket("mc 00121805", null)).toEqual({ prefix: "MC", number: "121805" });
    expect(normalizeDocket("FF-1234", null)).toEqual({ prefix: "FF", number: "1234" });
    expect(normalizeDocket("121805", "MC")).toEqual({ prefix: "MC", number: "121805" });
    expect(() => normalizeDocket("121805", null)).toThrow(/'docket_number' must be/);
    expect(normalizeName("  fedex   freight ")).toBe("FEDEX FREIGHT");
  });
});

// ─── Personal data ───────────────────────────────────────────────────────────

describe("us-carrier-check personal data", () => {
  it("never returns officer names, e-mail, phone, cell phone, fax or street address", async () => {
    serve({ [DATASETS.census]: { body: [FEDEX_CENSUS] }, [DATASETS.authority]: { body: FEDEX_AUTHORITY } });
    const { output } = await run({ usdot_number: "239039" });
    const text = JSON.stringify(output);
    for (const leaked of ["OFFICER ONE EXAMPLE", "OFFICER TWO EXAMPLE", "officer@example.com", "8445215125", "5015550123", "5015550124", "2200 FORWARD DRIVE", "72601"]) {
      expect(text).not.toContain(leaked);
    }
    for (const key of ["company_officer_1", "email_address", "phone", "cell_phone", "fax", "phy_street", "bus_telno"]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });

  it("does not ask the census for those fields", async () => {
    serve({});
    await run({ usdot_number: "239039" });
    const url = decodeURIComponent(calls.find((u) => u.includes(DATASETS.census))!);
    const select = url.match(/\$select=([^&]*)/)![1].split(",");
    for (const f of ["company_officer_1", "company_officer_2", "email_address", "phone", "cell_phone", "fax", "phy_street"]) {
      expect(select).not.toContain(f);
    }
  });

  it("returns a sole trader's legal name as the register publishes it", () => {
    expect(mapCensus(PRIVATE_CENSUS).legal_name).toBe("OLIVER TIRE & RUBBER CO");
    expect(mapCensus(PRIVATE_CENSUS).business_type).toBe("INDIVIDUAL");
  });
});

// ─── Upstream failures ───────────────────────────────────────────────────────

describe("us-carrier-check upstream failures", () => {
  it("[upstream-failure] a 429 from the keyless pool is a retryable upstream condition, unbilled", async () => {
    serve({ [DATASETS.census]: { body: [FEDEX_CENSUS] }, [DATASETS.outOfService]: { status: 429 } });
    const err = await run({ usdot_number: "239039" }).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err.retryable).toBe(true);
    expect(err.message).toMatch(/^Upstream unavailable:/);
    expect(err.message).toMatch(/HTTP 429/);
    const outcome = outcomeFromError(err);
    expect(outcome.failure_class).toBe("provider_unavailable");
    expect(outcome.billable).toBe(false);
    expect(outcome.retryable).toBe(true);
    expect(outcome.fault).toBe("provider");
  });

  it("[upstream-failure] a failed census leg is never read as 'no record'", async () => {
    serve({ [DATASETS.census]: { status: 500 } });
    await expect(run({ usdot_number: "239039" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a failed full-history leg matters only when the current dataset is empty", async () => {
    serve({
      [DATASETS.census]: { body: [FEDEX_CENSUS] },
      [DATASETS.authority]: { body: FEDEX_AUTHORITY },
      [DATASETS.authorityHistory]: { status: 503 },
    });
    const { output } = await run({ usdot_number: "239039" });
    expect(output.may_haul).toBe(true);

    serve({ [DATASETS.census]: { body: [FEDEX_CENSUS] }, [DATASETS.authorityHistory]: { status: 503 } });
    await expect(run({ usdot_number: "239039" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("a network error or a non-list reply is unavailable", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(run({ usdot_number: "239039" })).rejects.toBeInstanceOf(UpstreamUnavailableError);

    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: true, message: "query error" }), { status: 200 }));
    const err = await run({ company_name: "Acme" }).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).not.toMatch(/not found|invalid|missing|required/i);
  });
});

// ─── Pure helpers ────────────────────────────────────────────────────────────

describe("us-carrier-check helpers", () => {
  it("classifies authority types", () => {
    expect(authorityClass("Motor Carrier of Property (Except Household Goods)")).toBe("carrier");
    expect(authorityClass("Mexico Domiciled Private Motor Carrier of Property (Except Household Goods)")).toBe("private_carrier");
    expect(authorityClass("Emergency Temporary Authority")).toBe("carrier");
    expect(authorityClass("Broker of Household Goods")).toBe("broker");
    expect(authorityClass("Freight Forwarder of Property")).toBe("freight_forwarder");
    expect(authorityClass(null)).toBe("other");
  });

  it("records with only inactive authority are not allowed to haul", () => {
    const v = decide(
      "1",
      mapCensus({ ...FEDEX_CENSUS, dot_number: "1" }),
      [{ docket_number: "MC1", authority_type: "Motor Carrier of Property (Except Household Goods)", authority_class: "carrier", status: "Inactive" } as any],
      [],
      false,
    );
    expect(v.for_hire_authority).toBe("none_active");
    expect(v.may_haul).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/None of its operating authority is active \(status: Inactive\)/);
  });
});
