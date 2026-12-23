/**
 * Values corrected in the 2026-12-23 source check of three fixed tables: data
 * protection authorities, Incoterms 2020 and software licences. The sources are
 * named next to each table; every assertion fails on the value it replaced.
 */
import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import { DPA_DIRECTORY, DPA_DIRECTORY_AS_OF } from "./data-protection-authority-lookup.js";
import { INCOTERMS_AS_OF } from "./incoterms-explain.js";
import { LICENSES, LICENSES_AS_OF } from "./license-compatibility-check.js";

const run = async (slug: string, input: Record<string, unknown>) =>
  ((await getDirectExecutor(slug)!(input as never)) as { output: any }).output;

describe("data-protection-authority-lookup (EDPB members page and authorities' own sites)", () => {
  it("names the day of the check", () => expect(DPA_DIRECTORY_AS_OF).toBe("2026-12-23"));

  it.each([
    ["EE", { phone: "+372 627 4135" }],
    ["HU", { contact_email: "ugyfelszolgalat@naih.hu" }],
    ["IS", { contact_email: "postur@personuvernd.is" }],
    ["IT", { contact_email: "protocollo@gpdp.it" }],
    ["CZ", { website: "https://uoou.gov.cz" }],
    ["CY", { website: "https://www.gov.cy/dataprotection/" }],
  ])("%s contact details", async (country_code, expected) => {
    expect(await run("data-protection-authority-lookup", { country_code })).toMatchObject(expected);
  });

  it("the Dutch PO box postcode is not given for the street address", async () => {
    const { address } = await run("data-protection-authority-lookup", { country_code: "NL" });
    expect(address).toMatch(/PO Box 93374, 2509 AJ/);
    expect(address).toMatch(/Hoge Nieuwstraat 8, 2514 EL/);
  });

  it.each([
    ["AT", "dsb.gv.at/eingabe"], ["BG", "lodging-complaints"], ["CY", "lodge-a-complaint"], ["CZ", "stiznost"],
    ["EE", "kaebus"], ["ES", "sedeaepd.gob.es"], ["FI", "report-of-fault"], ["FR", "adresser-une-plainte"],
    ["GR", "wizard_kataggelion"], ["HR", "zahtjev"], ["HU", "online-ugyinditas"], ["IS", "kvortun"],
    ["LI", "formulare"], ["LT", "handling-of-complaints"], ["LV", "complaint-concerning"], ["MT", "file-a-complaint"],
    ["NL", "submitting-a-tip-off"], ["NO", "how-to-complain"], ["PL", "/en/681/2080"], ["PT", "participacoes"],
    ["RO", "Plangeri_pagina_principala"], ["SE", "report-incorrect-processing"], ["SI", "how-to-file"], ["SK", "podavanie-navrhu"],
  ])("%s has its current complaint page", async (country_code, part) => {
    expect((await run("data-protection-authority-lookup", { country_code })).complaint_url).toContain(part);
  });

  it("covers the 30 EU/EEA countries; only Germany has no single complaint page", () => {
    expect(Object.keys(DPA_DIRECTORY)).toHaveLength(30);
    expect(Object.values(DPA_DIRECTORY).filter((d) => d.complaint_url === null).map((d) => d.country_code)).toEqual(["DE"]);
  });
});

describe("incoterms-explain (ICC public summary of Incoterms 2020)", () => {
  const term = async (incoterm: string) => (await run("incoterms-explain", { incoterm })).incoterm;
  it("names the day of the check", () => expect(INCOTERMS_AS_OF).toBe("2026-12-23"));

  it.each(["CPT", "CIP", "CFR", "CIF"])("%s: the seller pays freight, but does not bear all costs to destination", async (code) => {
    const duties = (await term(code)).seller_obligations.join("\n");
    expect(duties).not.toMatch(/Bear (all )?costs/);
    expect(duties).toMatch(/Pay the freight.*delivery and risk pass earlier/);
  });

  it("FCA covers the on-board bill of lading option added in 2020", async () => {
    const t = await term("FCA");
    expect(t.buyer_obligations.join("\n")).toMatch(/instruct the carrier to issue an on-board bill of lading to the seller/);
    expect(t.seller_obligations.join("\n")).toMatch(/on-board bill of lading/);
  });

  it("FAS: the seller clears export, not only assists", async () => {
    const duties = (await term("FAS")).seller_obligations.join("\n");
    expect(duties).toMatch(/Clear goods for export/);
    expect(duties).not.toMatch(/assist with export/);
  });

  it.each([["FCA", "buyer_obligations"], ["DAP", "seller_obligations"], ["DPU", "seller_obligations"], ["DDP", "seller_obligations"]])(
    "%s allows own transport", async (code, side) => {
      expect((await term(code))[side].join("\n")).toMatch(/own transport/);
    });
});

describe("license-compatibility-check (SPDX License List 4103e93)", () => {
  const check = (licenses: string[], use_case: string) => run("license-compatibility-check", { licenses, use_case });
  it("names the day of the check", () => expect(LICENSES_AS_OF).toBe("2026-12-23"));

  it.each(["GPL-2.0-only", "GPL-2.0-or-later", "GPL-3.0-only", "GPL-3.0-or-later"])("%s: SaaS use is not distribution, and the two verdicts agree", async (id) => {
    const out = await check([id], "saas");
    expect(out.compatible).toBe(true);
    expect(out.licenses_analyzed[0].compatible_with_use_case).toBe(true);
  });

  it("AGPL still conflicts with SaaS, and the reason names the condition (a modified version)", async () => {
    const out = await check(["AGPL-3.0-only"], "saas");
    expect(out.compatible).toBe(false);
    expect(out.licenses_analyzed[0].compatible_with_use_case).toBe(false);
    expect(out.conflicts[0].reason).toMatch(/if you run a modified version/);
  });

  it("'bsl' is ambiguous and is not guessed; the two SPDX ids resolve", async () => {
    const guess = await check(["bsl"], "commercial");
    expect(guess.licenses_analyzed[0]).toMatchObject({ spdx_id: "bsl", type: "unknown" });
    expect(guess.compatible).toBe(false);
    expect((await check(["BSL-1.0"], "commercial")).compatible).toBe(true);
    expect((await check(["BUSL-1.1"], "commercial")).licenses_analyzed[0].type).toBe("proprietary");
  });

  it("'public domain' is not a licence id", async () => {
    expect((await check(["public domain"], "commercial")).licenses_analyzed[0].type).toBe("unknown");
  });

  it("LGPL-2.1, the deprecated SPDX id, is known", async () => {
    expect((await check(["LGPL-2.1"], "commercial")).licenses_analyzed[0].spdx_id).toBe("LGPL-2.1-only");
  });

  it.each([["bsd", "BSD-2-Clause"], ["lgpl", "LGPL-3.0-only"], ["agpl", "AGPL-3.0-only"], ["Apache", "Apache-2.0"], ["mpl", "MPL-2.0"]])(
    "'%s' without a version says %s was assumed", async (input, id) => {
      const { warnings } = await check([input], "internal");
      expect(warnings).toContainEqual(expect.stringContaining(`names no version; ${id} was assumed`));
    });

  it("exact ids carry no such warning", async () => {
    expect((await check(["MIT", "Apache-2.0"], "commercial")).warnings).toEqual([]);
  });

  // The manifest limitation names these pairs as unchecked. If one starts to conflict, update that text.
  it.each([["GPL-2.0-only", "GPL-3.0-or-later"], ["GPL-2.0-only", "LGPL-3.0-only"], ["GPL-2.0-only", "AGPL-3.0-only"],
    ["CDDL-1.0", "GPL-2.0-only"], ["EPL-2.0", "GPL-3.0-only"], ["SSPL-1.0", "GPL-3.0-only"], ["BUSL-1.1", "AGPL-3.0-only"]])(
    "%s with %s has no pair rule", async (...pair) => {
      expect((await check(pair, "open-source")).conflicts).toEqual([]);
    });

  it.each(["CDDL-1.0", "SSPL-1.0", "Elastic-2.0"])("%s contains a patent grant", (id) => {
    expect(LICENSES[id].patentGrant).toBe(true);
  });
});
