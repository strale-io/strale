// Tries eu-trademark-search against EUIPO's sandbox while the tool is off sale
// (DQ-42). Run by .github/workflows/euipo-sandbox-trial.yml with `npx tsx`; it
// calls the tool's own library, with no Strale server, database or charge.
//
// Its output is public. It prints counts, how many records fill a field, error
// codes and HTTP statuses: never a name from a record, an id, a token or reply text.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { hasOwner, readSearch, searchEuTrademarks } from "../../apps/api/src/capabilities/lib/eu-trademark.ts";
import { euipoEnvironment, euipoGet } from "../../apps/api/src/capabilities/lib/euipo-client.ts";
import { UpstreamUnavailableError } from "../../apps/api/src/lib/upstream-result.ts";

/** What the last request says about the login and the subscription. The status is EUIPO's; none means that no answer came. */
function outcome(last, failed) {
  if (!last) return "NOT SENT (a key is not set in the environment euipo-sandbox, or the client ID holds a space or a line break)";
  const { step, status } = last;
  if (status === null) return `${step} GOT NO ANSWER`;
  if (step === "LOGIN") {
    if ([400, 401, 403].includes(status)) return "LOGIN REFUSED";
    if (status === 200) return "LOGIN ANSWERED WITHOUT A USABLE TOKEN";
    return status >= 500 ? "LOGIN SERVER ERROR" : "LOGIN NOT COMPLETED";
  }
  // EUIPO's FAQ: 401 for a wrong client ID or token, 403 for "Not registered to plan."
  if (status === 401) return "KEYS REFUSED AT THE SEARCH";
  if (status === 403) return "SUBSCRIPTION REFUSED";
  if (status === 200) return failed ? "SEARCH ANSWERED, NOT USABLE" : "SEARCH ANSWERED";
  return status >= 500 ? "SEARCH SERVER ERROR" : "SEARCH REFUSED";
}

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** Runs every search and returns the exit code: 1 unless every check passed. */
export async function runTrial(print) {
  const send = globalThis.fetch;
  let last = null;
  globalThis.fetch = async (url, init) => {
    last = { step: init?.method === "POST" ? "LOGIN" : "SEARCH", status: null };
    const mine = last;
    const res = await send(url, init);
    mine.status = res.status;
    return res;
  };
  try {
    return await trial(print, { reset: () => { last = null; }, last: () => last });
  } finally {
    globalThis.fetch = send;
  }
}

async function trial(print, wire) {
  const failed = [];
  const unproven = [];
  const check = (what, ok) => {
    print(`${ok ? "PASS" : "FAIL"}  ${what}`);
    if (!ok) failed.push(what);
  };
  /** One search. Prints how it went; null when it failed. Throws "stop" when going on is pointless. */
  const ask = async (label, run) => {
    wire.reset();
    try {
      const { total, records } = await run();
      const filled = (has) => records.filter(has).length;
      print(`      ${label}: ${outcome(wire.last(), false)}, HTTP 200, ${total} counted, ${records.length} returned${records.length ? `; with a name ${filled((r) => r.name)}, application date ${filled((r) => r.application_date)}, owner ${filled((r) => r.owners.length)}, owner's name ${filled((r) => r.owners.some((o) => o.name))}` : ""}`);
      return { total, records };
    } catch (err) {
      const what = outcome(wire.last(), true);
      // The client's own errors are fixed text and a short code. Anything else is only counted as unexpected.
      const known = err instanceof UpstreamUnavailableError;
      print(`      ${label}: ${what}, HTTP ${wire.last()?.status ?? "none"}, error code ${known ? err.code : "unexpected"}${known && ["malformed", "not_configured"].includes(err.code) ? ` (${err.message})` : ""}`);
      if (/^(NOT SENT|LOGIN|KEYS|SUBSCRIPTION)/.test(what)) throw new Stop(what);
      return null;
    }
  };
  const search = (label, input) => ask(label, async () => {
    const { output } = await searchEuTrademarks(input);
    return { total: output.total_results, records: output.trademarks };
  });
  const raw = (label, query) => ask(label, async () => {
    const total = count((await euipoGet("/trademarks", { query, page: 0, size: 10 }))?.totalElements);
    if (total === null) throw new Error("no count");
    return { total, records: [] };
  });
  const words = "wordMarkSpecification.verbalElement==";
  const some = (r) => r !== null && r.total > 0;

  try {
    if (euipoEnvironment() !== "sandbox") throw new Stop("NOT SENT: this trial is for the sandbox only");

    // The number and the two names in EUIPO's published examples.
    check("the published number 000984401 is found", some(await search("number 000984401", { number: "000984401" })));
    const dog = await search("Dog, contains", { query: "Dog", limit: 100 });
    check("the published name Dog is found", some(dog));
    const exact = await search("White wine, exact", { query: "White wine", match: "exact", limit: 100 });
    check("the published name White wine is found, exact", some(exact));
    const wine = await search("White wine, contains", { query: "White wine", limit: 100 });
    check("White wine is found with contains, no fewer than exact", some(wine) && wine.total >= (exact?.total ?? 0));
    // The published example "*Dog*" does not show a space inside a wildcard. If this finds less, so does every search by part of a name.
    const part = await search("hite win, contains", { query: "hite win", limit: 100 });
    check("White wine is found by a part with a space that starts inside a word", some(part) && wine !== null && part.total >= wine.total);
    check("White wine is found by class 33 and status, as published", some(await search("White wine, class 33, REGISTERED", { query: "White wine", nice_class: 33, status: "REGISTERED" })));

    // Forms on which the documentation is silent. Every name with a space goes out as a wildcard inside quotes.
    const quoted = await raw("the same Dog search with the wildcard inside quotes", `${words}"*Dog*"`);
    check("a wildcard inside quotes counts the same as without quotes", some(quoted) && quoted.total === dog?.total);
    const both = await raw("White and wine as two searches in one", `${words}*White* and ${words}*wine*`);
    check("White wine as two words, without quotes, counts no fewer", some(both) && wine !== null && both.total >= wine.total);
    const lower = await search("dog in lower case, contains", { query: "dog", limit: 100 });
    check("lower case counts the same", some(lower) && lower.total === dog?.total);

    const dates = (dog?.records ?? []).map((r) => r.application_date).filter(Boolean);
    check("the newest applications come first", dates.length > 0 && dates.every((d, i) => i === 0 || dates[i - 1] >= d));
    const nothing = await search("a name that no one has", { query: "zzqxzzqxzz" });
    check("an empty answer is read as none", nothing?.total === 0);

    // An owner's name is taken from an earlier answer to a search without an owner, and stays in memory. That answer must
    // also name somebody else: only then does a register that ignores the owner show it.
    const names = (t) => t.owners.some((o) => o.name);
    const owned = [["Dog", dog], ["White wine", wine]].flatMap(([query, r]) =>
      (r?.records ?? []).flatMap((t) => t.owners.filter((o) => o.name && usable(o.name)).map((o) => ({ query, owner: o.name, limit: 100 })))
        .filter(({ owner }) => r.records.some((t) => names(t) && !hasOwner(t, owner))))[0];
    if (owned) {
      const theirs = await search("one owner from the answers above", owned);
      check("a trade mark is found by its owner, and nobody else's is", theirs !== null && theirs.records.some(names) && theirs.records.filter(names).every((t) => hasOwner(t, owned.owner)));
    } else {
      await search("owner GmbH, as no answer above names two owners", { query: "Dog", owner: "GmbH" });
      unproven.push("the search by owner");
    }

    // No right answer is known for these: they show what the tool must say about accents and apostrophes.
    // Sent as they stand, because the tool itself writes a curly apostrophe as a straight one.
    for (const [what, a, b] of [["with and without an accent", "café", "cafe"], ["straight and curly apostrophe", "d'or", "d\u2019or"]]) {
      const [x, y] = [await raw(`${what}, first`, `${words}"*${a}*"`), await raw(`${what}, second`, `${words}"*${b}*"`)];
      print(`INFO  ${what}: ${x === null || y === null ? "not compared" : x.total + y.total === 0 ? "0 for both, so nothing learned" : x.total === y.total ? "the same count" : "different counts"}`);
    }
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    print(`STOPPED: ${err.message}. The other searches were not tried.`);
    return 1;
  }
  if (unproven.length) print(`NOT PROVEN: ${unproven.join(", ")}.`);
  print(failed.length ? `FAILED: ${failed.length} check(s). The tool must not be sold until they are understood.` : `DONE: every check passed${unproven.length ? ", except what is not proven" : ""}.`);
  return failed.length ? 1 : 0;
}

class Stop extends Error {}

function usable(owner) {
  try {
    readSearch({ query: "Dog", owner });
    return true;
  } catch {
    // degraded-ok: a name the tool refuses (one with an asterisk) is passed over; another owner is used.
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = [];
  const print = (line) => { lines.push(line); console.log(line); };
  try {
    process.exitCode = await runTrial(print);
  } catch {
    print("STOPPED: the script itself failed. Nothing about the cause is printed here.");
    process.exitCode = 1;
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
}
