---
doc_type: research
type: market
topic: agentic-commerce-trust
question: Which trust and verification jobs are emerging between shoppers, shopping agents, merchants and payment networks, and which could Strale serve as a per-call tool without becoming a regulated payment or identity provider?
date: 2026-12-21
status: current
sources:
  - https://investor.mastercard.com/investor-news/investor-news-details/2026/Mastercard-Advances-Agentic-Commerce-With-New-Trust-and-Intelligence-Services/default.aspx
  - https://github.com/visa/trusted-agent-protocol
  - https://developer.visa.com/capabilities/trusted-agent-protocol/overview
  - https://developers.cloudflare.com/bots/concepts/bot/verified-bots/web-bot-auth/
  - https://blog.cloudflare.com/secure-agentic-commerce/
  - https://corporate.visa.com/en/sites/visa-perspectives/press-releases/akamai-visa-collaborate-to-build-trust-in-agentic-commerce.html
  - https://ap2-protocol.org/
  - https://github.com/google-agentic-commerce/AP2
  - https://raw.githubusercontent.com/agent-intent/verifiable-intent/main/README.md
  - https://developer.mastercard.com/mastercard-agent-pay/documentation/verifiable-intent/
  - https://skyfire.xyz/know-your-agent-kya/
  - https://www.chargeflow.io/blog/agentic-commerce-chargebacks-the-evidence-playbook-merchants-need
  - https://www.chargeflow.io/blog/ai-agent-chargeback-liability
  - https://www.coindesk.com/business/2026/11/30/ai-shopping-agents-reached-half-of-black-friday-merchants-but-handled-under-1-of-orders
  - https://www.coindesk.com/business/2026/12/11/ai-agents-went-mainstream-in-2026-but-their-use-of-crypto-was-mostly-limited-to-micropayments-that-might-not-change-in-2027
  - https://developers.google.com/merchant/ucp/faq
  - https://support.google.com/merchants/answer/16837055
  - https://stripe.com/us/newsroom/news/agentic-commerce-suite
  - https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens
  - https://docs.stripe.com/payments/machine/x402
  - https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications
  - https://www.theasianbanker.com/press-releases/ant-international-mastercard-and-visa-initiate-collaboration-on-know-your-agent-interoperability-to-scale-agentic-commerce
  - https://thenextweb.com/news/visa-mastercard-ant-international-know-your-agent-ai-agents
  - https://techcrunch.com/2026/03/24/openais-plans-to-make-chatgpt-more-like-amazon-arent-going-so-well
  - https://www.modernretail.co/technology/what-went-wrong-with-chatgpts-instant-checkout/
  - https://fortune.com/2026/05/20/catena-labs-series-a-sean-neville-ai-native-bank/
  - https://www.crowdfundinsider.com/2025/05/239660-fintech-startup-nekuda-secures-funding-led-by-madrona-ventures-to-enable-agentic-payments/
  - https://eba.europa.eu/sites/default/files/2025-07/bde8c438-bb3f-4343-a158-f42b7afc9650/EBA%20Op%202025%2008%20%28No-Action%20letter%20on%20PSD2-MICA%20interplay%29.pdf
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
  - apps/api/src/routes/audit.ts
---

# Agentic commerce: trust, identity, mandates, fraud and the rules around them

Lane L5 of the agentic commerce research program (`docs/programs/agentic-commerce/PROGRAM.md`). Research only: no sign-ups, no contact with anyone, no spend. This is not legal advice; anything marked "regulatory" below is a reading of public material for a founder to take to a lawyer, not a conclusion.

## 1. The answer

1. **The trust jobs are real but mostly handled by the big players for free.** Agent identity is being built by Visa, Mastercard, Cloudflare, Akamai and Skyfire, and merchants will mostly get it from their web-security provider, not by buying a tool. Cloudflare and Akamai are named Visa partners (sources in §2.1).
2. **Almost nothing is live at scale.** Mastercard's agent "probability score" is "rolling out for testing" in the US (30 Sep 2026). Cloudflare's own post calls the Visa and Mastercard agent directories future work. A dispute vendor, citing Arkose Labs, puts verified signatures at about 2.3% of legitimate AI-agent sessions. AI agents placed orders at 55% of sampled retailers on Black Friday but were "well under 1%" of purchases (CoinDesk, 30 Nov 2026).
3. **Nobody has fixed who pays when an agent buys.** Secondary sources say no formal liability shift exists for agent purchases and that Visa has written cardholder responsibility for an "agent provider" into its rules. I could not read Visa's own text, so that rule is unverified.
4. **The best fit for Strale is not "agent identity". It is "who is behind this?"**. Operator traceability is the stated focus of the Visa, Mastercard and Ant International "know your agent" work (Sept 2026). A per-call check on the *business* behind an agent, a merchant or a wallet is what Strale's registry data, sanctions and domain tools already do. It needs assembly, not new data.
5. **Top three to test, in order:** (a) an *agent operator check* (company registry, sanctions, domain age, LEI behind an agent's domain); (b) a *merchant trust bundle for agent platforms* (a retuned vendor-onboard); (c) an *x402 counterparty wallet check* (wallet tools already exist). All three are lookups on public or licensed data and sit outside payments and identity regulation as I read it.
6. **Build later, if at all:** an agent-signature verifier (cheap to build, but free alternatives exist and demand is thin) and a mandate verifier (the standards are still drafts and key distribution is unsettled).
7. **Stay out of:** moving or holding money for others, acting as an x402 payment facilitator, issuing agent identity or signed attestations, filing chargebacks for merchants.
8. **The "KYB is a direct fit" hunch is only half supported.** I found no published KYB step at the agent-network layer for Stripe, OpenAI or Google (§2.3). Merchant vetting seems to sit with the payment provider. The demand has to be proven, not assumed.

## 2. Findings

Labels used below: **[fetched]** I read the page itself (through a page reader that summarises). **[search]** only seen in a search result summary. **[vendor]** the claim comes from a company describing its own product. **[secondary]** blog, trade press or aggregator. Where facts disagree I say so.

### 2.1 Agent identity: who verifies what, and can a stranger check it?

**Visa Trusted Agent Protocol (TAP).**
- Visa's open-source repo describes an agent sending a signature with timestamps, a session ID, a key ID and an algorithm ID, bound to the merchant's domain and the operation (browse or pay). Merchants verify to RFC 9421 (HTTP Message Signatures). It lists an "Agent Registry" as a "public key registry service", but only as a sample component that runs locally. It does not say who runs a real one or how merchants fetch keys. [fetched] https://github.com/visa/trusted-agent-protocol
- Visa's developer page says the merchant rebuilds the signature base from the request and checks it with the agent's public key. It does not say where merchants get Visa-approved keys, and does not state pilot or live status. Its sidebar links "Merchant endpoint registration", "Merchant specifications" and "Product terms", which I could not read. [fetched] https://developer.visa.com/capabilities/trusted-agent-protocol/overview
- Visa and Cloudflare built it together on Cloudflare's Web Bot Auth; Akamai added bot protection to it (Dec 2025). [search only; the cited Visa press-release link returned 404 on review] https://corporate.visa.com/en/sites/visa-perspectives/press-releases/akamai-visa-collaborate-to-build-trust-in-agentic-commerce.html
- A trade-press summary said one guide describes a Visa-run key directory and another describes keys hosted on the agent's own domain; the sources do not agree. Treat "Visa runs a public directory" as unconfirmed. [search, secondary]

**Cloudflare Web Bot Auth.**
- An agent operator hosts a public key set (Ed25519 only) at `/.well-known/http-message-signatures-directory` on a domain it owns, and each request carries a `Signature-Agent` header pointing to it. The page says the directory must be served over HTTPS "without login, challenges, or WAF blocks". [fetched] https://developers.cloudflare.com/bots/concepts/bot/verified-bots/web-bot-auth/
- Registration goes through Cloudflare's BotBase form; the bot name must be distinct and must not imitate another bot. The page describes Cloudflare as the verifier, not other parties. It relies on IETF drafts that "are not final standards". [fetched, same URL]
- So a third party **can** check a signature from public data when the keys sit on the agent's own domain: fetch the key set, rebuild the signed request parts, check the signature. Cloudflare publishes a free test endpoint (`crawltest.com`) and a CLI (`http-signature-directory`) for exactly this. [fetched, same URL]

**Visa and Mastercard directories.** Cloudflare's October 2025 post says Visa and Mastercard "will each host their own directory of registered agents", and that the directories, managed rule sets and SDK support are described as future work ("over the coming months"). The post was last modified 15 Jul 2026, and I found no later primary source saying they are live. Whether a stranger may read those directories is **unknown**. [fetched] https://blog.cloudflare.com/secure-agentic-commerce/

**Mastercard Agent Pay and "Know Your Agent".**
- 30 Sep 2026 Mastercard release: a **probability score** for how likely an agent started a transaction ("rolling out for testing in the U.S."); **shared intelligence signals** for banks and merchants (no rollout status); Skyfire described as a partnership "in progress"; Cloudflare collaboration "exploratory"; no public agent registry mentioned; disputes not mentioned. [fetched] https://investor.mastercard.com/investor-news/investor-news-details/2026/Mastercard-Advances-Agentic-Commerce-With-New-Trust-and-Intelligence-Services/default.aspx
- Mastercard says only registered agents can transact and that Agentic Tokens bind a card credential to an agent and a consent policy. [search, secondary and vendor] Details differ between aggregator sites; I did not find Mastercard's own registration page.
- 9-10 Sep 2026: Ant International, Mastercard and Visa announced work on a Know-Your-Agent interoperability framework; each network keeps its own checks; focus on operator traceability, shared certification requirements and continuous monitoring. The sources disagree by a day on the date (time zones). Early stage, no timeline. [search] https://www.theasianbanker.com/press-releases/ant-international-mastercard-and-visa-initiate-collaboration-on-know-your-agent-interoperability-to-scale-agentic-commerce and https://thenextweb.com/news/visa-mastercard-ant-international-know-your-agent-ai-agents

**Skyfire (KYA and KYAPay).** Skyfire's page says KYA verifies an agent's identity and its link to a responsible principal (developer, business or user), is portable, and does not by itself authorise a purchase. Any receiving service may verify it, but "portability doesn't mean every merchant supports it". Token format, key publishing and price are not on the page. [fetched, vendor] https://skyfire.xyz/know-your-agent-kya/

**Others.** Nekuda raised $5M (May 2025, led by Madrona, with Amex Ventures and Visa Ventures; focus: payment credentials and authorisation guardrails). [search] https://www.crowdfundinsider.com/2025/05/239660-fintech-startup-nekuda-secures-funding-led-by-madrona-ventures-to-enable-agentic-payments/ Catena Labs reportedly raised a $30M Series A (20 May 2026) and is applying for a New York trust bank charter. [search, Fortune] https://fortune.com/2026/05/20/catena-labs-series-a-sean-neville-ai-native-bank/ Crossmint is described as acting as merchant of record and handling returns and chargebacks for its agent checkout. [search, vendor] I found nothing usable on Payman beyond a one-line description. A funding-map note counts 112 startups in the space (Dealroom); I did not verify it. [search, secondary]

**What this means.** Agent identity has three layers: (1) *can this signature be checked cryptographically* (open, free tools exist); (2) *is this agent registered with a network* (network-run, access unknown); (3) *who is the business behind it and is it clean* (an open gap in public sources and the layer where Strale's data matters).

### 2.2 Mandates: who issues, who verifies

- **AP2 (Google).** Mandates are signed digital credentials, chained to form an audit trail. The site names a Checkout Mandate (shared with the merchant) and a Payment Mandate (shared with the credential provider, networks and the merchant's payment processor), each with an "open" stage (user's limits) and a "closed" stage (a finalised purchase). It does not say who performs verification. The version is not stated; a link mentions "v0.2". [fetched] https://ap2-protocol.org/ Earlier descriptions used the names Intent, Cart and Payment mandate; sources differ on names across versions. [search, secondary]
- **Mastercard Verifiable Intent.** Open specification, **Draft (v0.1)**, maintained by Mastercard. Layer 1 is issued by the credential provider to the user, Layer 2 by the user, Layers 3a and 3b are signed by the agent. The README does not explain how a verifier gets the issuer's keys and lists key management as out of scope; it says "any party can cryptographically verify" but selective disclosure means each party sees only its slice. [fetched] https://raw.githubusercontent.com/agent-intent/verifiable-intent/main/README.md Mastercard's developer page for it returned an error when I tried to read it.
- **Can a neutral tool verify mandates?** Technically, checking a signature chain and that a cart stays within the stated limit is simple. In practice it needs the issuer's keys and the full credential, and the standards say neither is settled. Verdict: premature. Revisit when a spec ships a key-discovery method.
- **AP2 does not settle disputes.** An academic paper found via search says AP2 covers authorisation and provenance and does not define escrow, reimbursement or dispute resolution. [search, secondary] https://arxiv.org/pdf/2604.03976

### 2.3 Merchant onboarding to agent networks: what is actually checked

This is the section where my hunch ("Strale's KYB fits directly") needs the most care.

- **Stripe Agentic Commerce Suite.** Sellers connect a catalogue and choose which agents to sell through; the seller stays merchant of record "retaining control over customer relationships, refunds, and disputes". Access is a waitlist. I found **no KYB step described** at this layer. [search] https://stripe.com/us/newsroom/news/agentic-commerce-suite Stripe's Shared Payment Tokens are scoped to a seller, amount and time and are in private preview. [search] https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens
- **OpenAI / Agentic Commerce Protocol.** In March 2026 OpenAI pulled back from Instant Checkout and sent purchases to merchants' own sites and apps; the protocol itself was kept and expanded for product feeds (TechCrunch, Modern Retail, Forrester, CMSWire via search). Earlier merchant requirements (Shopify path: US store, Shopify Payments; others: an approved application with business details) come from secondary sources only. I did not read OpenAI's own merchant pages. [search, secondary] https://techcrunch.com/2026/03/24/openais-plans-to-make-chatgpt-more-like-amazon-arent-going-so-well
- **Google Universal Commerce Protocol (UCP).** Merchant Center return policy, feeds and business contact information must be kept complete and current (the FAQ says nothing more specific; "early access" applies only to its MCP transport) (the seller is merchant of record and the return policy shows at checkout); product restriction data so agents can compute landed cost and show legal warnings. The FAQ says nothing on how merchants are verified, on chargebacks or liability, or on merchant countries. [search and fetched] https://developers.google.com/merchant/ucp/faq and https://support.google.com/merchants/answer/16837055
- **Visa and Mastercard.** Merchant enrolment steps for TAP are not on the pages I could read. Mastercard's release gives no merchant enrolment detail.

**What this shows.** The platforms ask for *data completeness* (policies, contact, feeds) and leave *business verification* to the payment provider or the merchant's existing account. So the "merchant KYB for agent-network onboarding" job exists mostly **inside Stripe, Google and the acquirers**, who do not need Strale. Strale's chance is on the other side of the market: platforms and agents that **choose among many merchants** and need a quick, cheap, consistent "is this shop a real company" answer. That is a different buyer, not yet shown to exist.

### 2.4 Fraud, chargebacks and who pays

- **Liability.** A Worldpay July 2026 analysis, cited by Chargeflow, says no formal liability shift exists for agent purchases; merchants "often absorb the loss unless their evidence is strong". The seller stays merchant of record under ACP, UCP and Stripe's suite (see §2.3). [search, secondary and vendor] https://www.chargeflow.io/blog/ai-agent-chargeback-liability
- **Visa Core Rules, 24 Oct 2026 edition (section 4.1.23 in Chargeflow's evidence article; numbered 4.1.24.10 in other secondary sources).** As described: the cardholder is responsible for the actions of an "agent provider" as if they had started the transaction; the provider must get the cardholder's acknowledgement first; order confirmation is kept 120 days; the section sets no dispute procedure of its own. **I could not read Visa's rulebook. Numbering conflicts between sources. Treat as unverified.** [fetched, vendor] https://www.chargeflow.io/blog/agentic-commerce-chargebacks-the-evidence-playbook-merchants-need
- **Mastercard.** One source says its public rules say nothing agent-specific; another says existing chargeback rights apply unchanged. [search, secondary]
- **Reason codes.** Agent disputes reportedly use existing codes (Visa 10.4, 13.1, 13.3; Mastercard 4837, 4853); Compelling Evidence 3.0 applies only to Visa 10.4. Agent orders count toward Visa's VAMP and Mastercard's monitoring ratios. [fetched, vendor] same Chargeflow article.
- **Friendly fraud.** No source I found treats it directly. The logic from the sources: a cardholder may say "I never authorised that agent purchase", and the merchant's best answer is the agent's verified signature plus the customer's mandate (open question: nobody has shown a case won this way).
- **Evidence a merchant needs (Chargeflow's list, its own recommendation, not a network schema):** agent identity (signature check or platform token); customer mandate (item or category, price cap, expiry); cart approved vs cart ordered; customer recognition (prior undisputed orders); notification and cancel-window logs; payment authentication (3-D Secure, AVS/CVV); fulfilment (tracking, address match, signed receipt); the customer's instruction text for "wrong item" claims. [fetched, vendor] Chargeflow sells dispute automation and is a founding member of an agent-evidence consortium it promotes: weigh accordingly.
- **Could Strale's audit trail be dispute evidence?** Strale's `/v1/audit/:transactionId` returns a hash-chained, token-gated record of one Strale call (timestamps, data sources, integrity hash; `apps/api/src/routes/audit.ts`). That proves "this check ran at this time with this result". It does not prove the customer's consent or the agent's identity. It could support an **agent platform's diligence** story ("we screened this merchant before buying") and a **merchant's** "we screened this customer's company" story for business buyers. It is weak as proof of cardholder authorisation, which is what most consumer disputes turn on.
- **Existing sellers of the job.** Chargeflow and Chargebacks911 (including a reported insurance offer for agent purchases) already sell dispute automation and cover for agent orders [search, vendor]. That is a crowded corner.

### 2.5 x402 and stablecoins in retail

- **Real, but tiny and mostly machine to machine.** Allium counted 68.3 million agent payments on-chain in Q3 2026 worth $3.7M, about 5 cents each. DefiLlama showed about $238,000 of x402 volume on Black Friday, inside the prior week's $123,000 to $247,000 daily range, "showing no holiday spike". TRM Labs estimated agents were 0.6% to 7.5% of screened x402 commerce (September analysis, per CoinDesk 11 Dec 2026); Coinbase's head of AI product (Lincoln Murr, CoinDesk 11 Dec 2026) estimated in August that 25% to 30% of x402 transactions were gamed. [fetched] https://www.coindesk.com/business/2026/11/30/ai-shopping-agents-reached-half-of-black-friday-merchants-but-handled-under-1-of-orders (the 25-30% figure is from the CoinDesk 11 Dec piece summarised in search results; [search] https://www.coindesk.com/business/2026/12/11/ai-agents-went-mainstream-in-2026-but-their-use-of-crypto-was-mostly-limited-to-micropayments-that-might-not-change-in-2027)
- **Stripe** supports x402 with USDC on Base; the x402 payment is recorded as a Stripe PaymentIntent in "transaction_verification" mode; mainnet settlement uses Coinbase's facilitator. [search] https://docs.stripe.com/payments/machine/x402 The **x402 Foundation** was announced by the Linux Foundation (operational launch dated 14 Jul 2026 in the press release; another outlet says April 2026), with Stripe, Coinbase, Circle, Cloudflare and Google among members. [search] https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications A rival, Stripe-backed Tempo's Machine Payments Protocol, also exists.
- **Shopify.** Shopify co-developed UCP with Google (Jan 2026). I found **nothing** linking Shopify to x402 or stablecoin checkout. [search]
- **Consumer side.** 8% of consumers had let an agent buy and 73% were not ready to share card details with an agent (Salesforce survey via CoinDesk). [fetched]
- **Risk for a retailer taking stablecoins:** counterparty and sanctions exposure on the paying wallet, price and chain risk, no chargeback route. A wallet check is the part Strale could supply.

### 2.6 Regulatory edges (a reading, not advice)

Where Strale would cross a line, as far as I can tell from the public material below and general knowledge. The lawyer review that DEC-20261023-A left open is the right place to confirm.

| If Strale did this | Probably becomes | Why |
|---|---|---|
| Held, moved or forwarded customers' money to merchants; initiated payments for a user; ran a payment account for agents | A payment institution under the EU payment services rules (PSD2, and PSD3/PSR once adopted) | Moving or initiating payments for others is the core regulated activity. I did not research the exact tests this session. |
| Sold stored value that agents spend anywhere, not only on Strale's own tools | An e-money issuer | Today Strale's wallet pays for Strale's own tools; keep it closed-loop. (Existing arrangement, not reviewed here.) |
| Held keys, custodied or transferred stablecoins, or ran an x402 facilitator that verifies and settles payments for others | Possibly a crypto-asset service provider (MiCA) and/or a payment service | The EBA's 2025 opinion says e-money tokens fall under both MiCA and PSD2 and that it is unclear when a crypto service is also a payment service. [search] https://eba.europa.eu/sites/default/files/2025-07/bde8c438-bb3f-4343-a158-f42b7afc9650/EBA%20Op%202025%2008%20%28No-Action%20letter%20on%20PSD2-MICA%20interplay%29.pdf Receiving USDC for Strale's own tools is a different thing (payee, not intermediary), but that is my reading. |
| Issued agent identity credentials, a registry of "verified agents", or signed "identity verified" attestations | An identity or trust-service provider (eIDAS territory) and a direct competitor of Visa, Mastercard and Skyfire | I found no source on eIDAS in this session; treat as an open legal question. Returning a yes/no on a signature the *caller* supplied is a lookup, not issuing a credential, as I read it. |
| Stored consumers' mandates or ran consent flows | Holder of consent and personal data; strong customer authentication questions | Out of lane; the mandate standards put this with the credential provider. |

No EU analysis I found says whether a tool that merely *reads* public data about agents or merchants is regulated. It is the same kind of activity Strale does today.

### 2.7 Adoption, in one paragraph

Plenty of announcements, little volume. OpenAI, the leader, scaled back in-chat checkout in March 2026 after weak uptake (Modern Retail, TechCrunch, Forrester via search). Black Friday 2026 showed wide but shallow agent use: Accertify's CEO called adoption "extremely broad but shallow in its first months" [fetched]. Visa's TAP, Mastercard's Verifiable Intent (draft v0.1) and Google's AP2/UCP (early access, select US merchants) are all in early stages. Planning for revenue in 2027 on identity and mandate checks alone would be a bet on standards that have not settled.

## 3. Opportunities for Strale

Prices in euros per call. "Lane" is DEC-20261023-A: **P** preferred (official API, statutory register or licensed data), **A** allowed with checks, **N** never. Catalogue overlap was checked against the live `/v1/capabilities` (297 listed) and `/v1/solutions` (94 listed) on 2026-12-21. Regulatory risk: low, medium, high (my reading).

| Tool or monitor | Who calls it | The job | Data source and lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap | Reg. risk |
|---|---|---|---|---|---|---|---|---|---|
| **Agent operator check** (`agent-operator-check`): give an agent's home domain or operator name and country; get company match, status, LEI, sanctions, domain age and a clear/review flag | Merchants and marketplaces deciding whether to admit an agent; agent platforms listing third-party agents; agent builders proving who they are | Answers "who is behind this agent and are they clean". | Company registries and GLEIF (P); sanctions lists (P); WHOIS/RDAP and DNS for domain age (A). Customer supplies the domain; no logins | S (assembly of existing parts) | €0.25 to €1.50 (kyb-essentials is €1.50; a lighter tier is the test) | Operator traceability is the named focus of the Sept 2026 Visa/Mastercard/Ant framework (press coverage); no evidence yet that anyone pays for it | Skyfire KYA (identity of agent plus principal); networks' own registration | Direct: `kyb-essentials-*`, `vendor-risk-assess`, `domain-age-check`, `lei-lookup`, `sanctions-check`, `whois-lookup`, `domain-reputation` | Low to medium: wording must say "registry data", never "identity verified"; sole traders mean personal data |
| **Merchant trust bundle for agent platforms** (retune of `vendor-onboard`): company, VAT, domain and SSL age, security headers, return policy, privacy policy, contact present | Agent platforms and aggregators choosing which shops to list or buy from; commerce-agent builders | "Is this a real, reachable, policy-compliant seller". | Registries, VIES (P); customer-directed single page fetch for policies, honest user agent, stops at blocks (A) | S | €0.50 to €1.50 per merchant | Google requires return policy and support contact in Merchant Center (agents need landed cost and legal warnings). No source shows platforms buying merchant vetting; Crossmint takes the merchant-of-record role itself | Payment providers and acquirers (inside onboarding); general KYB vendors | Direct: `vendor-onboard` (€1.50), `vendor-risk-assess` (€1.80), `website-health`, `website-security-audit`, `return-policy-extract` (€0.20), `privacy-policy-analyze`, 36 `kyb-*` solutions | Low |
| **Merchant trust monitor**: weekly re-run of the bundle, alert on change (domain expiry, certificate, policy text, sanctions hit) | Same as above, for sellers already listed | Keeps a listing honest after onboarding | Same as above (P and A) | S to M (monitor framework, DEC-20261220-B) | €0.05 to €0.25 per run | None specific; follows DEC-20261220-B logic | Generic uptime and brand-monitoring tools | Partial: monitors framework planned | Low |
| **x402 counterparty wallet check** (`wallet-risk-check`): age, balance, recent transfers, sanctions match on the address | Sellers accepting x402 (including Strale itself); agent builders about to pay an unknown address | "Is this wallet new, thin, or listed". Useful because a Coinbase executive estimated 25 to 30% of x402 traffic was gamed | Public chain data via RPC (A); official sanctions lists that include crypto addresses (P: I believe OFAC does, **not verified this session**) | S | €0.02 to €0.10 | Weak: x402 retail volume is tiny (about $238k a day on Black Friday); agent share 0.6 to 7.5% of screened x402 commerce by TRM's estimate | Blockchain-analytics vendors (names not researched here) | Direct: `wallet-age-check`, `wallet-balance-lookup`, `wallet-transactions-lookup`, `aml-risk-score`, `sanctions-check` (whether it screens addresses: **unknown, check the code**) | Low to medium: screening only; risk grows if it blocks or moves funds |
| **Agent signature verifier** (`agent-signature-verify`): caller sends the signature headers and request parts; returns key found, time window, tag (browse or pay), signature valid | Small shops with no Cloudflare or Akamai; agent builders testing their signing; platforms without edge security | Check an agent request without running verification code | Agent's public key directory fetched from the agent's own domain (A: customer-directed single fetch, honest user agent, stops at blocks; Cloudflare says directories must be open to fetch) | S to M (replay protection needs a short-lived store) | €0.01 to €0.03 | Weak: Chargeflow says verified signatures are still uncommon; edge providers do it for merchants | Cloudflare (free test endpoint and CLI), Akamai, open-source samples from Visa | None | Low: returns yes or no on caller-supplied data, issues nothing |
| **Mandate checker** (AP2 / Verifiable Intent): structure, signature chain, cart within limit | Merchants, processors, dispute handlers | Check an agent was inside its authority | Lane: unassigned (depends on where issuer keys come from); credential supplied by caller; issuer keys source **unknown** | M to L | €0.05 to €0.20 | None yet; specs are drafts (VI v0.1) and key discovery is unspecified | None found | None | Low to medium: carries personal and payment data |
| **Agent-purchase evidence snapshot**: timestamped record of the merchant and policy checks done before a purchase, hash-chained with the existing audit record | Agent platforms and merchants preparing for disputes | Show diligence if an order is disputed | Output of the tools above | S on top of the audit trail | €0.10 to €0.50 | Chargeflow content only (vendor); no case of it winning a dispute | Chargeflow and Chargebacks911 (dispute automation, not diligence snapshots) | Partial: `/v1/audit/:transactionId` | Low if Strale never files or advises on disputes |

**How I rank them:** (1) agent operator check, (2) merchant trust bundle plus monitor, (3) wallet risk check. All reuse tools that exist. The first two ride the same story the card networks are telling. The wallet check is cheap and helps Strale's own x402 side, but the market is small. The verifier and the mandate checker wait for evidence. The snapshot should only exist as a feature of the above.

This lane overlaps with L3 (merchant), L4 (buyer agent) and L6 (market) on the merchant bundle; the synthesis should merge those rows.

## 4. Rejected ideas

| Idea | Why rejected |
|---|---|
| Run an x402 facilitator, relay payments between agents and merchants, or hold funds in escrow | Moves money for others: payment institution and possibly crypto-service territory (§2.6). Not a data lane problem; a regulatory one. |
| Issue "verified agent" credentials, run an agent registry, or sign identity attestations | Identity or trust-service provider risk; competes head-on with Visa, Mastercard, Cloudflare, Skyfire, who have the network position. |
| Store customers' mandates or run consent flows | Holds consent and personal data; belongs to the credential provider; out of lane. |
| File or represent chargebacks for merchants, or guarantee agent purchases | Needs acquirer access and carries liability; Chargeflow and Chargebacks911 are already there. |
| Consumer identity lookups ("is this cardholder who they claim"), or fraud scoring of shoppers | Harvesting personal data for resale: **never lane** (DEC-20261023-A). |
| Any outreach or scoring built from Strale's own transaction evidence | Barred by DEC-20260815-A. |
| Fetching agent or network key directories by getting past blocks or logins | **Never lane**: getting around blocks. If a directory is closed to strangers, the tool says so. |
| Reselling a blockchain-analytics vendor's labelled wallet data | **Never lane** unless the vendor's terms allow resale; none checked. |
| Copying an aggregator's merchant ratings or reviews as "trust scores" | Commercial aggregators are never lane, even per call. |

## 5. Open questions and how to settle them cheaply

1. **Are the Visa and Mastercard agent directories public, and can a third party read them?** Read Visa's "Merchant endpoint registration", "Merchant specifications" and "Product terms" pages and Mastercard's Agent Pay developer docs (read-only; one of Mastercard's pages errored on my fetch). Decides whether the signature verifier can say "registered with Visa".
2. **What does Visa's rulebook actually say about agent providers?** Chargeflow and others disagree on the section number. Read the October 2026 Visa Core Rules (the public PDF I found was a 2024 edition). Decides how much the evidence-snapshot idea is worth.
3. **Does `sanctions-check` cover crypto addresses, and do the official lists contain them?** Read the executor code and the list manifest in the repo; one hour. Decides the wallet check's price and claims.
4. **Does anyone pay for operator or merchant vetting at the agent layer?** Cheapest test: ship the operator check and merchant bundle as thin solutions behind existing x402 and wallet rails, then watch **anonymous, aggregate** call counts only (DEC-20260815-A: no outreach from transaction evidence). Also check whether `vendor-onboard` and `kyb-*` calls already show agent-platform-like traffic in aggregate.
5. **Is a signature or mandate verifier worth any build?** Settle by watching three signals for a quarter: Visa or Mastercard publish a public directory URL; Verifiable Intent or AP2 specify key discovery; a major CDN stops offering verification free.
6. **eIDAS and payment-perimeter reading.** One short lawyer session, combined with the technology-lawyer review DEC-20261023-A already notes as open. Questions: does returning "signature valid" for a caller-supplied request count as a trust service; is receiving USDC as payee for own tools clear of MiCA and PSD2.
7. **Facts I could not check:** Payman, Crossmint and Nekuda product details beyond the funding notes above; the Sapiom funding figure (a secondary site, not cited); Shopify and stablecoins; Visa's TAP regional availability; OpenAI's own merchant requirements (secondary only).

## Gates, platform disputes and provenance (master addendum, applied 2026-12-21)

**Platform-versus-agent disputes.** Amazon sued Perplexity over its Comet shopping agent; a district judge granted a preliminary injunction in March 2026 and an appeals court is reported to have since overturned it, with the underlying case continuing. [search, secondary, dates and reasoning not verified] https://www.geekwire.com/2026/03/10/judge-blocks-perplexitys-ai-bot-from-shopping-on-amazon-in-early-test-of-agentic-commerce/ and https://www.engadget.com/2230471/. None of the opportunities depends on logging in to, or fetching from, a large marketplace. They read statutory registers, official APIs, public blockchain data and the single public pages of a merchant the customer names. Any idea that needed marketplace pages or accounts (reading Amazon or similar listings, ratings or order pages for an agent) would be Never-lane and belongs in Rejected; none is in the table. Sites checked against `apps/api/src/lib/tos-blocklist.ts`: not assessed per site, since the tools take a merchant domain from the customer; the fetch path must refuse listed platforms and stop at blocks. Candidate for the blocklist if its terms and enforcement are confirmed: Amazon (not researched here, so only a flag).

**Customer-data boundary (DEC-20260815-A).** No idea uses Strale transaction evidence for outreach; the only demand telemetry proposed is anonymous aggregate counts.

**Gates by idea.**

| Idea | Compliance-specific, behind customer-discovery gate (DEC-20260812-A, DEC-20261023-B) | Strale-built data service needing the DEC-20260428-B bar |
|---|---|---|
| Agent operator check | Yes (sanctions, registry screening) | No if it only composes existing checks |
| Merchant trust bundle and monitor | Partly (sanctions and company status parts) | No if it only composes existing checks |
| x402 wallet check | Yes if it screens against sanctions lists | Yes if Strale builds its own address-risk dataset; no if it only reads public chain data |
| Signature verifier | No | No |
| Mandate checker | No | Yes if Strale hosts key or credential data |
| Evidence snapshot | Yes (dispute and compliance evidence) | No |

**Provenance.** The Börskollen episode summary was AI-written and is treated as a lead only; no finding above relies on it alone.

## Pricing note (master clarification, applied 2026-12-21)

The €0.02 to €1.00 band was not a filter, and no idea was shrunk to fit it. Prices above €1.00 are **above current band (founder decision)**: the top of the operator check range (up to €1.50) and the merchant trust bundle (up to €1.50). Internal comparables from the live catalogue (2026-12-21): `vendor-onboard` €1.50, `vendor-risk-assess` €1.80, `kyb-essentials-*` €1.50, `kyb-complete-*` €2.50. Suggested: operator check €1.50 and bundle €1.50 to €2.50 when it adds the sanctions and company parts, because it replaces several €0.02 to €0.20 calls and sits at the existing KYB price points. A monthly monitor bundle could be priced per run (€0.25) or as a capped monthly spend. External market comparables for agent-vetting prices were not found in this research: **unknown**, and a cheap test is open question 4.

## Reviewer notes applied (2026-12-21)

- Lane guards added after independent review: any single page fetch (merchant bundle, monitor, signature-directory fetch) honours robots.txt, uses an honest user agent and stops at blocks; the operator check returns registry data as published and builds no profile of a sole trader; the wallet check is screening only, with no resale or profiling of individuals' wallets.
- TRM and Coinbase figures cite CoinDesk 11 Dec 2026; the 30 Nov article carries the 55%, under-1%, Allium, DefiLlama, Salesforce and Accertify numbers. DefiLlama's "$123,000 to $247,000" range was not confirmed in the fetched summary.
- Stripe x402 docs also list Tempo and Solana USDC, US-only stablecoin access (excluding New York) and a preview API version; not reflected above.
