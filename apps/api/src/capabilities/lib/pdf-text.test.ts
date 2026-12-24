/**
 * url-to-text on PDFs, with the real parser in its real child process.
 *
 * Before 2026-12-24 every PDF was refused and the caller sent to pdf-extract.
 * The fixtures are built here or generated for this test; none is a real
 * document.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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
import { CHILD_ENV, PDF_TEXT_LIMITS, childCommand, readPdfText } from "./pdf-text.js";
import "../url-to-text.js";

/** A PDF with one page per content stream, Helvetica as F1, and optional catalogue and info entries. */
function pdf(pages: Buffer[], { filter = "/FlateDecode", catalog = "", info = "" } = {}): Buffer {
  const objects: Buffer[] = [
    Buffer.from(`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`),
    Buffer.from(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}] >>`),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.from(`<< ${info} >>`),
  ];
  pages.forEach((content, i) => {
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${6 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`));
    objects.push(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter ${filter} >>\nstream\n`), content, Buffer.from("\nendstream")]));
  });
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
      truncated: false,
    });
    expect(provenance).toMatchObject({ source: "http-get", extraction: "pdf-text-layer" });
  });

  it.each([["text/plain"], ["application/octet-stream"], ["application/x-pdf"], [null]])("recognises a PDF served as %s", async (type) => {
    serve(pdf([lines("Recognised by its first bytes")]), type);
    expect((await run()).output).toMatchObject({ source_type: "pdf", text: "Recognised by its first bytes" });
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

  it("leaves a web page's answer as it was", async () => {
    serve("<html lang='en'><title>A page</title><body><p>Text</p></body></html>", "text/html");
    expect(Object.keys((await run()).output)).toEqual(["text", "title", "meta_description", "language", "url"]);
  });
});

describe("a PDF that cannot be read is refused, uncharged, with a reason", () => {
  it.each<[string, () => Buffer, RegExp]>([
    ["a scan with no text layer", () => pdf([deflateSync(""), deflateSync("")]), /^'url' must be a PDF with a text layer; this one holds little or no text.*'document-ocr' or 'pdf-extract'/],
    ["a scan with only a stamp", () => pdf([lines("p. 1"), lines("p. 2")]), /^'url' must be a PDF with a text layer/],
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
  const tooMuch = /^'url' must be a PDF that can be read in a few seconds; this one takes too much time or memory\.$/;

  it("one that inflates past the memory limit is refused, and the next document is read", async () => {
    // Deflated twice, so half a gigabyte is a few KB on the wire.
    const bomb = pdf([deflateSync(deflateSync(Buffer.alloc(512 * 1024 * 1024, " ")))], { filter: "[/FlateDecode /FlateDecode]" });
    expect(bomb.length).toBeLessThan(100_000);
    expect((await refusal(readPdfText(bomb))).message).toMatch(tooMuch);
    expect((await readPdfText(pdf([lines("Still working")]))).text).toContain("Still working");
  }, 30_000);

  it("one that never finishes is killed at the time limit, without blocking the event loop", async () => {
    const saved = PDF_TEXT_LIMITS.timeoutMs;
    PDF_TEXT_LIMITS.timeoutMs = 1_500;
    const endless = pdf([deflateSync("q ".repeat(20_000_000))]);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 50);
    try {
      expect((await refusal(readPdfText(endless))).message).toMatch(tooMuch);
    } finally {
      clearInterval(timer);
      PDF_TEXT_LIMITS.timeoutMs = saved;
    }
    expect(ticks).toBeGreaterThan(10);
  }, 30_000);

  it("the child gets none of our settings, writes nothing, starts nothing and reads only the installed code", () => {
    expect(CHILD_ENV).toEqual({ PATH: "/usr/local/bin:/usr/bin:/bin" });
    const probe = fileURLToPath(new URL("./__fixtures__/pdf-sandbox-probe.mjs", import.meta.url));
    const { stdout, stderr } = spawnSync("prlimit", childCommand(probe), { env: CHILD_ENV, encoding: "utf8" });
    expect(stdout, stderr).toBe("[]");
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
