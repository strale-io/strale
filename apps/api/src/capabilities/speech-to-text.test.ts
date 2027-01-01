/**
 * speech-to-text against a speech service of the test's own, over real HTTP.
 * What the service really hears is tested in apps/speech/test_speech.py.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAiDescription } from "../lib/audit-helpers.js";
import { runAsCaller } from "../lib/caller-scope.js";
import { shouldCountAgainstCapability } from "../lib/execution-outcome.js";
import { inputForPersistence } from "../lib/never-persist-inputs.js";

const safeFetch = vi.fn();
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()), safeFetch: (...a: unknown[]) => safeFetch(...a),
}));

const { getDirectExecutor } = await import("./index.js");
const { LANGUAGES, MAX_MINUTES } = await import("./speech-to-text.js");
const exec = (input: Record<string, unknown>) => getDirectExecutor("speech-to-text")!(input);

const SECRET = "s".repeat(40);
const LINK = "https://files.example/talk.mp3";
const SOUND = Buffer.from("not really sound, but the service here does not listen");
const READING = {
  language: "en", heard_language: "en", confidence: 0.95, start_seconds: 0, covered_seconds: 12.34, speech_seconds: 10, total_seconds: 12.3, next_start_seconds: null, notes: [],
  segments: [{ start: 0.2, end: 4, text: "Hello there." }, { start: 5, end: 9, text: "How are you?" }],
};

let server: Server;
let asked: { path: string; auth?: string; body: Buffer }[] = [];
let free = true;
let hangUp: false | "at once" | "with the whole file" = false;
let reply: { status: number; body: unknown } = { status: 200, body: READING };

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("error", () => undefined);
    if (hangUp === "at once" && req.url !== "/ready") return void req.once("data", () => req.socket.resetAndDestroy());
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (hangUp && req.url !== "/ready") return void req.socket.resetAndDestroy();
      asked.push({ path: req.url!, auth: req.headers.authorization, body: Buffer.concat(chunks) });
      const r = req.url === "/ready" ? { status: 200, body: { free } } : reply;
      res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  asked = []; free = true; hangUp = false; reply = { status: 200, body: READING };
  vi.stubEnv("SPEECH_SERVICE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  vi.stubEnv("SPEECH_SERVICE_SECRET", SECRET);
  safeFetch.mockReset().mockImplementation(async () => new Response(SOUND, { headers: { "content-type": "audio/mpeg" } }));
});
const refused = (code: string, extra = {}) => { reply = { status: 422, body: { error: { code, ...extra } } }; };
const caught = async (input: Record<string, unknown>) => exec(input).then(() => { throw new Error("answered"); }, (e: Error & Record<string, unknown>) => e);

describe("speech-to-text", () => {
  it("[success] streams the file to the service and returns the text with times", async () => {
    const { output, provenance } = await exec({ url: LINK });
    expect(output).toEqual({
      text: "Hello there. How are you?", segments: READING.segments, language: "en", confidence: 0.95, start_seconds: 0,
      end_seconds: 12.3, speech_seconds: 10, total_seconds: 12.3, next_start_seconds: null, complete: true, notes: [],
    });
    expect(provenance.source).toMatch(/Parakeet.*CC BY 4\.0/);
    expect(JSON.stringify(provenance)).not.toContain("talk.mp3");
    expect(asked.map((a) => a.auth)).toEqual([`Bearer ${SECRET}`, `Bearer ${SECRET}`]);
    expect(asked[1].body.equals(SOUND)).toBe(true);
    expect(asked[1].path).toMatch(/^\/transcribe\?budget_seconds=26\d$/);
  });

  it("[success] sends an inline file, the language and the part asked for", async () => {
    reply.body = { ...READING, start_seconds: 900, next_start_seconds: 1804.2, total_seconds: 4000, notes: ["unheard"], unheard: { seconds: 21.6, start: 0, end: 0, unplaced: 21.6, between: 0, count: 0, places: [] } };
    const { output } = await exec({ audio_base64: SOUND.toString("base64"), language: "EN-us", start_seconds: 900 });
    expect(safeFetch).not.toHaveBeenCalled();
    expect(asked[1].body.equals(SOUND)).toBe(true);
    expect(asked[1].path).toContain("&language=en&start=900");
    expect(output).toMatchObject({ complete: false, next_start_seconds: 1804.2, end_seconds: 912.3 });
    expect((output.notes as string[])[0]).toBe("The file holds about 22 seconds less sound than it says, and does not show where. Any words in them are not in the text.");
  });

  it("[bad-input] refuses before asking anyone", async () => {
    for (const [input, why] of [
      [{}, /exactly one/], [{ url: LINK, audio_base64: "AAAA" }, /exactly one/],
      [{ url: "http://files.example/a.mp3" }, /https/], [{ url: "a.mp3" }, /https/],
      [{ url: LINK, language: "no" }, /'language' must be/], [{ url: LINK, start_seconds: -1 }, /'start_seconds' must be/],
      [{ url: LINK, start_seconds: "soon" }, /'start_seconds' must be/],
    ] as const) await expect(exec(input)).rejects.toThrow(why);
    expect(asked).toEqual([]);
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("[bad-input] refuses media platforms, also when a link leads there", async () => {
    for (const url of ["https://www.youtube.com/watch?v=x", "https://youtu.be/x", "https://YOUTUBE.com./x", "https://open.spotify.com/track/x", "https://vimeo.com/1"]) {
      await expect(exec({ url })).rejects.toThrow(/a file of your own; this tool does not take audio or video from/);
    }
    expect(asked).toEqual([]);
    await expect(exec({ url: "https://notyoutube.com/a.mp3" })).resolves.toBeTruthy();
    const moved = new Response(SOUND);
    Object.defineProperty(moved, "url", { value: "https://rr1.googlevideo.com/videoplayback" });
    safeFetch.mockResolvedValue(moved);
    asked = [];
    await expect(exec({ url: LINK })).rejects.toThrow(/googlevideo\.com/);
    expect(asked.map((a) => a.path)).toEqual(["/ready"]);
  });

  it("[not-found] says so when the link is dead, a web page or blocked", async () => {
    safeFetch.mockResolvedValue(new Response("gone", { status: 404 }));
    await expect(exec({ url: LINK })).rejects.toThrow(/'url' must be a link that opens; it answered HTTP 404/);
    safeFetch.mockResolvedValue(new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(exec({ url: LINK })).rejects.toThrow(/this address is a web page/);
    safeFetch.mockResolvedValue(new Response("no", { status: 403 }));
    await expect(exec({ url: LINK })).rejects.toThrow(/403/);
    expect(asked.every((a) => a.path === "/ready")).toBe(true);
  });

  it("[bad-input] stops a file over 100 MB, declared or not, and says which field", async () => {
    safeFetch.mockResolvedValue(new Response(SOUND, { headers: { "content-length": String(101 * 1024 * 1024) } }));
    await expect(exec({ url: LINK })).rejects.toThrow(/'url' must be 100\.0MB or less/);
    let sent = 0;
    const mb = new Uint8Array(1024 * 1024);
    safeFetch.mockResolvedValue(new Response(new ReadableStream({ pull: (c) => { sent++; c.enqueue(mb); } })));
    await expect(exec({ url: LINK })).rejects.toThrow(/'url' must be 100\.0MB or less/);
    expect(sent).toBeLessThan(110);
  });

  it("[bad-input] turns each of the service's reasons into words, uncharged", async () => {
    for (const [code, extra, why] of [
      ["too_long", { total_seconds: 3700 }, /at most 15 minutes long for one call; this file is about 62 minutes\. Send 'start_seconds' 0 .* \(5 calls, each charged\)/],
      ["too_long", { total_seconds: null }, /this file is longer/],
      ["start_past_end", { total_seconds: 60 }, /before the end of the file, which is 60 seconds/],
      ["no_audio_track", {}, /no audio track/],
      ["no_speech", { checked_seconds: 30 }, /no speech was found/],
      ["unsupported_language", { heard: "ja" }, /sounds like Japanese/],
      ["unsupported_language", { heard: "no", asked: "en" }, /in a language this tool reads; this recording sounds like Norwegian, not English\.$/],
      ["no_speech", { checked_seconds: 900, next_start_seconds: 1800 }, /no speech was found in this part of it\. The file goes on: send 'start_seconds' 1800 for the next part\.$/],
      ["not_understood", {}, /could not be made out/],
      ["not_understood", { next_start_seconds: 900.5 }, /send 'start_seconds' 900\.5/],
      ["not_whole", {}, /a file whose sound is all there; this one is damaged, or was made by putting several files .* check that it plays to the end\.$/],
      ["not_whole", { next_start_seconds: 900 }, /this part of this one is damaged.*send 'start_seconds' 900/],
      ["format", {}, /in one of these formats: MP3, M4A, MP4, MOV, WAV, FLAC, OGG \(Opus or Vorbis\), WebM or MKV\. This one is in another format/],
      ["unreadable", {}, /this one is damaged/],
      ["too_large", {}, /100 MB or less/],
    ] as const) {
      refused(code, extra);
      const err = await caught({ url: LINK });
      expect(err.message).toMatch(why);
      expect(err.isCapabilityRefusal, code).toBe(true);
    }
  });

  it("[upstream-failure] says our own service is missing, down, busy or broken, before touching the file", async () => {
    free = false;
    await expect(exec({ url: LINK })).rejects.toThrow(/busy with other files.*Nothing was charged/);
    vi.stubEnv("SPEECH_SERVICE_URL", "http://127.0.0.1:9");
    await expect(exec({ url: LINK })).rejects.toThrow(/could not be reached\. Nothing was charged/);
    vi.stubEnv("SPEECH_SERVICE_URL", "");
    await expect(exec({ url: LINK })).rejects.toThrow(/not running\. Nothing was charged/);
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("[success] says it when the recording sounds like another language, or not all of it is there", async () => {
    reply.body = { ...READING, notes: ["breaks_off", "no_end_mark", "no_length", "odd_clock", "trimmed", "more_tracks"], hidden_seconds: 4.5 };
    expect((await exec({ url: LINK })).output.notes).toEqual([
      "The file stops in the middle of a part, as after a download that broke off. Its end may be missing, and any words in it.",
      "The file does not say how long it should be. If its end was cut off, nothing in it shows that.",
      "The file does not say how long it should be. If a piece of it was lost, nothing in it shows that.",
      "The clock in the file does not start at 0, as when a live stream is saved. If its beginning is missing, nothing else in it shows that.",
      "The file says that 4.5 seconds of its sound are to be left out, as after trimming on a phone. They are not in the text.",
      "The file has more than one sound track. Only the first was read.",
    ]);
    reply.body = { ...READING, language: "de", notes: ["partly_unreadable", "other_language"] };
    const notes = (await exec({ url: LINK, language: "de" })).output.notes as string[];
    expect(notes[0]).toMatch(/parts of the sound are damaged/);
    expect(notes[1]).toBe("The recording may be in English and not in German. It was read as German, as you asked. If that is wrong, do not use this text.");
  });

  it("[success] says how many seconds have no sound, and where", async () => {
    const none = { seconds: 0, start: 0, end: 0, unplaced: 0, between: 0, count: 0, places: [] as [number, number][] };
    const why = "That sound is missing, was muted or was never recorded, and any words in it are not in the text.";
    const times = "Times in the answer count from where the file now begins.";
    for (const [unheard, note] of [
      [{ seconds: 8, start: 8 }, `About 8 seconds of this file have no sound at the start of the file. ${why} ${times}`],
      [{ seconds: 4, between: 4, count: 1, places: [[5.1, 9.1]] }, `About 4 seconds of this file have no sound at 5.1 to 9.1 seconds. ${why}`],
      [{ seconds: 6.1, between: 6.1, count: 12, places: [[0.4, 1], [11.4, 12]] }, `About 6.1 seconds of this file have no sound in 12 short gaps between 0.4 and 12 seconds. ${why}`],
      [{ seconds: 14.2, start: 8.2, between: 4, count: 2, places: [[5.1, 7.1], [8, 10]], end: 2 },
        `About 14 seconds of this file have no sound: 8.2 at the start of the file; 4 at 5.1 to 7.1, 8 to 10 seconds; 2 at the end of the file. ${why} ${times}`],
    ] as const) {
      reply.body = { ...READING, notes: ["unheard"], unheard: { ...none, ...unheard } };
      expect((await exec({ url: LINK })).output.notes).toEqual([note]);
    }
  });

  it("[upstream-failure] a service without room never counts against the tool, a lost one does", async () => {
    const counted = async (input: Record<string, unknown>) => { const e = await caught(input); return [e.message, shouldCountAgainstCapability(e)]; };
    free = false;
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/busy with other files/), false]);
    free = true;
    reply = { status: 429, body: { error: { code: "busy" } } };
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/busy with other files/), false]);
    hangUp = "at once";
    safeFetch.mockImplementation(async () => new Response(Buffer.alloc(8_000_000)));
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/busy with other files/), false]);
    // A service that breaks down over a file it has in full is not busy, and has to be found out.
    hangUp = "with the whole file";
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/it stopped before the file was read. Nothing was charged/), true]);
    expect(await counted({ audio_base64: SOUND.toString("base64") })).toEqual([expect.stringMatching(/it stopped before the file was read/), true]);
    hangUp = false;
    reply = { status: 504, body: { error: { code: "slow_link" } } };
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/the file arrived so slowly/), false]);
    vi.stubEnv("SPEECH_SERVICE_URL", "http://127.0.0.1:9");
    expect(await counted({ url: LINK })).toEqual([expect.stringMatching(/could not be reached/), true]);
  });

  it("[upstream-failure] takes one file at a time from each account", async () => {
    let arrive = (_: Response) => {};
    safeFetch.mockImplementationOnce(() => new Promise<Response>((r) => { arrive = r; }));
    const first = runAsCaller("acct:one", () => exec({ url: LINK }));
    await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
    const second = await runAsCaller("acct:one", () => caught({ url: LINK }));
    expect(second.message).toMatch(/another file of yours is being read.*Nothing was charged/);
    expect(shouldCountAgainstCapability(second)).toBe(false);
    await expect(runAsCaller("acct:two", () => exec({ url: LINK }))).resolves.toBeTruthy();
    await expect(exec({ url: LINK })).resolves.toBeTruthy();
    arrive(new Response(SOUND));
    await expect(first).resolves.toBeTruthy();
    await expect(runAsCaller("acct:one", () => exec({ url: LINK }))).resolves.toBeTruthy();
    refused("unreadable");
    await runAsCaller("acct:one", () => caught({ url: LINK }));
    expect((await runAsCaller("acct:one", () => caught({ url: LINK }))).message).toMatch(/damaged/);
  });

  it("keeps the key in a signed link out of what is stored about a failure", async () => {
    const signed = `${LINK}?signature=abc123`;
    safeFetch.mockRejectedValue(new Error(`Too many redirects. Starting URL: ${signed}.`));
    const err = await caught({ url: signed });
    expect(err.message).toBe("Too many redirects. Starting URL: https://files.example.");
  });

  it("[upstream-failure] tells a slow or broken reading from a broken download", async () => {
    for (const [status, code, why] of [[504, "out_of_time", /took too long to read/], [500, "failed", /a fault on our side/], [429, "busy", /busy/]] as const) {
      reply = { status, body: { error: { code } } };
      await expect(exec({ url: LINK })).rejects.toThrow(why);
    }
    safeFetch.mockResolvedValue(new Response(new ReadableStream({
      start: (c) => c.enqueue(new Uint8Array(10)), pull: () => { throw new Error("reset"); },
    })));
    const err = await caught({ url: LINK });
    expect(err.message).toMatch(/the download broke off/);
    expect(err.targetFault).toBe(true);
  });

  it("stores a fingerprint of an inline file, never the file", () => {
    const audio_base64 = SOUND.toString("base64");
    const hash = createHash("sha256").update(audio_base64).digest("hex");
    expect(inputForPersistence("speech-to-text", { audio_base64, language: "en" })).toEqual({ audio_base64: `[not stored, sha256 ${hash}]`, language: "en" });
  });

  it("is described in the record as speech recognition, not as a language model", () => {
    expect(getAiDescription("speech-to-text", "ai_generated")).toMatch(/speech recognition model run by Strale/i);
    expect(getAiDescription("summarize", "ai_generated")).toMatch(/LLM/);
  });

  it("names the same languages and length as the service", () => {
    const service = readFileSync(resolve(import.meta.dirname, "../../../speech/transcribe.py"), "utf8");
    const listed = /^LANGUAGES = .*?"""?([^"]+)"|^LANGUAGES = ([^\n]+)/m.exec(service)!;
    expect((listed[1] ?? listed[2]).match(/\b[a-z]{2}\b/g)!.sort()).toEqual([...LANGUAGES].sort());
    expect(MAX_MINUTES * 60).toBe(Number(/"?max_seconds"?\D+(\d+)/.exec(service)![1]));
  });
});
