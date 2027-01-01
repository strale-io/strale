/**
 * url-to-text on PDFs, with the real parser in its real child process.
 *
 * Before 2026-12-24 every PDF was refused and the caller sent to pdf-extract.
 * The fixtures are built here or generated for this test; none is a real
 * document.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn() }));
vi.mock("../../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));

import { isCapabilityRefusal, refusalDetails } from "../../lib/capability-refusal.js";
import { isUserInputError } from "../../lib/circuit-breaker.js";
import { getDirectExecutor } from "../index.js";
import { childIdentity } from "./ocr/engine.js";
import { PDF_TEXT_LIMITS, readPdfText, spawnReader } from "./pdf-text.js";
import "../url-to-text.js";

/** A PDF with one page per content stream, Helvetica as F1, and optional catalogue, info, page and page resource entries. The first `extra` object is number 5 + 2 per page. */
function pdf(pages: Buffer[], { filter = "/FlateDecode", catalog = "", info = "", fonts = "", resources = "", page = "", extra = [] as Buffer[] } = {}): Buffer {
  const objects: Buffer[] = [
    Buffer.from(`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`),
    Buffer.from(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}] >>`),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.from(`<< ${info} >>`),
  ];
  pages.forEach((content, i) => {
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${6 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R ${fonts} >> ${resources} >> ${page} >>`));
    objects.push(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter ${filter} >>\nstream\n`), content, Buffer.from("\nendstream")]));
  });
  objects.push(...extra);
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((o, i) => {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    parts.push(part);
    length += part.length;
  });
  const xref = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref}trailer << /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}
/** A font that names a standard character map and carries neither a map nor glyphs of its own. */
const standardMapFont = (map: string, name: string, ordering: string) =>
  `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /${map} /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /DW 1000 `
  + `/CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 2 >> `
  + `/FontDescriptor << /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [0 -137 1000 859] /ItalicAngle 0 /Ascent 859 /Descent -137 /CapHeight 700 /StemV 80 >> >>] >>`;
/** A readable line in F1, then `hex` in F2. */
const twoFonts = (hex: string) => deflateSync(`BT /F1 12 Tf 72 700 Td (Annual report summary) Tj ET BT /F2 12 Tf 72 600 Td <${hex}> Tj ET`);

/** Helvetica with a character map that gives each two-digit hex code the UTF-16 value beside it. As F2, its map is the first `extra` object. */
const MAPPED_FONT = (map: number) => `/F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode ${map} 0 R >>`;
function characterMap(codes: Record<string, string>): Buffer {
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /M def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange ${Object.keys(codes).length} beginbfchar\n${Object.entries(codes).map(([code, value]) => `<${code}> <${value}>`).join("\n")}\nendbfchar endcmap end end`;
  return Buffer.from(`<< /Length ${map.length} >>\nstream\n${map}\nendstream`);
}
/** A readable line in F1, then content of its own with that font. */
const mapped = (content: string, codes: Record<string, string>) =>
  pdf([deflateSync(`BT /F1 12 Tf 72 700 Td (Annual report summary) Tj ET ${content}`)], { fonts: MAPPED_FONT(7), extra: [characterMap(codes)] });

/** A one-page form reading `text`, with annotation dictionaries of our own. */
const form = (annotations: string[], { text = "Application form for a grant", catalog = "/AcroForm << /Fields [7 0 R] >>" } = {}) =>
  pdf([lines(text)], { catalog, page: `/Annots [${annotations.map((_, i) => `${7 + i} 0 R`).join(" ")}]`, extra: annotations.map((a) => Buffer.from(`<< /Type /Annot ${a.includes("/F ") ? "" : "/F 4"} ${a} >>`)) });
const field = (value: string, more = "") => `/Subtype /Widget /FT /Tx /T (f) /Rect [72 600 372 620] /V ${value} ${more}`;

const lines = (...text: string[]) => deflateSync(`BT /F1 12 Tf 14 TL 72 700 Td ${text.map((t) => `(${t}) Tj T*`).join(" ")} ET`);

/** One page reading "Hello page 1", encrypted (pypdf): the first needs a password; the second opens, but forbids copying text. */
const NEEDS_PASSWORD = Buffer.from("JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgXQovQ291bnQgMQo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9MZW5ndGggNTEKPj4Kc3RyZWFtCryl94QLwYAfEMIP0VKEtnyu3JQTJgQdadDRp3+1xjFjQmJt0Li225VB0iqagCvmi9aq+AplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwKL1R5cGUgL0ZvbnQKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago2IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXQovQ29udGVudHMgNyAwIFIKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNSAwIFIKPj4KPj4KPj4KZW5kb2JqCjcgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCA1MQo+PgpzdHJlYW0K5hklmfKsm9EIroYV0AeKGCbRKFDWiqW52TNTBvS1VcG19jm7AwbqcBYPj9enfhAe7oViCmVuZHN0cmVhbQplbmRvYmoKOCAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0KL0NvbnRlbnRzIDkgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iago5IDAgb2JqCjw8Ci9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9MZW5ndGggNTEKPj4Kc3RyZWFtCqx1NJM4KYWyGvHr4unsyrpu/kpsPP4fidwxs2bwU0cfcteKKHW+rN65PbOViojEWH2KkAplbmRzdHJlYW0KZW5kb2JqCjEwIDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXQovQ29udGVudHMgMTEgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iagoxMSAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3RoIDUxCj4+CnN0cmVhbQpp4iN38/Pa+eFBpaFNJHeaKZA/g+lGoa5lxR3clKBkT818PJnmK4lz8CKg6PSUG5vfQPgKZW5kc3RyZWFtCmVuZG9iagoxMiAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8MGRiNTg1NWZjNTMyNjU2OWU3NjU5MDZjYWY2NGU0NDI5YTRjMjBkNmU5OTZmZGVmOTYzZTliNTA4MGY5ZTA4Mz4KL1UgPGM1ZWRhN2I1NjcxYWYyNTY0MjJjNjQ3ODljNGM3MTVmMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgMTMKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDAwNjQgMDAwMDAgbiAKMDAwMDAwMDEyMyAwMDAwMCBuIAowMDAwMDAwMjUxIDAwMDAwIG4gCjAwMDAwMDAzNzMgMDAwMDAgbiAKMDAwMDAwMDQ0MyAwMDAwMCBuIAowMDAwMDAwNTcxIDAwMDAwIG4gCjAwMDAwMDA2OTMgMDAwMDAgbiAKMDAwMDAwMDgyMSAwMDAwMCBuIAowMDAwMDAwOTQzIDAwMDAwIG4gCjAwMDAwMDEwNzMgMDAwMDAgbiAKMDAwMDAwMTE5NiAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDEzCi9Sb290IDEgMCBSCi9JRCBbIDwzNDMyMzY2NTM3NjQzNTMxNjQ2NTYxMzM2MTY2MzUzNzM3MzAzODM5MzQ2NjMyNjU2NDYyMzIzMTYyMzQzMDY0PiA8MzQzMjM2NjUzNzY0MzUzMTY0NjU2MTMzNjE2NjM1MzczNzMwMzgzOTM0NjYzMjY1NjQ2MjMyMzE2MjM0MzA2ND4gXQovRW5jcnlwdCAxMiAwIFIKPj4Kc3RhcnR4cmVmCjE0MTIKJSVFT0YK", "base64");
const COPYING_FORBIDDEN = Buffer.from("JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgXQovQ291bnQgMQo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9MZW5ndGggNTEKPj4Kc3RyZWFtCsJwQl0R+dgCVDpN5XEqfWZaq58pzWWJ3lnjXFFK9hCrnERqRDh92Gn9cvYMC5WxCW09SAplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwKL1R5cGUgL0ZvbnQKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago2IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXQovQ29udGVudHMgNyAwIFIKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNSAwIFIKPj4KPj4KPj4KZW5kb2JqCjcgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCA1MQo+PgpzdHJlYW0KMvCJE3ZBxUUXtWO6o/FAxDS2w71H6pmXQTvJFjuKMHGq3PqU0Ffx4OARE+4quRu+m2FnCmVuZHN0cmVhbQplbmRvYmoKOCAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMCBSCi9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0KL0NvbnRlbnRzIDkgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iago5IDAgb2JqCjw8Ci9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9MZW5ndGggNTEKPj4Kc3RyZWFtCtqyvze/N0qFsQq5+ud49VG6EIM8/kJBd4C8sLbOMLoHz/KeaF0N0hwUZePqPAePXVhkswplbmRzdHJlYW0KZW5kb2JqCjEwIDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXQovQ29udGVudHMgMTEgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Cj4+CmVuZG9iagoxMSAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3RoIDUxCj4+CnN0cmVhbQquTl3EiskhmpiG2T7Zjbk7ePDgeUdsInPDw4cB3B3JdK3jXTQgancYZ0yvasDJqw1JiEYKZW5kc3RyZWFtCmVuZG9iagoxMiAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI3NgovRmlsdGVyIC9TdGFuZGFyZAovTyA8NTY2ZmE4NzNlZTMzYzc5N2NkM2I5MDRmZGFkZjgxNGFmYTM0ZGY5YTM4ZjZlZDQxYjk4NGUyYzZkYTJhYTZmNT4KL1UgPDBjZTgyYTgzZmZlZDIyYjYxYjNmODM0MTcxNTBiZjhhMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgMTMKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDAwNjQgMDAwMDAgbiAKMDAwMDAwMDEyMyAwMDAwMCBuIAowMDAwMDAwMjUxIDAwMDAwIG4gCjAwMDAwMDAzNzMgMDAwMDAgbiAKMDAwMDAwMDQ0MyAwMDAwMCBuIAowMDAwMDAwNTcxIDAwMDAwIG4gCjAwMDAwMDA2OTMgMDAwMDAgbiAKMDAwMDAwMDgyMSAwMDAwMCBuIAowMDAwMDAwOTQzIDAwMDAwIG4gCjAwMDAwMDEwNzMgMDAwMDAgbiAKMDAwMDAwMTE5NiAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDEzCi9Sb290IDEgMCBSCi9JRCBbIDwzNDMyMzY2NTM3NjQzNTMxNjQ2NTYxMzM2MTY2MzUzNzM3MzAzODM5MzQ2NjMyNjU2NDYyMzIzMTYyMzQzMDY0PiA8MzQzMjM2NjUzNzY0MzUzMTY0NjU2MTMzNjE2NjM1MzczNzMwMzgzOTM0NjYzMjY1NjQ2MjMyMzE2MjM0MzA2ND4gXQovRW5jcnlwdCAxMiAwIFIKPj4Kc3RhcnR4cmVmCjE0MTIKJSVFT0YK", "base64");

const URL_ = "https://example.com/report.pdf";
function serve(body: Buffer | string, contentType: string | null = "application/pdf") {
  safeFetchMock.mockResolvedValueOnce(new Response(body as BodyInit, { headers: contentType ? { "content-type": contentType } : {} }));
}
async function run(): Promise<{ output: Record<string, unknown>; provenance: Record<string, unknown> }> {
  return (await getDirectExecutor("url-to-text")!({ url: URL_ })) as never;
}
async function refusal(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(() => new Error("expected a refusal, got output"), (e: Error) => e);
  expect(isCapabilityRefusal(error), error.message).toBe(true);
  return error;
}

beforeEach(() => safeFetchMock.mockReset());

describe("url-to-text reads the text layer of a PDF", () => {
  it("returns the text, says it was a PDF and how much of it was read", async () => {
    serve(pdf([lines("First line", "second line"), lines("Page two")], { info: "/Title (Yearly report) /Author (Not returned)", catalog: "/Lang (sv-SE)" }));
    const { output, provenance } = await run();
    expect(output).toEqual({
      text: "First line\nsecond line\nPage two",
      title: "Yearly report",
      meta_description: null,
      language: "sv-SE",
      url: URL_,
      source_type: "pdf",
      page_count: 2,
      pages_read: 2,
      pages_without_text: 0,
      pages_incomplete: 0,
      truncated: false,
    });
    expect(provenance).toMatchObject({ source: "http-get", extraction: "pdf-text-layer" });
  });

  it.each([["text/plain"], ["application/octet-stream"], ["application/x-pdf"], [null]])("recognises a PDF served as %s", async (type) => {
    serve(pdf([lines("Recognised by its first bytes")]), type);
    expect((await run()).output).toMatchObject({ source_type: "pdf", text: "Recognised by its first bytes" });
  });

  it.each([["a byte-order mark", "\xef\xbb\xbf"], ["white space", "\r\n\n  "]])("recognises a PDF behind %s", async (_name, before) => {
    serve(Buffer.concat([Buffer.from(before, "latin1"), pdf([lines("Behind something else")])]), "text/plain");
    expect((await run()).output).toMatchObject({ source_type: "pdf", text: "Behind something else" });
  });

  it("reads Japanese, Chinese and Korean text in the standard character maps", async () => {
    serve(readFileSync(new URL("./__fixtures__/japanese-standard-cmap.pdf", import.meta.url)));
    expect((await run()).output).toMatchObject({ text: expect.stringContaining("日本語のテキストです"), pages_incomplete: 0, truncated: false });
    serve(pdf([twoFonts("D6D0CEC4CEC4B1BE")], { fonts: `/F2 ${standardMapFont("GBK-EUC-H", "SimSun", "GB1")}` }));
    expect((await run()).output).toMatchObject({ text: expect.stringContaining("中文文本"), pages_incomplete: 0, truncated: false });
    serve(pdf([twoFonts("C7D1B1B9BEEE")], { fonts: `/F2 ${standardMapFont("KSCms-UHC-H", "Batang", "Korea1")}` }));
    expect((await run()).output).toMatchObject({ text: expect.stringContaining("한국어"), pages_incomplete: 0, truncated: false });
  }, 30_000);

  it("counts every page whose font cannot be loaded, and never calls that answer complete", async () => {
    // Two pages share the font: the parser reports its failure only the first time.
    const page = twoFonts("93FA967B");
    serve(pdf([lines("A page that reads well"), page, page], { fonts: "/F2 11 0 R", extra: [Buffer.from(standardMapFont("No-Such-Map-H", "MS-Gothic", "Japan1"))] }));
    expect((await run()).output).toMatchObject({ page_count: 3, pages_read: 3, pages_without_text: 0, pages_incomplete: 2, truncated: true });
  });

  it("counts a page that cannot be opened, and never calls that answer complete", async () => {
    const whole = pdf([lines("The first page reads well"), lines("The second page is lost")]);
    // The second page's object becomes a number of the same length, so every offset still holds.
    const damaged = whole.toString("latin1").replace(/(?<=\n7 0 obj\n)<<.*>>(?=\nendobj)/, (page) => "5".padEnd(page.length));
    expect(damaged).not.toBe(whole.toString("latin1"));
    serve(Buffer.from(damaged, "latin1"));
    const { output } = await run();
    expect(output).toMatchObject({ text: "The first page reads well", page_count: 2, pages_read: 2, pages_without_text: 0, pages_incomplete: 1, truncated: true });
  });

  it.each([
    ["a part it cannot read", deflateSync("BT /F1 12 Tf 72 700 Td (Text beside a lost part) Tj ET /X0 Do"), { resources: "/XObject << /X0 3 0 R >>" }],
    ["one of two parts damaged at its start", deflateSync("BT /F1 12 Tf 72 700 Td (Text beside a lost part) Tj ET /X0 Do"), { resources: "/XObject << /X0 7 0 R >>", extra: [Buffer.concat([Buffer.from("<< /Type /XObject /Subtype /Form /BBox [0 0 612 792] /Length 8 /Filter /FlateDecode >>\nstream\n"), Buffer.alloc(8, 0xff), Buffer.from("\nendstream")])] }],
    ["an unknown compression", Buffer.from("BT /F1 12 Tf 72 700 Td (Text beside a lost part) Tj ET"), { filter: "/NoSuchFilter" }],
  ])("counts a page with %s", async (_name, page, options) => {
    serve(pdf([page], options));
    expect((await run()).output).toMatchObject({ text: "Text beside a lost part", pages_incomplete: 1, truncated: true });
  });

  it.each([
    ["the character U+0000", "<41>", { 41: "0000" }],
    ["a private-use character", "<41>", { 41: "E092" }],
    ["U+FFFD", "<41>", { 41: "FFFD" }],
    ["a word in a symbol font's own codes", "<4142>", { 41: "F061", 42: "F062" }],
  ])("counts a page with %s, which stands for text that could not be decoded", async (_name, hex, codes) => {
    serve(mapped(`BT /F2 12 Tf 72 600 Td ${hex} Tj ET`, codes));
    const { output } = await run();
    expect(output).toMatchObject({ text: expect.stringContaining("Annual report summary"), pages_without_text: 0, pages_incomplete: 1, truncated: true });
    expect(output.text).not.toContain("\u0000");
  });

  it("does not count a page for its bullets, which word processors write as one symbol-font character", async () => {
    serve(mapped("BT /F2 12 Tf 72 600 Td <41> Tj /F1 12 Tf ( First point) Tj 0 -14 Td /F2 12 Tf <42> Tj /F1 12 Tf ( Second point) Tj ET", { 41: "F0B7", 42: "F0A7" }));
    expect((await run()).output).toMatchObject({ text: "Annual report summary\n\uf0b7 First point\n\uf0a7 Second point", pages_incomplete: 0, truncated: false });
  });

  it("counts a page whose right-to-left letters are placed one by one from the left, and not one in reading order", async () => {
    // The word shalom: its four letters twice, each letter placed on its own.
    const codes = { 41: "05E9", 42: "05DC", 43: "05D5", 44: "05DD" };
    const placed = (order: string[], x: (i: number) => number) => order.map((c, i) => `BT /F2 12 Tf ${x(i)} 600 Td <${c}> Tj ET`).join(" ");
    const word = ["41", "42", "43", "44", "41", "42", "43", "44"];
    serve(mapped(placed([...word].reverse(), (i) => 72 + 30 * i), codes));
    expect((await run()).output).toMatchObject({ pages_incomplete: 1, truncated: true });
    serve(mapped(placed(word, (i) => 372 - 30 * i), codes));
    expect((await run()).output).toMatchObject({ pages_incomplete: 0, truncated: false });
  });

  it("starts no new page after the soft time limit, and says so", async () => {
    const saved = PDF_TEXT_LIMITS.softMs;
    PDF_TEXT_LIMITS.softMs = -1;
    try {
      serve(pdf([lines("The only page read in time"), lines("Page two")]));
      expect((await run()).output).toMatchObject({ text: "The only page read in time", page_count: 2, pages_read: 1, truncated: true });
    } finally {
      PDF_TEXT_LIMITS.softMs = saved;
    }
  });

  it.each([
    ["a text field", field("(Example applicant)"), "Example applicant"],
    ["a text field of several lines", field("(Line one\\rline two)", "/Ff 4096"), "Line one\nline two"],
    ["a choice, by the words shown for it", field("(se)", "/FT /Ch /Ff 131072 /Opt [[(se) (Sweden)] [(no) (Norway)]]").replace("/FT /Tx ", ""), "Sweden"],
    ["a free-text note", "/Subtype /FreeText /Rect [72 500 400 540] /DA (/F1 12 Tf 0 g) /Contents (Added clause: the price is 900)", "Added clause: the price is 900"],
  ])("returns what %s holds", async (_name, annotation, text) => {
    serve(form([annotation]));
    expect((await run()).output).toMatchObject({ text: `Application form for a grant\n${text}`, pages_incomplete: 0, truncated: false });
  });

  it.each([
    ["an empty field", field("()")],
    ["a password field", field("(not for reading)", "/Ff 8192")],
    ["a hidden field", field("(not shown)", "/F 2")],
  ])("adds nothing for %s", async (_name, annotation) => {
    serve(form([annotation]));
    expect((await run()).output).toMatchObject({ text: "Application form for a grant", pages_incomplete: 0 });
  });

  it.each([
    ["a form field", {}],
    ["a note", { catalog: "" }],
  ])("counts a page with %s that cannot be read", async (_name, options) => {
    // Its object loses its number, at the same length, so every offset still holds.
    const whole = form([field("(Example applicant)")], options).toString("latin1");
    const damaged = whole.replace("\n7 0 obj\n", "\nx x obj\n");
    expect(damaged).not.toBe(whole);
    serve(Buffer.from(damaged, "latin1"));
    expect((await run()).output).toMatchObject({ text: "Application form for a grant", pages_incomplete: 1, truncated: true });
  });

  it("returns a field's value once when the page prints it in the same place, and still when it stands elsewhere", async () => {
    serve(form([field("(Example applicant)").replace("[72 600 372 620]", "[70 695 372 715]")], { text: "Example applicant" }));
    expect((await run()).output.text).toBe("Example applicant");
    serve(form([field("(Example applicant)")], { text: "Example applicant" }));
    expect((await run()).output.text).toBe("Example applicant\nExample applicant");
  });

  it("holds field values to the text limit, and says so", async () => {
    serve(form([field(`(${"word ".repeat(12_000)})`)]));
    const { output } = await run();
    expect(output).toMatchObject({ truncated: true });
    expect((output.text as string).length).toBeLessThanOrEqual(PDF_TEXT_LIMITS.maxChars);
  });

  it("counts every page of a form that exists only as XFA, and not of one that also has ordinary fields", async () => {
    const build = (fields: string) => pdf([lines("Printed part of the form")], {
      catalog: `/AcroForm << /XFA 8 0 R /Fields [${fields}] >>`, page: "/Annots [7 0 R]",
      extra: [Buffer.from(`<< /Type /Annot /F 4 ${field("(Example applicant)")} >>`), Buffer.from("<< /Length 6 >>\nstream\n<xdp/>\nendstream")],
    });
    serve(build(""));
    expect((await run()).output).toMatchObject({ pages_incomplete: 1, truncated: true });
    serve(build("7 0 R"));
    expect((await run()).output).toMatchObject({ text: "Printed part of the form\nExample applicant", pages_incomplete: 0, truncated: false });
  });

  it("counts pages without text, so a partly scanned document shows", async () => {
    serve(pdf([lines("A cover page with text"), deflateSync(""), deflateSync("")]));
    expect((await run()).output).toMatchObject({ page_count: 3, pages_read: 3, pages_without_text: 2, truncated: false });
  });

  it("stops at the page limit and says so", async () => {
    serve(pdf(Array.from({ length: PDF_TEXT_LIMITS.maxPages + 5 }, (_, i) => lines(`Page number ${i + 1}`))));
    const { output } = await run();
    expect(output).toMatchObject({ page_count: 105, pages_read: 100, truncated: true });
    expect(output.text).toMatch(/Page number 100$/);
  });

  it("stops at the text limit and says so", async () => {
    // Small print: 60 lines of 500 characters fit on the page, so two pages pass the limit.
    const page = deflateSync(`BT /F1 1 Tf 2 TL 72 700 Td ${`(${"word ".repeat(100)}) Tj T* `.repeat(60)} ET`);
    serve(pdf([page, page, page, page]));
    const { output } = await run();
    expect(output).toMatchObject({ page_count: 4, pages_read: 2, truncated: true });
    expect((output.text as string).length).toBeLessThanOrEqual(PDF_TEXT_LIMITS.maxChars);
  });

  it("adds no PDF fields to a web page's answer", async () => {
    serve("<html lang='en'><title>A page</title><body><p>Text</p></body></html>", "text/html");
    expect(Object.keys((await run()).output)).toEqual(["text", "truncated", "total_characters", "next_start", "format", "title", "meta_description", "language", "url"]);
  });
});

describe("a PDF that cannot be read is refused, uncharged, with a reason", () => {
  it.each<[string, () => Buffer, RegExp]>([
    ["a scan with no text layer", () => pdf([deflateSync(""), deflateSync("")]), /^'url' must be a PDF with a text layer; this one holds little or no readable text.*'document-ocr' or 'pdf-extract'/],
    ["a scan with only a stamp", () => pdf([lines("p. 1"), lines("p. 2")]), /^'url' must be a PDF with a text layer/],
    ["one whose characters mostly have no meaning", () => pdf([deflateSync(`BT /F1 12 Tf 72 700 Td (Twelve letters) Tj ET BT /F2 12 Tf 72 600 Td <${"0001".repeat(40)}> Tj ET`)], { fonts: `/F2 ${standardMapFont("Identity-H", "Subset", "Identity")}` }), /^'url' must be a PDF whose text can be read; its pages are damaged or use a font.*'document-ocr' or 'pdf-extract'/],
    ["one whose only font cannot be loaded", () => pdf([deflateSync("BT /F2 12 Tf 72 600 Td <93FA967B> Tj ET")], { fonts: `/F2 ${standardMapFont("No-Such-Map-H", "MS-Gothic", "Japan1")}` }), /^'url' must be a PDF whose text can be read; its pages are damaged or use a font.*'document-ocr' or 'pdf-extract'/],
    ["a form whose only page asks for Adobe's software", () => pdf([lines("Please wait... If this message is not eventually replaced", "your PDF viewer may not be able to display this type of document.")], { catalog: "/AcroForm << /XFA 7 0 R /Fields [] >>", extra: [Buffer.from("<< /Length 6 >>\nstream\n<xdp/>\nendstream")] }), /^'url' must be a PDF that holds its own text; this one is an interactive \(XFA\) form/],
    ["one that needs a password", () => NEEDS_PASSWORD, /^'url' must be a PDF that opens without a password\.$/],
    ["one whose author forbids copying", () => COPYING_FORBIDDEN, /^'url' must be a PDF whose author allows copying its text/],
    ["a truncated file", () => pdf([lines("Hello")]).subarray(0, 300), /^'url' must be a readable PDF; this file is damaged/],
    ["a web page sent with a PDF type", () => Buffer.from("<html>Please log in</html>"), /^'url' must be a readable PDF/],
  ])("%s", async (_name, build, message) => {
    serve(build());
    const error = await refusal(run());
    expect(error.message).toMatch(message);
    expect(refusalDetails(error)).toMatchObject({ field: "url", retryable: false });
    expect(isUserInputError(error.message)).toBe(true);
  });

  it("one over the size limit, by its declared length", async () => {
    safeFetchMock.mockResolvedValueOnce(new Response("%PDF-1.4", { headers: { "content-type": "application/pdf", "content-length": String(17 * 1024 * 1024) } }));
    expect((await refusal(run())).message).toBe("'url' must be a PDF that is 16.0MB or less (it declared 17.0MB).");
  });
});

describe("a hostile PDF cannot hurt the API", () => {
  const tooMuch = (what: string) => `'url' must be a PDF that can be read in a few seconds; this one ${what}.`;
  const endless = () => pdf([deflateSync("q ".repeat(20_000_000))]);

  it("one that inflates past the memory limit is refused, and the next document is read", async () => {
    // Deflated twice, so half a gigabyte is a few KB on the wire.
    const bomb = pdf([deflateSync(deflateSync(Buffer.alloc(512 * 1024 * 1024, " ")))], { filter: "[/FlateDecode /FlateDecode]" });
    expect(bomb.length).toBeLessThan(100_000);
    expect((await refusal(readPdfText(bomb))).message).toBe(tooMuch("needs too much memory"));
    expect((await readPdfText(pdf([lines("Still working")]))).text).toContain("Still working");
  }, 30_000);

  it("one that uses up its processor time is refused as too heavy", async () => {
    const saved = { ...PDF_TEXT_LIMITS };
    Object.assign(PDF_TEXT_LIMITS, { cpuSeconds: 1, timeoutMs: 25_000 });
    try {
      const error = await refusal(readPdfText(endless()));
      expect(error.message).toBe(tooMuch("takes too much time"));
      expect(refusalDetails(error)).toMatchObject({ retryable: false });
    } finally {
      Object.assign(PDF_TEXT_LIMITS, saved);
    }
  }, 30_000);

  it("one a busy server has not finished in time is killed and told to retry, without blocking the event loop", async () => {
    const saved = { ...PDF_TEXT_LIMITS };
    // Processor time to spare, so only the clock can end this one.
    Object.assign(PDF_TEXT_LIMITS, { cpuSeconds: 60, timeoutMs: 1_500 });
    const document = endless();
    const started = Date.now();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 50);
    try {
      expect(refusalDetails(await refusal(readPdfText(document)))).toMatchObject({ retryable: true, retry_after_seconds: 5 });
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      clearInterval(timer);
      Object.assign(PDF_TEXT_LIMITS, saved);
    }
    expect(ticks).toBeGreaterThan(10);
  }, 30_000);

  it("the child gets none of our settings, writes nothing, starts nothing and reads only the installed code", async () => {
    rmSync("/tmp/pdf-sandbox-probe", { force: true });
    vi.stubEnv("NODE_ENV", "test"); // the name the probe looks for
    try {
      const child = spawnReader(fileURLToPath(new URL("./__fixtures__/pdf-sandbox-probe.mjs", import.meta.url)));
      child.stdin.end();
      let [stdout, stderr] = ["", ""];
      child.stdout.on("data", (c) => { stdout += c; });
      child.stderr.on("data", (c) => { stderr += c; });
      await once(child, "close");
      expect(stdout, stderr).not.toBe("");
      expect(JSON.parse(stdout)).toEqual({ got: [], uid: childIdentity()?.uid ?? process.getuid!() });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(existsSync("/tmp/pdf-sandbox-probe")).toBe(false);
  });

  it("documents wait their turn; one too many is told to retry", async () => {
    const one = pdf([lines("Hello from the queue")]);
    const results = await Promise.allSettled(Array.from({ length: PDF_TEXT_LIMITS.maxQueued + 2 }, () => readPdfText(one)));
    const refused = results.filter((r) => r.status === "rejected");
    expect(refused).toHaveLength(1);
    expect(isCapabilityRefusal(refused[0].reason)).toBe(true);
    expect(refusalDetails(refused[0].reason)).toMatchObject({ retryable: true, retry_after_seconds: 5 });
  }, 30_000);

  it("the next in line outwaits one heavy document", () => {
    expect(PDF_TEXT_LIMITS.maxQueueWaitMs).toBeGreaterThan(PDF_TEXT_LIMITS.timeoutMs);
  });

  it("a document that waits too long is told to retry, and its place is given up", async () => {
    const saved = PDF_TEXT_LIMITS.maxQueueWaitMs;
    PDF_TEXT_LIMITS.maxQueueWaitMs = 20;
    try {
      const first = readPdfText(pdf([lines("The first document")]));
      expect(refusalDetails(await refusal(readPdfText(pdf([lines("The second one")]))))).toMatchObject({ retryable: true });
      expect((await first).text).toContain("The first document");
    } finally {
      PDF_TEXT_LIMITS.maxQueueWaitMs = saved;
    }
    expect((await readPdfText(pdf([lines("The third document")]))).text).toContain("The third document");
  }, 30_000);

  it("a reader that cannot start is our failure, not a refusal", async () => {
    const saved = PDF_TEXT_LIMITS.cpuSeconds;
    PDF_TEXT_LIMITS.cpuSeconds = NaN;
    try {
      const error = await readPdfText(pdf([lines("Hello")])).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect(isCapabilityRefusal(error)).toBe(false);
    } finally {
      PDF_TEXT_LIMITS.cpuSeconds = saved;
    }
  });
});
