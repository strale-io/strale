/**
 * Which addresses in open place data may be returned as a business's email.
 *
 * Many businesses in the data are one person, and many publish a private
 * mailbox (an address at Gmail, or anna.berg@ at the firm's own domain). A
 * person's address must never be the default outcome, so this is an allowlist
 * and not a name detector, as in domain-contact-extract: an address passes
 * only when every part of what stands before the @ is shown to be about the
 * business. Anything else is left out and counted. The rule is the same for
 * free mail and for a business's own domain.
 */

/** Words for a mailbox or department, in the languages the data has most of. */
const ROLE_WORDS = new Set(
  `about accounts accounting admin administracao administracion administration administrator administrativo agenda
  aloha appointment appointments assistance atencion atendimento ateliers bestellung billing biuro booking bookings
  buero buro careers central cita citas cliente clientes comercial commercial communication comms compras concierge contabilidade
  contact contacto contactus contador contato contatos contatti contactanos customer customercare customerservice
  delivery desk direccion direction director email empfang enquire enquiries enquiry ekonomi events eventos export
  faktura feedback finance financeiro frontdesk frontoffice general gerencia gerente group hallo hej hei hej hello help helpdesk hi
  hola hr info infos information informacion informacoes informatie inbox inquiries inquiry international invoice invoices
  jobs kansli kasse kontakt kontor kundservice kundtjanst kundenservice legal mail mailbox management manager marketing
  media newsletter office offices oficina online operations order orders ordini parts pedidos post postmaster praxis
  prenotazioni presse press procurement purchasing receptie reception recepcao recepcion receptionist recruitment redaktion
  rental rentals reservas reservation reservations reservering reservierung rezeption ricevimento sac sales social sociales secretaria
  secretariat secretary sekretariat service services servicio servicios shop shopping store studio suporte support team
  termin termine trade vendas ventas verkauf vertrieb verkoop verwaltung web webmaster webshop welcome zentrale`
    .split(/\s+/),
);

/** Joining words that are nobody's name ("Le", "Van", "Das" and "My" are). */
const GLUE = new Set(["and", "for", "our", "the", "your"]);

/** Stems long and plain enough to mean a kind of business wherever they stand. */
const TRADE_STEMS =
  `academia academy accountan advocac advogad abogad agency anwalt apartment apotek apothek architect assessoria
  attorney autohaus automotive autoservice backpacker bakery banquet barbearia barbershop bedandbreakfast beauty
  boulangerie brasserie brewery builders cafe cafeteri carpentry carrepair carwash catering center centre centro
  childcare chiropract churrasc cleaning clinic clinique coffee confeitaria construct consult cosmetic cuisine daycare
  dental dentaire dentist denture design drainage electric elektriker eletric escuela escola estetica estudio fashion
  fisioterap fitness flooring florist friseur frisor furniture garage grooming guesthouse hairdress handyman heating
  hospital hostal hostel hotel immobilien imobiliaria insurance interior jeweller jewelry kindergarten klinik kosmetik
  landscap lanchonete laundry lavanderia locksmith logistic massage mecanica medical medicina museum nutrition odonto
  optician orthodont osteopat padaria panaderia parfum parking pasteleria patisserie peluqueria perfumaria
  pharma photography physio pilates pizza plumbing plumber pousada preschool printing properties property realestate
  rechtsanw refrigera remodel removals repair residence resort restauran ristorante roofing skincare sorveteria steak
  steuerberat supermarket supermercado takeaway tandhals tandklinik tandlak tandvard tattoo tecnolog therap tourism
  training transport trattoria tutoring upholster veterin wellness workshop zahnarzt zahnpraxis zahnmed`.split(/\s+/);

/** Stems that also start names (Cafer, Pizzarro, Centrella): only the word itself counts, or its plural. */
const WHOLE_WORD = new Set(["cafe", "center", "centre", "centro", "hostel", "hotel", "pizza", "steak"]);

const plain = (s: string): string =>
  s.toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]+/g, " ").trim();

const SYNTAX = /^[a-z0-9][a-z0-9._%-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

const isTrade = (word: string): boolean => TRADE_STEMS.some((stem) => word === stem || word === `${stem}s`);
/** A word of the business's name: stems are cut short there ("fisioterapia"). */
const isTradeInName = (word: string): boolean => isTrade(word) || TRADE_STEMS.some((stem) => !WHOLE_WORD.has(stem) && word.startsWith(stem));

/**
 * The business's name, or its beginning once that says what it does ("Hotel
 * Anna" of "Hotel Anna Berlin"), written as one word. "Anna" alone is not one.
 */
function namesOfFirm(name: string): Set<string> {
  const words = plain(name).split(" ").filter(Boolean);
  const runs = new Set<string>();
  let trade = false;
  for (let i = 0; i < words.length; i++) {
    trade ||= isTradeInName(words[i]);
    if (trade) runs.add(words.slice(0, i + 1).join(""));
  }
  return runs;
}

/** The address in lower case when it is shown to be the business's own, otherwise null. */
export function businessEmail(raw: string, businessName: string): string | null {
  const email = raw.trim().replace(/^mailto:/i, "").toLowerCase();
  if (email.length > 254 || !SYNTAX.test(email)) return null;
  const parts = email.slice(0, email.indexOf("@")).split(/[^a-z]+/).filter(Boolean);
  const nameWords = new Set(plain(businessName).split(" "));
  const firm = namesOfFirm(businessName);
  // "sales" is a mailbox, and also a surname: in the business's name it is the name.
  const role = (word: string) => ROLE_WORDS.has(word) && !nameWords.has(word);
  const aboutFirm = (part: string) => {
    if (role(part) || firm.has(part) || isTrade(part)) return true;
    // Two words in one: "infohotel", "gbgdental", "kontakttandvard". What stands beside
    // the trade word is a mailbox, a joining word, or initials: three letters without a vowel.
    const beside = (word: string) => role(word) || GLUE.has(word);
    return [...Array(part.length).keys()].slice(1).some((i) => {
      const before = part.slice(0, i), after = part.slice(i);
      return ((isTrade(after) || firm.has(after)) && beside(before)) || (isTrade(after) && /^[^aeiouy]{2,3}$/.test(before)) || (isTrade(before) && beside(after));
    });
  };
  return parts.length > 0 && parts.every(aboutFirm) ? email : null;
}
