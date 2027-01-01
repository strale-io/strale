#!/usr/bin/env node
/**
 * The weekly listings check: reads every place in docs/operations/distribution-registry.yaml and
 * compares it with the live facts. It only reads; the issue is written by issue.mjs.
 *
 *   node scripts/listings/check.mjs                      check every place, print the result
 *   node scripts/listings/check.mjs --only <id>[,<id>]   check some places
 *   node scripts/listings/check.mjs --out <file>         also save the result as JSON
 *   node scripts/listings/check.mjs --text <id>          print the text we own for a place
 *
 * A wrong listing is a result, not a failure. It fails only when the check itself could not be
 * done: no live facts, or not one place that could be read. Each place has its own time limit, and
 * the result is saved after each one, so a slow or broken place cannot lose the others.
 */
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRegister } from '../distribution-lib.mjs';
import { createReader } from './fetch.mjs';
import { readPlace } from './read.mjs';
import { compare, loadTruth, ownText } from './compare.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

const resultOf = ({ id, surface, watch }, more) => ({ id, name: surface, address: watch.address, fix: watch.fix, how: watch.how, findings: [], ...more });
const personResult = (place) => resultOf(place, { state: 'person', why: place.watch.why, looked: place.status === 'unknown' ? undefined : place.status_date });
const unreadResult = (place, why, refused = false) => resultOf(place, { state: 'unread', why, refused });

/** { id, name, address, fix, how, state, findings, why, refused, unfollowed }; state is right, wrong, unread, gone or person. */
export async function checkPlace(place, context) {
  if (place.watch.read === 'person') return personResult(place);
  const listing = await readPlace(place, context.reader);
  if (listing.state === 'unread') return unreadResult(place, listing.why, listing.refused);
  if (listing.state === 'gone') return resultOf(place, { state: 'gone', findings: [{ says: listing.why ?? `the address answers ${listing.status}`, truth: 'we should be listed here' }] });
  const { findings, unfollowed } = await compare(listing, place, context);
  return resultOf(place, { state: findings.length ? 'wrong' : 'right', findings, unfollowed });
}

const PLACE_LIMIT_MS = 5 * 60_000;
const NOT_REACHED = 'the check stopped before it came to this place';

/** `save` gets the results so far after every place; the ones still to come are unread in it. */
export async function checkAll(places, context, save = () => {}) {
  const watched = places.filter((place) => place.watch.read !== 'none');
  const results = [];
  for (const [at, place] of watched.entries()) {
    context.reader.limit(PLACE_LIMIT_MS);
    results.push(await checkPlace(place, context).catch((error) => unreadResult(place, error.message)));
    save([...results, ...watched.slice(at + 1).map((next) => (next.watch.read === 'person' ? personResult(next) : unreadResult(next, NOT_REACHED)))]);
  }
  const asked = results.filter((r) => r.state !== 'person');
  if (!asked.some((r) => r.state !== 'unread')) throw new Error(`none of the ${asked.length} places could be read: ${asked[0]?.why ?? 'no place to read'}`);
  return results;
}

/** Prints one line. GitHub reads commands in a log from "::" and "##[", so words from other sites lose them. */
export function say(text, print = console.log) {
  print(text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/:(?=:)/g, ': ').replace(/##(?=\[)/g, '## '));
}

export const tally = (results) => Object.fromEntries(['right', 'wrong', 'gone', 'unread', 'person'].map((state) => [state, results.filter((r) => r.state === state).length]));

async function main(argv) {
  const option = (name) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
  const register = loadRegister(root);
  const wanted = (option('--text') ?? option('--only'))?.split(',');
  const places = register.surfaces.filter((place) => !wanted || wanted.includes(place.id));
  if (wanted && places.length !== wanted.length) throw new Error(`no such place: ${wanted.filter((id) => !places.some((p) => p.id === id)).join(', ')}`);
  if (option('--text')) {
    for (const { id, watch } of places) console.log(watch.own_text ? ownText(root, watch.own_text) : `${id} has no text of ours; the facts are at https://api.strale.io/v1/platform/facts`);
    return;
  }
  const truth = await loadTruth(root);
  const save = (results) => { if (option('--out')) writeFileSync(resolve(option('--out')), JSON.stringify({ checked: new Date().toISOString(), results }, null, 2)); };
  const results = await checkAll(places, { root, truth, reader: createReader({ refused: register.refused_sites }) }, save);
  for (const { id, state, why, findings, unfollowed } of results) {
    say(`${state.padEnd(6)} ${id}${why && state !== 'person' ? `: ${why}` : ''}${unfollowed ? ` (${unfollowed} links not followed)` : ''}`);
    for (const { says, truth: fact, oursToo } of findings) {
      say(`         says: ${says}`);
      say(`         true: ${fact}${oursToo ? ` (also in our ${oursToo})` : ''}`);
    }
  }
  console.log(Object.entries(tally(results)).map(([state, n]) => `${n} ${state}`).join(', '));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => { say(`The listings check did not run: ${error.message}`, console.error); process.exitCode = 1; });
}
