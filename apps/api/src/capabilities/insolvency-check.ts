import { registerCapability, type CapabilityInput } from "./index.js";
import { classifyNameMatch, nameCandidateRefusal, pickByName } from "../lib/company-name-match.js";
import { literalMatches, refuseLongName, sameName } from "../lib/legal-forms.js";
import { UpstreamUnavailableError, fetchUnavailable } from "../lib/upstream-result.js";

/**
 * A Companies House response that is not an answer. Rate limiting and 5xx are
 * the register being unavailable (retryable); any other status is a rejection
 * of our request, kept in the existing "Companies House error" wording.
 */
function companiesHouseFailure(endpoint: "search" | "insolvency", status: number): Error {
  if (status === 429 || status >= 500) {
    return new UpstreamUnavailableError(`Companies House ${endpoint} API`, `HTTP ${status}; retry shortly.`, {
      code: `HTTP ${status}`,
    });
  }
  return new Error(`Companies House ${endpoint === "search" ? "search " : ""}error: HTTP ${status}`);
}

/** A Companies House request; a thrown fetch (timeout, network) is an upstream outage, not a raw error. */
async function chFetch(upstream: string, url: string, init: RequestInit): Promise<Response> {
  try {
    // Every caller passes its own signal; this default only guards a future caller that forgets.
    return await fetch(url, { signal: AbortSignal.timeout(15_000), ...init });
  } catch (err) {
    throw fetchUnavailable(upstream, err);
  }
}

registerCapability("insolvency-check", async (input: CapabilityInput) => {
  const companyName = ((input.company_name as string) ?? (input.name as string) ?? (input.task as string) ?? "").trim();
  const countryCode = ((input.country_code as string) ?? (input.country as string) ?? "").trim().toUpperCase();
  const companyNumber = ((input.company_number as string) ?? "").trim() || undefined;

  if (!companyName && !companyNumber) {
    throw new Error("'company_name' or 'company_number' is required.");
  }
  if (!countryCode || countryCode.length !== 2) {
    throw new Error("'country_code' is required (ISO 2-letter code).");
  }

  // UK — Companies House insolvency endpoint
  if (countryCode === "GB" || countryCode === "UK") {
    const chKey = process.env.COMPANIES_HOUSE_API_KEY;
    if (!chKey) {
      throw new Error("COMPANIES_HOUSE_API_KEY is required for UK insolvency checks.");
    }

    // If no company number, search for the company first
    let number = companyNumber;
    if (!number && companyName) {
      refuseLongName(companyName);
      const searchUrl = `https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(companyName)}&items_per_page=20`;
      const searchRes = await chFetch("Companies House search API", searchUrl, {
        headers: {
          Authorization: `Basic ${Buffer.from(chKey + ":").toString("base64")}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10000),
      });
      // A failed search is no answer. It used to fall through to `found:
      // false` ("Company not found in Companies House"), a billed negative
      // on a 429 or 5xx (2026-11-06 swallowed-failures audit, row 3).
      if (!searchRes.ok) throw companiesHouseFailure("search", searchRes.status);
      const searchData = (await searchRes.json()) as any;
      const items: any[] = searchData.items ?? [];
      // Companies House does not rank by identity: choose by name, or refuse.
      // The registered name as written wins before the looser rule.
      const literal = literalMatches(companyName, items, (i) => i.title);
      const matches = literal.length > 0 ? literal : items.filter((i) => sameName(companyName, i.title ?? ""));
      if (matches.length > 1) {
        const listing = matches.slice(0, 5).map((i) => `${i.title} (${i.company_number})`).join("; ");
        throw nameCandidateRefusal(
          `Ambiguous UK Companies House name "${companyName}": ${matches.length} distinct registered entities have it: ${listing}. Provide the Companies House number (8 digits) to disambiguate.`,
          "company_number",
          matches.map((i) => ({ name: i.title, id: i.company_number, match: "exact" })),
        );
      }
      number = matches[0]?.company_number;
      if (!number && items.length > 0) {
        // A near name is another company until the caller says otherwise: "no insolvency" about it would mislead.
        const near = items.filter((i) => classifyNameMatch(companyName, i.title ?? "").match_confidence !== "low");
        if (near.length > 0) {
          throw nameCandidateRefusal(
            `No confident UK Companies House match for "${companyName}". The closest is ${near[0].title} (${near[0].company_number}). Provide the Companies House number (8 digits) to check it.`,
            "company_number",
            near.map((i) => ({ name: i.title, id: i.company_number, match: "close" })),
          );
        }
        // Nothing near: this refuses, naming what the search did return.
        pickByName(companyName, items, (i) => i.title, (i) => i.company_number, {
          subjectLabel: "UK Companies House",
          disambiguationHint: "Provide the Companies House number (8 digits) to disambiguate.",
        });
      }
    }

    if (!number) {
      // Not-found-via-search envelope: explicit `found: false` discriminator;
      // data fields dropped per discriminated-runtime-shape pattern (PR #75,
      // DEC-20260428-B). `proceedings: []` would falsely claim "we looked
      // and there are none" when the truth is "we couldn't resolve the
      // company to look up."
      return {
        output: {
          query: companyName || companyNumber,
          country_code: "GB",
          supported_country: true,
          found: false,
          message: "Company not found in Companies House.",
          data_source: "companies-house-uk",
        },
        provenance: { source: "companies-house-uk", fetched_at: new Date().toISOString() },
      };
    }

    const url = `https://api.company-information.service.gov.uk/company/${encodeURIComponent(number)}/insolvency`;
    const res = await chFetch("Companies House insolvency API", url, {
      headers: {
        Authorization: `Basic ${Buffer.from(chKey + ":").toString("base64")}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 404) {
      // Companies House answers 404 on /insolvency both for a company with no
      // insolvency history and for a company number that does not exist. Tell
      // them apart with the company profile before saying "no insolvency".
      const profileRes = await chFetch(
        "Companies House company API",
        `https://api.company-information.service.gov.uk/company/${encodeURIComponent(number)}`,
        {
          headers: {
            Authorization: `Basic ${Buffer.from(chKey + ":").toString("base64")}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (profileRes.status === 404) {
        return {
          output: {
            query: companyName || companyNumber,
            company_number: number,
            country_code: "GB",
            supported_country: true,
            found: false,
            message: `Company number '${number}' was not found in Companies House, so no insolvency check was possible.`,
            data_source: "companies-house-uk",
          },
          provenance: { source: "companies-house-uk", fetched_at: new Date().toISOString() },
        };
      }
      if (!profileRes.ok) {
        throw companiesHouseFailure("search", profileRes.status);
      }
      return {
        output: {
          query: companyName || companyNumber,
          company_number: number,
          country_code: "GB",
          supported_country: true,
          has_insolvency_proceedings: false,
          proceedings: [],
          data_source: "companies-house-uk",
        },
        provenance: { source: "companies-house-uk", fetched_at: new Date().toISOString() },
      };
    }

    if (!res.ok) {
      throw companiesHouseFailure("insolvency", res.status);
    }

    const data = (await res.json()) as any;
    const cases = data.cases ?? [];

    return {
      output: {
        query: companyName || companyNumber,
        company_number: number,
        country_code: "GB",
        supported_country: true,
        has_insolvency_proceedings: cases.length > 0,
        // date_ended dropped: Companies House `dates` array structure is not
        // verified empirically in this repo's fixtures; emitting `null`
        // unconditionally claimed "the proceeding has not ended" which is
        // a positive claim we can't substantiate (DEC-20260428-B). Status
        // heuristic dropped: `c.dates?.length > 0 → "active"` wrongly tagged
        // proceedings with closure-date entries as active.
        proceedings: cases.map((c: any) => ({
          type: c.type ?? null,
          date_started: c.dates?.[0]?.date ?? null,
          status: c.status ?? "unknown",
          practitioners: (c.practitioners ?? []).map((p: any) => ({
            name: p.name ?? null,
            role: p.role ?? null,
            appointed_on: p.appointed_on ?? null,
          })),
        })),
        data_source: "companies-house-uk",
      },
      provenance: { source: "companies-house-uk", fetched_at: new Date().toISOString() },
    };
  }

  // Unsupported-country envelope: `supported_country: false` discriminator;
  // data fields dropped per discriminated-runtime-shape pattern (PR #75,
  // DEC-20260428-B). `proceedings: []` would produce false "no proceedings"
  // signals to compliance reviewers screening non-supported jurisdictions.
  return {
    output: {
      query: companyName || companyNumber,
      country_code: countryCode,
      supported_country: false,
      message: `Insolvency checks are not yet available for '${countryCode}'. Currently supported: GB (UK via Companies House).`,
      data_source: null,
    },
    provenance: { source: "strale-insolvency-engine", fetched_at: new Date().toISOString() },
  };
});
