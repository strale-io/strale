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

Overture Maps places, release 2026-12-16.0: every dentist, plumber,
restaurant, hotel, hair salon and gym in a 20 by 20 km square in the middle of
eight cities, 127,850 in all. Percent of places with at least one value. "Any" is at least one of the four. "Email returned" is
what is left after the filter in `lib/local-business/business-email.ts`.

| | Phone | Website | Social | Email in the data | Email returned | Any |
|---|---|---|---|---|---|---|
| **All** | 86.4 | 50.4 | 65.6 | 30.7 | 9.3 | 94.3 |
| Dentist | 94.5 | 53.4 | 63.1 | 41.8 | 13.6 | 97.3 |
| Plumber | 96.1 | 57.3 | 23.0 | 20.0 | 9.1 | 97.5 |
| Restaurant | 85.0 | 47.8 | 66.4 | 25.6 | 7.3 | 93.1 |
| Hotel | 78.5 | 56.6 | 75.6 | 28.9 | 13.3 | 95.1 |
| Hair salon | 93.3 | 41.7 | 53.7 | 29.1 | 6.0 | 95.4 |
| Gym | 82.3 | 61.0 | 72.3 | 43.4 | 13.8 | 95.2 |
| Gothenburg | 82.7 | 62.3 | 62.9 | 33.3 | 15.7 | 95.0 |
| Manchester | 87.6 | 60.7 | 48.1 | 23.5 | 8.3 | 95.3 |
| Munich | 88.6 | 69.4 | 37.2 | 26.4 | 16.3 | 93.3 |
| Madrid | 87.0 | 52.5 | 41.2 | 20.7 | 7.3 | 91.6 |
| Austin | 81.4 | 70.3 | 57.2 | 30.3 | 10.1 | 92.1 |
| São Paulo | 87.0 | 40.6 | 88.0 | 37.6 | 7.8 | 95.1 |
| Mumbai | 85.0 | 37.4 | 86.2 | 35.1 | 6.5 | 97.4 |
| Nairobi | 82.1 | 35.5 | 96.8 | 47.2 | 18.2 | 99.5 |

- 58% of the addresses are at a mail service anyone can use. The filter keeps
  6% of those and 64% of the others, 30% in all.
- The filter lists whole words and never matches by how a word begins. None of
  its words for a firm is among 148,602 surnames and first names (US census
  lists and the Faker name lists of all its languages), and no address made of
  one of those names, alone or after "jose", passes for a firm that carries it.
- What remains: a firm named after its owner ("Anna Berg Clinic") keeps the
  address that spells its whole name.
- For a named town the tool lists the businesses with the most contact details
  first, so a first page is fuller than these averages.

## Speed, memory and bytes read

Measured from a cloud container, not from production. Memory is the most the
worker process held, page 2 included.

| Search | Time | Memory |
|---|---|---|
| places-search, 5 km around the centre of London, São Paulo, New York | 6.6 to 12 s | 242 to 282 MB |
| Gothenburg, whole town, first page and the next | 4.1 s, 0.5 s | |
| 40 by 40 km of London, New York, Tokyo, Jakarta, as shipped | 10 to 18 s | 364 to 385 MB |
| The same of London and São Paulo with 2 threads | 27 to 30 s | 338 to 343 MB |
| 25 by 25 km of New York with 2 threads and 256 MB for the database | 31 s | 489 MB |
| The index of a new monthly release, once | 5.8 s | |

A first search of a 20 by 20 km square reads 8 to 44 MiB; the bucket is free to
read. Time goes to fetching, one part of a file per thread, and not to the
processor (5 to 9 s). Two threads over the largest cities would not leave room
for a second search within one call's 50 s. Half the database's memory limit
saves more memory than the two extra threads cost; the price is that page 2 of
a very large city reads the data again.

`count(*) OVER ()` made the first version take 36 to 63 s, because DuckDB then
reads one part of a file after the other. The query keeps its hits once and
counts them there.

## Beside places-search

Each tool has its own worker process and queue. Six places-searches took 1.5 to
2.4 s alone and 1.8 to 2.9 s while New York and then Tokyo were being searched.
Here one search runs at a time and at most two wait, one per caller. A search
is stopped when its call's time is up.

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
on sale. Both use the same worker and licence code, in a process each.
