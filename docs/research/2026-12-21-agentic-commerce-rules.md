---
doc_type: research
type: market
topic: agentic-commerce-rules
question: Which new and coming legal requirements on online sellers (EU, Sweden, US, UK) are touched by AI agents shopping, and which can be turned into a check a tool can run from outside?
date: 2026-12-21
status: current
sources:
  - https://www.europarl.europa.eu/legislative-train/package-consumer-protection/file-digital-fairness-act
  - https://research.europarl.europa.eu/contents/publications/EPRS/2026/10/EPRS_BRI(2026)791529.html
  - https://ec.europa.eu/commission/presscorner/detail/en/ip_26_2407
  - https://ec.europa.eu/commission/presscorner/detail/en/qanda_26_2408
  - https://commission.europa.eu/news-and-media/news/making-your-online-experience-fairer-2026-11-11_en
  - https://digitalfairness.com/proposal/
  - https://www.mayerbrown.com/en/insights/publications/2026/11/new-eu-digital-fairness-act-proposal-revisits-the-unfair-commercial-practices-directive-and-adds-new-digital-rules
  - https://labs.cloudsecurityalliance.org/research/csa-research-note-eu-digital-fairness-act-ai-agents-20261124/
  - https://www.konsumentverket.se/nyhet/lagandring-gor-det-enklare-att-angra-kop-pa-natet/
  - https://www.lexgo.be/en/news-and-articles/14873-the-online-withdrawal-button-a-new-mandatory-obligation-for-online-traders
  - https://www.praxikon.com/en/ai-act/artikel/50
  - https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/
  - https://taxation-customs.ec.europa.eu/news/guidance-and-legal-text-temporary-flat-fee-low-value-imports-which-will-apply-until-1-july-2028-2026-06-08_en
  - https://commission.europa.eu/news-and-media/news/ensuring-fairness-and-safety-eur3-customs-duty-low-value-parcels-2026-06-29_en
  - https://www.cleolabs.co/en/blog/eu-customs-second-parcel-fee-2026
  - https://taxation-customs.ec.europa.eu/news/adoption-vat-digital-age-package-2025-03-11_en
  - https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en
  - https://www.springlex.eu/en/packages/dsa/dsa-regulation/article-30/
  - https://webgate.ec.europa.eu/safety/consumers/consumers_safety_gate/obligationsForBusinesses/documents/Q&A.pdf
  - https://www.fieldfisher.com/en/insights/new-obligations-under-the-eu-general-product-safety-regulation
  - https://www.bakermckenzie.com/en/insight/publications/resources/product-risk-radar-articles/general-product-safety-regulation
  - https://dppnode.net/hub/digital-product-passport-deadlines
  - https://www.europarl.europa.eu/legislative-train/theme-an-economy-that-works-for-people/file-revision-of-eu-rules-on-payment-services
  - https://shatale.com/blog/psd3-agentic-payments
  - https://www.reedsmith.com/our-insights/blogs/viewpoints/102oddo/new-eu-product-liability-directive-goes-live/
  - https://www.insideprivacy.com/european-union-2/eu-member-states-begin-rolling-out-new-product-liability-rules/
  - https://www.berec.europa.eu/system/files/2026-06/5.%20PTS.pdf
  - https://www.deque.com/blog/early-signs-of-eaa-enforcement-across-europe/
  - https://www.iubenda.com/en/blog/obligations-when-announcing-a-price-reduction-understanding-the-omnibus-directive
  - https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers
  - https://www.federalregister.gov/documents/2024/08/22/2024-18519/trade-regulation-rule-on-the-use-of-consumer-reviews-and-testimonials
  - https://www.crowell.com/en/insights/client-alerts/eighth-circuit-cancels-click-to-cancel
  - https://www.ftc.gov/business-guidance/resources/rule-unfair-or-deceptive-fees-frequently-asked-questions
  - https://www.federalregister.gov/documents/2026/06/24/2026-12669/indefinite-suspension-of-the-de-minimis-exemption-for-mail-shipments-and-new-postal-informal-entry
  - https://www.goodwinlaw.com/en/insights/publications/2026/06/alerts-technology-fs-colorado-enacts-law-repealing-replacing-landmark-ai-act
  - https://www.lewissilkin.com/insights/2026/10/16/deal-or-no-deal-cma-fines-three-more-companies-using-its-new-consumer-powers-102o5m6
  - https://www.jonesday.com/en/insights/2026/04/hidden-fees-heavy-fines-the-cmas-consumer-protection-crackdown-gathers-pace
  - https://www.edpb.europa.eu/system/files/2026-02/edpb_edps_jointopinion_202602_digitalomnibus_en.pdf
  - https://api.strale.io/v1/capabilities
---

# Agentic commerce: the rules a tool can check

Research lane L2 of the agentic commerce program, 2026-12-21. Read-only desk research. This is not legal advice. Where possible the official text is cited; many facts below only reached me through law-firm and vendor summaries, and each is flagged. I could not open EUR-Lex pages directly (they render empty for my fetch tool), so article-level wording of EU acts comes from the Commission, Parliament, national regulators or practitioner summaries, not from the Official Journal. Check any rule you intend to build a product on against the official text.

## 1. Answer first

1. **The biggest agent-specific rule is only a proposal.** The Commission proposed the Digital Fairness Act (DFA) on 11 November 2026 (COM(2026) 1100). Per law-firm summaries, its Article 26 would make a shop that offers or accepts agent purchasing let the consumer choose which purchases need their approval, and show price and trader identity first. It is not law, has no date, and would apply 12 months after entry into force. Nothing can be enforced yet.
2. **Most of what binds shops today is old law with new dates.** The EU "withdrawal button" has applied since 19 June 2026 and Konsumentverket confirms it. The AI Act chatbot disclosure (Article 50(1)) has applied since 2 August 2026. The €3 customs duty per item on parcels up to €150 has applied since 1 July 2026. GPSR and DSA trader traceability are already in force.
3. **Checks a tool can run from outside work best on the shop's public pages.** Withdrawal button and withdrawal information, GPSR product information (manufacturer, address, responsible person), trader identity and contact details, price-reduction claims, accessibility, cookie and privacy basics, AI-assistant disclosure. All are visible on a public page.
4. **The strongest Strale fit is the trader and money side, not page-scraping.** "Is this seller a real, traceable business?" is KYB, which is Strale's flagship (registries, VAT, EORI, LEI, sanctions). "What does this parcel cost landed, after the €3 duty and VAT?" extends the existing `customs-duty-lookup`. These use official data, so they sit in the preferred lane of DEC-20261023-A.
5. **Page-audit checkers are a crowded idea.** Compliance-scanning vendors already sell this to merchants (not researched in depth; see section 5). Strale's edge is price per call, MCP/x402 access so an agent can call it mid-purchase, and rechecks as paid monitors.
6. **Demand evidence is thin.** I found no source showing agents or merchants paying for per-call compliance checks. Agent-driven buying is still small: one Swedish trade article puts external AI traffic at under 1% of e-commerce traffic (secondary source). Treat everything below as a bet to test cheaply, not a proven market.
7. **Cheapest first test:** one tool, "withdrawal-and-trader-info check" for a shop URL (S size, built from existing page-fetch tools), shown to a handful of merchants through public channels. It needs a decision from Petter first because it touches public positioning (section 5).

## 2. Findings by rule

For each rule: who it binds, what, from when, penalty, and whether it can be checked from outside. "Source quality" says how far I trust the claim.

### 2.1 EU consumer law

**Consumer Rights Directive (2011/83/EU), withdrawal button (new Art. 11a).**
- Binds: traders who let consumers conclude distance contracts through a website or app. Despite the financial-services title of the amending Directive (EU) 2023/2673, practitioner sources say it covers all online contracts with a withdrawal right.
- Must do: offer a clearly placed withdrawal function on the same interface, available throughout the 14-day period; send an automatic receipt.
- Date: applies from **19 June 2026** (live).
- Penalty: national. Sweden: the withdrawal period is extended if the shop does not comply. Consumers can report to Konsumentverket.
- Outside check: **yes, partly.** The button is visible on order-history or account pages, often behind a login, so a public-page check can only see a link or form in footer/terms pages. A logged-in check is a never-lane act (see section 4).
- Sources: Konsumentverket (official, Swedish) https://www.konsumentverket.se/nyhet/lagandring-gor-det-enklare-att-angra-kop-pa-natet/ ; law-firm summary https://www.lexgo.be/en/news-and-articles/14873-the-online-withdrawal-button-a-new-mandatory-obligation-for-online-traders . Germany's national rule is § 356a BGB (law-firm summary only).
- Note on pre-contract information: the 14-day right and the duty to tell the consumer about it before purchase are core CRD. If the shop fails to inform, the withdrawal period is extended (Konsumentverket company page, via search summary, not opened in full).

**Omnibus Directive (2019/2161), price reductions and reviews.**
- Binds: traders announcing a price reduction (the prior price is the lowest price in at least the previous 30 days) and traders showing consumer reviews (must say whether and how reviews are verified).
- Date: in force since 2022 in the Member States (transposition dates not checked here).
- Penalty: the Omnibus Directive requires maximum fines of at least 4% of annual turnover in coordinated cross-border cases (from my background knowledge; not re-verified in this lane). Treat as unverified.
- Outside check: **partly.** A tool can read a product page, see "was €X now €Y" and check the page history. The 30-day lookback needs the shop's own price history; only a recurring monitor can build it from outside. That is a monitor, not a one-shot check.
- Source: iubenda explainer (vendor) https://www.iubenda.com/en/blog/obligations-when-announcing-a-price-reduction-understanding-the-omnibus-directive . CJEU case C-330/23 (Aldi Süd) is named as clarifying the prior-price rule (via search summary, not opened).

**Unfair Commercial Practices Directive (2005/29/EC).** The DFA proposal would repeal and replace it with a regulation (below). Until then it applies case by case. Dark patterns are covered only partly (EPRS briefing, https://research.europarl.europa.eu/contents/publications/EPRS/2026/10/EPRS_BRI(2026)791529.html). Not checkable by rule; a tool can only flag candidate patterns (fake scarcity, hidden fees).

**Digital Fairness Act proposal (COM(2026) 1100, 11 November 2026).** Status: **proposal only.**
- What is confirmed from official or near-official pages:
  - It is a regulation that would repeal the UCPD (the proposal landing page at digitalfairness.com; not an official site, so flagged; the Commission press release headline and Parliament tracker confirm the 11 Nov 2026 date).
  - It adds a general ban on distorting interfaces plus a list of dark patterns banned in all cases, easier cancellation, reminders before trials end, limits on profiling-based ads and personalised pricing (strictest for minors), and a drip-pricing ban per the Commission Q&A. Source: Commission news page https://commission.europa.eu/news-and-media/news/making-your-online-experience-fairer-2026-11-11_en (the page I read mentions dark patterns, hidden fees and minors; it did not mention AI agents, fines or dates).
  - The Commission's Q&A (https://ec.europa.eu/commission/presscorner/detail/en/qanda_26_2408) lists a question on AI agents, but the text did not open fully for me.
- What I could only get from commentary (flag: secondary, article numbers may shift):
  - Article 26 would put duties on traders who offer "automated shopping systems": the consumer chooses on first use which purchases need approval; the agent must show key pre-contract information (price, trader identity) before an approval-required purchase; traders may not make agents the only way to buy; payments for proposing a contract and conflicts of interest must be disclosed. Sources: Mayer Brown https://www.mayerbrown.com/en/insights/publications/2026/11/new-eu-digital-fairness-act-proposal-revisits-the-unfair-commercial-practices-directive-and-adds-new-digital-rules ; Cloud Security Alliance note https://labs.cloudsecurityalliance.org/research/csa-research-note-eu-digital-fairness-act-ai-agents-20261124/ .
  - Liability for agent mistakes is left to national law. Commentary says the spending limit need not be told to the seller.
  - Applies 12 months after entry into force. Enforcement of some AI-related duties through authorities designated under the AI Act.
- Penalty (proposal stage, from Mayer Brown, a secondary source): the Commission could fine large cross-border infringements up to 6% of worldwide turnover under a revised CPC Regulation; coordinated national actions would carry maximum fines of at least 4% of turnover (at least €2m where turnover data is missing). Not law; figures may change.
- Outside check: a merchant's "agent buying" policy would be a public page or API terms, but nothing exists to check yet. **Too early to build.** Watch the file.
- Timeline: proposal to Parliament and Council. A realistic application date is not before 2028 (my judgement, not a sourced fact).

### 2.2 AI Act Article 50 (transparency)
- Binds: providers (50(1) chatbot disclosure, 50(2) machine-readable marking of AI-generated output) and deployers (50(3) emotion recognition/biometrics, 50(4) deep fakes and some AI text).
- Must do for shops: a chatbot that talks to a person must make clear it is AI unless obvious. The source says paragraph 1 is triggered by direct interaction with people, so a shop chat widget is in scope; the source does not settle whether a shopper's own autonomous buying agent is. Vague cues such as "assistant" are not enough on their own (per the guidelines as summarised).
- Date: applies since **2 August 2026**. Only 50(2) marking got a grace period until 2 December 2026 for systems already on the market. The Digital Omnibus (provisional agreement 6 May 2026, Council confirmation 13 May (Gibson Dunn)) delayed high-risk duties to December 2027 and August 2028, not Article 50 (law-firm summaries; adoption reference Regulation (EU) 2026/1744 named by Praxikon; not checked against the Official Journal. Praxikon also says the grace period does not cover the chatbot disclosure in Art. 50(1)).
- Penalty: up to €15m or 3% of worldwide turnover, whichever is higher; lower of the two for SMEs (Praxikon summary, a reference site).
- Outside check: **yes for 50(1).** Open the shop's public chat widget on the page and see whether it says it is AI. A static page fetch rarely renders chat widgets, so this needs a rendered-page fetch. Medium confidence.
- Sources: https://www.praxikon.com/en/ai-act/artikel/50 ; https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/ .

### 2.3 DSA Article 30 trader traceability
- Binds: online marketplaces that let consumers contract with traders.
- Must do: collect the trader's name, address, phone and email (plus ID document or other identification, payment account details, trade register number where relevant, and a self-certification) before the trader can sell, and make reasonable efforts to check it. Article 30 applies since **17 February 2024**. Secondary summaries only; the full list of data items beyond name, address, phone and email was not verified here.
- Penalty: DSA fines up to 6% of global turnover (Article 52; background knowledge, not re-verified).
- Outside check: a marketplace's own Article 30 compliance is not visible from outside. But a **trader's** details are shown to consumers on the listing (Article 30(7)), so a tool can read the shown trader name and number and **verify the business behind them** in a registry. This is the KYB fit.
- Source: https://www.springlex.eu/en/packages/dsa/dsa-regulation/article-30/ and practitioner summaries.

### 2.4 Product rules
**GPSR (Regulation (EU) 2023/988).** Applies since **13 December 2024**. Binds manufacturers, importers, distributors and online marketplaces. For online offers, product information must be shown: manufacturer name and postal/electronic address, product identification (type, batch or serial number), and where the maker is outside the EU, an EU responsible person. Article numbering differs between sources (Art. 19 for distance sales, Art. 22 for marketplaces in Commission Q&A; one law firm says Art. 20), so I give no article numbers I could not confirm. Commission guidance on GPSR application was published 19 November 2025 (Baker McKenzie summary). Penalty set nationally; not verified. **Outside check: yes**, the information is meant to be on the listing page. Sources: Commission Q&A https://webgate.ec.europa.eu/safety/consumers/consumers_safety_gate/obligationsForBusinesses/documents/Q&A.pdf ; https://www.fieldfisher.com/en/insights/new-obligations-under-the-eu-general-product-safety-regulation ; https://www.bakermckenzie.com/en/insight/publications/resources/product-risk-radar-articles/general-product-safety-regulation .

**ESPR and Digital Product Passport.** Only secondary industry guides found. Central registry went live 20 July 2026 (guides). The first mandatory passport is for batteries on **18 February 2027** (under the Battery Regulation, not ESPR). Textiles: delegated act planned late 2027, so obligations roughly 2028 to 2029 (estimate). Iron and steel first ESPR act around Q4 2026; tyres and aluminium 2027, furniture 2028, mattresses and ICT 2029 (all indicative). **Outside check:** a product QR code that resolves to a passport is publicly scannable, but almost no products carry one yet. Too early. Source: https://dppnode.net/hub/digital-product-passport-deadlines (secondary).

**European Accessibility Act.** Applies to e-commerce services since **28 June 2025**. In Sweden, Lag (2023:254) and PTS supervises e-commerce. PTS has started reviewing large e-commerce sites and describes a risk-based approach with possible fines; I found no published fine on a webshop. Fine range quoted in one community note (SEK 10,000 to 10m) is unverified. **Outside check: partly.** Automated tools catch only some WCAG failures. Strale already has `accessibility-audit`. Sources: https://www.berec.europa.eu/system/files/2026-06/5.%20PTS.pdf ; https://www.deque.com/blog/early-signs-of-eaa-enforcement-across-europe/ .

**New Product Liability Directive (EU) 2024/2853.** Applies to products placed on the market after **9 December 2026**, the transposition deadline under the Directive too (background knowledge; the Reed Smith source gives no date). Reports of how many Member States were late conflict (6 or 10 of 27). Software counts as a product; platforms can be liable in some cases (condition not verified). Not checkable from outside. Sources: https://www.reedsmith.com/our-insights/blogs/viewpoints/102oddo/new-eu-product-liability-directive-goes-live/ ; https://www.insideprivacy.com/european-union-2/eu-member-states-begin-rolling-out-new-product-liability-rules/ .

### 2.5 Payments and data
- **PSD2 SCA and agents.** PSD2 strong customer authentication was written for a human paying. For PSD3 and the Payment Services Regulation a provisional agreement came on **27 November 2025**; the Council published final texts on 23 April 2026 per one source; formal adoption status as of today is unclear. Commentary says the agreed texts do not address AI agent payment flows specifically, and that businesses letting agents initiate payments may need to be, or partner with, an authorised payment firm. Most provisions would land around 2028 (blog estimate). All from secondary sources. Sources: https://www.europarl.europa.eu/legislative-train/theme-an-economy-that-works-for-people/file-revision-of-eu-rules-on-payment-services ; https://shatale.com/blog/psd3-agentic-payments . Not checkable from outside.
- **GDPR and agent data.** The EDPB 2026 coordinated enforcement action on transparency (Articles 12 to 14) started 19 March 2026 per one blog; the claim that it covers agent sessions is that blog's own reading. The EDPB scraping guidelines (03/2026) concern AI training, not agents. Official EDPB-EDPS opinions on the AI and Digital Omnibus exist (https://www.edpb.europa.eu/system/files/2026-02/edpb_edps_jointopinion_202602_digitalomnibus_en.pdf). I found no regulator guidance specific to shopping agents. Outside check: privacy policy and cookie banner are public (Strale has `privacy-policy-analyze`, `cookie-scan`, `gdpr-website-check`).
- **Data Act.** Applies from 12 September 2025 to connected products and related services. My search found nothing on shopping agents; I did not research it further. Unknown relevance.

### 2.6 Tax and customs
- **€3 customs duty on low-value parcels.** Applies from **1 July 2026** to distance-sale consignments up to €150, €3 per item meaning per tariff classification (five T-shirts count once; three T-shirts and a watch are €6). Legal basis Council Regulation (EU) 2026/382. Declarant (seller or importer, often an IOSS holder) pays. Runs until **1 July 2028**, when the EU Customs Data Hub is meant to start and normal duties apply. Sources (Commission): https://taxation-customs.ec.europa.eu/news/guidance-and-legal-text-temporary-flat-fee-low-value-imports-which-will-apply-until-1-july-2028-2026-06-08_en ; https://commission.europa.eu/news-and-media/news/ensuring-fairness-and-safety-eur3-customs-duty-low-value-parcels-2026-06-29_en .
- **Handling fee (~€2 per item).** Status **unclear**. Commission pages I read say amount and date were still open in June ("expected autumn 2026"). The cited Cleo Labs page says only that the amount is not set (about €2 is an unofficial industry estimate) and that the Council's 3 September 2026 position sets 1 November 2026 as the latest introduction date, as a separate charge under the recast Union Customs Code, with Parliament and Official Journal steps pending. Earlier regulation numbers I had noted are not supported by that source and are dropped. I could not confirm publication or start. Source: https://www.cleolabs.co/en/blog/eu-customs-second-parcel-fee-2026 (secondary). Cheap way to settle: read the Commission customs page or EUR-Lex via a human or a tool that renders it.
- **VAT.** ViDA adopted 11 March 2025 (Directive (EU) 2025/516), rolled out to 2035. Small OSS/IOSS clarifications from 1 January 2027; larger OSS and IOSS changes from July 2028; platform deemed-supplier rules for short-term rentals and passenger transport from 1 July 2028 (optional) or 1 January 2030. Mostly not about goods sold online by agents. Source: https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en .
- **Outside check:** duty and VAT can be **computed** from public tariff and rate data. Whether a shop shows landed cost at checkout is visible only at checkout (not checkable without adding to cart, which is a gray act).

### 2.7 Sweden
- Konsumentverket's public output I found covers the withdrawal function (8 June 2026 news item; effective 19 June 2026) and general e-commerce information duties. I found **no Konsumentverket guidance or action on AI shopping agents**. Trade articles say agentic buying is small and mostly US-limited today (secondary). Konsumentverket and the courts (Marknadsdomstolen) did not return any 2026 AI-commerce decision in my searches. Unknown beyond that.
- PTS supervises accessibility for e-commerce (above).

### 2.8 US
- **FTC consumer reviews and testimonials rule (16 CFR 465).** Effective **21 October 2024**. Bans fake or misrepresented reviews, buying reviews, undisclosed insider reviews and fake social indicators. Civil penalties up to about $51,744 per violation in 2024 figures (inflation-adjusted since). FTC sent warning letters to roughly a dozen companies in late 2025 (Benesch via search summary). Source: https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers ; https://www.federalregister.gov/documents/2024/08/22/2024-18519/trade-regulation-rule-on-the-use-of-consumer-reviews-and-testimonials . Outside check: only in part; fake reviews are statistical signals, not proof.
- **FTC click-to-cancel.** The Eighth Circuit vacated the rule on 8 July 2025 (date from background knowledge; the Crowell page returned 403 to my fetch, so not verified here). The FTC still enforces ROSCA. Sources conflict on revival; I found no confirmed new rule. Source: https://www.crowell.com/en/insights/client-alerts/eighth-circuit-cancels-click-to-cancel .
- **FTC unfair or deceptive fees rule.** In force since 12 May 2025 but narrow: live-event tickets and short-term lodging only. Total price must be shown upfront. Source: https://www.ftc.gov/business-guidance/resources/rule-unfair-or-deceptive-fees-frequently-asked-questions . Not general retail.
- **De minimis.** The US $800 exemption was suspended for most countries from 29 August 2025 (China/Hong Kong earlier, 2 May 2025). CBP interim final rules published 24 June 2026 suspended it indefinitely and set up a postal informal-entry process; the law's statutory repeal takes effect **1 July 2027**. Sources differ on exact effective dates of the June 2026 rules. Source: https://www.federalregister.gov/documents/2026/06/24/2026-12669/indefinite-suspension-of-the-de-minimis-exemption-for-mail-shipments-and-new-postal-informal-entry . The tariffs applied after the exemption ended are in flux (Supreme Court IEEPA ruling on 20 February 2026 per one source); I did not research rates.
- **State AI laws.** Colorado repealed and replaced its AI Act with SB 26-189, signed 14 May 2026, most provisions effective **1 January 2027**, narrower, aimed at automated decisions in consequential areas (not shopping). Source: https://www.goodwinlaw.com/en/insights/publications/2026/06/alerts-technology-fs-colorado-enacts-law-repealing-replacing-landmark-ai-act . I did not find a state law that regulates shopping agents specifically; California chatbot disclosure was not verified. Unknown.

### 2.9 UK
- **DMCC Act.** Consumer enforcement powers in force from **April 2025** (Jones Day; the exact day was not in the source I opened): the CMA can fine up to 10% of global turnover directly, and individuals up to £300,000. It covers fake reviews and drip pricing (the April 2025 date for the fake-review ban was not confirmed in my sources). Fines so far: AA/BSM Driving School £4.2m (15 April 2026, drip pricing), Wayfair £4.8m (misleading time-limited offers), Appliances Direct £1.2m and Gold's Gym £45,000 (Lewis Silkin, 16 October 2026). StubHub UK (just under £900,000, June 2026), Marks Electrical (£720,000) and five open fake-review investigations came from search summaries and were not verified in the sources I opened. Sources: https://www.lewissilkin.com/insights/2026/10/16/deal-or-no-deal-cma-fines-three-more-companies-using-its-new-consumer-powers-102o5m6 ; https://www.jonesday.com/en/insights/2026/04/hidden-fees-heavy-fines-the-cmas-consumer-protection-crackdown-gathers-pace .
- Outside check: drip pricing needs a basket; only partly checkable on public pages.

### 2.10 Summary table of check-ability

| Rule | Live? | Binds | Outside check from a public page? |
|---|---|---|---|
| CRD withdrawal button / info | Live 19 Jun 2026 | Online traders | Partly (link in public pages; button often behind login) |
| Omnibus price reduction | Live | Traders | Needs recurring monitor |
| AI Act 50(1) chatbot disclosure | Live 2 Aug 2026 | Chatbot providers | Yes, with rendered page |
| DSA Art. 30 | Live 17 Feb 2024 | Marketplaces | Trader shown on listing: yes. Platform's own diligence: no |
| GPSR listing info | Live 13 Dec 2024 | Makers, sellers, marketplaces | Yes |
| EAA accessibility | Live 28 Jun 2025 | E-commerce services | Partly |
| €3 duty | Live 1 Jul 2026 | Declarant | Calculable, not checkable |
| DPP | Batteries 18 Feb 2027; most later | Makers | Too early |
| DFA agent rules | Proposal only | Traders offering agents | Nothing to check yet |
| PSD3/PSR agents | Not fully adopted; ~2028 | Payment firms | No |
| US fake-review rule | Live 21 Oct 2024 | Sellers | Weak signal only |
| UK DMCC | Live 6 Apr 2025 | Sellers | Partly |

## 3. Opportunities for Strale

Not legal advice. Data-access lane per DEC-20261023-A. Extra conditions for every page-audit row: if a page blocks the fetch (bot wall, robots.txt, login) the tool returns "could not check" and never works around it; it never opens, clicks or chats with a widget; monitors only fetch URLs the customer names, at a capped frequency (at most once a day per URL), never crawling third-party shops. Seller traceability looks up registries by the company name or number given in the listing, never by scraping profiles. Review-authenticity signals is borderline: it should be treated as "needs a decision", uses aggregate signals only, and stores nothing tied to named reviewers. "Single fetch" means a customer-directed single public fetch that stops at blocks, honours robots.txt, uses an honest user agent. Prices in the table are per-call starting points; the €0.02 to €1.00 band is not a filter here (master clarification), so section 3.1 prices each idea at what comparable products charge and marks the ones above the band. Build sizes S/M/L are rough. "Demand evidence" is what I found; mostly none. "Who already offers it" is **not researched in this lane**; compliance-scanning vendors for cookies, accessibility and GDPR are well known (cookie and accessibility scanners are common), but I did not verify specific products for GPSR, withdrawal or agent-callable checks. I name no competitor I did not read.

| Tool or monitor | Who calls it | The job | Data source + lane | Size | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| **Seller traceability check** (DSA Art. 30 style): given a shop or marketplace seller, find the business behind it and confirm it exists, is active, has a VAT/EORI number, is not sanctioned | Shopping agent before buying; marketplace; merchant onboarding | "Is this seller a real, traceable business?" | Statutory registries (existing company-data tools), VIES/EORI, GLEIF, sanctions list. **Preferred lane** | S (a bundle of existing tools) | €0.30 to €1.00 as a bundle | The rule itself (DSA Art. 30) exists since Feb 2024; no evidence of agents or merchants paying per call | Not researched | High: company-data tools, `vat-validate`, `eori-validate`, `lei-lookup`, `sanctions-check`, `domain-age-check`, `whois-lookup` |
| **Landed cost after duty and VAT** | Shopping agent comparing offers; merchant | "What does this item cost delivered to the EU, after the €3 duty, handling fee (if live) and VAT?" | Official tariff, VAT rate data; handling-fee status must be confirmed first. **Preferred lane** | S to M | €0.05 to €0.20 | The €3 duty live since 1 July 2026 is a concrete change; no evidence of calls | Not researched | High: `customs-duty-lookup` (€0.20), `hs-code-lookup`, `vat-rate-lookup`, `incoterms-explain`, `exchange-rate` |
| **Product-page GPSR info check** | Marketplace; merchant; agent that wants safe products | "Does this listing show maker name, address, product ID, EU responsible person?" | Single public fetch of the listing page; reading the text. **Allowed with checks** | M | €0.10 to €0.30 | GPSR live since Dec 2024; Commission guidance Nov 2025; no evidence of calls | Not researched | Partial: `meta-extract`, `structured-scrape`, `domain-contact-extract`, `us-product-recall-search` |
| **Withdrawal-and-trader-info check** | Merchant self-check; agent pre-purchase | "Does the shop show withdrawal rights, a withdrawal route, and trader identity and contact details?" | Single public fetch of terms, footer and returns pages. **Allowed with checks** | S to M | €0.10 to €0.30 | CRD button live 19 Jun 2026; Konsumentverket says consumers can report missing functions | Not researched | Partial: `return-policy-extract` (€0.20), `terms-of-service-extract`, `domain-contact-extract` |
| **Agent-readiness / AI-disclosure check** (chat widget says it is AI) | Merchant | "Is our chatbot disclosed as AI?" | Single public fetch, rendered page. **Allowed with checks** | M | €0.10 to €0.30 | Article 50(1) live; no evidence of calls | Not researched | Low: `tech-stack-detect` finds chat widgets |
| **Shop compliance monitor** (weekly recheck of the above with a change report) | Merchant; agency | "Tell me when something on my shop stops being compliant." | Same single fetches, recurring. **Allowed with checks** | M | €0.05 to €0.20 per run, or about €15 to €30 per shop per month (above current band, founder decision; see 3.1) | Not found; this is the thesis | Not researched | Needs the monitor machinery on the roadmap |
| **Price-reduction honesty monitor** (30-day lowest price) | Merchant; consumer groups; agent | "Is this 'was/now' price honest?" | Repeated single fetches of one product page the customer names. **Allowed with checks** | M | €0.03 to €0.10 per run | Omnibus rule live; not found | Not researched | Low: `url-to-text`, `structured-scrape` |
| **Accessibility, cookie, privacy bundle for a webshop** | Merchant | One call for EAA/GDPR basics | Single public fetch. **Allowed with checks** | S (bundle only) | €0.50 to €1.00 per call; above the band as a monthly plan, see 3.1 | EAA enforcement started in Sweden (PTS) but no fines found | Cookie and accessibility scanners are common | High: `accessibility-audit`, `cookie-scan`, `privacy-policy-analyze`, `gdpr-website-check` |
| **Review-authenticity signals** (verification statement present; review pattern flags) | Merchant; agent | "Do the reviews look genuine?" | Single public fetch of a product page. **Allowed with checks** (public reviews are not personal-data harvesting only if no reviewer profiles are collected; keep it to aggregate signals) | M to L | €0.10 to €0.30 | FTC and UK enforcement exist; weak signal | Not researched | Partial: `product-reviews-extract` (€0.25) |

### 3.1 Pricing at what the market pays

Not legal advice, and prices below are advertised list prices from vendor pages and aggregator listings on 2026-12-21; aggregator snapshots can be out of date, so each is a lead, not a quote. Where a comparable charges more than €1.00 per call or by the month, the idea is kept and marked **above current band (founder decision)**.

- **Website accessibility and compliance monitoring.** Monthly plans per site: €29 (Starter, one site, monthly scans) and €79 (Pro, up to 10 sites, weekly scans) for Web Accessibility Checker; €29 and €199 (agency) for Access Radar; $89 to $299 for ACE Scanner; UserWay $990 a year for 100 pages ([Capterra, Web Accessibility Checker](https://www.capterra.com/p/10037735/Web-Accessibility-Checker/); [Capterra, Access Radar](https://www.capterra.com/p/10047163/Access-Radar/); [Capterra, ACE Scanner](https://www.capterra.com/p/10046645/ACE/); [Capterra, UserWay](https://www.capterra.com/p/10017123/UserWay-Accessibility-Monitor/)). Reading: the market pays roughly **€15 to €80 per site per month** for recurring scanning. **Suggested for the shop compliance monitor: about €19 per shop per month (weekly recheck, change report), above current band, founder decision.** Why: it sits at the low end of the comparables for a narrower, EU-consumer-law-specific check, and a per-run price of €0.05 to €0.20 would earn about €1 a month on a weekly schedule, which undervalues what buyers already pay for a monitor.
- **Cookie and privacy scanning.** About €9 to €40 per domain per month: CookieScript €19 and €29, Cookie Information €15 and €35 (Capterra) or from €19.50 per domain, CookieYes about $25 ([CookieScript](https://cookie-script.com/pricing); [Capterra, Cookie Information](https://www.capterra.com/p/248868/Cookie-Information/pricing/); [CookieYes](https://www.cookieyes.com/pricing.md)). Many of these bundle a consent banner, which Strale would not offer, so Strale's scan-only value is below the full price. **Suggested for the accessibility, cookie and privacy bundle: €1.00 to €3.00 per one-off audit (above current band, founder decision), or fold it into the monthly monitor.** The €1 end is a judgement; evidence for a one-off price is thin because comparables sell subscriptions.
- **Landed cost.** Zonos lists $2.00 per shipment plus 10% of duties, taxes and fees; tariffsapi.com lists $199 a month for 10,000 calls, about $0.02 a call; Easyship has pay-as-you-go ([GingerControl comparison](https://gingercontrol.com/blog/duty-tax-api-pricing-comparison); [tariffsapi.com](https://tariffsapi.com/pricing); [Zonos](https://docs.zonos.com/landed-cost/calculate/fees) not opened, taken from a search snippet). The market spans about $0.02 per call (bulk lookup) to $2 per shipment (guaranteed checkout quote). **Suggested: €0.05 to €0.20 per call for an estimate, inside the band; a guaranteed-quote product would be priced per order and is above band, founder decision, and is not recommended without a legal-liability review.**
- **Seller traceability, GPSR and withdrawal page checks, AI-disclosure check, price-reduction monitor, review signals.** I found no direct comparables with published prices for these, so the table prices are my estimates, anchored on Strale's current €0.15 to €0.30 for `cookie-scan` and `accessibility-audit`. Treat them as unvalidated until a buyer says otherwise. A bundled "store audit" combining the page checks into one report is **above current band (founder decision)**; given the €29 to €79 monthly comparables, **I would test €3 to €5 per full-store audit**, as a guess with no direct comparable.

**Gates and bars per idea (master addendum, DEC-20260812-A, DEC-20261023-B, DEC-20260428-B).**

| Idea | Customer-discovery gate (compliance-specific product) | DEC-20260428-B engineering bar (a data service Strale builds itself) |
|---|---|---|
| Seller traceability | Yes: it is a counterparty-verification product | No, if it only calls registries and screening vendors already in the catalogue; yes if Strale builds its own sanctions or screening data |
| Landed cost | No (general tool) | No |
| GPSR page check, withdrawal-and-trader-info check, AI-disclosure check, shop compliance monitor, accessibility/cookie/privacy bundle | Yes: each is sold as "are you compliant with law X" | No (reads one page the customer names; not a built dataset) |
| Price-reduction honesty monitor | Yes | No |
| Review-authenticity signals | Yes | Borderline; any stored review dataset would need the bar |

**Platform litigation check (master addendum item 1).** Retail has live platform-versus-agent disputes. Amazon sued Perplexity in November 2025 over its Comet shopping agent; a district court granted Amazon a preliminary injunction in March 2026 ([Bloomberg, 10 Mar 2026](https://www.bloomberg.com/news/articles/2026-03-10/amazon-wins-court-order-blocking-perplexity-s-ai-shopping-bots), headline only). One secondary source says it was later overturned on appeal; I could not confirm that or its date, so the case status is **unverified** ([Engadget](https://www.engadget.com/2230471/)). Consequence: no idea above depends on Amazon, or on any marketplace that forbids and enforces against agent access. The page-audit tools fetch only a shop URL the customer names, and return "could not check" if blocked. For any shop that forbids and enforces against automated access and is not on `apps/api/src/lib/tos-blocklist.ts`, the tool must refuse and the site becomes a **blocklist candidate**; I did not check individual retail sites against the list here, and bought data from blocklisted platforms is also excluded (except the platform's own licensed API or SERP data). Whether a given shop actively litigates is **unknown** until checked per site. Never lane in full, per the proposal: gated access (logins, paywalls, fake accounts); getting around blocks; harvesting people data for resale (screening excepted), whether collected or bought; platforms that forbid and enforce, and their data bought from a vendor; commercial aggregators even per call; resale against vendor terms; media as content.

**My suggestion on order** (an opinion, not a finding): seller traceability and landed cost first, because they use official data, fit the flagship, and need no judgement about page layout. The GPSR and withdrawal checks come second as one page-audit tool. Everything else waits for proof that anyone pays.

## 4. Rejected ideas and why

- **Logged-in withdrawal-button check** (log into a shop account or place a test order to find the button): never lane, logins and fake accounts.
- **Add-to-cart drip-pricing test** (go through checkout to see fees at the last step): borders on creating orders or sessions on someone else's shop; skip unless the merchant calls it on its own site with its own credentials. Treat as never for Strale-initiated checks.
- **Getting past bot blocks or CAPTCHAs on marketplaces to read listing data:** never lane (getting around blocks).
- **Using allabolag, northdata or similar aggregators to confirm a seller:** never lane, commercial aggregators even per call. Use statutory registries.
- **Scraping marketplace seller profiles in bulk to build a trader directory for resale:** never lane (harvesting people data for resale; Tier-1-style bulk collection).
- **Resell Amazon, Shopify or marketplace data against their terms:** never lane.
- **Any tool that reads Amazon or another marketplace on an agent's behalf:** Amazon is in active litigation against agent access (see section 3); platforms that forbid and enforce are never lane. Rejected; marketplaces that behave this way become blocklist candidates.
- **Outreach to non-compliant shops found by a scan:** forbidden under the customer-data boundary (DEC-20260815-A) only when derived from transaction evidence. A scan run on a shop URL a customer gave us is not transaction evidence, but **using it to cold-contact the shop** is a separate public-outreach and prospecting act that is Petter's call. I do not propose it.
- **Anything that reads Strale's own transaction logs to target customers:** forbidden (DEC-20260815-A).
- **A "DFA compliance tool" today:** nothing to check; the law is a proposal. Rejected as premature, not as wrong.
- **PSD3/SCA agent-payment tool:** requires being or partnering with a regulated payment firm; out of scope for Strale.
- **DPP passport scanner:** almost no products carry passports until 2027 to 2029; premature.

## 5. Open questions and how to settle them cheaply

1. **Is the €2 handling fee live?** Conflicting secondary reports; Commission pages I read said "autumn 2026". Settle: a human opens the Commission customs page or EUR-Lex once; ten minutes. It decides whether the landed-cost tool needs the fee.
2. **What exactly does DFA Article 26 say?** I only have commentary. Settle: read the proposal PDF (COM(2026) 1100) on EUR-Lex with a tool that renders it. Free.
3. **Who already sells page-level compliance checks, and do any expose an API an agent could call?** Not researched here (my lane covered rules). Settle: one search pass over compliance-scanning vendors; free. This is the key demand-side question.
4. **Does anyone pay per call for these checks?** Unknown. Cheapest test: ship the seller-traceability bundle (existing tools), list it in the catalogue, and watch calls for four weeks; zero build cost beyond a listing. For page-audit tools, a one-page demo is not a test of demand; a paid call is.
5. **Does any Swedish authority plan action on AI shopping?** My searches found nothing. Settle: read konsumentverket.se's news and the Marknadsdomstolen case list once.
6. **Do penalties quoted from background knowledge hold?** Omnibus (4% of turnover in cross-border cases) and DSA (6%) fine caps were not re-verified. Settle: check EUR-Lex text of Directive 2019/2161 Art. 3 and DSA Art. 52 before any marketing claim. Claims register rules apply (docs/company/claims.yaml): do not state penalties publicly until verified.
7. **Does the AI Act 50(1) apply to a shopper's agent talking to a shop's agent?** The source said it depends on whether the agent interacts directly with natural persons. Unsettled. Needs a lawyer or the Commission guidelines (reported published 20 July 2026, not opened here).
8. **Data Act and GDPR for agent data:** not researched beyond one pass. Low priority.

Public positioning of any of these as "compliance" tools touches DEC-20260812-A (compliance-specific products wait for customer discovery) and the claims register. The seller-traceability and landed-cost tools are data tools and fit the existing flagship; the shop-audit tools are compliance-flavoured and need Petter's decision before they are marketed as such.

*Not legal advice. Check any rule against the official text before building or selling on it.*
