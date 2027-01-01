import { describe, expect, it } from "vitest";
import { businessEmail } from "./business-email.js";

/** First names from many countries, those that are also words (Grace, Rose, My, Le) among them. */
const FIRST_NAMES =
  `ola kari anna ana eva ida bo jo li my le du an van kim per pia ann mia leo lea max jan tom ben sam joe ali ahmed omar
  fatima cafer mehmet yusuf ayse emre john mary james sarah grace rose dawn mark bill rob will art heidi hila laura lars
  sven nils astrid signe maria jose juan luis carmen pilar dolores angel jesus sofia victoria florence paris austin
  charlotte sydney santiago antonio joao pedro paulo lourdes giulia marco luca andrea hans klaus uwe ute jens petra
  pierre marie claire jean yves raj priya amit sunita wei ming yuki kenji hiroshi minjun olga ivan igor wanjiku otieno`.split(/\s+/);

// Every firm, person and address here is made up.
describe("businessEmail", () => {
  it.each([
    ["info@nordtand.example.se", "Nordtand"],
    ["INFO@nordtand.example.se ", "Nordtand"],
    ["mailto:booking@harbour.example.com", "Harbour Hotel"],
    ["post@nordmannror.example.no", "Nordmann Rør"],
    ["info24@harbour.example.com", "Harbour Hotel"],
    ["harbourhotel@gmail.com", "Harbour Hotel"],
    ["cafeartigas@gmail.com", "Café Artigas"],
    ["gbgdental@example.com", "GBG Dental"],
    ["kontakt.tandklinik@example.com", "Nordtand"],
    ["infohotel@example.com", "Nordtand"],
  ])("returns %s for %s", (email, name) => {
    expect(businessEmail(email, name)).toBe(email.trim().replace("mailto:", "").toLowerCase());
  });

  it.each([
    ["anna.berg@nordtand.example.se", "Nordtand"],
    ["annaberg71@gmail.com", "Nordtand"],
    // The firm carries the owner's name: the address is still the owner's.
    ["ola@nordmannror.example.no", "Nordmann Rør"],
    ["ola@gmail.com", "Ola Nordmann Bygg"],
    ["ola.nordmann@gmail.com", "Nordmann Bygg"],
    ["olanordmann@gmail.com", "Nordmann Bygg"],
    ["anna.berg@gmail.com", "Anna Berg Hair Salon"],
    ["annaberg@example.com", "Anna Berg"],
    ["v.castroadvogado@gmail.com", "Castro Advogado"],
    ["vcastroadvogado@gmail.com", "Vera Castro Advogado"],
    ["post.anna@example.no", "Anna"],
    ["info.nordmann@example.no", "Nordmann Dental"],
    // A surname that is also the word for a mailbox or a trade.
    ["cafer@gmail.com", "Yilmaz Kuafor"],
    ["cafer@gmail.com", "Cafer Kuafor"],
    ["pizzarro@gmail.com", "Nordtand"],
    ["centrella@gmail.com", "Centrella Plumbing"],
    ["annaburger@gmx.de", "Anna Burger"],
    ["tom.burger@example.com", "Nordtand"],
    ["maria.sales@example.com", "Maria Sales Clinic"],
    ["sales@gmail.com", "Maria Sales Clinic"],
    // A trade, a town or initials beside a name do not make it the firm's.
    ["annabergdental@gmail.com", "City Smiles"],
    ["evadental@gmail.com", "City Smiles"],
    ["sofia.info@example.com", "Nordtand"],
    ["bo.info@example.com", "Nordtand"],
    ["j.hotel@example.com", "Nordtand"],
    ["info+anna@example.com", "Nordtand"],
    ["ab@example.com", "Nordtand"],
    ["12345@example.com", "Nordtand"],
  ])("leaves out %s for %s", (email, name) => {
    expect(businessEmail(email, name)).toBeNull();
  });

  it("leaves out a first name wherever it stands, the firm's own name included", () => {
    const returned = FIRST_NAMES.flatMap((n) => [
      [n, "Nordtand"], [n, `${n} Dental`], [`post.${n}`, `${n} Dental`], [`info${n}`, `${n} Dental`], [`${n}.dental`, `Dental ${n} Berg`],
      [`${n}.nordmann`, `${n} Nordmann Dental`], [`${n}nordmann`, `${n} Nordmann Dental`], [`${n}.info`, "Nordtand"],
    ]).filter(([local, name]) => businessEmail(`${local}@example.com`, name));
    expect(returned).toEqual([]);
  });

  it("leaves out what is not an address", () => {
    for (const raw of ["", "info", "info@", "info@localhost", "info@a b.com", "https://example.com/info"]) expect(businessEmail(raw, "Nordtand")).toBeNull();
  });
});
