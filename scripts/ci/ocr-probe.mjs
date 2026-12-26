// Run INSIDE the production image via docker exec (image-boot-smoke).
// document-ocr shells out to tesseract, pdfinfo, pdftoppm and pdfunite, and
// reads the language packs the Dockerfile installs; none of that is visible
// to a unit test on the CI runner. This runs the compiled engine on a real
// scanned page pair (Riksdagen motion 1975:36, two 200 dpi pages) and fails
// if any binary, language pack or the searchable-PDF font is missing, or if
// the children would run as root.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const engine = await import("/app/apps/api/dist/capabilities/lib/ocr/engine.js");
const installed = await engine.installedLanguages();
for (const lang of engine.SUPPORTED_LANGUAGES) assert.ok(installed.includes(lang), `language pack '${lang}' is missing from the image`);
const identity = engine.childIdentity();
assert.ok(identity && identity.uid > 0, `OCR children must run as '${engine.CHILD_USER}', not root`);

const started = Date.now();
const data = readFileSync("/app/apps/api/src/capabilities/lib/ocr/fixtures/riksdagen-mot-1975-36.pdf");
const result = await engine.ocrDocument({ kind: "pdf", data }, {
  languages: ["swe", "eng"], first_page: 1, max_pages: 50, deadline: Date.now() + 120_000,
  searchable_pdf: { max_file_bytes: 10 * 1024 * 1024, max_total_bytes: 25 * 1024 * 1024, max_parts: 9 },
});
assert.equal(result.total_pages, 2);
assert.deepEqual(result.pages.map((p) => p.status), ["ok", "ok"], JSON.stringify(result.pages.map((p) => p.error)));
const text = result.pages.map((p) => p.text).join("\n");
for (const word of ["arbetarskyddslagen", "underjordsarbete", "jämställdhet"]) assert.ok(text.includes(word), `OCR text lacks '${word}'`);
assert.ok(result.pages[0].mean_confidence >= 80, `page 1 confidence ${result.pages[0].mean_confidence}`);
assert.equal(result.pdf_parts.length, 1, "expected one searchable PDF part");
assert.equal(result.pdf_parts[0].data.subarray(0, 5).toString(), "%PDF-", "no searchable PDF");

// url-to-text reads a PDF's own text layer in a child of the same user, with
// Node's permission model on (lib/pdf-text.ts). This scan carries one.
const { readPdfText, spawnReader } = await import("/app/apps/api/dist/capabilities/lib/pdf-text.js");
const layer = await readPdfText(data);
assert.equal(layer.pagesRead, 2);
assert.ok(layer.text.includes("arbetarskyddslagen"), "the PDF text layer was not read");
// The same start, with a probe in the parser's place: which user is it, and what can it reach?
process.env.NODE_ENV ||= "production"; // the name the probe looks for
const reader = spawnReader("/app/apps/api/src/capabilities/lib/__fixtures__/pdf-sandbox-probe.mjs");
reader.stdin.end();
let probed = "";
for await (const chunk of reader.stdout) probed += chunk;
assert.deepEqual(JSON.parse(probed), { got: [], uid: identity.uid }, "the PDF reader is not confined");
// A Japanese page in a standard character map, which the image must carry.
const japanese = readFileSync("/app/apps/api/src/capabilities/lib/__fixtures__/japanese-standard-cmap.pdf");
assert.match((await readPdfText(japanese)).text, /日本語のテキストです/, "the PDF character maps are missing from the image");

console.log(JSON.stringify({
  pdf_text_layer_chars: layer.text.length,
  engine: await engine.tesseractVersion(),
  languages: installed,
  child_uid: identity.uid,
  pdf_reader: JSON.parse(probed),
  ms: Date.now() - started,
  confidence: result.pages.map((p) => p.mean_confidence),
  words: result.pages.map((p) => p.word_count),
  searchable_pdf_bytes: result.pdf_parts[0].data.length,
}));
