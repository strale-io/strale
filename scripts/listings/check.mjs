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
 * done: no live facts, or not one place that could be read.
 */
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRegister } from '../distribution-lib.mjs';
import { createReader } from './fetch.mjs';
import { readPlace } from './read.mjs';
import { compare, loadTruth, ownText } from './compare.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** { id, name, address, fix, how, state, findings, why, unfollowed }; state is right, wrong, unread, gone or person. */
export async function checkPlace(place, context) {
  const { address, fix, how, why, read } = place.watch;
  const result = { id: place.id, name: place.surface, address, fix, how, findings: [] };
  if (read === 'person') return { ...result, state: 'person', why, looked: place.status === 'unknown' ? undefined : place.status_date };
  const listing = await readPlace(place, context.reader);
  if (listing.state === 'unread') return { ...result, state: 'unread', why: listing.why };
  if (listing.state === 'gone') return { ...result, state: 'gone', findings: [{ says: listing.why ?? `the address answers ${listing.status}`, truth: 'we should be listed here' }] };
  const { findings, unfollowed } = await compare(listing, place, context);
  return { ...result, state: findings.length ? 'wrong' : 'right', findings, unfollowed };
}

export async function checkAll(places, context) {
  const results = [];
  for (const place of places) if (place.watch.read !== 'none') results.push(await checkPlace(place, context));
  const asked = results.filter((r) => r.state !== 'person');
  if (!asked.some((r) => r.state !== 'unread')) throw new Error(`none of the ${asked.length} places could be read: ${asked[0]?.why ?? 'no place to read'}`);
  return results;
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
  const results = await checkAll(places, { root, truth, reader: createReader({ refused: register.refused_sites }) });
  for (const { id, state, why, findings, unfollowed } of results) {
    console.log(`${state.padEnd(6)} ${id}${why && state !== 'person' ? `: ${why}` : ''}${unfollowed ? ` (${unfollowed} links not followed)` : ''}`);
    for (const { says, truth: fact, oursToo } of findings) console.log(`         says: ${says}\n         true: ${fact}${oursToo ? ` (also in our ${oursToo})` : ''}`);
  }
  console.log(Object.entries(tally(results)).map(([state, n]) => `${n} ${state}`).join(', '));
  if (option('--out')) writeFileSync(resolve(option('--out')), JSON.stringify({ checked: new Date().toISOString(), results }, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => { console.error(`The listings check did not run: ${error.message}`); process.exitCode = 1; });
}
