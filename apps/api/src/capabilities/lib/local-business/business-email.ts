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
  media newsletter office offices oficina ola online operations order orders ordini parts pedidos post postmaster praxis
  prenotazioni presse press procurement purchasing receptie reception recepcao recepcion receptionist recruitment redaktion
  rental rentals reservas reservation reservations reservering reservierung rezeption ricevimento sac sales social sociales secretaria
  secretariat secretary sekretariat service services servicio servicios shop shopping store studio suporte support team
  termin termine trade vendas ventas verkauf vertrieb verkoop verwaltung web webmaster webshop welcome winkel zentrale`
    .split(/\s+/),
);

/**
 * Words for a kind of business that are also surnames or parts of them (Burger,
 * House, Barlow): they count only beside a word from the business's own name.
 */
const TRADE_WORDS = new Set(
  `auto autos bar bistro boutique buffet burger burguer cars cocina college dance deli eats flowers food foods garden
  gardens grill gym haar hair haus home house inn jewels kapsalon kids kitchen law lodge lounge market media moda motors
  nails optik pet pets pub resto school smile smiles solicitors spa sport sports sushi tacos tea tours travel vet vets
  wine wines yoga`.split(/\s+/),
);

/** Joining words and company forms. They never make an address pass. */
const GLUE = new Set(
  `ab and as at by bv co company da das de der di die do dos du el en et for gmbh in inc la las le les llc llp los ltd
  ltda my och of os our oy plc sa sarl sl sro srl the und van y your`.split(/\s+/),
);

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
  optician orthodont osteopat padaria panaderia parfum parrilla parking pasteleria patisserie peluqueria perfumaria
  pharma photography physio pilates pizza plumbing plumber pousada preschool printing properties property realestate
  rechtsanw refrigera remodel removals repair residence resort restauran ristorante roofing skincare sorveteria steak
  steuerberat supermarket supermercado takeaway tandhals tandklinik tandlak tandvard tattoo tecnolog therap tourism
  training transport trattoria tutoring upholster veterin wellness workshop zahnarzt zahnpraxis zahnmed`.split(/\s+/);

/** Parts shorter than this say nothing about a person: initials of the firm, a house number, a branch code. */
const SHORT = 2;

const plain = (s: string): string =>
  s.toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

const SYNTAX = /^[a-z0-9][a-z0-9._%+-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** What the filter may compare with: words the answer shows anyway. */
export interface BusinessContext {
  name: string;
  /** Town, region and the like. */
  places: (string | null)[];
}

const ROLE = 1, TRADE = 2, NAME = 4;

/**
 * Is `part` made up, from start to end, of words we know? If so, whether those
 * words point to the business: a role, a plain trade word, or a doubtful trade
 * word beside one from the business's name.
 */
function readPart(part: string, alone: boolean, nameWords: Set<string>, placeWords: Set<string>): { known: boolean; business: boolean } {
  const kindOf = (word: string): number | undefined => {
    // "sales" is a mailbox, and also a surname: in the business's name it is the name.
    if (ROLE_WORDS.has(word)) return nameWords.has(word) && !(alone && word === part) ? NAME : ROLE;
    if (TRADE_STEMS.some((stem) => word.startsWith(stem)) && (nameWords.has(word) || TRADE_STEMS.includes(word))) return ROLE;
    if (TRADE_WORDS.has(word)) return TRADE;
    if (nameWords.has(word)) return NAME;
    return placeWords.has(word) || GLUE.has(word) ? 0 : undefined;
  };
  // reached[i]: the kinds of word used in each way of reading part.slice(0, i).
  const reached: Set<number>[] = Array.from({ length: part.length + 1 }, () => new Set<number>());
  reached[0].add(0);
  for (let i = 0; i < part.length; i++) {
    if (reached[i].size === 0) continue;
    for (let j = i + 1; j <= part.length; j++) {
      const kind = kindOf(part.slice(i, j));
      if (kind !== undefined) for (const seen of reached[i]) reached[j].add(seen | kind);
    }
  }
  const readings = [...reached[part.length]];
  return { known: readings.length > 0, business: readings.some((r) => r & ROLE || (r & TRADE && r & NAME)) };
}

/** The address in lower case when it is shown to be the business's own, otherwise null. */
export function businessEmail(raw: string, context: BusinessContext): string | null {
  const email = raw.trim().replace(/^mailto:/i, "").toLowerCase();
  if (email.length > 254 || !SYNTAX.test(email)) return null;
  const local = email.slice(0, email.indexOf("@")).split("+")[0];
  const parts = local.split(/[^a-z]+/).filter((part) => part.length > SHORT);
  if (parts.length === 0) return null;
  const words = (text: string) => plain(text).split(" ").filter((w) => w.length > 1);
  const nameWords = new Set(words(context.name));
  const placeWords = new Set(context.places.flatMap((place) => words(place ?? "")));
  let business = false;
  for (const part of parts) {
    const { known, business: points } = readPart(part, parts.length === 1, nameWords, placeWords);
    if (known) business ||= points;
    // An unknown word is taken only when a trade is written into it and at most
    // three letters are left ("gbgdental"), never "annabergdental".
    else if (TRADE_STEMS.some((stem) => part.includes(stem) && part.length - stem.length <= 3)) business = true;
    else return null;
  }
  return business ? email : null;
}
