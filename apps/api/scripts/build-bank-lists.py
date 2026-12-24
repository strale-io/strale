"""Build apps/api/src/lib/bank-lists.data.json from two central banks' lists.

Run by hand when config/reference-data.yaml says the lists are due:

  1. Download both files, without an account:
     https://www.oenb.at/docroot/downloads_observ/sepa-zv-vz_gesamt.csv
     https://www.nbb.be/doc/be/be/protocol/full_list_current.xlsx
  2. python3 -I apps/api/scripts/build-bank-lists.py <csv> <xlsx>
  3. Put the two dates it prints in apps/api/src/lib/bank-lists.ts and in
     config/reference-data.yaml. When a file still has the date we hold, set
     checked_on there instead and leave the dates.
  4. When the rows changed, read `git diff` of bank-lists.data.json against the
     two files. Then put the checksum the script prints in bank-names.test.ts,
     and run that test. The checksum is there so that no row changes unread.

Only the bank code, the bank's name and its BIC are kept. The Austrian file
also holds phone numbers and e-mail addresses; they are never read.
Standard library only.
"""
import csv
import hashlib
import html
import json
import re
import sys
import zipfile
from collections import Counter
from datetime import datetime
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "src/lib/bank-lists.data.json"
BIC = re.compile(r"[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?")
# What the National Bank of Belgium prints for a code that no bank holds, and
# for a code without a BIC. Compared without regard to case.
NOT_ASSIGNED = {"VRIJ", "LIBRE", "ONBESCHIKBAAR", "INDISPONIBLE"}
NO_BIC = {"", "N/A", "NAV", "NYA", "-"}
# The clearing centre (codes 102 and 139) holds no accounts.
CLEARING_CENTRE = "UITWISSELINGSCENTRUM EN VERREKENING"
# What a name looks like when the file was read in the wrong encoding: "Ã¼" for "ü".
GARBLED = re.compile("[\x80-\x9f\ufffd]|[\xc2\xc3][\xa0-\xbf]")


def austria(path: str) -> tuple[str, dict[str, list]]:
    lines = Path(path).read_text(encoding="latin1").splitlines()
    dated = next(re.search(r"vom (\d\d\.\d\d\.\d{4})", line) for line in lines if line.startswith("SEPA-"))
    start = next(i for i, line in enumerate(lines) if line.startswith("Kennzeichen;"))
    banks = {}
    for row in csv.DictReader(lines[start:], delimiter=";"):
        # The file drops leading zeros (100 is the central bank); an IBAN holds five digits.
        add(banks, row["Bankleitzahl"].zfill(5), r"\d{5}", row["Bankenname"], row["SWIFT-Code"])
    return datetime.strptime(dated[1], "%d.%m.%Y").date().isoformat(), banks


def belgium(path: str) -> tuple[str, dict[str, list]]:
    book = zipfile.ZipFile(path)
    text = lambda xml: html.unescape(re.sub(r"<[^>]+>", "", xml))
    strings = [text(s) for s in re.findall(r"<si>(.*?)</si>", book.read("xl/sharedStrings.xml").decode(), re.S)]
    sheet = book.read(next(n for n in book.namelist() if n.startswith("xl/worksheets/sheet"))).decode()
    rows = []
    for row in re.findall(r"<row[^>]*>(.*?)</row>", sheet, re.S):
        cells = {}
        for column, attributes, body in re.findall(r'<c r="([A-Z]+)\d+"([^>]*?)(?:/>|>(.*?)</c>)', row, re.S):
            value = re.search(r"<v>(.*?)</v>", body or "")
            if value:
                cells[column] = strings[int(value[1])] if 't="s"' in attributes else value[1]
        rows.append(cells)
    dated = re.fullmatch(r"version (\d\d/\d\d/\d{4})", rows[0]["A"])
    names = ["T_Identification_Number", "Biccode", "T_Institutions_Dutch", "T_Institutions_French", "T_Institutions_German", "T_Institutions_English"]
    if [rows[1].get(c) for c in "ABCDEF"] != names:
        raise SystemExit(f"the Belgian file's columns changed: {rows[1]}")
    banks = {}
    for row in rows[2:]:
        # The English name where the list has one, else the first it has.
        name = next((row[c].strip() for c in "FCDE" if row.get(c, "").strip()), "")
        if name.upper() in NOT_ASSIGNED or name.upper().startswith(CLEARING_CENTRE):
            continue
        bic = row.get("B", "").replace(" ", "")
        add(banks, row["A"], r"\d{3}", name, "" if bic.upper() in NO_BIC else bic)
    return datetime.strptime(dated[1], "%d/%m/%Y").date().isoformat(), banks


def add(banks: dict[str, list], code: str, form: str, name: str, bic: str) -> None:
    if not re.fullmatch(form, code) or not name or (bic and not BIC.fullmatch(bic)):
        raise SystemExit(f"cannot read the row {code!r}, {name!r}, {bic!r}")
    if GARBLED.search(name):
        raise SystemExit(f"the name of {code} is garbled, {name!r}: did the file's encoding change?")
    if code in banks:
        raise SystemExit(f"the bank code {code} is there twice")
    banks[code] = [name, bic or None]


def check(country: str, banks: dict[str, list], last: dict[str, list]) -> None:
    """Stop when a file reads differently from the last one, before it is written."""
    if len(banks) < 0.95 * len(last):
        raise SystemExit(f"{country}: {len(banks)} bank codes, the last list had {len(last)}")
    # A real bank without a BIC has one code or two; a new word for "free" has more.
    for name, codes in Counter(name for name, bic in banks.values() if not bic).items():
        if codes > 2:
            raise SystemExit(f"{country}: {name!r} stands on {codes} codes without a BIC; is it a placeholder?")


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    last = json.loads(OUT.read_text(encoding="utf-8"))
    lists = {}
    for country, (dated, banks) in {"AT": austria(sys.argv[1]), "BE": belgium(sys.argv[2])}.items():
        check(country, banks, last[country])
        lists[country] = dict(sorted(banks.items()))
        print(country, "list dated", dated, "-", len(banks), "bank codes,", sum(1 for b in banks.values() if b[1]), "with a BIC")
    line = lambda item: f"    {json.dumps(item[0])}: {json.dumps(item[1], ensure_ascii=False)}"
    blocks = [f'  "{country}": {{\n' + ",\n".join(map(line, banks.items())) + "\n  }" for country, banks in lists.items()]
    OUT.write_text("{\n" + ",\n".join(blocks) + "\n}\n", encoding="utf-8")
    print("checksum", hashlib.sha256(OUT.read_bytes()).hexdigest())


main()
