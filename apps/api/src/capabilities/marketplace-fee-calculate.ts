import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

// US seller fees, for one item, on the sale price.
// eBay: ebay.com/help/selling/fees-credits-invoices/selling-fees?id=4822 (no Store subscription)
// Shopify: shopify.com/pricing (Basic plan)
// Etsy: "Etsy Fee Basics" on help.etsy.com, as a search engine quotes it (the page itself answers 403)
// Amazon: not checked, because Strale does not read amazon.com (lib/tos-blocklist.ts).
export const FEES_CHECKED_ON = "2026-12-24";

interface FeeBreakdown {
  referral_fee: number | null;
  closing_fee: number | null;
  payment_processing_fee: number | null;
  transaction_fee: number | null;
  listing_fee: number | null;
  other_fees: number | null;
}

interface FeeResult {
  marketplace: string;
  sale_price: number;
  currency: string;
  category: string | null;
  fees: FeeBreakdown;
  total_fees: number;
  net_revenue: number;
  fee_percent: number;
  /** "category": a rate for this category. "general": the marketplace's rate for other goods. "flat": one rate for all. */
  rate_basis: "category" | "general" | "flat";
  /** Date the fees were compared with the marketplace's published fees, or null when they were not. */
  fees_checked_on: string | null;
  breakdown_notes: string[];
}

// Amazon referral fee percentages by category
const AMAZON_REFERRAL_RATES: Record<string, number> = {
  electronics: 0.08,
  computers: 0.08,
  cameras: 0.08,
  video_games: 0.15,
  clothing: 0.17,
  shoes: 0.15,
  jewelry: 0.20,
  watches: 0.15,
  books: 0.15,
  media: 0.15,
  home: 0.15,
  kitchen: 0.15,
  garden: 0.15,
  toys: 0.15,
  sports: 0.15,
  automotive: 0.12,
  beauty: 0.15,
  health: 0.15,
  grocery: 0.08,
  pet_supplies: 0.15,
  office: 0.15,
  tools: 0.15,
  industrial: 0.12,
};
const AMAZON_GENERAL_RATE = 0.15;

const MEDIA_CATEGORIES = new Set(["books", "media", "dvd", "music", "video_games"]);

function calculateAmazonFees(salePrice: number, category: string | null): FeeResult {
  const cat = categoryKey(category);
  const known = cat !== null && Object.hasOwn(AMAZON_REFERRAL_RATES, cat);
  const referralRate = known ? AMAZON_REFERRAL_RATES[cat] : AMAZON_GENERAL_RATE;
  const referralFee = round(salePrice * referralRate);
  const closingFee = cat !== null && MEDIA_CATEGORIES.has(cat) ? 1.80 : 0;

  const totalFees = round(referralFee + closingFee);
  const netRevenue = round(salePrice - totalFees);

  const notes = [
    known
      ? `Referral fee: ${(referralRate * 100).toFixed(1)}% of sale price`
      : `Referral fee: ${(referralRate * 100).toFixed(1)}% of sale price, assumed because ${category ? `there is no rate here for '${category}'` : "no category was sent"}`,
    "Amazon's rates here have not been compared with Amazon's current fee schedule, which also has rates that depend on the price in some categories",
    `Professional seller plan ($39.99/month not included in per-item calculation)`,
  ];
  if (closingFee > 0) {
    notes.push(`Media closing fee: $${closingFee.toFixed(2)}`);
  }
  notes.push("FBA fulfillment fees not included (varies by size/weight)");

  return {
    marketplace: "amazon",
    sale_price: salePrice,
    currency: "USD",
    category: known ? cat : category,
    fees: {
      referral_fee: referralFee,
      closing_fee: closingFee || null,
      payment_processing_fee: null,
      transaction_fee: null,
      listing_fee: null,
      other_fees: null,
    },
    total_fees: totalFees,
    net_revenue: netRevenue,
    fee_percent: round((totalFees / salePrice) * 100),
    rate_basis: known ? "category" : "general",
    fees_checked_on: null,
    breakdown_notes: notes,
  };
}

/** Rates per portion of the price: [upper limit, rate]. `whole` means the rate at the price applies to all of it. */
interface EbayRate {
  tiers: [number, number][];
  whole?: boolean;
  noOrderFeeFrom?: number;
}
const ebayUpTo7500 = (rate: number): EbayRate => ({ tiers: [[7500, rate], [Infinity, 0.0235]] });
const EBAY_GENERAL = ebayUpTo7500(0.136);
// Names in short form and as eBay's fee table writes them, through categoryKey.
const EBAY_RATES: { categories: string[]; rate: EbayRate }[] = [
  { categories: ["books", "magazines", "books_magazines", "movies", "tv", "movies_tv", "dvd", "music"], rate: ebayUpTo7500(0.153) },
  { categories: ["coins", "paper_money", "coins_paper_money"], rate: ebayUpTo7500(0.1325) },
  { categories: ["bullion"], rate: { tiers: [[7500, 0.136], [Infinity, 0.07]], whole: true } },
  { categories: ["womens_bags", "womens_handbags", "handbags", "womens_bags_handbags"], rate: { tiers: [[2000, 0.15], [Infinity, 0.09]], whole: true } },
  { categories: ["comic_books", "comics", "comic_books_memorabilia", "trading_cards", "sports_trading_cards", "non_sport_trading_cards", "collectible_card_games"], rate: ebayUpTo7500(0.1325) },
  { categories: ["jewelry", "jewellery", "jewelry_watches"], rate: { tiers: [[5000, 0.15], [Infinity, 0.09]], whole: true } },
  { categories: ["watches", "watches_parts_accessories"], rate: { tiers: [[1000, 0.15], [7500, 0.065], [Infinity, 0.03]] } },
  { categories: ["nft", "nfts", "art_nfts", "ccg_nfts", "emerging_nfts", "movie_nfts", "music_nfts", "non_sport_trading_card_nfts", "sport_trading_card_nfts"], rate: { tiers: [[Infinity, 0.05]] } },
  { categories: ["heavy_equipment", "food_trucks", "food_trucks_trailers_carts", "commercial_printing_presses"], rate: { tiers: [[15000, 0.03], [Infinity, 0.005]] } },
  { categories: ["guitars", "basses", "guitars_basses"], rate: ebayUpTo7500(0.067) },
];
// Below $150 athletic shoes have the general rate.
const EBAY_ATHLETIC_SHOES = ["athletic_shoes", "sneakers"];

function ebayRate(cat: string | null, salePrice: number): EbayRate | null {
  if (cat === null) return null;
  if (EBAY_ATHLETIC_SHOES.includes(cat)) return salePrice >= 150 ? { tiers: [[Infinity, 0.08]], noOrderFeeFrom: 150 } : EBAY_GENERAL;
  return EBAY_RATES.find((row) => row.categories.includes(cat))?.rate ?? null;
}

/** The fee, and the rates used as text: "13.6% up to $7,500, 2.35% on the rest". */
function ebayPercentFee({ tiers, whole }: EbayRate, salePrice: number): { fee: number; text: string } {
  const percent = (rate: number) => `${round(rate * 100)}%`;
  if (whole) {
    const [, rate] = tiers.find(([limit]) => salePrice <= limit)!;
    return { fee: salePrice * rate, text: percent(rate) };
  }
  let fee = 0;
  let from = 0;
  const parts: string[] = [];
  for (const [limit, rate] of tiers) {
    if (salePrice <= from) break;
    fee += (Math.min(salePrice, limit) - from) * rate;
    parts.push(from === 0 ? percent(rate) : `${percent(rate)} on the part over $${from.toLocaleString("en-US")}`);
    from = limit;
  }
  return { fee, text: parts.join(", ") };
}

function calculateEbayFees(salePrice: number, category: string | null): FeeResult {
  const cat = categoryKey(category);
  const special = ebayRate(cat, salePrice);
  const rate = special ?? EBAY_GENERAL;
  const percentFee = ebayPercentFee(rate, salePrice);
  const perOrderFee = rate.noOrderFeeFrom ? 0 : salePrice > 10 ? 0.40 : 0.30;
  const finalValueFee = round(percentFee.fee + perOrderFee);

  const notes = [
    `Final value fee: ${percentFee.text}${perOrderFee ? ` + $${perOrderFee.toFixed(2)} per order` : ", no per order fee"}`,
    special
      ? cat === "jewelry_watches" ? "Rate for jewelry. Watches have their own rate: send 'category' as watches" : "Rate for this category"
      : "Rate for most categories. Other rates apply to books, films, music, coins, bullion, women's bags, comics, trading cards, jewelry, watches, NFTs, heavy equipment, guitars and athletic shoes",
    `eBay takes the fee on the order total with shipping and sales tax; only the sale price is counted here`,
    `Payment processing included in final value fee`,
    `International fee (1.65%) not included — applies to cross-border sales`,
    `eBay Store subscription fees not included`,
  ];

  return {
    marketplace: "ebay",
    sale_price: salePrice,
    currency: "USD",
    category: category ?? null,
    fees: {
      referral_fee: null,
      closing_fee: null,
      payment_processing_fee: null,
      transaction_fee: finalValueFee,
      listing_fee: null,
      other_fees: null,
    },
    total_fees: finalValueFee,
    net_revenue: round(salePrice - finalValueFee),
    fee_percent: round((finalValueFee / salePrice) * 100),
    rate_basis: special ? "category" : "general",
    fees_checked_on: FEES_CHECKED_ON,
    breakdown_notes: notes,
  };
}

function calculateEtsyFees(salePrice: number, _category: string | null): FeeResult {
  // Etsy fees
  const transactionFee = round(salePrice * 0.065); // 6.5%
  const paymentProcessingFee = round(salePrice * 0.03 + 0.25); // 3% + $0.25
  const listingFee = 0.20;

  const totalFees = round(transactionFee + paymentProcessingFee + listingFee);

  const notes = [
    `Transaction fee: 6.5% of sale price`,
    `Payment processing: 3% + $0.25`,
    `Listing fee: $0.20 per item`,
    `Offsite ads fee (12-15%) may apply if sale came from Etsy ads — not included`,
    `Etsy Plus subscription ($10/month) not included`,
    "The fees were not compared with Etsy's own page on a recorded date",
  ];

  return {
    marketplace: "etsy",
    sale_price: salePrice,
    currency: "USD",
    category: _category ?? null,
    fees: {
      referral_fee: null,
      closing_fee: null,
      payment_processing_fee: paymentProcessingFee,
      transaction_fee: transactionFee,
      listing_fee: listingFee,
      other_fees: null,
    },
    total_fees: totalFees,
    net_revenue: round(salePrice - totalFees),
    fee_percent: round((totalFees / salePrice) * 100),
    rate_basis: "flat",
    fees_checked_on: null,
    breakdown_notes: notes,
  };
}

function calculateShopifyFees(salePrice: number, _category: string | null): FeeResult {
  // Shopify Basic plan: 2.9% + $0.30 (Shopify Payments)
  const paymentProcessingFee = round(salePrice * 0.029 + 0.30);

  const notes = [
    `Payment processing (Shopify Payments, online standard card): 2.9% + $0.30`,
    `Online premium cards cost 3.5% + $0.30 (not included)`,
    `No transaction fee when using Shopify Payments`,
    `Third-party gateway: additional 2% transaction fee (not included)`,
    `Shopify Basic plan: $39/month, or $29/month paid yearly (not included in per-item calculation)`,
    `Advanced/Plus plans have lower payment processing rates`,
  ];

  return {
    marketplace: "shopify",
    sale_price: salePrice,
    currency: "USD",
    category: _category ?? null,
    fees: {
      referral_fee: null,
      closing_fee: null,
      payment_processing_fee: paymentProcessingFee,
      transaction_fee: null,
      listing_fee: null,
      other_fees: null,
    },
    total_fees: paymentProcessingFee,
    net_revenue: round(salePrice - paymentProcessingFee),
    fee_percent: round((paymentProcessingFee / salePrice) * 100),
    rate_basis: "flat",
    fees_checked_on: FEES_CHECKED_ON,
    breakdown_notes: notes,
  };
}

/** "Women's Bags" and "womens_bags" are the same category, and so are "A, B & C" and "a_b_c". */
function categoryKey(category: string | null): string | null {
  return category?.toLowerCase().replace(/['’]/g, "").replace(/\band\b|[&,]/g, " ").trim().replace(/[\s_-]+/g, "_") || null;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

registerCapability("marketplace-fee-calculate", async (input: CapabilityInput) => {
  const marketplace = ((input.marketplace as string) ?? "").trim().toLowerCase();
  const salePrice = Number(input.sale_price ?? input.price ?? 0);
  const category = ((input.category as string) ?? "").trim() || null;
  const currency = ((input.currency as string) ?? "USD").trim().toUpperCase();

  if (!["amazon", "ebay", "etsy", "shopify"].includes(marketplace)) {
    throw inputRefusal(
      marketplace ? `There are no fees here for the marketplace '${marketplace.slice(0, 40)}'.` : "'marketplace' is required.",
      "marketplace",
      "Send 'marketplace' as amazon, ebay, etsy or shopify.",
    );
  }
  if (!Number.isFinite(salePrice) || salePrice <= 0) {
    throw inputRefusal("'sale_price' must be a number above 0.", "sale_price", "Send 'sale_price' as the price in US dollars, such as 49.99.");
  }
  if (currency !== "USD") {
    throw inputRefusal(
      `The fees here are those of the US marketplaces, in US dollars. '${currency.slice(0, 10)}' is not covered.`,
      "currency",
      "Send 'currency' as USD, or leave it out, and give the price in US dollars.",
    );
  }

  let result: FeeResult;

  switch (marketplace) {
    case "amazon":
      result = calculateAmazonFees(salePrice, category);
      break;
    case "ebay":
      result = calculateEbayFees(salePrice, category);
      break;
    case "etsy":
      result = calculateEtsyFees(salePrice, category);
      break;
    default:
      result = calculateShopifyFees(salePrice, category);
  }

  return {
    output: result as unknown as Record<string, unknown>,
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
