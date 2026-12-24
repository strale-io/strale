/**
 * Child-process entry for pdf-text.ts: reads one PDF from stdin and writes its
 * text layer as one line of JSON to stdout. It runs with no environment, no
 * file writes and hard memory and CPU limits; pdf-text.ts says why.
 *
 * It holds no policy beyond the limits it is given, imports nothing of ours
 * but types, and uses only erasable TypeScript, so Node can also run this file
 * from source in tests.
 */
import type { PdfTextLimits, PdfTextReply } from "./pdf-text.js";
import { getDocumentProxy } from "unpdf";

/**
 * pdf.js skips what it cannot read and only warns. These are the warnings that
 * mean text of the page is missing: a font that did not load, a part of the
 * page that was skipped, data that did not unpack. The package is pinned, and
 * pdf-text.test.ts fails if the wording changes.
 */
const TEXT_LOST = /^Warning: (?:loadFont - (\w+ failed)|getTextContent - ignoring|getContentStream - ignoring|Invalid stream: |Filter "[^"]*" is not supported)/;
let textLost = false;
let fontFailed = false;
console.warn = (message: unknown) => {
  const lost = TEXT_LOST.exec(String(message));
  if (!lost) return;
  textLost = true;
  if (lost[1]) fontFailed = true;
};

/** PDF permission bit 5, "copy or otherwise extract text" (ISO 32000-1, table 22). */
const PERMISSION_COPY = 0x10;

async function readPdf(limits: PdfTextLimits): Promise<PdfTextReply> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const data = new Uint8Array(Buffer.concat(chunks));
  chunks.length = 0;
  const started = Date.now();

  let doc;
  try {
    doc = await getDocumentProxy(data, { verbosity: 1, disableFontFace: true, useSystemFonts: false, cMapUrl: limits.cMapDir });
  } catch (err) {
    // degraded-ok: the parent turns this reply into an uncharged refusal that names the reason.
    return { ok: false, reason: (err as Error)?.name === "PasswordException" ? "password" : "unreadable" };
  }
  const permissions = await doc.getPermissions();
  if (permissions && ![...permissions].includes(PERMISSION_COPY)) return { ok: false, reason: "copying_not_allowed" };

  let info: Record<string, unknown> = {};
  try {
    info = (await doc.getMetadata()).info as Record<string, unknown>;
  } catch {
    // degraded-ok: only the title and language come from here; they are then empty, as for a page without them.
  }
  let text = "";
  let pagesRead = 0;
  let pagesWithoutText = 0;
  let pagesIncomplete = 0;
  while (pagesRead < Math.min(doc.numPages, limits.maxPages) && text.length < limits.maxChars) {
    if (pagesRead > 0 && Date.now() - started > limits.softMs) break;
    let pageText = "";
    textLost = fontFailed = false;
    try {
      const page = await doc.getPage(pagesRead + 1);
      for (const item of (await page.getTextContent()).items) {
        if ("str" in item) pageText += item.str + (item.hasEOL ? "\n" : "");
      }
      page.cleanup();
      // pdf.js keeps a failed font and says nothing the next time; forget it, so every page that uses it is counted.
      if (fontFailed) await doc.cleanup();
    } catch {
      // degraded-ok: counted in pages_incomplete, which also sets truncated; a document with no readable page at all is refused by the parent.
      textLost = true;
    }
    pagesRead++;
    if (textLost) pagesIncomplete++;
    else if (!pageText.trim()) pagesWithoutText++;
    text += `${pageText}\n\n`;
  }
  const field = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
  return {
    ok: true,
    text: text.slice(0, limits.maxChars),
    cut: text.trimEnd().length > limits.maxChars,
    pageCount: doc.numPages,
    pagesRead,
    pagesWithoutText,
    pagesIncomplete,
    title: field(info.Title, 500),
    language: field(info.Language, 35),
  };
}

const reply = await readPdf(JSON.parse(process.argv[2]) as PdfTextLimits);
process.stdout.write(JSON.stringify(reply), () => process.exit(0));
