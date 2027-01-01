import { describe, expect, it } from "vitest";
import { businessEmail } from "./business-email.js";

const at = (email: string, name: string, ...places: string[]) => businessEmail(email, { name, places });

// Every firm, person and address here is made up.
describe("businessEmail", () => {
  it.each([
    ["info@nordtand.example.se", "Nordtand"],
    ["INFO@nordtand.example.se ", "Nordtand"],
    ["mailto:booking@harbour.example.com", "Harbour Hotel"],
    ["reception.goteborg@harbour.example.com", "Harbour Hotel"],
    ["harbourhotel@gmail.com", "Harbour Hotel"],
    ["nordtand.kontakt@gmail.com", "Nordtand"],
    ["gbgdental@example.com", "GBG Dental"],
  ])("returns %s for %s", (email, name) => {
    expect(at(email, name, "Göteborg")).toBe(email.trim().replace("mailto:", "").toLowerCase());
  });

  it.each([
    ["anna.berg@nordtand.example.se", "Nordtand"],
    ["anna@nordtand.example.se", "Nordtand"],
    ["annaberg71@gmail.com", "Nordtand"],
    // The firm carries the owner's name: the address is still the owner's.
    ["anna.berg@gmail.com", "Anna Berg Hair Salon"],
    ["annaberg@example.com", "Anna Berg"],
    // A surname that is also the word for a mailbox, a trade or a town.
    ["maria.sales@example.com", "Maria Sales Clinic"],
    ["tom.burger@example.com", "Nordtand"],
    ["jack.london@example.com", "Nordtand"],
    // A trade written into a name does not make it the firm's.
    ["annabergdental@gmail.com", "City Smiles"],
    ["ab@example.com", "Nordtand"],
    ["12345@example.com", "Nordtand"],
  ])("leaves out %s for %s", (email, name) => {
    expect(at(email, name, "London")).toBeNull();
  });

  it("leaves out what is not an address", () => {
    for (const raw of ["", "info", "info@", "info@localhost", "info@a b.com", "https://example.com/info"]) expect(at(raw, "Nordtand")).toBeNull();
  });
});
