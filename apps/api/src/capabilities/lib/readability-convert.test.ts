/**
 * R1: the HTML conversion runs off the event loop under a wall-clock limit.
 *
 * The #964 review found pages that pass every markup limit and still take
 * 10-80 s to convert (10k flat <div>: 9.4 s in Readability). Run on the main
 * thread, that time blocks every other request. These tests hold that the
 * API stays responsive while such a page is converted, that the page is
 * refused at the limit, and that the converter recovers afterwards.
 */
import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { logWarn } from "../../lib/log.js";
import { ResourceLimitError } from "../../lib/resource-limits.js";
import { runAsCaller } from "../../lib/caller-scope.js";
import { refusalDetails } from "../../lib/capability-refusal.js";
import { HtmlTooComplexError } from "./html-parse-bound.js";
import {
  convertHtmlToMarkdownSync,
  postProcessMarkdown,
} from "./readability-convert-sync.js";
import {
  __callerCooldownCountForTests,
  assertConverterAvailableForCaller,
  __coolDownCallerForTests,
  __setWorkerFactoryForTests,
  boundInput,
  CONVERSION_LIMITS,
  ConversionBusyError,
  ConversionCallerCooldownError,
  htmlToCleanMarkdown,
  stopConversionWorkers,
} from "./readability-convert.js";

vi.mock("../../lib/log.js", async (original) => {
  const actual = await original<typeof import("../../lib/log.js")>();
  return { ...actual, logWarn: vi.fn(actual.logWarn) };
});

const DEFAULTS = { ...CONVERSION_LIMITS };
const URL_ = "https://example.test/a";

/** Within every markup limit, but Readability needs seconds for it. */
const SLOW_PAGE = `<html><body>${"<div>a short line of text</div>".repeat(
  10_000
)}</body></html>`;
const ARTICLE = `<html><head><title>T</title></head><body><article><h1>Heading</h1>${"<p>Readable words that a person would want in the Markdown output, long enough to count.</p>".repeat(
  40
)}</article></body></html>`;

/** A fake worker that, like the real one, says once that it has loaded. */
class LoadedWorker extends EventEmitter {
  constructor() {
    super();
    queueMicrotask(() => this.emit("message", { ready: true }));
  }
}

/**
 * Starts the real worker, so that a short limit set afterwards measures a
 * conversion and not the worker's start-up.
 */
async function warmUp(): Promise<void> {
  await htmlToCleanMarkdown("<p>warm up</p>", URL_);
}

/** Longest gap between ticks of a 10 ms interval while `work` runs. */
async function maxEventLoopGap<T>(
  work: () => Promise<T>
): Promise<{ gap: number; value: T | undefined; error: unknown }> {
  let last = performance.now();
  let gap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }, 10);
  // Let the interval tick once more after `work` settles: a synchronous block
  // that ends with the settle is only seen by the tick after it (F5 of the
  // second R1 review).
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 30));
    clearInterval(timer);
  };
  try {
    const value = await work();
    await settle();
    return { gap, value, error: null };
  } catch (error) {
    await settle();
    return { gap, value: undefined, error };
  }
}

beforeAll(warmUp, 30_000);
afterEach(async () => {
  __setWorkerFactoryForTests(null);
  Object.assign(CONVERSION_LIMITS, DEFAULTS);
  await stopConversionWorkers();
});
afterAll(stopConversionWorkers);

describe("htmlToCleanMarkdown in a worker", () => {
  it("serves five pages from one caller exactly as the global queue did", async () => {
    await stopConversionWorkers();
    class HeldWorker extends LoadedWorker {
      messages: Array<{ id: number }> = [];
      unref() {}
      postMessage(message: { id: number }) {
        this.messages.push(message);
      }
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    const worker = new HeldWorker();
    __setWorkerFactoryForTests((() => worker) as never);
    try {
      const pages = Array.from({ length: 5 }, (_, i) =>
        runAsCaller("ip:solo", () => htmlToCleanMarkdown(`<p>${i}</p>`, URL_))
      );
      for (let i = 0; i < pages.length; i++) {
        const message = worker.messages[i]!;
        expect(message).toBeDefined();
        worker.emit("message", {
          id: message.id,
          ok: true,
          result: { markdown: String(i), title: "", usedReadability: false },
        });
        await expect(pages[i]).resolves.toMatchObject({ markdown: String(i) });
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      __setWorkerFactoryForTests(null);
      await stopConversionWorkers();
    }
  });

  it("evicts A's newest queued page and dispatches B next when A filled the queue", async () => {
    await stopConversionWorkers();
    class HeldWorker extends LoadedWorker {
      messages: Array<{ id: number }> = [];
      unref() {}
      postMessage(message: { id: number }) {
        this.messages.push(message);
      }
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    const worker = new HeldWorker();
    __setWorkerFactoryForTests((() => worker) as never);
    const outcomes: Array<Promise<unknown>> = [];
    try {
      const pagesA = Array.from({ length: 5 }, (_, i) =>
        runAsCaller("ip:a", () => htmlToCleanMarkdown(`<p>a${i}</p>`, URL_))
      );
      outcomes.push(
        ...pagesA.map((promise) => promise.catch((error) => error))
      );
      const pageB = runAsCaller("ip:b", () =>
        htmlToCleanMarkdown("<p>b</p>", URL_)
      );
      outcomes.push(pageB.catch((error) => error));
      await expect(outcomes[4]).resolves.toBeInstanceOf(ConversionBusyError);

      worker.emit("message", {
        id: worker.messages[0]!.id,
        ok: true,
        result: { markdown: "a0", title: "", usedReadability: false },
      });
      await expect(pagesA[0]).resolves.toMatchObject({ markdown: "a0" });
      await new Promise((resolve) => setImmediate(resolve));
      expect(worker.messages[1]).toBeDefined();
      worker.emit("message", {
        id: worker.messages[1]!.id,
        ok: true,
        result: { markdown: "b", title: "", usedReadability: false },
      });
      await expect(pageB).resolves.toMatchObject({ markdown: "b" });
    } finally {
      await stopConversionWorkers();
      await Promise.all(outcomes);
      __setWorkerFactoryForTests(null);
    }
  });

  it("dispatches queued caller buckets A, B, C, A in round-robin order", async () => {
    await stopConversionWorkers();
    class HeldWorker extends LoadedWorker {
      messages: Array<{ id: number; html: string }> = [];
      unref() {}
      postMessage(message: { id: number; html: string }) {
        this.messages.push(message);
      }
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    const worker = new HeldWorker();
    __setWorkerFactoryForTests((() => worker) as never);
    const prime = htmlToCleanMarkdown("<p>prime</p>", URL_);
    const jobs = ["a", "a", "b", "c"].map((key, i) =>
      runAsCaller(`ip:rr-${key}`, () =>
        htmlToCleanMarkdown(`<p>${key}${i}</p>`, URL_)
      )
    );
    try {
      worker.emit("message", {
        id: worker.messages[0]!.id,
        ok: true,
        result: { markdown: "prime", title: "", usedReadability: false },
      });
      await prime;
      const reachedWorker: string[] = [];
      for (const expected of ["a", "b", "c", "a"]) {
        await new Promise((resolve) => setImmediate(resolve));
        const message = worker.messages.at(-1)!;
        reachedWorker.push(/<p>([a-z])/.exec(message.html)![1]!);
        worker.emit("message", {
          id: message.id,
          ok: true,
          result: { markdown: expected, title: "", usedReadability: false },
        });
      }
      expect(reachedWorker).toEqual(["a", "b", "c", "a"]);
      await expect(Promise.all(jobs)).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ markdown: "a" }),
          expect.objectContaining({ markdown: "b" }),
          expect.objectContaining({ markdown: "c" }),
        ])
      );
    } finally {
      await stopConversionWorkers();
      __setWorkerFactoryForTests(null);
    }
  });

  it("unkeyed pages neither evict nor are evicted", async () => {
    await stopConversionWorkers();
    class HeldWorker extends LoadedWorker {
      unref() {}
      postMessage() {}
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    __setWorkerFactoryForTests((() => new HeldWorker()) as never);
    CONVERSION_LIMITS.maxQueued = 2;
    const all: Array<Promise<unknown>> = [];
    try {
      all.push(
        htmlToCleanMarkdown("<p>running</p>", URL_).catch((error) => error)
      );
      all.push(htmlToCleanMarkdown("<p>u1</p>", URL_).catch((error) => error));
      all.push(htmlToCleanMarkdown("<p>u2</p>", URL_).catch((error) => error));
      await expect(
        runAsCaller("ip:new", () => htmlToCleanMarkdown("<p>keyed</p>", URL_))
      ).rejects.toBeInstanceOf(ConversionBusyError);
      await stopConversionWorkers();

      all.length = 0;
      all.push(
        runAsCaller("ip:running", () =>
          htmlToCleanMarkdown("<p>running</p>", URL_)
        ).catch((error) => error)
      );
      all.push(
        runAsCaller("ip:a", () => htmlToCleanMarkdown("<p>a1</p>", URL_)).catch(
          (error) => error
        )
      );
      all.push(
        runAsCaller("ip:a", () => htmlToCleanMarkdown("<p>a2</p>", URL_)).catch(
          (error) => error
        )
      );
      await expect(
        htmlToCleanMarkdown("<p>unkeyed</p>", URL_)
      ).rejects.toBeInstanceOf(ConversionBusyError);
    } finally {
      await stopConversionWorkers();
      await Promise.all(all);
      __setWorkerFactoryForTests(null);
    }
  });

  it("clears an evicted page's queue timer so it rejects only once", async () => {
    await stopConversionWorkers();
    vi.useFakeTimers();
    class HeldWorker extends LoadedWorker {
      unref() {}
      postMessage() {}
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    __setWorkerFactoryForTests((() => new HeldWorker()) as never);
    CONVERSION_LIMITS.timeoutMs = 100_000;
    let rejections = 0;
    const pages = Array.from({ length: 5 }, (_, i) =>
      runAsCaller("ip:timer-a", () =>
        htmlToCleanMarkdown(`<p>${i}</p>`, URL_)
      ).catch((error) => {
        rejections++;
        return error;
      })
    );
    const admitted = runAsCaller("ip:timer-b", () =>
      htmlToCleanMarkdown("<p>b</p>", URL_)
    ).catch((error) => error);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(rejections).toBe(1);
      await vi.advanceTimersByTimeAsync(CONVERSION_LIMITS.maxQueueWaitMs + 1);
      expect(rejections).toBe(4); // three remaining A pages expire; evicted A does not reject again
    } finally {
      await stopConversionWorkers();
      await Promise.all([...pages, admitted]);
      __setWorkerFactoryForTests(null);
      vi.useRealTimers();
    }
  });

  it("cools down only after the production-duration timer expires", async () => {
    await stopConversionWorkers();
    vi.useFakeTimers();
    class NeverWorker extends LoadedWorker {
      unref() {}
      postMessage() {}
      terminate() {
        this.emit("exit", 1);
        return Promise.resolve(1);
      }
    }
    __setWorkerFactoryForTests((() => new NeverWorker()) as never);
    try {
      const timedOut = runAsCaller("ip:cool", () =>
        htmlToCleanMarkdown("<p>a</p>", URL_)
      );
      const handled = timedOut.catch((error) => error);
      await vi.advanceTimersByTimeAsync(CONVERSION_LIMITS.timeoutMs);
      await expect(handled).resolves.toBeInstanceOf(HtmlTooComplexError);
      await expect(
        runAsCaller("ip:cool", () => htmlToCleanMarkdown("<p>a</p>", URL_))
      ).rejects.toBeInstanceOf(ConversionCallerCooldownError);
      const other = runAsCaller("ip:not-cool", () =>
        htmlToCleanMarkdown("<p>b</p>", URL_)
      );
      const otherHandled = other.catch((error) => error);
      await vi.advanceTimersByTimeAsync(CONVERSION_LIMITS.timeoutMs);
      await expect(otherHandled).resolves.toBeInstanceOf(HtmlTooComplexError);
      await vi.advanceTimersByTimeAsync(
        CONVERSION_LIMITS.callerCooldownMs - CONVERSION_LIMITS.timeoutMs
      );
      await expect(
        runAsCaller("ip:cool", async () => assertConverterAvailableForCaller())
      ).resolves.toBeUndefined();
    } finally {
      await stopConversionWorkers();
      __setWorkerFactoryForTests(null);
      vi.useRealTimers();
    }
  });

  it("a quick tooComplex worker reply does not cool down its caller", async () => {
    await stopConversionWorkers();
    class RefusingWorker extends LoadedWorker {
      unref() {}
      postMessage(message: { id: number }) {
        queueMicrotask(() =>
          this.emit("message", {
            id: message.id,
            ok: false,
            tooComplex: true,
            message: "too many tags",
          })
        );
      }
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    __setWorkerFactoryForTests((() => new RefusingWorker()) as never);
    try {
      await expect(
        runAsCaller("ip:quick", () => htmlToCleanMarkdown("<p>a</p>", URL_))
      ).rejects.toBeInstanceOf(HtmlTooComplexError);
      await expect(
        runAsCaller("ip:quick", () => htmlToCleanMarkdown("<p>b</p>", URL_))
      ).rejects.toBeInstanceOf(HtmlTooComplexError);
    } finally {
      __setWorkerFactoryForTests(null);
      await stopConversionWorkers();
    }
  });

  it("releases a keyed caller after every completion path except worker out-of-memory", async () => {
    await stopConversionWorkers();
    type Mode = "success" | "too-complex" | "crash" | "held" | "oom";
    class PathWorker extends LoadedWorker {
      constructor(private readonly mode: Mode) {
        super();
      }
      unref() {}
      postMessage(message: { id: number }) {
        if (this.mode === "held") return;
        queueMicrotask(() => {
          if (this.mode === "success") {
            this.emit("message", {
              id: message.id,
              ok: true,
              result: { markdown: "ok", title: "", usedReadability: false },
            });
          } else if (this.mode === "too-complex") {
            this.emit("message", {
              id: message.id,
              ok: false,
              tooComplex: true,
              message: "too many tags",
            });
          } else {
            const error = new Error(
              this.mode === "oom"
                ? "Worker terminated due to reaching memory limit"
                : "worker crashed"
            ) as Error & { code?: string };
            if (this.mode === "oom") error.code = "ERR_WORKER_OUT_OF_MEMORY";
            this.emit("error", error);
            this.emit("exit", 1);
          }
        });
      }
      terminate() {
        this.emit("exit", 0);
        return Promise.resolve(0);
      }
    }
    const available = (caller: string) =>
      runAsCaller(caller, async () => assertConverterAvailableForCaller());
    const run = async (caller: string, mode: Mode) => {
      await stopConversionWorkers();
      __setWorkerFactoryForTests((() => new PathWorker(mode)) as never);
      return runAsCaller(caller, () => htmlToCleanMarkdown("<p>a</p>", URL_));
    };
    try {
      await expect(run("ip:path-success", "success")).resolves.toMatchObject({
        markdown: "ok",
      });
      await expect(available("ip:path-success")).resolves.toBeUndefined();

      await expect(
        run("ip:path-too-complex", "too-complex")
      ).rejects.toBeInstanceOf(HtmlTooComplexError);
      await expect(available("ip:path-too-complex")).resolves.toBeUndefined();

      await expect(run("ip:path-crash", "crash")).rejects.toThrow("failed");
      await expect(available("ip:path-crash")).resolves.toBeUndefined();

      await stopConversionWorkers();
      __setWorkerFactoryForTests((() => new PathWorker("held")) as never);
      const stopped = runAsCaller("ip:path-stop", () =>
        htmlToCleanMarkdown("<p>a</p>", URL_)
      );
      await stopConversionWorkers();
      await expect(stopped).rejects.toBeInstanceOf(ConversionBusyError);
      await expect(available("ip:path-stop")).resolves.toBeUndefined();

      await stopConversionWorkers();
      __setWorkerFactoryForTests(() => {
        throw new Error("spawn failed");
      });
      await expect(
        runAsCaller("ip:path-spawn", () =>
          htmlToCleanMarkdown("<p>a</p>", URL_)
        )
      ).rejects.toThrow("could not start");
      await expect(available("ip:path-spawn")).resolves.toBeUndefined();

      await expect(run("ip:path-oom", "oom")).rejects.toBeInstanceOf(
        HtmlTooComplexError
      );
      await expect(available("ip:path-oom")).rejects.toBeInstanceOf(
        ConversionCallerCooldownError
      );
    } finally {
      __setWorkerFactoryForTests(null);
      await stopConversionWorkers();
    }
  });

  it("derives busy refusal retry seconds from the converter limit", () => {
    CONVERSION_LIMITS.busyRetryAfterMs = 7_000;
    expect(refusalDetails(new ConversionBusyError())).toMatchObject({
      retry_after_seconds: 7,
    });
  });

  it("bounds caller cooldown bookkeeping at 10,000 entries", () => {
    for (let i = 0; i < 10_001; i++) __coolDownCallerForTests(`bounded:${i}`);
    expect(__callerCooldownCountForTests()).toBe(10_000);
  });
  it("returns exactly what the in-process conversion returns", async () => {
    expect(await htmlToCleanMarkdown(ARTICLE, URL_)).toEqual(
      convertHtmlToMarkdownSync(ARTICLE, URL_)
    );
  });

  it("keeps the event loop responsive on a slow page and refuses it at the time limit", async () => {
    await warmUp();
    CONVERSION_LIMITS.timeoutMs = 1_500;
    const started = performance.now();
    const { gap, error } = await maxEventLoopGap(() =>
      htmlToCleanMarkdown(SLOW_PAGE, URL_)
    );
    const ms = performance.now() - started;
    expect(error).toBeInstanceOf(HtmlTooComplexError);
    expect((error as ResourceLimitError).isCapabilityRefusal).toBe(true);
    expect((error as Error).message).toMatch(/did not finish within 1.5 s/);
    expect(ms).toBeLessThan(3_000);
    // In-process, the whole conversion is one gap of several seconds.
    expect(gap).toBeLessThan(250);
  }, 20_000);

  it("recovers after terminating a worker: the next page converts", async () => {
    await warmUp();
    CONVERSION_LIMITS.timeoutMs = 1_000;
    await expect(htmlToCleanMarkdown(SLOW_PAGE, URL_)).rejects.toBeInstanceOf(
      HtmlTooComplexError
    );
    CONVERSION_LIMITS.timeoutMs = DEFAULTS.timeoutMs;
    const result = await htmlToCleanMarkdown(ARTICLE, URL_);
    expect(result.markdown).toContain("# Heading");
  }, 30_000);

  it("refuses at once when the queue is full, and never bills it", async () => {
    await stopConversionWorkers();
    CONVERSION_LIMITS.workers = 1;
    await warmUp();
    CONVERSION_LIMITS.maxQueued = 1;
    CONVERSION_LIMITS.timeoutMs = 1_000;
    const running = htmlToCleanMarkdown(SLOW_PAGE, URL_); // takes the only worker
    const queued = htmlToCleanMarkdown(ARTICLE, URL_); // waits
    await expect(htmlToCleanMarkdown(ARTICLE, URL_)).rejects.toBeInstanceOf(
      ConversionBusyError
    );
    const busy = new ConversionBusyError();
    expect(busy).toBeInstanceOf(ResourceLimitError);
    expect(busy.isCapabilityRefusal).toBe(true);
    await expect(running).rejects.toBeInstanceOf(HtmlTooComplexError);
    CONVERSION_LIMITS.timeoutMs = DEFAULTS.timeoutMs;
    expect((await queued).markdown).toContain("# Heading");
    await stopConversionWorkers();
  }, 30_000);

  it("the gap helper sees a block that ends as the work settles", async () => {
    // Guards the helper itself: an in-process conversion is exactly this shape.
    const { gap } = await maxEventLoopGap(async () => {
      await new Promise((r) => setTimeout(r, 15));
      const end = performance.now() + 400;
      while (performance.now() < end) {
        /* block */
      }
    });
    expect(gap).toBeGreaterThan(300);
  });

  it("strips links and images in the worker, with the same result as in-process", async () => {
    const page = ARTICLE.replace(
      "</article>",
      '<p>See <a href="https://example.test/x">the docs</a> and <img src="https://example.test/i.png" alt="pic"></p></article>'
    );
    const expected = convertHtmlToMarkdownSync(page, URL_);
    const options = { includeLinks: false, includeImages: false };
    const got = await htmlToCleanMarkdown(page, URL_, options);
    expect(got.markdown).toBe(postProcessMarkdown(expected.markdown, options));
    expect(got.markdown).toContain("See the docs");
    expect(got.markdown).not.toContain("](");
  });

  it("keeps the event loop free while stripping links from a flood of '['", async () => {
    // 60,000 "[" in a <pre> reach the Markdown unescaped; the link regex then
    // rescans from every "[": about 1 s on the main thread before the move.
    const page = `<html><body><p>${"Readable words for the intro. ".repeat(
      10
    )}</p><pre>${"[".repeat(60_000)}</pre></body></html>`;
    const { gap, error } = await maxEventLoopGap(() =>
      htmlToCleanMarkdown(page, URL_, { includeLinks: false })
    );
    expect(error).toBeNull();
    expect(gap).toBeLessThan(250);
  }, 20_000);

  it("cuts input past maxInputChars at a tag boundary", () => {
    CONVERSION_LIMITS.maxInputChars = 20;
    expect(boundInput("<p>short</p>")).toBe("<p>short</p>");
    expect(boundInput("<p>aaaa</p><p>bbbbbbbbbbbbbb</p>")).toBe("<p>aaaa</p>");
  });

  it("cuts a long run of text at the limit rather than at a much earlier tag", () => {
    // Third R1 review, M1: "<p>" and 15 MB of words kept only "<html><body>".
    CONVERSION_LIMITS.maxInputChars = 200_000;
    const html = `<html><body><p>${"word ".repeat(100_000)}</p></body></html>`;
    const cut = boundInput(html);
    expect(cut.length).toBe(200_000);
    expect(cut.startsWith("<html><body><p>word word")).toBe(true);
  });

  it("never splits a surrogate pair at the cut", () => {
    CONVERSION_LIMITS.maxInputChars = 101;
    const html = `<p>${"x".repeat(97)}😀😀😀</p>`; // the emoji starts at index 100
    const cut = boundInput(html);
    expect(cut.length).toBe(100);
    expect(cut.endsWith("x")).toBe(true);
  });

  it("a worker that cannot start fails its job with a plain message, and the next job works", async () => {
    await stopConversionWorkers();
    __setWorkerFactoryForTests(() => {
      throw new Error(
        "readability worker missing at /app/dist/capabilities/lib/readability-worker.js"
      );
    });
    const error = await htmlToCleanMarkdown(ARTICLE, URL_).catch((e) => e);
    expect((error as Error).message).toBe(
      "The page converter could not start. Please retry later."
    );
    expect((error as Error).message).not.toContain("/app/");
    __setWorkerFactoryForTests(null);
    const ok = await htmlToCleanMarkdown(ARTICLE, URL_);
    expect(ok.markdown).toContain("# Heading");
  }, 30_000);

  it("the memory budget: one conversion at a time, heap sized for a 1 GB box", () => {
    // Fifth R1 review: memory per conversion follows the markup, not the size,
    // so two small hostile pages at once reached +605 MB.
    expect(CONVERSION_LIMITS.workers).toBe(1);
    expect(
      CONVERSION_LIMITS.maxOldGenerationSizeMb +
        CONVERSION_LIMITS.maxYoungGenerationSizeMb
    ).toBeLessThanOrEqual(512);
    expect(CONVERSION_LIMITS.maxInputChars).toBeLessThanOrEqual(
      2 * 1024 * 1024
    );
  });

  it("starts the next page only after a timed-out worker has exited", async () => {
    // Fifth R1 review, finding 4: the replacement started while the old worker
    // was still releasing its heap.
    await stopConversionWorkers();
    const spawnedAt: number[] = [];
    let exitedAt = 0;
    class SlowExitWorker extends LoadedWorker {
      unref() {}
      postMessage() {} // never answers
      terminate() {
        return new Promise<number>((resolve) =>
          setTimeout(() => {
            exitedAt = performance.now();
            this.emit("exit", 1);
            resolve(1);
          }, 300)
        );
      }
    }
    __setWorkerFactoryForTests((() => {
      spawnedAt.push(performance.now());
      return new SlowExitWorker();
    }) as never);
    CONVERSION_LIMITS.timeoutMs = 200;
    const first = htmlToCleanMarkdown("<p>a</p>", URL_);
    const second = htmlToCleanMarkdown("<p>b</p>", URL_);
    await expect(first).rejects.toBeInstanceOf(HtmlTooComplexError);
    await expect(second).rejects.toBeInstanceOf(HtmlTooComplexError);
    expect(spawnedAt.length).toBe(2);
    expect(exitedAt).toBeGreaterThan(0);
    expect(spawnedAt[1]).toBeGreaterThanOrEqual(exitedAt);
    __setWorkerFactoryForTests(null);
    await stopConversionWorkers();
  }, 30_000);

  it("frees the slot if a stopped worker never reports its exit", async () => {
    // Sixth R1 review, finding 3: with one worker, a lost "exit" would refuse
    // every page until a restart.
    await stopConversionWorkers();
    let spawned = 0;
    class SilentWorker extends LoadedWorker {
      unref() {}
      postMessage(msg: { id: number }) {
        if (spawned > 1)
          setImmediate(() =>
            this.emit("message", {
              id: msg.id,
              ok: true,
              result: { markdown: "ok", title: "", usedReadability: false },
            })
          );
      }
      terminate() {
        return new Promise<number>(() => {});
      } // never exits
    }
    __setWorkerFactoryForTests((() => {
      spawned++;
      return new SilentWorker();
    }) as never);
    CONVERSION_LIMITS.timeoutMs = 100;
    CONVERSION_LIMITS.exitWatchdogMs = 300;
    await expect(htmlToCleanMarkdown("<p>a</p>", URL_)).rejects.toBeInstanceOf(
      HtmlTooComplexError
    );
    const next = await htmlToCleanMarkdown("<p>b</p>", URL_);
    expect(next.markdown).toBe("ok");
    expect(spawned).toBe(2);
    __setWorkerFactoryForTests(null);
  }, 30_000);

  it("gives the caller a plain message when the worker fails, and keeps the detail in the log", async () => {
    // Sixth R1 review, finding 5.
    await stopConversionWorkers();
    class FailingWorker extends LoadedWorker {
      unref() {}
      postMessage() {
        setImmediate(() => {
          this.emit(
            "error",
            new Error("Cannot find module '/app/dist/secret/path.js'")
          );
          this.emit("exit", 1);
        });
      }
      terminate() {
        return Promise.resolve(1);
      }
    }
    __setWorkerFactoryForTests((() => new FailingWorker()) as never);
    const error = await htmlToCleanMarkdown("<p>a</p>", URL_).catch((e) => e);
    expect((error as Error).message).toBe(
      "The page converter failed. Please retry."
    );
    __setWorkerFactoryForTests(null);
    await stopConversionWorkers();
  }, 30_000);

  it("refuses a page that waits in the queue past maxQueueWaitMs", async () => {
    await stopConversionWorkers();
    CONVERSION_LIMITS.workers = 1;
    await warmUp();
    CONVERSION_LIMITS.timeoutMs = 3_000;
    CONVERSION_LIMITS.maxQueueWaitMs = 500;
    const running = htmlToCleanMarkdown(SLOW_PAGE, URL_);
    const started = performance.now();
    await expect(htmlToCleanMarkdown(ARTICLE, URL_)).rejects.toBeInstanceOf(
      ConversionBusyError
    );
    expect(performance.now() - started).toBeLessThan(2_000);
    await expect(running).rejects.toBeInstanceOf(HtmlTooComplexError);
    await stopConversionWorkers();
  }, 30_000);

  it("passes a markup refusal from the worker back as HtmlTooComplexError", async () => {
    const error = await htmlToCleanMarkdown(
      "<p>x".repeat(1_000_000),
      URL_
    ).catch((e) => e);
    expect(error).toBeInstanceOf(HtmlTooComplexError);
    expect((error as Error).message).toMatch(/too complex to convert safely/);
  }, 20_000);
});

/**
 * On Node 22, stopping a worker that is still loading its imports can end the
 * whole process. These tests hold that the converter waits for the worker to
 * say it has loaded, and what callers are told meanwhile.
 */
describe("a worker that is still loading is not stopped", () => {
  /** Loads, answers, fails and exits only when the test says so. */
  class LoadingWorker extends EventEmitter {
    terminated = 0;
    jobs: Array<{ id: number }> = [];
    unref() {}
    postMessage(job: { id: number }) {
      this.jobs.push(job);
    }
    terminate() {
      this.terminated++;
      return new Promise<number>((resolve) => this.once("exit", resolve));
    }
    ready() {
      this.emit("message", { ready: true });
    }
    answer(markdown: string) {
      const result = { markdown, title: "", usedReadability: false };
      this.emit("message", { id: this.jobs.at(-1)!.id, ok: true, result });
    }
  }

  let workers: LoadingWorker[] = [];
  let ownCaller = ""; // one per test: a cooldown outlives the test that caused it
  let tests = 0;
  const convert = (caller = ownCaller) =>
    runAsCaller(caller, () => htmlToCleanMarkdown("<p>a</p>", URL_)).catch(
      (error) => error
    );
  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const warnings = (label: string) =>
    vi.mocked(logWarn).mock.calls.filter((call) => call[0] === label).length;

  /** One page whose limit expired while its worker was still loading. */
  async function expireWhileLoading(): Promise<LoadingWorker> {
    const page = convert();
    await advance(CONVERSION_LIMITS.timeoutMs);
    expect(await page).toBeInstanceOf(ConversionBusyError);
    return workers[0]!;
  }

  beforeEach(async () => {
    await stopConversionWorkers();
    workers = [];
    ownCaller = `ip:loading-${++tests}`;
    vi.useFakeTimers();
    vi.mocked(logWarn).mockClear();
    __setWorkerFactoryForTests((() => {
      const worker = new LoadingWorker();
      workers.push(worker);
      return worker;
    }) as never);
  });
  afterEach(async () => {
    // Let every fake finish, so the shared clean-up has nothing to wait for.
    for (const worker of workers) {
      worker.ready();
      worker.emit("exit", 0);
    }
    vi.useRealTimers();
  });

  it("never stops a worker before it is ready, at the time limit or in stopConversionWorkers", async () => {
    void convert();
    await advance(CONVERSION_LIMITS.timeoutMs + 1_000);
    expect(workers[0]!.terminated).toBe(0);
    const stopping = stopConversionWorkers();
    await advance(1_000);
    expect(workers[0]!.terminated).toBe(0);
    workers[0]!.ready();
    expect(workers[0]!.terminated).toBe(1);
    workers[0]!.emit("exit", 1);
    await stopping;
  });

  it("refuses the page as busy at the limit, and stops the worker only once it is ready", async () => {
    const page = convert();
    let answered = false;
    void page.then(() => (answered = true));
    await advance(CONVERSION_LIMITS.timeoutMs - 1);
    expect(answered).toBe(false);
    await advance(1);
    const error = await page;
    expect(error).toBeInstanceOf(ConversionBusyError);
    expect(refusalDetails(error)).toMatchObject({ retryable: true });
    // The page was never looked at, so its caller is not cooled down.
    await expect(
      runAsCaller(ownCaller, async () => assertConverterAvailableForCaller())
    ).resolves.toBeUndefined();
    expect(warnings("readability-worker-slow-load")).toBe(1);

    const [worker] = workers;
    await advance(CONVERSION_LIMITS.loadWaitMs - 1);
    expect(worker!.terminated).toBe(0);
    worker!.ready();
    expect(worker!.terminated).toBe(1);

    // The slot frees on exit, not before, and the next page gets a new worker.
    const next = convert();
    await advance(1);
    expect(workers).toHaveLength(1);
    worker!.emit("exit", 1);
    await advance(1);
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    workers[1]!.answer("next");
    expect(await next).toMatchObject({ markdown: "next" });

    // Neither the fallback nor the exit watchdog fires afterwards.
    await advance(CONVERSION_LIMITS.loadWaitMs * 2);
    expect(worker!.terminated).toBe(1);
    expect(warnings("readability-worker-load-timeout")).toBe(0);
    expect(warnings("readability-worker-exit-timeout")).toBe(0);
  });

  it("starts the exit watchdog when the worker is stopped, not when the page is refused", async () => {
    const worker = await expireWhileLoading();
    await advance(CONVERSION_LIMITS.exitWatchdogMs * 2);
    expect(warnings("readability-worker-exit-timeout")).toBe(0);
    worker.ready();
    await advance(CONVERSION_LIMITS.exitWatchdogMs - 1);
    expect(warnings("readability-worker-exit-timeout")).toBe(0);
    await advance(1);
    expect(warnings("readability-worker-exit-timeout")).toBe(1);
    void convert();
    expect(workers).toHaveLength(2);
  });

  it("stops a loaded worker at the limit, as before", async () => {
    const page = convert();
    workers[0]!.ready();
    await advance(CONVERSION_LIMITS.timeoutMs - 1);
    expect(workers[0]!.terminated).toBe(0);
    await advance(1);
    expect(await page).toBeInstanceOf(HtmlTooComplexError);
    expect(workers[0]!.terminated).toBe(1);
    expect(await convert()).toBeInstanceOf(ConversionCallerCooldownError);
  });

  it("stops a worker that never loads after loadWaitMs, and says so in the log", async () => {
    const worker = await expireWhileLoading();
    await advance(CONVERSION_LIMITS.loadWaitMs - 1);
    expect(worker.terminated).toBe(0);
    expect(warnings("readability-worker-load-timeout")).toBe(0);
    await advance(1);
    expect(worker.terminated).toBe(1);
    expect(warnings("readability-worker-load-timeout")).toBe(1);
    // It never exits either: the watchdog frees the slot.
    await advance(CONVERSION_LIMITS.exitWatchdogMs);
    void convert();
    expect(workers).toHaveLength(2);
  });

  it("leaves a worker that fails while loading to exit by itself", async () => {
    const worker = await expireWhileLoading();
    worker.emit("error", new Error("cannot load"));
    await advance(1);
    void convert("ip:other");
    expect(workers).toHaveLength(1); // still waiting for the exit
    worker.emit("exit", 1);
    await advance(1);
    expect(workers).toHaveLength(2);
    workers[1]!.ready(); // so that any load timeout below is the first worker's
    await advance(CONVERSION_LIMITS.loadWaitMs * 2);
    expect(worker.terminated).toBe(0);
    expect(warnings("readability-worker-load-timeout")).toBe(0);
  });

  it("frees the slot when a worker that failed while loading never exits", async () => {
    const worker = await expireWhileLoading();
    worker.emit("error", new Error("cannot load"));
    await advance(CONVERSION_LIMITS.exitWatchdogMs);
    expect(warnings("readability-worker-exit-timeout")).toBe(1);
    void convert();
    expect(workers).toHaveLength(2);
    expect(worker.terminated).toBe(0);
  });

  it("frees the slot when the worker exits while loading", async () => {
    const worker = await expireWhileLoading();
    worker.emit("exit", 1);
    void convert();
    await advance(1);
    expect(workers).toHaveLength(2);
    workers[1]!.ready(); // so that any load timeout below is the first worker's
    await advance(CONVERSION_LIMITS.loadWaitMs * 2);
    expect(worker.terminated).toBe(0);
    expect(warnings("readability-worker-load-timeout")).toBe(0);
  });

  it("refuses queued and arriving pages at once while it waits for the worker to load", async () => {
    const first = convert("ip:first");
    await advance(CONVERSION_LIMITS.timeoutMs - 1);
    const queued = convert("ip:queued"); // could wait another 13 s in the queue
    await advance(1);
    expect(await first).toBeInstanceOf(ConversionBusyError);
    expect(await queued).toBeInstanceOf(ConversionBusyError);
    expect(await convert("ip:arriving")).toBeInstanceOf(ConversionBusyError);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.jobs).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(0);
  });

  it("stopConversionWorkers waits for a loading worker before stopping it", async () => {
    const page = convert();
    let stopped = false;
    const stopping = stopConversionWorkers().then(() => (stopped = true));
    expect(await page).toBeInstanceOf(ConversionBusyError);
    await advance(CONVERSION_LIMITS.loadWaitMs - 1);
    expect(workers[0]!.terminated).toBe(0);
    expect(stopped).toBe(false);
    workers[0]!.ready();
    expect(workers[0]!.terminated).toBe(1);
    await advance(0);
    expect(stopped).toBe(false);
    workers[0]!.emit("exit", 1);
    await stopping;
  });

  it("stopConversionWorkers during such a wait stops the worker once, when it is ready", async () => {
    const worker = await expireWhileLoading();
    const stopping = stopConversionWorkers();
    await advance(1_000);
    expect(worker.terminated).toBe(0);
    worker.ready();
    expect(worker.terminated).toBe(1);
    worker.emit("exit", 1);
    await stopping;
  });

  it("stopConversionWorkers ends even if the worker never loads or exits", async () => {
    void convert();
    let stopped = false;
    void stopConversionWorkers().then(() => (stopped = true));
    await advance(CONVERSION_LIMITS.loadWaitMs);
    expect(workers[0]!.terminated).toBe(1);
    await advance(CONVERSION_LIMITS.exitWatchdogMs - 1);
    expect(stopped).toBe(false);
    await advance(1);
    expect(stopped).toBe(true);
  });

  it("stopConversionWorkers returns when a loading worker fails by itself", async () => {
    void convert();
    const stopping = stopConversionWorkers();
    workers[0]!.emit("error", new Error("cannot load"));
    workers[0]!.emit("exit", 1);
    await stopping;
    expect(workers[0]!.terminated).toBe(0);
  });

  it("keeps the process up while it waits for a worker to load, but not for its exit", async () => {
    const timeouts = vi.spyOn(globalThis, "setTimeout");
    const hasRef = (ms: number) =>
      timeouts.mock.calls.flatMap((call, i) =>
        call[1] === ms
          ? [(timeouts.mock.results[i]!.value as NodeJS.Timeout).hasRef()]
          : []
      );
    try {
      const worker = await expireWhileLoading();
      expect(hasRef(CONVERSION_LIMITS.loadWaitMs)).toEqual([true]);
      worker.ready();
      expect(hasRef(CONVERSION_LIMITS.exitWatchdogMs)).toEqual([false]);
    } finally {
      timeouts.mockRestore();
    }
  });

  it("the real worker has loaded everything a conversion needs when it says it is ready", async () => {
    vi.useRealTimers();
    // The real worker file, with each message it posts also saying which
    // packages the thread has finished loading by then.
    const entry = new URL("./readability-worker.ts", import.meta.url).href;
    const tsx = import.meta.resolve("tsx/esm/api");
    const worker = new Worker(
      `const { parentPort } = require("node:worker_threads");
       const cache = require("node:module")._cache;
       const post = parentPort.postMessage.bind(parentPort);
       parentPort.postMessage = (message) =>
         post({ ...message, loaded: Object.keys(cache).filter((f) => cache[f].loaded) });
       import(${JSON.stringify(tsx)}).then((m) => {
         m.register();
         return import(${JSON.stringify(entry)});
       });`,
      { eval: true }
    );
    type Message = { ready?: true; ok?: boolean; loaded: string[] };
    const messages: Message[] = [];
    await new Promise<void>((resolve, reject) => {
      worker.on("error", reject);
      worker.on("message", (message: Message) => {
        messages.push(message);
        if (messages.length === 2) resolve();
      });
      worker.postMessage({ id: 1, html: ARTICLE, url: URL_ });
    });
    const [ready, reply] = messages;
    expect(ready!.ready).toBe(true);
    expect(reply!.ok).toBe(true);
    for (const name of ["jsdom", "@mozilla/readability", "turndown"])
      expect(
        ready!.loaded.some((file) => file.includes(`/node_modules/${name}/`)),
        `${name} loaded when ready`
      ).toBe(true);
    // Nothing is left to load for the conversion itself.
    const atReady = new Set(ready!.loaded);
    expect(reply!.loaded.filter((file) => !atReady.has(file))).toEqual([]);
    await worker.terminate();
  }, 30_000);

  it("the real worker says it is ready before it is stopped", async () => {
    vi.useRealTimers();
    __setWorkerFactoryForTests(null);
    const events: string[] = [];
    const { postMessage, terminate } = Worker.prototype;
    const post = vi
      .spyOn(Worker.prototype, "postMessage")
      .mockImplementation(function (this: Worker, ...args) {
        if (this.listenerCount("message") > 0 && events.length === 0) {
          events.push("page sent");
          this.prependListener("message", (m: { ready?: true }) => {
            if (m.ready) events.push("ready");
          });
        }
        return postMessage.apply(this, args);
      });
    const stop = vi
      .spyOn(Worker.prototype, "terminate")
      .mockImplementation(function (this: Worker) {
        events.push("stopped");
        return terminate.apply(this);
      });
    try {
      CONVERSION_LIMITS.timeoutMs = 1; // no worker loads this fast
      expect(await convert()).toBeInstanceOf(ConversionBusyError);
      expect(events).toEqual(["page sent"]);
      await stopConversionWorkers();
      expect(events).toEqual(["page sent", "ready", "stopped"]);
    } finally {
      post.mockRestore();
      stop.mockRestore();
    }
  }, 30_000);
});
