/**
 * From the words a caller uses for a kind of business ("dentists", "hair
 * salon") to the category ids open place data uses (dental_clinic, hair_salon).
 *
 * The ids are those on at least 20 places in the release named in the data
 * file, most common first. English only, like the ids. Unknown words are
 * refused with the closest ids and never widened to a guess: a list of the
 * wrong kind of business would look right.
 */
import data from "./overture-categories.data.json" with { type: "json" };

/** Every category id, most common first. */
export const CATEGORY_IDS: readonly string[] = data.categories.split(" ");

/** Everyday words that no id spells, or that name more than one id. Keys are in the form `key()` gives. */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  dentist: ["dental_clinic"],
  "dental practice": ["dental_clinic"],
  "dental office": ["dental_clinic"],
  orthodontist: ["orthodontics"],
  physiotherapist: ["physical_therapy"],
  physiotherapy: ["physical_therapy"],
  physio: ["physical_therapy"],
  "physical therapist": ["physical_therapy"],
  "moving company": ["mover"],
  "removal company": ["mover"],
  "software company": ["software_development"],
  photographer: ["photography_service"],
  "night club": ["dance_club"],
  nightclub: ["dance_club"],
  hvac: ["hvac_service"],
  "web design": ["web_designer"],
  "web agency": ["web_designer"],
  catering: ["caterer"],
  takeaway: ["fast_food_restaurant"],
  pizzeria: ["pizza_restaurant"],
  plumber: ["plumbing"],
  lawyer: ["attorney_or_law_firm"],
  solicitor: ["attorney_or_law_firm"],
  attorney: ["attorney_or_law_firm"],
  "law firm": ["attorney_or_law_firm"],
  "law office": ["attorney_or_law_firm"],
  hairdresser: ["hair_salon"],
  "hair stylist": ["hair_salon"],
  "hair dresser": ["hair_salon"],
  barbershop: ["barber"],
  "barber shop": ["barber"],
  "beauty parlour": ["beauty_salon"],
  "beauty parlor": ["beauty_salon"],
  cafe: ["cafe", "coffee_shop"],
  "coffee shop": ["cafe", "coffee_shop"],
  "coffee house": ["cafe", "coffee_shop"],
  pharmacy: ["pharmacy", "pharmacy_and_drug_store"],
  "drug store": ["pharmacy", "pharmacy_and_drug_store"],
  drugstore: ["pharmacy", "pharmacy_and_drug_store"],
  chemist: ["pharmacy", "pharmacy_and_drug_store"],
  vet: ["veterinary_care", "veterinarian"],
  veterinarian: ["veterinary_care", "veterinarian"],
  "veterinary clinic": ["veterinary_care", "veterinarian"],
  "animal hospital": ["veterinary_care", "veterinarian"],
  "estate agent": ["real_estate_agent"],
  "estate agency": ["real_estate_agent"],
  "real estate agency": ["real_estate_agent"],
  realtor: ["real_estate_agent"],
  mechanic: ["automotive_repair"],
  "car mechanic": ["automotive_repair"],
  "auto mechanic": ["automotive_repair"],
  "car repair": ["automotive_repair"],
  "auto repair": ["automotive_repair"],
  "auto repair shop": ["automotive_repair"],
  garage: ["automotive_repair"],
  "car dealer": ["vehicle_dealer"],
  "car dealership": ["vehicle_dealer"],
  "auto dealer": ["vehicle_dealer"],
  gym: ["gym", "fitness_studio"],
  "fitness center": ["gym", "fitness_studio"],
  "fitness centre": ["gym", "fitness_studio"],
  "fitness club": ["gym", "fitness_studio"],
  "grocery shop": ["grocery_store"],
  grocery: ["grocery_store"],
  grocer: ["grocery_store"],
  supermarket: ["grocery_store"],
  "petrol station": ["gas_station"],
  "filling station": ["gas_station"],
  optician: ["eyewear_store", "vision_or_eye_care_clinic"],
  optometrist: ["vision_or_eye_care_clinic"],
  cleaner: ["cleaning_service"],
  "cleaning company": ["cleaning_service"],
  cleaning: ["cleaning_service"],
  roofer: ["roofing", "ceiling_and_roofing_repair_and_service"],
  painter: ["painting"],
  landscaper: ["landscaping"],
  locksmith: ["key_and_locksmith"],
  "travel agency": ["travel_agent"],
  nursery: ["child_care_and_day_care", "nursery_and_gardening_store"],
  daycare: ["child_care_and_day_care", "day_care_preschool"],
  "day care": ["child_care_and_day_care", "day_care_preschool"],
  kindergarten: ["child_care_and_day_care", "day_care_preschool"],
  "construction company": ["building_or_construction_service"],
  "building company": ["building_or_construction_service"],
  bank: ["bank"],
  "insurance agent": ["insurance_agency"],
  "insurance broker": ["insurance_agency"],
  "accounting firm": ["accountant"],
  bookkeeper: ["accountant"],
  "flower shop": ["florist"],
  "clothe shop": ["clothing_store"],
  "clothe store": ["clothing_store"],
  "clothing shop": ["clothing_store"],
  "pet shop": ["pet_store"],
  "shoe shop": ["shoe_store"],
  "jewelry shop": ["jewelry_store"],
  "jewellery shop": ["jewelry_store"],
  "jewellery store": ["jewelry_store"],
  jeweller: ["jewelry_store"],
  jeweler: ["jewelry_store"],
  massage: ["massage_therapy"],
  doctor: ["doctors_office", "primary_care_or_general_clinic"],
  "medical clinic": ["doctors_office", "primary_care_or_general_clinic"],
  church: ["christian_place_of_worship"],
};

/** At most this many ids are taken for words that several ids share. */
const MAX_IDS = 10;

/** Too common in ids to suggest anything by. */
const GENERIC = new Set(["company", "service", "shop", "store", "club", "business", "center", "centre", "firm", "office", "agency", "place", "local", "house"]);

const singular = (word: string): string => {
  if (word.length < 4 || /(?:ss|us|is)$/.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") ? word.slice(0, -1) : word;
};

/** Words compared without case, accents, signs or plural endings. */
export function key(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ'’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .split(" ").map(singular).join(" ");
}

const synonym = (word: string): readonly string[] | undefined => (Object.hasOwn(SYNONYMS, word) ? SYNONYMS[word] : undefined);

const BY_KEY: ReadonlyMap<string, string> = new Map([...CATEGORY_IDS].reverse().map((id) => [key(id), id]));

export type BusinessTypeMatch =
  | { ids: readonly string[] }
  /** `tooMany`: the words fit more ids than one search takes. Otherwise nothing fits; `suggestions` may be empty. */
  | { ids: null; tooMany: boolean; suggestions: string[] };

/** The category ids for a kind of business, or what to suggest instead. */
export function matchBusinessType(text: string): BusinessTypeMatch {
  const wanted = key(text);
  const known = synonym(wanted);
  if (known) return { ids: known };
  const exact = BY_KEY.get(wanted);
  if (exact) return { ids: [exact] };
  const words = wanted.split(" ").filter(Boolean);
  const idWords = CATEGORY_IDS.map((id) => ({ id, words: new Set(key(id).split(" ")) }));
  const all = words.length ? idWords.filter((c) => words.every((w) => c.words.has(w))).map((c) => c.id) : [];
  if (all.length > MAX_IDS) return { ids: null, tooMany: true, suggestions: all.slice(0, MAX_IDS) };
  if (all.length > 0) return { ids: all };
  const suggestions = new Set<string>();
  for (const w of words) for (const id of synonym(w) ?? []) suggestions.add(id);
  for (const c of idWords) if (suggestions.size < MAX_IDS && words.some((w) => w.length > 2 && !GENERIC.has(w) && c.words.has(w))) suggestions.add(c.id);
  return { ids: null, tooMany: false, suggestions: [...suggestions].slice(0, MAX_IDS) };
}
