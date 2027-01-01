/**
 * What a source answered once, live, for a tool's known answers. The build, the
 * gate and the tests replay it, so they need no network and always judge the
 * same answer. A running tool takes the source's own names from it. `npm run families:gate -- --live --slug <slug>` makes a new one.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FAMILIES_DIR, type FamilySource } from "./settings.js";
import { createSourceFetch, type SourceFetchDeps } from "./source-fetch.js";

export interface Recording {
  recorded_at: string;
  /** By full address. */
  answers: Record<string, { status: number; body: unknown }>;
}

export const recordingPath = (family: string, slug: string, dir = FAMILIES_DIR) => join(dir, family, "recordings", `${slug}.json`);

export function loadRecording(family: string, slug: string, dir = FAMILIES_DIR): Recording | undefined {
  const path = recordingPath(family, slug, dir);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as Recording : undefined;
}

/** No shared counter: a script or a test has no database. */
export const unlimited: SourceFetchDeps["takeSlot"] = async () => ({ allowed: true, retryAfterSeconds: 0 });

/** The real fetch, answered from a recording. `unrecorded` lists the questions the recording has no answer for. */
export function replay(source: FamilySource, recording: Recording) {
  const unrecorded: string[] = [];
  const fetch = createSourceFetch(source, {
    takeSlot: unlimited,
    request: async (url) => {
      const answer = recording.answers[url];
      if (!answer) { unrecorded.push(url); throw new Error("no recorded answer"); }
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    },
  });
  return { fetch, unrecorded };
}
