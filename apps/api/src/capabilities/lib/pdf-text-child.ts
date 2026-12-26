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
 * page or a form field that was skipped, data that did not unpack. The package is pinned, and
 * pdf-text.test.ts fails if the wording changes.
 */
const TEXT_LOST = /^Warning: (?:loadFont - (\w+ failed)|getTextContent - ignoring|getContentStream - ignoring|_parsedAnnotations: |Invalid stream: |Filter "[^"]*" is not supported)/;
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

type PageItem = { str: string; hasEOL: boolean; width: number; transform: number[] };
type PageAnnotation = {
  subtype?: string; fieldType?: string; fieldValue?: unknown; password?: boolean; annotationFlags: number; rect: number[];
  options?: Array<{ exportValue: string; displayValue: string }>; contentsObj?: { str: string }; textContent?: string[];
};

/** Annotation flag bit 2, "hidden" (ISO 32000-1, table 165). The parser leaves out the other ways not to show one. */
const HIDDEN = 0x2;

const squeeze = (text: string) => text.replace(/\s+/g, "");

/** The text of a filled text or choice field, or of a free-text note. Passwords, check boxes, stamps and comments are left out. */
function annotationText(note: PageAnnotation): string {
  let values: unknown[] = [];
  if (note.annotationFlags & HIDDEN) return "";
  if (note.subtype === "FreeText") values = note.contentsObj?.str.trim() ? [note.contentsObj.str] : note.textContent ?? [];
  else if (!note.password && (note.fieldType === "Tx" || note.fieldType === "Ch")) {
    values = [note.fieldValue].flat().map((value) => note.options?.find((option) => option.exportValue === value)?.displayValue ?? value);
  }
  return values.filter((value) => typeof value === "string").join("\n").replace(/\r\n?/g, "\n").trim();
}

/** Whether the page itself already prints `text` inside the annotation's rectangle, as a flattened form does. */
function alreadyPrinted(text: string, [x1, y1, x2, y2]: number[], items: PageItem[]): boolean {
  const inside = items.filter(({ transform: [, , , , x, y], width }) => x < x2 && x + width > x1 && y > y1 && y < y2);
  return squeeze(inside.map((item) => item.str).join("")).includes(squeeze(text));
}

/**
 * Some writers place right-to-left text one letter at a time from the left,
 * and it then reads backwards. Five letters, each to the right of the one
 * before, show it; text in reading order runs to the left.
 */
const RTL_LETTER = /^[\p{Script=Arabic}\p{Script=Hebrew}]\p{M}*$/u;
function readsBackwards(items: PageItem[]): boolean {
  let run = 0;
  let lastX = 0;
  for (const { str, transform } of items) {
    const letter = str.trim();
    if (!letter) continue;
    if (!RTL_LETTER.test(letter)) run = 0;
    else run = run > 0 && transform[4] > lastX ? run + 1 : 1;
    if (run === 5) return true;
    lastX = transform[4];
  }
  return false;
}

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
    // degraded-ok: the title and language are then empty, as for a page without them, and an XFA form is not recognised as one.
  }
  // A form that exists only as XFA: its pages hold a placeholder, and its fields are nowhere we read.
  const xfaOnly = info.IsXFAPresent === true && info.IsAcroFormPresent !== true;
  const unreadable = new RegExp(limits.unreadable, "u");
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
      const items = (await page.getTextContent()).items as PageItem[];
      for (const item of items) pageText += item.str + (item.hasEOL ? "\n" : "");
      if (readsBackwards(items)) textLost = true;
      for (const note of (await page.getAnnotations({ intent: "display" })) as PageAnnotation[]) {
        const added = annotationText(note);
        if (added && !alreadyPrinted(added, note.rect, items)) pageText += `\n${added}`;
        if (pageText.length > limits.maxChars) break;
      }
      page.cleanup();
      // pdf.js keeps a failed font and says nothing the next time; forget it, so every page that uses it is counted.
      if (fontFailed) await doc.cleanup();
    } catch {
      // degraded-ok: counted in pages_incomplete, which also sets truncated; a document with no readable page at all is refused by the parent.
      textLost = true;
    }
    pagesRead++;
    if (textLost || xfaOnly || unreadable.test(pageText)) pagesIncomplete++;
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
    xfa: info.IsXFAPresent === true,
    title: field(info.Title, 500),
    language: field(info.Language, 35),
  };
}

const reply = await readPdf(JSON.parse(process.argv[2]) as PdfTextLimits);
process.stdout.write(JSON.stringify(reply), () => process.exit(0));
