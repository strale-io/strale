Intent: move weather-lookup, a paid tool, off Open-Meteo's non-commercial free API to a source whose terms allow commercial use.

**What changed.** The forecast comes from MET Norway's Locationforecast 2.0 (`apps/api/src/capabilities/lib/met-norway.ts`). Place names are resolved by Geoapify, an existing vendor; coordinates make no geocoder call and take their time zone from the `geo-tz` package shipped in the image. Strale now computes the local days, feels-like temperature and condition texts. Both Open-Meteo hosts are in `PROHIBITED_UPSTREAM_HOSTS`.

**Terms accepted.** MET's terms are "a legally binding agreement" that "must be read, understood and accepted by a human in authority" "before using our service". Petter accepted them on 2026-12-23, about 15:15 Stockholm time ("yes", to "Do you accept MET Norway's terms for the weather tool, and may I make those two fixes and merge the shorter agent instructions?"; relayed by the coordinating session): https://docs.api.met.no/doc/TermsOfService.

**Not verified.** No live call to MET, also after the terms were accepted (MET bans "fake or random strings" as identification, and this session may not name the project in outside requests unless Petter asks for it) or to Geoapify. Fixtures are MET's documented example and bodies built in its shape. The onboarding steps that need the database (validate-capability, readiness, smoke test) were not run.

**After deploy.** Check `/health` for the commit, then:
1. Call weather-lookup once with coordinates and once by place name; compare with yr.no's forecast for the same place. Then call it with each of these and read `matched_place`: New York; New York, New York; Washington; Singapore; Luxembourg; NYC. Expected: the city for New York (all three spellings) and Washington (D.C.); for Singapore and Luxembourg the city or, if that is all the geocoder lists, the country.
2. Read the `met-norway` health probe's status and narrow its accepted statuses to the one observed.
3. Read the capability row: description, data source and seven limitations no longer name Open-Meteo.
4. Watch place-not-found refusals for a week. Also watch refusals that open "No confident match". Neither confidence threshold (0.9 for a different spelling, 0.5 for the same name) has been tried on traffic; if well-known single names are refused, lower `MIN_NAME_CONFIDENCE`.
5. Record a new replay fixture with `scripts/record-upstream.ts` and raise `MIN_RECORDED` and the count in `upstream-failure-replay.test.ts` back to 30.

**After the review of 5f15d425.**
- The answer has a new field, `matched_place` (name, region, country, place_type; null when coordinates are given).
- A plain name still gives the best match. It is refused, uncharged, when Geoapify's confidence is below 0.5 and no region was named.
- When the first answer is only the country or state ("Perth, Australia" giving Australia), the town is looked up.
- Both place refusals now open with wordings the circuit breaker reads as refusals. Before, three ambiguous names in a row could have paused the tool for everyone.
- The time-zone data held in memory is limited to 64 tiles, about 5 MB after 20,000 scattered points.
- Failure messages no longer name MET Norway or Geoapify (`apps/api/src/lib/sanitize.ts`, one line).

**After the review of f5bbf55d.**
- An exact name is no longer passed over for another place in the same region ("Singapore, Singapore" could give Bedok).
- When a state or country and a settlement carry the name asked for, the settlement is taken ("New York", "Washington"). It must be in the same country, and for a US state other than Washington in that state, so "Norway" is not Norway, Maine and "California" not California, Pennsylvania.
- `matched_place.place_type` says what was matched.

**Known limits.**
- The confidence limit is unproven on real traffic (step 4 above).
- One HTTP 403 from Geoapify pauses coordinate calls too, although they do not use Geoapify: the circuit breaker works per tool.
- Country names in their own language ("München, Deutschland") are not recognised; the call is refused, uncharged.

Receipt: `archive/receipts/2026-12-23-test-run-weather-place-certainty.json`. It leaves out `manifest-text-sync.test.ts`: one of its tests passes alone here but ran past its 10-second limit in the full batch on a busy machine. It takes as long with the earlier manifest.

**Follow-up outside this change.** address-geocode and address-validate do not set Geoapify's `bias`, so by its default a vague address leans towards our server's country. Privacy page wording for the new vendors is listed in the pull request.

Receipt: `archive/receipts/2026-12-23-test-run-weather-met-norway.json`

After CI found that the coordinate refusals could not be checked for wording, they were written out in full: `archive/receipts/2026-12-23-test-run-weather-coordinate-refusals.json`
