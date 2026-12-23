Intent: move weather-lookup, a paid tool, off Open-Meteo's non-commercial free API to a source whose terms allow commercial use.

**What changed.** The forecast comes from MET Norway's Locationforecast 2.0 (`apps/api/src/capabilities/lib/met-norway.ts`). Place names are resolved by Geoapify, an existing vendor; coordinates make no geocoder call and take their time zone from the `geo-tz` package shipped in the image. Strale now computes the local days, feels-like temperature and condition texts. Both Open-Meteo hosts are in `PROHIBITED_UPSTREAM_HOSTS`.

**Gate before merge.** MET's terms are "a legally binding agreement" that "must be read, understood and accepted by a human in authority" "before using our service". Petter reads and accepts https://docs.api.met.no/doc/TermsOfService first, because merging starts production calls.

**Not verified.** No live call to MET (this session may not identify the project from here, and MET forbids unidentified calls) or to Geoapify. Fixtures are MET's documented example and bodies built in its shape. The onboarding steps that need the database (validate-capability, readiness, smoke test) were not run.

**After deploy.** Check `/health` for the commit, then:
1. Call weather-lookup once with coordinates and once by place name; compare with yr.no's forecast for the same place.
2. Read the `met-norway` health probe's status and narrow its accepted statuses to the one observed.
3. Read the capability row: description, data source and six limitations no longer name Open-Meteo.
4. Watch place-not-found refusals for a week. The 0.9 confidence threshold comes from Geoapify's documentation, not from traffic.
5. Record a new replay fixture with `scripts/record-upstream.ts` and raise `MIN_RECORDED` and the count in `upstream-failure-replay.test.ts` back to 30.

**Follow-up outside this change.** address-geocode and address-validate do not set Geoapify's `bias`, so by its default a vague address leans towards our server's country. Privacy page wording for the new vendors is listed in the pull request.

Receipt: `archive/receipts/2026-12-23-test-run-weather-met-norway.json`

After CI found that the coordinate refusals could not be checked for wording, they were written out in full: `archive/receipts/2026-12-23-test-run-weather-coordinate-refusals.json`
