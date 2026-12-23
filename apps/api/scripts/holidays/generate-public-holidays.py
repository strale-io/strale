#!/usr/bin/env python3
"""Generate apps/api/src/lib/public-holidays.data.json from vacanza/holidays.

The three holiday tools (public-holiday-lookup, holiday-calendar,
business-day-check) answer from this file; nothing is called per request.

Source: https://github.com/vacanza/holidays, MIT License. The licence allows
use, copying and sale, provided its notice stays with copies: the notice is in
apps/api/src/lib/public-holidays.LICENSE.txt. The source library is not a
runtime dependency.

Run from the repository root, with the version pinned below:

    python3 -m venv <dir> && <dir>/bin/pip install holidays==0.111
    <dir>/bin/python apps/api/scripts/holidays/generate-public-holidays.py

A new version: change VERSION and RELEASED here, regenerate, run
public-holidays.test.ts, and move the row in config/reference-data.yaml.

Record layout (decoded by apps/api/src/lib/public-holidays.ts), one per country:
  from, to   first and last year the source holds for the country, inside the window
  regions    how many regions the source keeps separate calendars for
  sets       region lists, comma-separated, used by the holiday rows
  holidays   [english name, local name, types, region set or -1 for nationwide, days]
  types      letters from TYPES
  days       "MMDD@1976-2003,2005" for a fixed date, or
             "@1976:04160408----" (four characters a year, ---- for none)

"weekends" holds the source's weekend for each country where it is not always
Saturday and Sunday: "2009-01-01:56" is Friday and Saturday (0 is Sunday) from
that date on. business-day-check keeps its own sourced weekends; its test
compares the two and asks for a written reason where they differ.
"""

from __future__ import annotations

import json
import pathlib
import re
import sys
import warnings
from datetime import date, timedelta

import holidays
from holidays.holiday_base import HolidayBase

VERSION = "0.111"
RELEASED = "2026-12-15"
FIRST, LAST = 1976, 2076
OUT = pathlib.Path(__file__).resolve().parents[2] / "src/lib/public-holidays.data.json"

# Source category -> our type letter. Left out on purpose, and said so in the
# tools' limitations: school days and breaks, half days, observances that are
# ordinary working days, and days kept by one religious or ethnic community.
# Sweden's de facto holidays (Midsummer Eve, Christmas Eve, New Year's Eve) are
# equated with public holidays by its Annual Leave Act (1977:480, section 7).
TYPES = {"public": "P", "de_facto": "P", "bank": "B", "government": "A", "optional": "O"}
ORDER = "PBOA"
# Ukraine suspended days off under martial law in 2022, and the source lists
# none from 2023 on. An empty year reads as "no holidays", so the table stops
# before it and the tools say why (COVERAGE_NOTES in public-holidays.ts).
LAST_YEAR = {"UA": 2022}
HALF_DAY = re.compile(r"\((from \d|afternoon)", re.I)

if holidays.__version__ != VERSION:
    sys.exit(f"holidays {VERSION} is required, found {holidays.__version__}")

_add = HolidayBase._add_holiday


def _record(self, name, *args):
    """Keep every added name in order, so two language runs can be paired."""
    dt = _add(self, name, *args)
    if dt is not None:
        self.__dict__.setdefault("added", []).append((dt, self.tr(name)))
    return dt


HolidayBase._add_holiday = _record


def listing(code, subdiv, year, category, language):
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        h = holidays.country_holidays(
            code, subdiv=subdiv, years=year, categories=category, language=language, expand=False
        )
    limits = [m for w in caught if (m := re.search(r"only from (\d{4}) to (\d{4})", str(w.message)))]
    outside = any(not int(m[1]) <= year <= int(m[2]) for m in limits)
    final = {d: set(h.get_list(d)) for d in h}
    added = h.__dict__.get("added", [])
    return final, added, outside


def country(code):
    probe = holidays.country_holidays(code)
    default = probe.default_language
    english = default if (default or "").startswith("en") else "en_US" if default else None
    first, last = max(FIRST, probe.start_year), min(LAST_YEAR.get(code, LAST), probe.end_year)
    entries = {}  # (date, english, local) -> {category letter: set of regions, None for nationwide}
    covered = []
    for year in range(first, last + 1):
        short = False
        for category in probe.supported_categories:
            letter = TYPES.get(category)
            if letter is None:
                continue
            for subdiv in (None, *probe.subdivisions):
                final, en, outside = listing(code, subdiv, year, category, english)
                short |= outside
                if english == default:
                    pairs = [(d, n, n) for d, n in en]
                else:
                    _, local, _ = listing(code, subdiv, year, category, default)
                    if [d for d, _ in en] != [d for d, _ in local]:
                        sys.exit(f"{code} {year} {category} {subdiv}: language runs differ")
                    pairs = [(d, n, l) for (d, n), (_, l) in zip(en, local)]
                pairs = [p for p in pairs if p[1] in final.get(p[0], ())]
                if {(d, n) for d, n, _ in pairs} != {(d, n) for d, names in final.items() for n in names}:
                    sys.exit(f"{code} {year} {category} {subdiv}: names added outside _add_holiday")
                for p in pairs:
                    if not HALF_DAY.search(p[1]):
                        entries.setdefault(p, {}).setdefault(letter, set()).add(subdiv)
        if not short:
            covered.append(year)
    if not covered:
        return None
    if covered != list(range(covered[0], covered[-1] + 1)):
        sys.exit(f"{code}: gap in covered years")
    first, last = covered[0], covered[-1]
    if not entries:  # the source lists the territory but knows no holidays there
        return None

    sets, rows = [], {}
    for (d, name, local), by_type in sorted(entries.items()):
        if not first <= d.year <= last:
            continue
        spans = {}  # region tuple, () for nationwide -> letters
        for letter, regions in by_type.items():
            key = () if None in regions or len(regions) == len(probe.subdivisions) else tuple(sorted(regions))
            spans.setdefault(key, set()).add(letter)
        for key, letters in spans.items():
            index = -1
            if key:
                joined = ",".join(key)
                if joined not in sets:
                    sets.append(joined)
                index = sets.index(joined)
            types = "".join(sorted(letters, key=ORDER.index))
            rows.setdefault((name, local, types, index), []).append(d)

    out = []
    for (name, local, types, index), dates in rows.items():
        # The n-th day of the same name in a year forms its own series.
        series = {}
        seen = {}
        for d in sorted(dates):
            n = seen[d.year] = seen.get(d.year, -1) + 1
            series.setdefault(n, {})[d.year] = f"{d.month:02d}{d.day:02d}"
        for years in series.values():
            days = {}
            for y, md in years.items():
                days.setdefault(md, []).append(y)
            fixed = ";".join(f"{md}@{ranges(ys)}" for md, ys in days.items())
            lo, hi = min(years), max(years)
            table = f"@{lo}:" + "".join(years.get(y, "----") for y in range(lo, hi + 1))
            out.append([name, 0 if local == name else local, types, index, min(fixed, table, key=len)])
    return {"from": first, "to": last, "regions": len(probe.subdivisions), "sets": sets, "holidays": out}


def weekends(code, first, last):
    """The source's weekend changes, or None when it is Saturday and Sunday throughout."""
    probe = holidays.country_holidays(code)
    changes, day = [], date(first, 1, 1)
    while day.year <= last:
        off = "".join(str((d + 1) % 7) for d in sorted(probe._get_weekend(day)))
        if not changes or changes[-1][-1] != off:
            changes.append((day.isoformat(), off))
        day += timedelta(days=1)
    # Taiwan had alternate Saturdays off before 2001: only the settled weekend is kept.
    if len(changes) > 10:
        changes = changes[-1:]
    return None if changes == [(date(first, 1, 1).isoformat(), "60")] else ",".join(f"{d}:{off}" for d, off in changes)


def ranges(years):
    parts, start = [], years[0]
    for y, nxt in zip(years, [*years[1:], None]):
        if nxt != y + 1:
            parts.append(str(y) if start == y else f"{start}-{y}")
            start = nxt
    return ",".join(parts)


if __name__ == "__main__":
    from multiprocessing import Pool

    codes = sys.argv[1:] or sorted(holidays.list_supported_countries(include_aliases=False))
    with Pool(3) as pool:
        data = dict(zip(codes, pool.map(country, codes, chunksize=1)))
    lines = ",\n".join(
        f'"{c}":' + json.dumps(json.dumps(v, ensure_ascii=False, separators=(",", ":")), ensure_ascii=False)
        for c, v in data.items()
        if v
    )
    weeks = {c: w for c, v in data.items() if v and (w := weekends(c, v["from"], v["to"]))}
    head = {"source": "vacanza/holidays", "version": VERSION, "released": RELEASED, "license": "MIT", "weekends": weeks}
    OUT.write_text(json.dumps(head)[:-1] + ',\n"countries":{\n' + lines + "\n}}\n", encoding="utf-8")
    print(len(data), "countries", OUT.stat().st_size, "bytes; none:", [c for c, v in data.items() if not v])
    print({c: (v["from"], v["to"]) for c, v in data.items() if v and (v["from"], v["to"]) != (FIRST, LAST)})
