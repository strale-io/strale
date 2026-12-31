/**
 * The text layer of a PDF, read outside the API process.
 *
 * A PDF is caller-supplied code for a parser: a 4 KB file can inflate to
 * gigabytes, and a page can be built to take minutes. The parser is pure
 * JavaScript (unpdf, a packaged Mozilla pdf.js), so a worker thread would keep
 * the event loop free, but a worker shares the API's memory, and on Node 22
 * stopping one at the wrong moment can end the whole process. So each PDF gets
 * its own child process, bounded by the kernel, as document-ocr's are:
 *
 *  - prlimit caps its memory (`--data`, which unlike `--as` ignores the address
 *    space Node reserves but never uses) and CPU time, with no core dump and no
 *    file writes; a wall-clock kill covers a server too busy to give it that;
 *  - it runs at nice 10, as the unprivileged OCR user when the API is root,
 *    with only a search path in its environment: a parser bug cannot read the API's keys;
 *  - Node's permission model lets it read the installed code (this public
 *    repository and its packages) and nothing else, and start no process or
 *    thread;
 *  - one runs at a time on this 1 GB box, with a short queue. Measured on
 *    2026-12-24: 0.3-1.3 s and 60-110 MB for ordinary documents, and never more
 *    than about 280 MB for files that inflate to 2 GB.
 *
 * No text recognition, no AI and no vendor: a scan has no text layer and is
 * refused with a pointer to the tools that read scans.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CapabilityRefusalError, inputRefusal } from "../../lib/capability-refusal.js";
import { createCappedTextSink } from "../../lib/resource-limits.js";
import { childIdentity } from "./ocr/engine.js";

export interface PdfTextLimits {
  maxPages: number;
  maxChars: number;
  softMs: number;
  /** Folder of the standard character maps, with a trailing slash. */
  cMapDir: string;
  /** Regular expression for characters that show some of a page's text could not be decoded. */
  unreadable: string;
}

export type PdfTextReply =
  | {
      ok: true;
      text: string;
      /** The text itself was cut at maxChars. */
      cut: boolean;
      pageCount: number;
      pagesRead: number;
      pagesWithoutText: number;
      /** Pages on which some or all of the text is known to be missing, undecodable or out of order. */
      pagesIncomplete: number;
      /** The document is an XFA form, alone or beside an ordinary one. */
      xfa: boolean;
      title: string | null;
      language: string | null;
    }
  | { ok: false; reason: "password" | "copying_not_allowed" | "unreadable" };

export const PDF_TEXT_LIMITS = {
  /** Pages read per call, from the first. */
  maxPages: 100,
  /** The same cut url-to-text applies to a web page. */
  maxChars: 50_000,
  /** No new page starts after this; what was read is returned. */
  softMs: 3_000,
  /** CPU time one document may use: past it, the document is too heavy. */
  cpuSeconds: 4,
  /** Wall clock. Reached first only when the server is too busy to give the child its CPU time. */
  timeoutMs: 7_000,
  maxDataBytes: 320 * 1024 * 1024,
  maxHeapMb: 128,
  /** Documents waiting for the one reader. */
  maxQueued: 4,
  /** Longer than timeoutMs, so one heavy document cannot turn away the next in line. */
  maxQueueWaitMs: 8_000,
};

/** What a font without a usable character map leaves behind: private-use and unassigned characters, U+FFFD and control characters. */
const UNMAPPED = "\\p{Co}\\p{Cn}\\ufffd\\u0000-\\u0008\\u000e-\\u001f";
/**
 * One of those makes a page incomplete. A single U+F000-F0FF does not: that is
 * how the bullets and ticks of Symbol and Wingdings arrive from an ordinary
 * word-processor file. Two in a row are lost words.
 */
const UNREADABLE = `(?![\\uf000-\\uf0ff])[${UNMAPPED}]|[\\uf000-\\uf0ff]{2}`;

/** What Adobe's forms software prints on the only page of a form that other readers cannot open. */
const XFA_PLACEHOLDER = /^\s*please wait\b/i;

/** Fewer letters and digits than this in the whole text is a scanner's stamp or nothing. A refusal is free, so lean to it. */
const MIN_TEXT_CHARS = 10;
const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 4_000;

const SCAN_TOOLS = "Use 'document-ocr' or 'pdf-extract' to read a scanned PDF.";

// ── one at a time ───────────────────────────────────────────────────────────

let running = false;
const waiting: Array<() => void> = [];

function busy(): CapabilityRefusalError {
  return new CapabilityRefusalError("The PDF reader is busy with other documents. Please retry in a few seconds.", {
    fix: "Send the same request again in a few seconds.",
    retryable: true,
    retry_after_seconds: 5,
    next_step: "Wait a few seconds, then retry this PDF.",
  });
}

function takeTurn(): Promise<void> {
  if (!running) {
    running = true;
    return Promise.resolve();
  }
  if (waiting.length >= PDF_TEXT_LIMITS.maxQueued) return Promise.reject(busy());
  return new Promise((resolve, reject) => {
    const turn = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(turn), 1);
      reject(busy());
    }, PDF_TEXT_LIMITS.maxQueueWaitMs);
    waiting.push(turn);
  });
}

function passTurn(): void {
  const next = waiting.shift();
  if (next) next();
  else running = false;
}

// ── the child ───────────────────────────────────────────────────────────────

/** This file is .ts under tsx and vitest, and .js in the build; the child sits beside it. */
function childEntry(): string {
  const self = fileURLToPath(import.meta.url);
  return join(dirname(self), `pdf-text-child${self.endsWith(".ts") ? ".ts" : ".js"}`);
}

const CMAP_DIR = fileURLToPath(new URL("../../../assets/pdf-cmaps/", import.meta.url));

/** The child gets a search path and nothing else of ours. */
const CHILD_ENV = { PATH: "/usr/local/bin:/usr/bin:/bin" };

/**
 * Start `entry` under every limit above. The only way a reader is started;
 * exported so the tests and scripts/ci/ocr-probe.mjs can put a probe in its place.
 */
export function spawnReader(entry = childEntry()): ChildProcessWithoutNullStreams {
  // The directory that holds node_modules: Node looks for package.json files on the way up to it.
  const parser = fileURLToPath(import.meta.resolve("unpdf"));
  const installRoot = parser.slice(0, parser.lastIndexOf(`${sep}node_modules${sep}`));
  const { maxPages, maxChars, softMs, maxDataBytes, cpuSeconds, maxHeapMb } = PDF_TEXT_LIMITS;
  return spawn("prlimit", [
    // Soft limit SIGXCPU, hard limit SIGKILL a second later: the signal says which limit it was.
    `--data=${maxDataBytes}`, `--cpu=${cpuSeconds}:${cpuSeconds + 1}`, "--core=0", "--fsize=0", "--",
    "nice", "-n", "10",
    process.execPath,
    `--max-old-space-size=${maxHeapMb}`,
    "--permission", `--allow-fs-read=${join(installRoot, "*")}`,
    "--disallow-code-generation-from-strings",
    entry, JSON.stringify({ maxPages, maxChars, softMs, cMapDir: CMAP_DIR, unreadable: UNREADABLE } satisfies PdfTextLimits),
  ], { env: CHILD_ENV, stdio: ["pipe", "pipe", "pipe"], ...(childIdentity() ?? {}) });
}

function tooHeavy(what: string): Error {
  return inputRefusal(
    `'url' must be a PDF that can be read in a few seconds; this one ${what}.`,
    "url",
    "Send 'url' as the address of a smaller or simpler PDF.",
  );
}

function runChild(data: Buffer): Promise<PdfTextReply> {
  return new Promise((resolve, reject) => {
    const child = spawnReader();
    const stdout = createCappedTextSink(MAX_STDOUT_BYTES);
    const stderr = createCappedTextSink(MAX_STDERR_BYTES);
    child.stdout.on("data", (c: Buffer) => { stdout.push(c); });
    child.stderr.on("data", (c: Buffer) => { stderr.push(c); });
    // A child that dies while we are still writing closes the pipe; "close" below reports it.
    child.stdin.on("error", () => undefined);
    let outOfTime = false;
    const timer = setTimeout(() => { outOfTime = true; child.kill("SIGKILL"); }, PDF_TEXT_LIMITS.timeoutMs);
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      // Every limit ends the child with a signal: our own kill (it did not get
      // its CPU time, so a retry can work), SIGXCPU (it used its CPU time), and
      // for memory SIGABRT, SIGTRAP or SIGSEGV from V8 or the kernel's SIGKILL.
      if (signal && outOfTime) reject(busy());
      else if (signal === "SIGXCPU") reject(tooHeavy("takes too much time"));
      else if (signal) reject(tooHeavy("needs too much memory"));
      else if (code === 0) {
        try {
          resolve(JSON.parse(stdout.value()) as PdfTextReply);
        } catch (err) {
          // degraded-ok: not swallowed; the call fails, unbilled, with this error.
          reject(new Error("The PDF reader returned an unreadable reply.", { cause: err }));
        }
      } else {
        // Ours, not the document's: the reader did not start or crashed.
        reject(new Error(`The PDF reader stopped with code ${code}: ${stderr.value().trim().slice(0, 300)}`));
      }
    });
    child.stdin.end(data);
  });
}

/** Letters and digits, against characters that could not be decoded. */
function hasTextLayer(text: string): boolean {
  const readable = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const unmapped = text.match(new RegExp(`[${UNMAPPED}]`, "gu"))?.length ?? 0;
  return readable >= MIN_TEXT_CHARS && readable > unmapped;
}

/** Read the text layer of a PDF, or refuse (uncharged) saying what is wrong with it. */
export async function readPdfText(data: Buffer): Promise<Extract<PdfTextReply, { ok: true }>> {
  await takeTurn();
  let reply: PdfTextReply;
  try {
    reply = await runChild(data);
  } finally {
    passTurn();
  }
  if (!reply.ok) {
    if (reply.reason === "password") {
      throw inputRefusal("'url' must be a PDF that opens without a password.", "url", "Send 'url' as the address of a PDF without password protection.");
    }
    if (reply.reason === "copying_not_allowed") {
      throw inputRefusal("'url' must be a PDF whose author allows copying its text; this one does not.", "url", "Send 'url' as the address of a PDF without copy protection.");
    }
    throw inputRefusal("'url' must be a readable PDF; this file is damaged or incomplete.", "url", "Check that the address returns a complete PDF file.");
  }
  if (reply.xfa && XFA_PLACEHOLDER.test(reply.text)) {
    throw inputRefusal(
      "'url' must be a PDF that holds its own text; this one is an interactive (XFA) form that only Adobe's software can show.",
      "url",
      "Open the form in Adobe Acrobat, print it to a new PDF, and send the address of that file.",
    );
  }
  if (!hasTextLayer(reply.text)) {
    if (reply.pagesIncomplete > 0) {
      throw inputRefusal(
        "'url' must be a PDF whose text can be read; its pages are damaged or use a font this tool cannot read. Use 'document-ocr' or 'pdf-extract' instead.",
        "url",
        "Send this address to the document-ocr tool, which reads the pages as images, or to pdf-extract.",
      );
    }
    const where = reply.pagesRead < reply.pageCount ? `the first ${reply.pagesRead} pages hold` : "this one holds";
    throw inputRefusal(
      `'url' must be a PDF with a text layer; ${where} little or no readable text, which usually means a scan. ${SCAN_TOOLS}`,
      "url",
      "Send this address to the document-ocr tool, which reads scanned pages, or to pdf-extract.",
    );
  }
  return reply;
}
