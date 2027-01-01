---
doc_type: research
type: vendor
topic: local-business-search-measurements
question: Is open place data full enough, and fast enough to read, to sell "dentists in Gothenburg with phone, website, email and social links" for EUR 0.05 a call, and do the licences still allow it?
date: "2027-01-01"
status: current
sources:
  - https://docs.overturemaps.org/guides/places/
  - https://docs.overturemaps.org/attribution/
  - https://cdla.dev/permissive-2-0/
  - https://docs.foursquare.com/data-products/docs/access-fsq-os-places
  - docs/research/2026-10-29-open-places-data-licences.md
decisions:
  - DEC-20261023-A
  - DEC-20261223-A
---

# Local business search: what the data holds and what it costs to read

**Answer:** yes, for phone, website and social links. Email is thin once
addresses that could be a person's are left out, so the tool promises it for
some businesses only.

## How often each detail is filled in

Overture Maps places, release 2026-12-16.0: every place in a 10 by 10 km
square in the middle of eight cities, 127,850 in all. Percent of places with
at least one value. "Any" is at least one of the four. "Email returned" is
what is left after the filter in `lib/local-business/business-email.ts`.

| | Phone | Website | Social | Email in the data | Email returned | Any |
|---|---|---|---|---|---|---|
| **All** | 86.4 | 50.4 | 65.6 | 30.7 | 13.3 | 94.3 |
| Dentist | 94.5 | 53.4 | 63.1 | 41.8 | 17.4 | 97.3 |
| Plumber | 96.1 | 57.3 | 23.0 | 20.0 | 10.0 | 97.5 |
| Restaurant | 85.0 | 47.8 | 66.4 | 25.6 | 9.7 | 93.1 |
| Hotel | 78.5 | 56.6 | 75.6 | 28.9 | 16.3 | 95.1 |
| Hair salon | 93.3 | 41.7 | 53.7 | 29.1 | 8.9 | 95.4 |
| Gym | 82.3 | 61.0 | 72.3 | 43.4 | 19.3 | 95.2 |
| Gothenburg | 82.7 | 62.3 | 62.9 | 33.3 | 17.0 | 95.0 |
| Manchester | 87.6 | 60.7 | 48.1 | 23.5 | 10.9 | 95.3 |
| Munich | 88.6 | 69.4 | 37.2 | 26.4 | 15.5 | 93.3 |
| Madrid | 87.0 | 52.5 | 41.2 | 20.7 | 8.4 | 91.6 |
| Austin | 81.4 | 70.3 | 57.2 | 30.3 | 10.7 | 92.1 |
| São Paulo | 87.0 | 40.6 | 88.0 | 37.6 | 16.0 | 95.1 |
| Mumbai | 85.0 | 37.4 | 86.2 | 35.1 | 11.2 | 97.4 |
| Nairobi | 82.1 | 35.5 | 96.8 | 47.2 | 25.5 | 99.5 |

- 51% of the addresses are at a free mail service. The filter keeps 20% of
  those and 65% of the others, 42% in all.
- For a named town the tool lists the businesses with the most contact details
  first, so a first page is fuller than these averages.

## Speed and bytes read

Measured from a cloud container, not from production.

| Area | Time | Read |
|---|---|---|
| 10 by 10 km, first search | 2.1 s (Gothenburg) to 8.2 s (São Paulo) | 8 to 44 MiB |
| Gothenburg, 5 km around the centre, next page | 0.4 s | |
| 50 by 50 km, São Paulo | 11 s | 96 MiB, 482 requests |
| 50 km circles on a busy machine: São Paulo, London, Tokyo, New York, Mumbai | 9 to 20 s | |
| The index of a new monthly release, once | 5.8 s | |

The bucket is free to read. `count(*) OVER ()` made the first version take 36
to 63 s, because DuckDB then reads one part of a file after the other. The
query keeps its hits once and counts them there.

places-search and this tool share one worker process, which runs one search at
a time. At most four calls wait, for at most 20 s; more are refused and not
charged. A large-area search can therefore delay a places-search call.

## Licences, read again 2027-01-01

- **Places guide:** "The theme is published under the CDLA Permissive 2.0 and
  Apache 2.0 licenses. It contains no OpenStreetMap data and carries none of
  the share-alike obligations of the Open Database License (ODbL)".
- **CDLA-Permissive-2.0 §1.1:** "A Data Recipient may use, modify, and share
  the Data made available by Data Provider(s) under this agreement if that Data
  Recipient follows the terms of this agreement." §2.1: the licence text goes
  with the data. Every answer links it.
- **Foursquare OS Places directly:** Apache 2.0, but its portal needs an
  account and its other copy a click-through. Not used. Foursquare rows already
  come through Overture.
- **Geoapify** finds the edges of a named town, under its written permission of
  2026-12-22. A call with coordinates does not use it.

## A new tool, or more fields in places-search

A new tool. `places-search` looks for a word near a point and lists what is
nearest, closed places included. This one takes a kind of business, which it
checks against the 2,096 kinds the data has at least 20 places of, and a town,
and turns pages. Adding both to `places-search` would change what its inputs
mean, and would put email addresses into the answers of a tool that is already
on sale. Both use the same worker and licence code.
