/**
 * speech-to-text: what is said in an audio or video file, with times.
 *
 * The reading runs in a service of its own (apps/speech) on Strale's private
 * network, so a long file never slows the API and no third party hears it.
 * This file checks the input, streams the caller's file there without keeping
 * it, and turns the answer, or the reason there is none, into plain words.
 *
 * Runs on the async path (avg_latency_ms > 10 s), like document-ocr: the call
 * reserves one fixed price for up to 15 minutes of sound and is charged only
 * when there is text to return. A longer file is refused free, with its length
 * and the number of calls it takes, unless the caller asked for one part of it
 * with `start_seconds`.
 */
import { currentCallerKey } from "../lib/caller-scope.js";
import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { MAX_DECODED_DOCUMENT_BYTES, MAX_MEDIA_FILE_BYTES, checkedBase64, readJsonWithLimit, streamWithLimit, MAX_FETCHED_API_RESPONSE_BYTES } from "../lib/resource-limits.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { SPEECH_SERVICE as SERVICE, callSpeechService, speechServiceBusy } from "../lib/speech-service.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { registerCapability, type CapabilityInput, type CapabilityResult } from "./index.js";

export const MAX_MINUTES = 15;
/** Kept in step with LANGUAGES in apps/speech/transcribe.py (speech-to-text.test.ts reads both). */
export const LANGUAGES = [
  "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it",
  "lt", "lv", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
] as const;
/** Inside the async path's 300 s hard stop, so a slow file ends with a reason. */
const CALL_BUDGET_MS = 270_000;
const DOWNLOAD_MS = 90_000;
const READY_MS = 5_000;

/**
 * Sites that publish other people's media under terms that forbid taking the
 * file (DEC-20261023-A: the customer's own file is fine, these are not).
 */
const MEDIA_PLATFORMS = [
  "youtube.com", "youtu.be", "youtube-nocookie.com", "googlevideo.com", "vimeo.com", "vimeocdn.com", "dailymotion.com",
  "dai.ly", "twitch.tv", "tiktok.com", "tiktokcdn.com", "soundcloud.com", "sndcdn.com", "spotify.com", "scdn.co",
  "netflix.com", "nflxvideo.net", "deezer.com", "tidal.com", "music.apple.com", "bilibili.com", "rumble.com", "kick.com",
];

function platformOf(address: string): string | undefined {
  const host = new URL(address).hostname.toLowerCase().replace(/\.$/, "");
  return MEDIA_PLATFORMS.find((p) => host === p || host.endsWith(`.${p}`));
}

function refusePlatform(address: string): void {
  const platform = platformOf(address);
  if (!platform) return;
  throw inputRefusal(
    `'url' must be a link to a file of your own; this tool does not take audio or video from ${platform}.`,
    "url",
    "Send 'url' as a direct link to an audio or video file you have the right to use, for example in your own storage.",
  );
}

function parseUrl(raw: string): string {
  const ok = URL.canParse(raw) && new URL(raw).protocol === "https:";
  if (!ok) throw inputRefusal("'url' must be a full https link to an audio or video file.", "url", "Send 'url' starting with https://.");
  refusePlatform(raw);
  return raw;
}

function parseLanguage(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const code = String(v).trim().toLowerCase().split(/[-_]/)[0];
  if (!(LANGUAGES as readonly string[]).includes(code)) {
    throw inputRefusal(`'language' must be one of: ${LANGUAGES.join(", ")}.`, "language", "Send a two-letter code such as en or sv, or leave 'language' out to have it worked out.");
  }
  return code;
}

function parseStart(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "string" ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 360_000) {
    throw inputRefusal("'start_seconds' must be a number of seconds, 0 or more.", "start_seconds", "Send 'start_seconds' 0 for the first part, then next_start_seconds from each answer.");
  }
  return n;
}

interface Refusal { code: string; total_seconds?: number | null; next_start_seconds?: number | null; heard?: string; asked?: string }
interface Reading {
  language: string;
  heard_language: string;
  segments: { start: number; end: number; text: string }[];
  confidence: number;
  start_seconds: number;
  covered_seconds: number;
  speech_seconds: number;
  total_seconds: number | null;
  next_start_seconds: number | null;
  notes: string[];
  /** Seconds without sound, and where. `places` holds all of them, or the first and the last when there are more than five. */
  unheard?: { seconds: number; start: number; end: number; unplaced: number; between: number; count: number; places: [number, number][] } | null;
  hidden_seconds?: number | null;
}

/** The kinds the service can prove whole (KINDS in apps/speech/transcribe.py). */
const FORMATS = "MP3, M4A, MP4, MOV, WAV, FLAC, OGG (Opus or Vorbis), WebM or MKV";

const minutes = (s: number) => {
  const m = Math.ceil(s / 60);
  return `${m} minute${m === 1 ? "" : "s"}`;
};
const languageName = (code: string) => new Intl.DisplayNames(["en"], { type: "language", fallback: "code" }).of(code) ?? code;

/** A file that cannot be used. `field` is the one the caller sent it in; `fix` completes "Send '<field>' ...". */
const unusable = (field: string, message: string, fix: string) =>
  new CapabilityRefusalError(`'${field}' must be ${message}`, { field, fix: `Send '${field}' ${fix}` });

/** The service's reason, in words the caller can act on. */
function refusalFor(r: Refusal, field: string): Error {
  // A part with nothing in it is not the end of the file: say where the next one starts.
  const skip = r.next_start_seconds ? ` The file goes on: send 'start_seconds' ${r.next_start_seconds} for the next part.` : "";
  switch (r.code) {
    case "too_long": {
      const calls = r.total_seconds ? Math.ceil(r.total_seconds / (MAX_MINUTES * 60)) : null;
      // The way out is in the message itself: a job's stored error keeps no separate `fix`.
      const how = `'start_seconds' 0 for the first ${MAX_MINUTES} minutes, then next_start_seconds from each answer`;
      return unusable(field,
        `at most ${MAX_MINUTES} minutes long for one call; this file is ${r.total_seconds ? `about ${minutes(r.total_seconds)}` : "longer"}. Send ${how}${calls ? ` (${calls} calls, each charged)` : " (each call is charged)"}.`,
        `with ${how}.`);
    }
    case "start_past_end":
      return inputRefusal(
        `'start_seconds' must be before the end of the file${r.total_seconds ? `, which is ${r.total_seconds} seconds long` : ""}.`,
        "start_seconds", "Send a smaller 'start_seconds', or leave it out.");
    case "no_audio_track":
      return unusable(field, "a file with sound; this video has no audio track.", "as a file that has an audio track.");
    case "no_speech":
      return unusable(field, `a recording of someone speaking; no speech was found in ${skip ? "this part of " : ""}it.${skip}`, "as a file with audible speech. Silence, music and noise give no text.");
    case "unsupported_language":
      return unusable(field,
        `in a language this tool reads; this recording sounds like ${languageName(r.heard ?? "")}${r.asked ? `, not ${languageName(r.asked)}` : ". If that is wrong, send 'language'"}.`,
        `in one of: ${LANGUAGES.join(", ")}.${r.asked ? "" : " If the language was heard wrongly, send 'language'."}`);
    case "not_understood":
      return unusable(field, `clear enough to read; the words could not be made out well enough to give you a text.${skip}`, "as a clearer recording, or with 'language' if you know it.");
    case "too_large":
      return unusable(field, `${MAX_MEDIA_FILE_BYTES / 1024 / 1024} MB or less.`, "with only the sound, for example as MP3 or M4A.");
    case "not_whole":
      // Text with a hole in it would look like all of it.
      return unusable(field, `a file whose sound is all there; ${skip ? "this part of " : ""}this one is damaged, or was made by putting several files after each other, so words could be missing from the text. Save it again as one new file, for example as MP3, and check that it plays to the end.${skip}`, "as one new file that plays to the end.");
    case "format":
      return unusable(field, `a file in one of these formats: ${FORMATS}. This one is in another format, or has its sound stored in a less common way. Save it as MP3, for example, and send that.`, `as ${FORMATS}.`);
    case "unreadable":
      return unusable(field, `an audio or video file that can be opened; this one is damaged. The formats read are ${FORMATS}.`, "as a file that plays from beginning to end.");
    case "busy":
      return speechServiceBusy();
    case "slow_link":
      return new UpstreamUnavailableError("the file's address", "the file arrived so slowly that there was no time left to read it. Nothing was charged.", { targetFault: true, retryable: false });
    case "out_of_time":
      return new UpstreamUnavailableError(SERVICE, "the file took too long to read. Nothing was charged.", { retryable: false });
    default:
      return new UpstreamUnavailableError(SERVICE, "the file could not be read because of a fault on our side. Nothing was charged.", { retryable: false });
  }
}

const about = (s: number) => (s < 10 ? Math.round(s * 10) / 10 : Math.round(s));

/** How much of the file has no sound, and where. Why is not known, so the reasons it can have are named. */
function unheardNote(r: Reading): string {
  const u = r.unheard!;
  const at = u.count > u.places.length
    ? `in ${u.count} short gaps between ${u.places[0][0]} and ${u.places[1][1]} seconds`
    : `at ${u.places.map(([a, b]) => `${a} to ${b}`).join(", ")} seconds`;
  const places = ([[u.start, "at the start of the file"], [u.between, at], [u.end, "at the end of the file"]] as [number, string][]).filter(([s]) => s > 0);
  const seconds = places.reduce((sum, [s]) => sum + s, 0);
  const said: string[] = [];
  if (seconds > 0.5 || !u.unplaced) {
    const where = places.length === 1 ? ` ${places[0][1]}` : `: ${places.map(([s, place]) => `${about(s)} ${place}`).join("; ")}`;
    said.push(`About ${about(seconds)} seconds of this file have no sound${where}. That sound is missing, was muted or was never recorded, and any words in it are not in the text.`);
  }
  if (u.unplaced) said.push(`The file holds about ${about(u.unplaced)} seconds less sound than it says, and does not show where. Any words in them are not in the text.`);
  if (u.start) said.push("Times in the answer count from where the file now begins.");
  return said.join(" ");
}

const NOTES: Record<string, (r: Reading) => string> = {
  unheard: unheardNote,
  breaks_off: () => "The file stops in the middle of a part, as after a download that broke off. Its end may be missing, and any words in it.",
  no_end_mark: () => "The file does not say how long it should be. If its end was cut off, nothing in it shows that.",
  no_length: () => "The file does not say how long it should be. If a piece of it was lost, nothing in it shows that.",
  odd_clock: () => "The clock in the file does not start at 0, as when a live stream is saved. If its beginning is missing, nothing else in it shows that.",
  trimmed: (r) => `The file says that ${r.hidden_seconds} seconds of its sound are to be left out, as after trimming on a phone. They are not in the text.`,
  partly_unreadable: () => "Very short parts of the sound are damaged. A word may be missing or wrong there.",
  more_tracks: () => "The file has more than one sound track. Only the first was read.",
  other_language: (r) => `The recording may be in ${languageName(r.heard_language)} and not in ${languageName(r.language)}. It was read as ${languageName(r.language)}, as you asked. If that is wrong, do not use this text.`,
};

/** The file as something to send on, and what broke if it broke while being sent. */
async function openFile(url: string | null, inline: string | null): Promise<{ body: BodyInit; failure: () => unknown }> {
  if (!url) {
    const data = Buffer.from(checkedBase64(inline!, MAX_DECODED_DOCUMENT_BYTES, "audio_base64"), "base64");
    if (data.length === 0) throw inputRefusal("'audio_base64' must be an encoded audio or video file.", "audio_base64", "Send 'audio_base64' as the bytes of the file in base64.");
    return { body: data, failure: () => undefined };
  }
  const resp = await safeFetch(url, { acquisitionMethod: "customer_directed_fetch", signal: AbortSignal.timeout(DOWNLOAD_MS), headers: { Accept: "audio/*,video/*;q=0.9,*/*;q=0.5" } })
    .catch((err: unknown) => {
      // A failure is stored with the call, and the query of a signed link is the key to the file.
      if (err instanceof Error) err.message = err.message.replaceAll(url, new URL(url).origin);
      throw err;
    });
  const page = /^(text\/html|application\/xhtml)/i.test(resp.headers.get("content-type") ?? "");
  const movedTo = resp.url && platformOf(resp.url);
  if (!resp.ok || page || movedTo) await discardBody(resp, "speech-to-text: not a file");
  assertNotBlockStatus(url, resp.status);
  if (movedTo) refusePlatform(resp.url);
  if (!resp.ok) throw inputRefusal(`'url' must be a link that opens; it answered HTTP ${resp.status}.`, "url", "Send 'url' as a link that works without signing in.");
  if (page) throw inputRefusal("'url' must be a direct link to the audio or video file; this address is a web page.", "url", "Send 'url' as the link of the file itself, often ending in .mp3, .m4a, .wav or .mp4.");
  const { stream, failure } = streamWithLimit(resp, MAX_MEDIA_FILE_BYTES, "url");
  return { body: stream, failure };
}

/**
 * Accounts with a file being read. One each, so that one caller, with slow
 * links for instance, cannot take every place in the service. Our own tests
 * and monitors have no caller and are not counted.
 */
const withAFile = new Set<string>();

registerCapability("speech-to-text", async (input: CapabilityInput) => {
  const caller = currentCallerKey();
  if (caller && withAFile.has(caller)) {
    throw new UpstreamUnavailableError(SERVICE, "another file of yours is being read, and it takes one at a time for each account. Send this one when that is done. Nothing was charged.", { code: "busy", retryable: false, ownBudget: true });
  }
  if (caller) withAFile.add(caller);
  try {
    return await transcribe(input);
  } finally {
    if (caller) withAFile.delete(caller);
  }
});

async function transcribe(input: CapabilityInput): Promise<CapabilityResult> {
  const began = Date.now();
  const url = typeof input.url === "string" && input.url.trim() ? input.url.trim() : null;
  const inline = typeof input.audio_base64 === "string" && input.audio_base64.trim() ? input.audio_base64 : null;
  if ((url === null) === (inline === null)) {
    throw inputRefusal("'url' or 'audio_base64' must be given, exactly one of them.", "url", "Send 'url', a direct https link to the file, or 'audio_base64' for a small file.");
  }
  const field = url ? "url" : "audio_base64";
  if (url) parseUrl(url);
  const language = parseLanguage(input.language);
  const start = parseStart(input.start_seconds);

  // Asked first, so a busy or stopped service is found out before the caller's file is fetched.
  const ready = await callSpeechService("/ready", READY_MS);
  const state = ready.ok ? await readJsonWithLimit<{ free?: boolean }>(ready, MAX_FETCHED_API_RESPONSE_BYTES, "url") : await discardBody(ready, "speech service not ready");
  if (!state) throw refusalFor({ code: "failed" }, field);
  if (!state.free) throw refusalFor({ code: "busy" }, field);

  const file = await openFile(url, inline);
  const left = CALL_BUDGET_MS - (Date.now() - began);
  const query = new URLSearchParams({ budget_seconds: String(Math.floor(left / 1000) - 5) });
  if (language) query.set("language", language);
  if (start !== undefined) query.set("start", String(start));
  let answer: Response;
  try {
    answer = await callSpeechService(`/transcribe?${query}`, left, { method: "POST", body: file.body, duplex: "half" } as RequestInit);
  } catch (err) {
    // The caller's own link breaking off is not the service failing.
    const source = file.failure();
    if (!source) throw err;
    if ((source as { isCapabilityRefusal?: boolean }).isCapabilityRefusal) throw source;
    throw new UpstreamUnavailableError("the file's address", "the download broke off or took longer than 90 seconds. Nothing was charged.", { targetFault: true, retryable: false, cause: source });
  }
  const body = await readJsonWithLimit<Reading & { error?: Refusal }>(answer, MAX_FETCHED_API_RESPONSE_BYTES, field);
  if (body.error || !answer.ok) throw refusalFor(body.error ?? { code: "failed" }, field);

  return {
    output: {
      text: body.segments.map((s) => s.text).join(" "),
      segments: body.segments,
      language: body.language,
      confidence: body.confidence,
      start_seconds: body.start_seconds,
      end_seconds: Math.round((body.start_seconds + body.covered_seconds) * 10) / 10,
      speech_seconds: body.speech_seconds,
      total_seconds: body.total_seconds,
      next_start_seconds: body.next_start_seconds,
      complete: body.next_start_seconds === null,
      notes: body.notes.map((n) => NOTES[n]?.(body) ?? n),
    },
    provenance: {
      source: body.language === "sv" ? "KB-Whisper small, National Library of Sweden (run by Strale)" : "Parakeet TDT 0.6B v3, NVIDIA, CC BY 4.0 (run by Strale)",
      fetched_at: new Date().toISOString(),
      input: url ? `url:${new URL(url).hostname}` : "audio_base64",
    },
  };
}
