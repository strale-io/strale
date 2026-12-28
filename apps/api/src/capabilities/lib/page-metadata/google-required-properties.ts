/**
 * Which properties Google's public documentation lists as required, for a few
 * common schema.org types. Read on the date below; the pages themselves said
 * they were last updated on 8 September 2026. Registered in
 * config/reference-data.yaml.
 *
 * The pages list what a rich result needs. Whether Google shows one is
 * Google's decision, so nothing here says that a page is or will be eligible.
 */
export const GOOGLE_REQUIRED_AS_OF = "2026-12-24";

const DOCS = "https://developers.google.com/search/docs/appearance/structured-data";

/** The page of each list. The rules themselves are in required-properties.ts, one per page. */
export const GOOGLE_PAGES = {
  organization: { page: "Organization", url: `${DOCS}/organization` },
  article: { page: "Article", url: `${DOCS}/article` },
  product_snippet: { page: "Product snippet", url: `${DOCS}/product-snippet` },
  merchant_listing: { page: "Merchant listing", url: `${DOCS}/merchant-listing` },
  breadcrumb: { page: "Breadcrumb", url: `${DOCS}/breadcrumb` },
  local_business: { page: "Local business", url: `${DOCS}/local-business` },
  event: { page: "Event", url: `${DOCS}/event` },
  faq: { page: "FAQ (documentation removed)", url: "https://developers.google.com/search/updates#removing-faq-rich-result" },
} as const;
export type GooglePage = keyof typeof GOOGLE_PAGES;

/** Pages that say "There are no required properties". */
export const NO_REQUIRED_PROPERTIES: ReadonlySet<GooglePage> = new Set(["organization", "article"]);

const names = (list: string) => list.trim().split(/\s+/);

/**
 * schema.org's types below LocalBusiness and Event (vocabulary version 30).
 * Left out of the events: types that are not something to attend (a delivery, a
 * broadcast, a page visit) and those that Google documents on another page.
 */
const LOCAL_BUSINESS = names(`
  LocalBusiness
  AccountingService AdultEntertainment AmusementPark AnimalShelter ArchiveOrganization ArtGallery Attorney
  Audiology AutoBodyShop AutoDealer AutoPartsStore AutoRental AutoRepair AutoWash AutomatedTeller
  AutomotiveBusiness Bakery BankOrCreditUnion BarOrPub BeautySalon BedAndBreakfast BikeStore BookStore
  BowlingAlley Brewery CafeOrCoffeeShop Campground Casino ChildCare ClothingStore ComedyClub CommunityHealth
  ComputerStore ConvenienceStore CovidTestingFacility DaySpa Dentist DepartmentStore Dermatology DietNutrition
  Distillery DryCleaningOrLaundry Electrician ElectronicsStore Emergency EmergencyService EmploymentAgency
  EntertainmentBusiness ExerciseGym FastFoodRestaurant FinancialService FireStation Florist FoodEstablishment
  FurnitureStore GardenStore GasStation GeneralContractor Geriatric GolfCourse GovernmentOffice GroceryStore
  Gynecologic HVACBusiness HairSalon HardwareStore HealthAndBeautyBusiness HealthClub HobbyShop
  HomeAndConstructionBusiness HomeGoodsStore Hospital Hostel Hotel HousePainter IceCreamShop IndividualPhysician
  InsuranceAgency InternetCafe JewelryStore LegalService Library LiquorStore Locksmith LodgingBusiness
  MedicalBusiness MedicalClinic MensClothingStore Midwifery MobilePhoneStore Motel MotorcycleDealer
  MotorcycleRepair MovieRentalStore MovieTheater MovingCompany MusicStore NailSalon NightClub Notary Nursing
  Obstetric OfficeEquipmentStore Oncologic Ophthalmology Optician Optometric Otolaryngologic OutletStore
  PawnShop Pediatric PetStore Pharmacy Physician PhysiciansOffice Physiotherapy PlasticSurgery Plumber Podiatric
  PoliceStation PostOffice PrimaryCare ProfessionalService Psychiatric PublicHealth PublicSwimmingPool
  RadioStation RealEstateAgent RecyclingCenter Resort Restaurant RoofingContractor SelfStorage ShoeStore
  ShoppingCenter SkiResort SportingGoodsStore SportsActivityLocation SportsClub StadiumOrArena Store
  TattooParlor TelevisionStation TennisComplex TireShop TouristInformationCenter ToyStore TravelAgency
  VacationRental WholesaleStore Winery
`);
const EVENT = names(`
  Event BusinessEvent ChildrensEvent ComedyEvent ConferenceEvent DanceEvent EducationEvent ExhibitionEvent
  Festival FoodEvent Hackathon LiteraryEvent MusicEvent PerformingArtsEvent SaleEvent ScreeningEvent SocialEvent
  SportsEvent TheaterEvent VisualArtsEvent
`);

/** The pages that apply to a type. A type on none is listed by name only. */
export const PAGES_BY_TYPE: ReadonlyMap<string, readonly GooglePage[]> = new Map<string, readonly GooglePage[]>([
  ["Organization", ["organization"]],
  ...["Article", "NewsArticle", "BlogPosting"].map((type): [string, GooglePage[]] => [type, ["article"]]),
  ["Product", ["product_snippet", "merchant_listing"]],
  ["BreadcrumbList", ["breadcrumb"]],
  ["FAQPage", ["faq"]],
  ...LOCAL_BUSINESS.map((type): [string, GooglePage[]] => [type, ["local_business"]]),
  ...EVENT.map((type): [string, GooglePage[]] => [type, ["event"]]),
]);
