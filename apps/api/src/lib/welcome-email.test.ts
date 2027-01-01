import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<{ text: string; html: string }> = [];
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (mail: { text: string; html: string }) => {
        sent.push(mail);
        return { error: null };
      },
    };
  },
}));

const dbState: { fail: boolean; rows: Array<{ slug: string; priceCents: number }> } = { fail: false, rows: [] };
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (dbState.fail) throw new Error("db down");
          return String((table as { [k: symbol]: unknown })[Symbol.for("drizzle:Name")]) === "solutions" ? [] : dbState.rows;
        },
      }),
    }),
  }),
}));

process.env.RESEND_API_KEY = "re_test_placeholder";
const { sendWelcomeEmail } = await import("./welcome-email.js");
const { resetUpgradePricesForTest } = await import("./do/upgrade.js");

async function welcome(): Promise<{ text: string; html: string }> {
  await sendWelcomeEmail("someone@customer.test", "sk_live_placeholder", 200);
  expect(sent).toHaveLength(1);
  return sent[0]!;
}

// The email said €0.02, €0.05 and €0.15 whatever the tools cost.
describe("prices in the welcome email", () => {
  beforeEach(() => {
    sent.length = 0;
    resetUpgradePricesForTest();
    dbState.fail = false;
    dbState.rows = [
      { slug: "sanctions-check", priceCents: 37 },
      { slug: "uk-company-data", priceCents: 41 },
      { slug: "package-security-audit", priceCents: 43 },
    ];
  });

  it("shows each example at its live price, and no other", async () => {
    const { text, html } = await welcome();
    expect(text).toContain("THREE MORE THINGS TO TRY (paid from your €2.00 trial credits):");
    expect(text).toContain("1. Screen a name against sanctions lists (€0.37):\ncurl");
    expect(text).toContain("2. Look up a UK company (€0.41):\ncurl");
    expect(text).toContain("3. Audit an npm package for vulnerabilities (€0.43):\ncurl");
    expect(html).toContain("Three more things to try");
    expect(html).toContain("Paid from your €2.00 trial credits.");
    for (const body of [text, html]) {
      expect([...new Set(body.match(/€\d+\.\d\d/g))].sort()).toEqual(["€0.37", "€0.41", "€0.43", "€2.00"]);
    }
  });

  it("leaves out an example whose price is not known, and counts the rest", async () => {
    dbState.rows = dbState.rows.filter((r) => r.slug !== "uk-company-data");
    const { text, html } = await welcome();
    expect(text).toContain("TWO MORE THINGS TO TRY");
    expect(text).toContain("2. Audit an npm package for vulnerabilities (€0.43)");
    expect(html).toContain("Two more things to try");
    for (const body of [text, html]) expect(body).not.toMatch(/uk-company-data|UK company/i);
  });

  it("is still sent, without paid examples, when no price can be read", async () => {
    dbState.fail = true;
    const { text, html } = await welcome();
    for (const body of [text, html]) {
      expect(body).toContain("sk_live_placeholder");
      expect(body).toContain("iban-validate");
      expect(body).toContain("https://strale.io");
      expect(body).not.toMatch(/€|more things? to try|sanctions-check|undefined/i);
    }
  });
});
