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
 *    space Node reserves but never uses) and CPU, with no core dump and no
 *    file writes; a wall-clock kill covers the rest;
 *  - it runs at nice 10, as the unprivileged OCR user when the API is root,
 *    with an empty environment: a parser bug cannot read the API's keys;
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
import { spawn } from "node:child_process";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CapabilityRefusalError, inputRefusal } from "../../lib/capability-refusal.js";
import { createCappedTextSink } from "../../lib/resource-limits.js";
import { childIdentity } from "./ocr/engine.js";

export interface PdfTextLimits { maxPages: number; maxChars: number; softMs: number }

export type PdfTextReply =
  | {
      ok: true;
      text: string;
      /** The text itself was cut at maxChars. */
      cut: boolean;
      pageCount: number;
      pagesRead: number;
      pagesWithoutText: number;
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
  softMs: 5_000,
  /** The child is killed after this, wall clock. */
  timeoutMs: 8_000,
  cpuSeconds: 8,
  maxDataBytes: 320 * 1024 * 1024,
  maxHeapMb: 128,
  /** Documents waiting for the one reader, and how long they may wait. */
  maxQueued: 4,
  maxQueueWaitMs: 5_000,
};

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

/** prlimit arguments that run `entry` under every limit above. Exported so a test can run a hostile one. */
export function childCommand(entry = childEntry()): string[] {
  // The directory that holds node_modules: Node looks for package.json files on the way up to it.
  const parser = fileURLToPath(import.meta.resolve("unpdf"));
  const installRoot = parser.slice(0, parser.lastIndexOf(`${sep}node_modules${sep}`));
  const { maxPages, maxChars, softMs, maxDataBytes, cpuSeconds, maxHeapMb } = PDF_TEXT_LIMITS;
  return [
    `--data=${maxDataBytes}`, `--cpu=${cpuSeconds}`, "--core=0", "--fsize=0", "--",
    "nice", "-n", "10",
    process.execPath,
    `--max-old-space-size=${maxHeapMb}`,
    "--permission", `--allow-fs-read=${join(installRoot, "*")}`,
    "--disallow-code-generation-from-strings",
    entry, JSON.stringify({ maxPages, maxChars, softMs } satisfies PdfTextLimits),
  ];
}

/** The child gets a search path and nothing else of ours. Exported for the test. */
export const CHILD_ENV = { PATH: "/usr/local/bin:/usr/bin:/bin" };

function runChild(data: Buffer): Promise<PdfTextReply> {
  return new Promise((resolve, reject) => {
    const child = spawn("prlimit", childCommand(), {
      env: CHILD_ENV,
      stdio: ["pipe", "pipe", "pipe"],
      ...(childIdentity() ?? {}),
    });
    const stdout = createCappedTextSink(MAX_STDOUT_BYTES);
    const stderr = createCappedTextSink(MAX_STDERR_BYTES);
    child.stdout.on("data", (c: Buffer) => { stdout.push(c); });
    child.stderr.on("data", (c: Buffer) => { stderr.push(c); });
    // A child that dies while we are still writing closes the pipe; "close" below reports it.
    child.stdin.on("error", () => undefined);
    const timer = setTimeout(() => child.kill("SIGKILL"), PDF_TEXT_LIMITS.timeoutMs);
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      // Every limit ends the child with a signal: SIGKILL (time), SIGXCPU
      // (CPU), SIGABRT or SIGTRAP (V8 out of memory).
      if (signal) {
        reject(inputRefusal(
          "'url' must be a PDF that can be read in a few seconds; this one takes too much time or memory.",
          "url",
          "Send 'url' as the address of a smaller or simpler PDF.",
        ));
      } else if (code === 0) {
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

/** Letters and digits, against characters a font without a usable character map leaves behind. */
function hasTextLayer(text: string): boolean {
  const readable = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const unmapped = text.match(/[\p{Co}\p{Cn}\ufffd\u0000-\u0008\u000e-\u001f]/gu)?.length ?? 0;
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
  if (!hasTextLayer(reply.text)) {
    const where = reply.pagesRead < reply.pageCount ? `the first ${reply.pagesRead} pages hold` : "this one holds";
    throw inputRefusal(
      `'url' must be a PDF with a text layer; ${where} little or no text, which usually means a scan. ${SCAN_TOOLS}`,
      "url",
      "Send this address to the document-ocr tool, which reads scanned pages, or to pdf-extract.",
    );
  }
  return reply;
}
