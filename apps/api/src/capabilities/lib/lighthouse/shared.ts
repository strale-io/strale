/** Messages between engine.ts (the API process) and worker.ts (one Lighthouse run). */

export type Strategy = "mobile" | "desktop";

/**
 * How long a page may take to load, the same for every run: how long a call
 * waited for its turn must never change what is measured. Most heavy pages
 * never go quiet and use all of it, and what the browser records in that time
 * then has to be collected and scored, so a longer wait costs twice. A page
 * still loading when it ends is scored with Lighthouse's own warning, unless
 * what a visitor sees first has not arrived.
 */
export const LOAD_WAIT_MS = 10_000;

/** The one job a worker gets. The browser address carries its access token, so it travels by IPC, never argv or env. */
export interface RunRequest {
  type: "run";
  browserWSEndpoint: string;
  url: string;
  strategy: Strategy;
  userAgent: string;
  /** Epoch ms at which the engine kills the worker. */
  deadline: number;
  /** LOAD_WAIT_MS; never cut to fit the deadline. */
  loadWaitMs: number;
}

/** "May the browser send this request?", asked for every host and every main-page navigation. */
export interface CheckRequest {
  type: "check";
  id: number;
  url: string;
  /** True for the page itself and each redirect it makes; false for its parts. */
  navigation: boolean;
}

/** "Part of the page came from this address", asked once for each host and address. */
export interface ReachedRequest {
  type: "reached";
  id: number;
  url: string;
  address: string;
}

export interface CheckAnswer {
  type: "answer";
  id: number;
  allowed: boolean;
}

/** "The measurement is over": the worker ends the browser, then itself. */
export interface StopRequest {
  type: "stop";
}

/** The page's own HTTP answer: sent when its headers arrive, and again with the start of its HTML. */
export interface DocumentSeen {
  type: "document";
  url: string;
  status: number;
  /** The site marked its answer as an anti-bot challenge (`cf-mitigated: challenge`). */
  challenge: boolean;
  /** The start of the page's HTML, for the anti-bot challenge check; empty until it has arrived. */
  head: string;
}

/** One Lighthouse audit, cut down to what page-speed-test reads. */
export interface AuditSummary {
  title: string;
  description: string;
  score: number | null;
  numericValue: number | null;
  displayValue: string | null;
  /** Set when Lighthouse could not compute this audit. */
  errorMessage: string | null;
  /** `opportunity` audits carry a direct estimate in ms. */
  detailsType: string | null;
  overallSavingsMs: number | null;
  /** Estimated ms saved per metric, for the newer "insight" audits. */
  metricSavings: Record<string, number>;
}

export interface LighthouseReport {
  lighthouseVersion: string;
  /** Major version of the Chrome that loaded the page, or null when it was not reported. */
  chromeVersion: string | null;
  /** 0 to 1, or null when Lighthouse gave no performance score. */
  score: number | null;
  /** Lighthouse's own code when the whole run failed (FAILED_DOCUMENT_REQUEST …). */
  runtimeErrorCode: string | null;
  /** The address the browser ended on, after every redirect. */
  finalUrl: string;
  /** What a visitor sees first had not all arrived when the load wait ended, so the numbers would flatter the page. */
  loadCut: boolean;
  warnings: string[];
  audits: Record<string, AuditSummary>;
}

export type WorkerMessage =
  | CheckRequest
  | ReachedRequest
  | DocumentSeen
  | { type: "report"; report: LighthouseReport }
  /** `end`: the run is over but its browser did not end in time. Sent after any other failure too. */
  | { type: "failed"; stage: "connect" | "run" | "end"; message: string };
