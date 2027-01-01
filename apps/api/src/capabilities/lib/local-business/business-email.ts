/**
 * Which addresses in open place data may be returned as a business's email.
 *
 * Many businesses in the data are one person, and many publish a private
 * mailbox (an address at Gmail, or anna.berg@ at the firm's own domain). A
 * person's address must never be the default outcome, so this is an allowlist
 * and not a name detector, as in domain-contact-extract: an address passes
 * only when every part of what stands before the @ is one of
 *
 *   - a listed word for a mailbox ("info") or for a kind of firm ("hotel"), or
 *   - the firm's own name, once that says it is a firm ("harbourhotel").
 *
 * At a mail service anyone can use, the firm's own name has to be there:
 * support@gmail.com is nobody's that we can tell. Anything else is left out and
 * counted. What remains: a firm named after its owner ("Anna Berg Clinic") keeps
 * the address that spells that whole name, trade included.
 *
 * Words count only as listed, never by how they begin: Escolano, Parkington and
 * Hotelling are people.
 */

/** Words for a mailbox or department, in the languages the data has most of. */
const ROLE_WORDS = new Set(
  `about accounts accounting admin administracao administracion administration administrator administrativo agenda
  aloha appointment appointments assistance atencion atendimento ateliers bestellung billing biuro booking bookings
  buero buro careers central cita citas cliente clientes comercial commercial communication comms compras concierge contabilidade
  contact contacto contactus contador contato contatos contatti contactanos customer customercare customerservice
  delivery desk direccion direction director email empfang enquire enquiries enquiry ekonomi events eventos export
  faktura feedback finance financeiro frontdesk frontoffice general gerencia gerente group hallo hej hei hello help helpdesk hi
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

/**
 * Words that say a name is a firm's. Each form is listed, and two kinds are kept
 * out on purpose: words that are also surnames (Coffee, Hospital, Medicina,
 * Pousada, Anwalt, Abogado, Pilates, Center, Pizza, Escola, Salon), and words for
 * one person's profession (dentist, advogado, Friseur), which make "Anna Berg,
 * dentist" no less a person.
 */
const FIRM_WORDS = new Set(
  `abogados advocacia advogados anwaltskanzlei apartamentos apartments assessoria attorneys autohaus bakery barbearia barbershop
  boulangerie brasserie brewery cafe cafeteria carwash catering childcare chiropractic churrascaria cleaning clinic clinica clinicas
  clinics clinique confeitaria construction consultancy consulting consultoria consultorio cosmetics cosmeticos daycare dental
  dentallabor dentistry electrical estetica fisioterapia fitness fitnessstudio flooring friseursalon frisorsalong furniture guesthouse
  hairdressing handyman heating hospitality hostel hotel hoteles hotell hotels imobiliaria immobilien insurance kindergarten klinik
  kosmetikstudio lanchonete landscaping lavanderia logistics odontologia odontologica orthodontics osteopathy padaria panaderia
  pasteleria patisserie peluqueria peluquerias perfumaria pharmacy photography physiotherapie physiotherapy pizzaria pizzeria pizzerias
  plumbing preschool rechtsanwalte rechtsanwaltskanzlei refrigeracao remodeling removals restaurang restaurangen restaurant restaurante
  restaurantes restaurants ristorante roofing skincare sorveteria steakhouse steuerberatung supermarket supermercado takeaway
  tandklinik tandkliniken tandlakarna tandvard tandvarden trattoria upholstery zahnarzte zahnarztpraxis zahnmedizin`.split(/\s+/),
);

/**
 * Mail services with an address for anyone, by a label of the domain, so that
 * gmail.com.br, austin.rr.com and the common misspellings count. An own domain
 * that happens to have such a label loses only its general mailboxes.
 */
const SHARED_MAIL = new Set(
  `gmail gamil gmai gmail1 gmal gmial gmil gnail googlemail hotmail hotmai hotmial homail outlook outlok live msn passport yahoo yaho ymail
  rocketmail icloud me mac aol aim gmx web mail email freenet arcor online t-online posteo mailbox proton protonmail pm tutanota tuta
  zoho yandex qq 163 126 sina naver daum hanmail rediff rediffmail sify uol bol terra ig globo globomail r7 zipmail oi oabsp oab aasp icam
  telefonica movistar ono orange wanadoo free laposte sfr neuf libero virgilio tiscali alice tin telia bredband bredbandsbolaget comhem
  spray tele2 telenor online passagen glocalnet swipnet home ownit btinternet btopenworld btconnect sky virginmedia virgin talktalk ntlworld blueyonder
  plusnet tesco fsnet freeserve supanet rr att sbcglobal bellsouth comcast verizon cox charter earthlink juno netzero optonline roadrunner
  swbell pacbell ameritech shaw rogers bell sympatico telus bigpond optusnet xtra ziggo kpnmail planet hetnet casema upcmail chello skynet telenet bluewin
  safaricom airtel africaonline wananchi kenyaweb accesskenya inboxbear getimel mail2world hushmail fastmail`.split(/\s+/),
);

const plain = (s: string): string =>
  s.toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]+/g, " ").trim();

const SYNTAX = /^[a-z0-9][a-z0-9._%-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/**
 * The business's name, or its beginning once that says it is a firm ("Hotel
 * Anna" of "Hotel Anna Berlin"), written as one word. Neither "Anna" nor
 * "Hotel" alone is one.
 */
function namesOfFirm(name: string): Set<string> {
  const words = plain(name).split(" ").filter(Boolean);
  const beginnings = words.map((_, i) => words.slice(0, i + 1));
  return new Set(beginnings.filter((run) => run.some((w) => FIRM_WORDS.has(w)) && !run.every((w) => FIRM_WORDS.has(w))).map((run) => run.join("")));
}

/** The address in lower case when it is shown to be the business's own, otherwise null. */
export function businessEmail(raw: string, businessName: string): string | null {
  const email = raw.trim().replace(/^mailto:/i, "").toLowerCase();
  if (email.length > 254 || !SYNTAX.test(email)) return null;
  const [local, domain] = email.split("@");
  const parts = local.split(/[^a-z]+/).filter(Boolean);
  const nameWords = new Set(plain(businessName).split(" "));
  const firm = namesOfFirm(businessName);
  // "sales" is a mailbox, and also a surname: in the business's name it is the name.
  const beside = (word: string) => GLUE.has(word) || (ROLE_WORDS.has(word) && !nameWords.has(word));
  const general = (word: string) => FIRM_WORDS.has(word) || (ROLE_WORDS.has(word) && !nameWords.has(word));
  /** Two words in one: "infohotel", "theharbourhotel". */
  const split = (part: string, test: (before: string, after: string) => boolean) =>
    [...part].some((_, i) => i > 0 && test(part.slice(0, i), part.slice(i)));
  const isFirm = (part: string) => firm.has(part) || split(part, (before, after) => (beside(before) && firm.has(after)) || (firm.has(before) && beside(after)));
  const isGeneral = (part: string) =>
    general(part) || split(part, (before, after) => (FIRM_WORDS.has(after) && (beside(before) || FIRM_WORDS.has(before))) || (FIRM_WORDS.has(before) && beside(after)));
  const shared = domain.split(".").slice(0, -1).some((label) => SHARED_MAIL.has(label));
  const named = parts.some(isFirm);
  return parts.length > 0 && parts.every((part) => isFirm(part) || isGeneral(part)) && (named || !shared) ? email : null;
}
