/**
 * How a tool is named on public x402 lists such as Coinbase's Bazaar.
 *
 * A list shows `resource.serviceName`, `resource.tags` and the description, and
 * searches them for the buyer's words. Until 2027-01-01 all our entries carried
 * the service name "Strale" and mostly one broad tag, so a search for "weather"
 * or "read a web page" had nothing of ours to match.
 *
 * Every word here must be true of the tool: a name or tag for something the
 * tool does not do brings a buyer who paid for the wrong thing.
 */

/** The x402 SDK's limit for `resource.serviceName` (@x402/core ResourceInfoSchema), as for a tag. */
const MAX_SERVICE_NAME = 32;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
const PROVIDER = "Strale";

/** Names in a buyer's words, where the tool's own name says it differently. The other tools are listed under their own name. */
export const LISTING_NAMES: Readonly<Record<string, string>> = {
  // The first two leave out the search engine's name: the listing must not read as a service of Google's.
  "google-search": "Web Search",
  "google-news-search": "News Search",
  "url-to-text": "Web Page to Text",
  "url-to-markdown": "Web Page to Markdown",
  "weather-lookup": "Weather Forecast",
  "screenshot-url": "Website Screenshot",
  "whois-lookup": "WHOIS Domain Lookup",
  // Longer than a list allows, or not in plain ASCII.
  "annual-report-extract": "Swedish Annual Report Extract",
  "cz-ico-validate": "Czech ICO Validation",
  "github-actions-generate": "GitHub Actions Generator",
  "nl-bag-address": "Dutch Address Lookup",
  "official-economic-indicators": "Official Economic Indicators",
  "pr-description-generate": "PR Description Generator",
  "security-identifier-lookup": "Security Identifier Lookup",
  "uk-gazette-notice-search": "UK Insolvency Notice Search",
  "uk-planning-constraints-check": "Planning Constraints (England)",
};

/** The tool's name on a list, without the provider. */
export const listingName = (slug: string, name: string): string => LISTING_NAMES[slug] ?? name;

/** `resource.serviceName`: what the tool does, and by whom when that fits. A name the SDK would refuse falls back to the provider's. */
export function listingServiceName(name: string): string {
  return [`${name} by ${PROVIDER}`, name].find(text => name.trim() !== "" && text.length <= MAX_SERVICE_NAME && PRINTABLE_ASCII.test(text)) ?? PROVIDER;
}

/** Tags beside the category: what buyers type for the job, at most four so that none is cut. */
export const VOCABULARY: Record<string, string[]> = {
  // Search and reading pages
  "google-search": ["web search", "search engine results", "SERP API", "internet search"],
  "google-news-search": ["news search", "latest news"],
  "search-and-read": ["web search", "read web pages"],
  "url-to-text": ["web page to text", "read a web page", "article text", "PDF to text"],
  "url-to-markdown": ["web page to markdown", "url to markdown", "read a web page"],
  "web-extract": ["web data extraction", "scrape a web page"],
  "structured-scrape": ["web data extraction", "scrape a web page"],
  "link-extract": ["extract links", "links on a page"],
  "meta-extract": ["page metadata", "open graph"],
  "sitemap-parse": ["sitemap", "list a site's pages"],
  "screenshot-url": ["website screenshot", "screenshot url", "web page image"],
  "screenshot": ["screenshot url"],
  "serp-analyze": ["SERP analysis", "SEO", "keyword research"],
  "serp-related-questions": ["people also ask", "SEO", "keyword research"],
  "keyword-suggest": ["keyword ideas", "SEO", "keyword research"],
  "keyword-rank-check": ["rank tracking", "SEO", "search position"],
  "keyword-rank-batch": ["rank tracking", "SEO", "search position"],
  "seo-audit": ["SEO", "website audit"],
  // Weather, money and time
  "weather-lookup": ["weather", "weather forecast", "current weather", "hourly forecast"],
  "currency-convert": ["currency conversion", "exchange rate", "fx rates"],
  "exchange-rate": ["currency exchange rate", "fx rates", "currency conversion"],
  "forex-history": ["historical exchange rates", "fx rates"],
  "timezone-lookup": ["time zone", "current time"],
  "public-holiday-lookup": ["public holidays", "bank holidays"],
  // Domains, sites and email
  "email-validate": ["email validation", "check email address", "email checker"],
  "email-validate-bulk": ["bulk email validation", "check email list"],
  "email-deliverability-check": ["SPF DKIM DMARC", "email deliverability"],
  "whois-lookup": ["WHOIS lookup", "domain lookup", "domain expiry date"],
  "dns-lookup": ["DNS records", "domain lookup"],
  "mx-lookup": ["MX records", "DNS records"],
  "domain-age-check": ["domain age", "domain lookup"],
  "ssl-check": ["SSL certificate", "certificate expiry"],
  "uptime-check": ["uptime", "is a website up"],
  "url-health-check": ["website status", "is a website up"],
  "ip-geolocation": ["IP lookup", "IP location"],
  "tech-stack-detect": ["tech stack detection", "website technology"],
  // Checks on numbers and accounts
  "iban-validate": ["IBAN validation", "IBAN checker"],
  "vat-validate": ["VAT number validation", "VIES", "EU VAT check"],
  "vat-format-validate": ["VAT number validation", "VAT number format"],
  "phone-validate": ["phone number validation"],
  "swift-validate": ["BIC check", "SWIFT code"],
  // Language and pictures
  "translate": ["translate text"],
  "translate-text": ["translate text"],
  "summarize": ["summarize text"],
  "sentiment-analyze": ["sentiment analysis"],
  "language-detect": ["detect language"],
  "image-to-text": ["OCR", "image to text"],
  "document-ocr": ["OCR", "scanned PDF to text"],
  "pdf-extract": ["PDF data extraction"],
  // Companies
  "uk-company-data": ["UK company data", "company lookup", "Companies House"],
  "us-company-data": ["US company data", "company lookup"],
  "lei-lookup": ["LEI lookup", "company identifier"],
  "sanctions-check": ["sanctions screening"],
  "pep-check": ["PEP check"],
  "beneficial-ownership-lookup": ["beneficial ownership"],
};
