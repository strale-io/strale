import { describe, expect, it } from "vitest";
import { businessEmail } from "./business-email.js";

/** First names from many countries, those that are also words (Grace, Rose, My, Le) among them. */
const FIRST_NAMES =
  `ola kari anna ana eva ida bo jo li my le du an van kim per pia ann mia leo lea max jan tom ben sam joe ali ahmed omar
  fatima cafer mehmet yusuf ayse emre john mary james sarah grace rose dawn mark bill rob will art heidi hila laura lars
  sven nils astrid signe maria jose juan luis carmen pilar dolores angel jesus sofia victoria florence paris austin
  charlotte sydney santiago antonio joao pedro paulo lourdes giulia marco luca andrea hans klaus uwe ute jens petra
  pierre marie claire jean yves raj priya amit sunita wei ming yuki kenji hiroshi minjun olga ivan igor wanjiku otieno`.split(/\s+/);

/** Surnames that are a word for a trade, a mailbox or a place, or begin or end as one. */
const SURNAMES =
  `escola escolar escolano escolà parkington parking coffee hospital medicina pousada anwalt abogado advogado pilates center
  centrella centeno pizza pizzarro hotelling hostalet dentici dentale dentler restivo cafer cafiero cafferty salon salonen
  barber plumber clinch clinico bakerman baker brewer cateringa garage garages museum resort laundry kosmetikos estetico
  fittness housemann designori designer tattoon parfumi steakley steak studioso consultores therapon trainor training
  tecnologo academia academico estudio padariaz klinikov apotheker architekt friseur frisor tandlakare zahnarzt dentist
  dentista rechtsanwalt steuerberater cook mason taylor barbero peluquero carpenter butcher florist jeweller`.split(/\s+/);

const MAIL_SERVICES = `gmail.com googlemail.com gmail.com.br gamil.com hotmail.co.uk outlook.com yahoo.com.br icloud.com me.com gmx.de web.de
  t-online.de uol.com.br terra.com.br adv.oabsp.org.br btinternet.com telia.com austin.rr.com qq.com protonmail.com`.split(/\s+/);

// Every firm, person and address here is made up.
describe("businessEmail", () => {
  it.each([
    ["info@nordtand.example.se", "Nordtand"],
    ["INFO@nordtand.example.se ", "Nordtand"],
    ["mailto:booking@harbour.example.com", "Harbour Hotel"],
    ["post@nordmannror.example.no", "Nordmann Rør"],
    ["info24@harbour.example.com", "Harbour Hotel"],
    ["support@harbour.example.com", "Harbour Hotel"],
    ["clinicadental@example.com", "Nordtand"],
    ["kontakt.tandklinik@example.com", "Nordtand"],
    ["infohotel@example.com", "Nordtand"],
    ["harbourhotel@example.com", "Harbour Hotel"],
    // At a mail service: the firm's own name, alone or beside a mailbox word.
    ["harbourhotel@gmail.com", "Harbour Hotel"],
    ["harbourhotel24@gmail.com", "Harbour Hotel London"],
    ["theharbourhotel@gmail.com", "Harbour Hotel"],
    ["info.harbourhotel@gmail.com", "Harbour Hotel"],
    ["cafeartigas@gmail.com", "Café Artigas"],
    ["gbgdental@hotmail.com", "GBG Dental"],
    // What remains, and is said so in the manifest: a firm named after its owner, by its whole name.
    ["annabergclinic@gmail.com", "Anna Berg Clinic"],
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
    ["annaberg@gmail.com", "Anna Berg Clinic"],
    ["annaberg@example.com", "Anna Berg"],
    // One person and a profession, not a firm.
    ["annabergdentist@gmail.com", "Anna Berg Dentist"],
    ["veracastroadvogada@gmail.com", "Vera Castro Advogada"],
    ["vcastroadvogado@gmail.com", "Vera Castro Advogado"],
    ["post.anna@example.no", "Anna"],
    ["info.nordmann@example.no", "Nordmann Dental"],
    // A surname that is also the word for a mailbox.
    ["maria.sales@example.com", "Maria Sales Clinic"],
    ["sales@example.com", "Maria Sales Clinic"],
    // The surnames the second review got through.
    ["joseescolano@gmail.com", "José Escolano"],
    ["martaescolar@gmail.com", "Marta Escolar Psicóloga"],
    ["escolano@example.com", "José Escolano"],
    // A trade, a town or initials beside a name do not make it the firm's.
    ["annabergdental@gmail.com", "City Smiles"],
    ["annabergdental@example.com", "City Smiles"],
    ["evadental@gmail.com", "City Smiles"],
    ["jmbdental@example.com", "City Smiles"],
    ["sofia.info@example.com", "Nordtand"],
    ["bo.info@example.com", "Nordtand"],
    ["j.hotel@example.com", "Nordtand"],
    ["info+anna@example.com", "Nordtand"],
    ["ab@example.com", "Nordtand"],
    ["12345@example.com", "Nordtand"],
  ])("leaves out %s for %s", (email, name) => {
    expect(businessEmail(email, name)).toBeNull();
  });

  it.each(MAIL_SERVICES)("returns nothing general from %s, where the address can be anyone's", (domain) => {
    for (const local of ["info", "support", "suporte", "eventos", "hotel", "clinicadental", "infohotel", "contact.hotel"]) {
      expect(businessEmail(`${local}@${domain}`, "Harbour Hotel"), local).toBeNull();
    }
    expect(businessEmail(`harbourhotel@${domain}`, "Harbour Hotel")).not.toBeNull();
    expect(businessEmail(`harbourhotel@${domain}`, "City Smiles")).toBeNull();
  });

  it.each(SURNAMES)("does not take a person called %s for a firm", (raw) => {
    const s = raw.normalize("NFKD").replace(/[^a-z]/g, "");
    const returned = [raw, `José ${raw}`, `José ${raw} Psicóloga`, `${raw} José`, `José ${raw} Dental`, "City Smiles"].flatMap((name) =>
      [s, `jose${s}`, `jose.${s}`, `j${s}`, `${s}jose`, `info${s}`, `${s}.info`].flatMap((local) =>
        ["gmail.com", "example.com"].map((domain) => [`${local}@${domain}`, name])))
      .filter(([email, name]) => businessEmail(email, name));
    expect(returned).toEqual([]);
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
