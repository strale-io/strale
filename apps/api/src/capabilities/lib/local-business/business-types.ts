/**
 * From the words a caller uses for a kind of business ("dentists", "hair
 * salon") to the category ids open place data uses (dental_clinic, hair_salon).
 *
 * The ids are those on at least 20 places in the release named in the data
 * file, most common first. English only, like the ids. Unknown words are
 * refused with the closest ids, never widened to a guess: a list of the
 * wrong kind of business would look right.
 */
import data from "./overture-categories.data.json" with { type: "json" };

/** Every category id, most common first. */
export const CATEGORY_IDS: readonly string[] = data.categories.split(" ");

/** Everyday words that no id spells, or that name more than one id. Each line: the ids, then the words for them. */
const WORDS_FOR = `
  dental_clinic: dentist, dental practice, dental office
  orthodontics: orthodontist
  physical_therapy: physiotherapist, physiotherapy, physio, physical therapist
  mover: moving company, removal company
  software_development: software company, software
  photography_service: photographer
  dance_club: night club, nightclub
  hvac_service: hvac, heating, heating engineer, boiler repair, air conditioning
  web_designer: web design, web agency, web developer, web development
  caterer: catering
  fast_food_restaurant: takeaway
  pizza_restaurant: pizzeria, pizza
  plumbing: plumber
  attorney_or_law_firm: lawyer, solicitor, attorney, law firm, law office
  hair_salon: hairdresser, hair dresser
  barber: barbershop, barber shop
  beauty_salon: beauty parlour, beauty parlor
  cafe coffee_shop: cafe, coffee shop, coffee house
  pharmacy pharmacy_and_drug_store drugstore: pharmacy, drug store, drugstore, chemist
  veterinary_care veterinarian: vet, veterinarian, veterinary clinic
  animal_hospital veterinary_care: animal hospital
  real_estate_agent: estate agent, estate agency, real estate agency, realtor
  automotive_repair: mechanic, car mechanic, auto mechanic, car repair, auto repair, auto repair shop, garage
  vehicle_dealer auto_dealer: car dealer, car dealership, auto dealer
  gym fitness_studio: gym, fitness center, fitness centre, fitness club
  grocery_store: grocery shop, grocery, grocer, supermarket
  gas_station: petrol station, filling station
  eyewear_store vision_or_eye_care_clinic: optician, glasses, eyeglasses
  vision_or_eye_care_clinic: optometrist
  cleaning_service: cleaner, cleaning company, cleaning
  roofing ceiling_and_roofing_repair_and_service: roofer, roofing contractor, roofing company
  painting: painter, painter and decorator, decorator
  landscaping: landscaper
  key_and_locksmith: locksmith
  travel_agent: travel agency
  child_care_and_day_care day_care_preschool: daycare, day care
  building_or_construction_service: construction company, building company
  bank: bank
  insurance_agency: insurance agent, insurance broker, insurance, insurance company
  accountant: accounting firm, accounting
  florist: flower shop, flowers
  clothing_store: clothes shop, clothes store, clothing shop, clothes, clothing, fashion
  pet_store: pet shop
  shoe_store: shoe shop, shoes
  jewelry_store: jewelry shop, jewellery shop, jewellery store, jeweller, jeweler, jewelry, jewellery
  massage_therapy: massage
  doctors_office primary_care_or_general_clinic: doctor, medical clinic, gp
  christian_place_of_worship: church
  security_service security_systems: security
  security_service: security company, security guard, security firm
  security_systems: alarm company, burglar alarm
  shoe_repair: cobbler
  nursery_and_gardening_store: plant nursery, garden centre, garden center, garden shop, garden store
  pet_groomer: dog groomer, dog grooming, pet grooming
  pet_boarding: kennel, dog boarding, cattery
  glass_and_mirror_sales_service: glazier
  carpenter: joiner
  interior_design: interior designer
  land_surveying: surveyor, land surveyor
  tiling: tiler
  flooring_store flooring_contractor: flooring, flooring company
  window_washing: window cleaner, window cleaning
  windows_installation: window installer
  carpet_cleaning: carpet cleaner
  carpet_store: carpet, carpet shop
  laundry_service laundromat: laundry, laundrette
  dry_cleaning: dry cleaner
  bakery: baker
  butcher_shop: butcher
  delicatessen: deli
  sushi_restaurant: sushi
  burger_restaurant: burger
  doner_kebab_restaurant: kebab, kebab shop
  steakhouse: steakhouse
  ramen_restaurant: ramen
  tapas_bar: tapas
  seafood_restaurant: seafood
  barbecue_restaurant: bbq, barbecue, barbecue restaurant, bbq restaurant
  breakfast_and_brunch_restaurant: brunch, breakfast, breakfast restaurant, brunch restaurant
  buffet_restaurant: buffet
  smoothie_juice_bar: juice bar, smoothie bar
  ice_cream_shop: ice cream, ice cream parlour, ice cream parlor
  food_truck_stand: food truck
  bed_and_breakfast: b&b, bed and breakfast
  guest_house: guesthouse
  campground: campsite, camping
  elementary_school: primary school
  college_university: university, college
  dance_studio: dance school
  yoga_studio: yoga
  pilates_studio: pilates
  fitness_trainer: personal trainer
  martial_arts_club: martial arts
  golf_course: golf
  tennis_court: tennis, tennis club
  nail_salon: nails, nail studio, nail bar
  tattoo_and_piercing tattoo: tattoo shop, tattoo studio, tattoo parlour, tattoo parlor
  tanning_salon: tanning
  dermatology: dermatologist, skin doctor
  psychology psychiatry_or_psychology_service: psychologist
  psychiatry psychiatry_or_psychology_service: psychiatrist
  psychotherapy counseling psychology: therapist, psychotherapist
  counseling: counsellor, counselor, counselling
  chiropractic: chiropractor
  osteopathic_medicine: osteopath
  podiatry: podiatrist, chiropodist
  midwifery: midwife
  retirement_home: care home, nursing home, old people home
  ophthalmology vision_or_eye_care_clinic: ophthalmologist, eye doctor
  audiology: audiologist
  hearing_aid_store: hearing aids
  pediatric_clinic: paediatrician, pediatrician
  obstetrics_and_gynecology: gynecologist, gynaecologist, obstetrician
  surgery: surgeon
  plastic_and_reconstructive_surgery cosmetic_surgery: plastic surgeon, cosmetic surgeon, plastic surgery
  speech_therapy: speech therapist
  laboratory_testing diagnostics_imaging_or_lab_service: blood test
  rehabilitation_center: rehab
  movie_theater: cinema, movie theatre
  theatre_venue: theatre, theater
  art_gallery: gallery
  bowling_alley: bowling
  taxi_service taxi_or_ride_share_service: taxi, cab, taxi company
  car_rental_service: car rental, car hire, rental car
  tire_shop tire_dealer_and_repair: tyres, tires, tyre shop, tire shop, tyre dealer
  auto_body_shop: body shop
  motorcycle_dealer: motorcycle shop, motorbike shop, motorcycle store
  bike_store: bike shop, bicycle shop, cycle shop, bicycle store
  bike_repair_maintenance: bicycle repair, bike repair
  ev_charging_station: ev charging, ev charger, charging station
  furniture_store: furniture, furniture shop
  hardware_store hardware_home_and_garden_store: hardware store, hardware shop, diy store, diy shop
  it_service_and_computer_repair: computer repair, it support
  mobile_phone_repair: phone repair, cell phone repair
  mobile_phone_store: phone shop, phone store, mobile phone shop, cell phone store
  bookstore: bookshop, book shop, book store
  toy_store toys_and_games_store: toy shop
  shopping_mall: shopping centre, shopping center, mall
  liquor_store beer_wine_spirits_store: wine shop, off licence, liquor shop, wine store
  convenience_store: corner shop
  printing_service: print shop, printing, printing company
  sign_making: sign shop, sign maker
  public_relations: pr agency
  it_service_and_computer_repair information_technology_company: it company, it services
  employment_agency: recruitment agency, staffing agency, recruiter, recruitment
  tax_service: tax advisor, tax adviser, tax consultant
  notary_public: notary
  financial_advising: financial advisor, financial adviser
  real_estate_agent real_estate_service: real estate
  coworking_space: coworking
  self_storage_facility storage_facility: storage, self storage
  courier_and_delivery_service: courier, delivery company
  freight_and_cargo_service: logistics, logistics company, freight
  motor_freight_trucking: trucking, trucking company, haulage
  party_and_event_planning: event planner, party planner
  wedding_planning: wedding planner
  dj_service: dj
  funeral_service: funeral home, funeral director, undertaker
  muslim_place_of_worship: mosque
  jewish_place_of_worship: synagogue
  hindu_place_of_worship: hindu temple
  charity_organization: charity
  non_governmental_association: ngo
  pest_control_service: pest control, exterminator
  tree_service: tree surgeon
  junkyard: scrap yard
  garbage_collection_service: waste collection, garbage collection
  solar_installation: solar, solar installer, solar company, solar panel installer
  contractor building_contractor: general contractor
  kitchen_remodeling: kitchen fitter
  furniture_reupholstery: upholsterer, upholstery
  antique_store: antique shop
  second_hand_store: second hand shop, thrift shop, thrift store, charity shop
  smoke_and_vape_store: vape shop, vape store
  winery: vineyard
  manufacturer: factory
  tutoring_service private_tutor: tutor, tutoring
  child_care_and_day_care: childminder
  cards_and_stationery_store business_office_supplies_and_stationery: stationery, stationery shop
  musical_instrument_store: music shop, music store, instrument shop
  guitar_store: guitar shop
  vinyl_record_store: record shop, record store
  sporting_goods_store: sports shop, sporting goods, sports store
  outdoor_store: outdoor shop
  mattress_store: mattress
  lighting_store: lighting
  shades_and_blinds: curtain
  appliance_store: appliance
  appliance_repair_service: appliance repair
  garage_door_service: garage door
  masonry_concrete: concrete, concrete contractor
  paving_contractor: paving
  fire_and_water_damage_restoration: water damage
  boat_rental_and_training: boat rental, boat hire`;

/** Words with two or more everyday meanings. Refused, with these to choose from. */
const AMBIGUOUS: ReadonlyMap<string, readonly string[]> = new Map([
  ["nursery", ["child_care_and_day_care", "nursery_and_gardening_store"]],
  ["dog", ["pet_groomer", "dog_walker", "dog_trainer", "pet_boarding"]],
  ["glass", ["glass_and_mirror_sales_service", "auto_glass_service", "eyewear_store"]],
  ["pool", ["swimming_pool", "pool_and_hot_tub_service", "pool_cleaning", "hot_tub_and_pool_store", "pool_hall"]],
  ["printer", ["printing_service", "commercial_printer", "printing_equipment_supplier", "computer_store"]],
]);

/** At most this many kinds are suggested. */
const MAX_SUGGESTIONS = 10;

/** Too common in ids to suggest anything by. */
const GENERIC = new Set(["company", "service", "shop", "store", "club", "business", "center", "centre", "firm", "office", "agency", "place", "local", "house"]);

const singular = (word: string): string => {
  // "Glasses" are not more than one "glass".
  if (word.length < 4 || /(?:ss|us|is|glasses)$/.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") ? word.slice(0, -1) : word;
};

/** Words compared without case, accents, signs or plural endings. */
export function key(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ'’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .split(" ").map(singular).join(" ");
}

/** The ids for each everyday word, by the form `key()` gives it. */
export const SYNONYMS: ReadonlyMap<string, readonly string[]> = new Map(
  WORDS_FOR.trim().split("\n").flatMap((line) => {
    const [ids, words] = line.trim().split(": ");
    return words.split(", ").map((word) => [key(word), ids.split(" ")] as const);
  }),
);

const BY_KEY: ReadonlyMap<string, string> = new Map([...CATEGORY_IDS].reverse().map((id) => [key(id), id]));

/** The ids, or null when the words name no one kind; `suggestions` may be empty. */
export type BusinessTypeMatch = { ids: readonly string[] } | { ids: null; suggestions: string[] };

/**
 * The category ids for a kind of business, or what to suggest instead. Only a
 * synonym or an id itself counts: ids that merely contain the word are another
 * trade too often ("dog" is in hot_dog_restaurant).
 */
export function matchBusinessType(text: string): BusinessTypeMatch {
  const wanted = key(text);
  const exact = BY_KEY.get(wanted);
  const ids = SYNONYMS.get(wanted) ?? (exact && [exact]);
  if (ids) return { ids };
  const ambiguous = AMBIGUOUS.get(wanted);
  if (ambiguous) return { ids: null, suggestions: [...ambiguous] };
  const words = wanted.split(" ").filter((w) => w.length > 2 && !GENERIC.has(w));
  const suggestions = new Set(words.flatMap((w) => SYNONYMS.get(w) ?? AMBIGUOUS.get(w) ?? []));
  // Ids that share the most words come first; among equals the most common.
  const shared = CATEGORY_IDS.map((id) => ({ id, n: words.filter((w) => key(id).split(" ").includes(w)).length }));
  for (const { id } of shared.filter((c) => c.n > 0).sort((a, b) => b.n - a.n)) suggestions.add(id);
  return { ids: null, suggestions: [...suggestions].slice(0, MAX_SUGGESTIONS) };
}
