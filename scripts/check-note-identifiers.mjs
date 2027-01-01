#!/usr/bin/env node
/**
 * Notes are public: docs/, handoff/, archive/, design/, apps/api/docs/ and the
 * files at the root. They may say "the largest buyer", never which one: no
 * email or IP address, wallet, payment, payer key or account id goes in them
 * unless it is on the reviewed list beside this file
 * (note-identifiers-allowlist.txt: supplier and authority contacts, our own
 * addresses, public contracts, made-up examples).
 *
 *   npm run notes:check
 *
 * Prints the file, the line and the kind of identifier, never the identifier:
 * the log of a failed run is public too. It goes by shape, so it cannot see a
 * sentence that describes one buyer too closely, an IPv6 address, or an id
 * with nothing around it that says whose it is.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requireInputs } from "./require-inputs.mjs";

/** Git pathspecs; the last one is the files at the root. */
export const SCOPES = ["docs", "handoff", "archive", "design", "apps/api/docs", ":(glob)*"];
export const ALLOWLIST_PATH = "scripts/note-identifiers-allowlist.txt";

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const ACCOUNT = "(?:payer|buyer|customer|wallet|account|user|sign-?up)";
const ACCOUNT_WORD = `(?<![a-z])${ACCOUNT}s?(?![a-z])`;
const CUT = "(?:…|\\.{3})";
/** A whole id or hash with a letter in it ("customer 100000" is a count), or the start of one. */
const SHORT_ID = `(?:(?=\\d*[a-f])[0-9a-f]{6,64}(?![0-9a-z-])|[0-9a-f]{4,64}(?=${CUT}))`;
/** What stands before a commit id, which looks the same: "Merged `1a2b3c4` (buyer page)". */
const COMMIT = /\b(?:commits?|merged?|main|head|sha|revision|production|deploy(?:ed|ment)?|squash(?:ed)?|branch|tip|PR)\b[^.|;]{0,20}$/i;

/**
 * Each pattern's first group is the identifier. `before` must match the line up
 * to it and `after` the line from it, `beside` 40 characters on either side;
 * `notBefore` must not match the line up to it.
 */
const PATTERNS = [
  { kind: "email address", re: /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g },
  { kind: "email address", re: /(?<![\w.+-])([\w.+-]{1,64} ?(?:\[at\]|\(at\)) ?[a-z0-9-]+(?: ?(?:\.|\[dot\]|\(dot\)) ?[a-z0-9-]+)+)/g },
  { kind: "wallet address", re: /(?<![0-9a-z])(0x[0-9a-f]{40})(?![0-9a-f])/gi },
  { kind: "payment or block hash", re: /(?<![0-9a-z])(0x[0-9a-f]{64})(?![0-9a-f])/gi },
  { kind: "payment or block hash", re: /\/tx\/(0x[0-9a-f]{4,})/gi },
  { kind: "shortened wallet address", re: /(?<![0-9a-z])(0x[0-9a-f]{4,39})(?:…|\.{2,3})/gi },
  { kind: "payer key", re: /\b((?:x402|user):(?:v\d+:)?[0-9a-f]{2,}[0-9a-f-]*)/gi },
  { kind: "Stripe id", re: /(?<![A-Za-z0-9_])((?:cus|sub|pi|ch|pm|cs_live)_[A-Za-z0-9]{8,})/g },
  { kind: "IP address", re: /(?<![\w.§-]|(?<!:\/)\/)((?:\d{1,3}\.){3}\d{1,3})(?!\w|\.\d|\/(?!32\b)\d)/g },
  { kind: "IP address hash", re: /\bip[ _-]?hash(?:es)?\b[^\n0-9a-f]{1,12}([0-9a-f]{6,64})(?![0-9a-z])/gi },
  // A full id up to 40 characters after the word, unless it is part of a path.
  { kind: "account or payer id", re: new RegExp(`(?<![0-9a-z/\\\\-])(${UUID})(?![0-9a-z])`, "gi"), before: new RegExp(`${ACCOUNT_WORD}[^/\\\\]{1,40}$`, "i") },
  // A shortened id or a hash right after the word: "buyer `1a2b3c4d`", "account id 1a2b3c…".
  { kind: "account or payer id", re: new RegExp(`${ACCOUNT_WORD}(?:[ _-](?:id|hash|key))?[ :=]{1,2}["'\`(]{0,2}(${SHORT_ID})`, "gi") },
  // A field: "payer_hash": "1a2b3c4d", userId=1a2b3c4d.
  { kind: "account or payer id", re: new RegExp(`(?<![a-z])${ACCOUNT}[_-]?(?:id|hash|key)?\\\\?["'\`]?\\s?[:=]\\s?\\\\?["'\`]?(${UUID}|${SHORT_ID})`, "gi") },
  // "`1a2b3c4d` is the card account", "`1a2b…` (a new wallet)".
  { kind: "account or payer id", re: new RegExp(`\`(${UUID}|${SHORT_ID})${CUT}?\``, "gi"), notBefore: COMMIT,
    after: new RegExp(`^(?: (?:is|was|=)|,(?= (?:the|an?|one|our) )| \\(| [-–—])? ?(?:(?:the|an?|one|our) )?(?:[\\w-]+ ){0,2}${ACCOUNT}s?\\b`, "i") },
  // "buyers: three, led by `1a2b…`". Narrower words for a whole id, and "`1a2b3c4d` 40 calls".
  { kind: "account or payer id", re: new RegExp(`\`([0-9a-f]{4,64})${CUT}\``, "gi"), notBefore: COMMIT, beside: new RegExp(ACCOUNT_WORD, "i") },
  { kind: "account or payer id", re: /`([0-9a-f]{6,64})`/gi, notBefore: COMMIT, beside: /(?<![-\w])(?:payer|buyer)s?\b|\d calls\b/i },
];

/** A table column that says who: its cells hold no ids. */
const WHO_COLUMN = new RegExp(`${ACCOUNT_WORD}|\\b(?:who|caller)\\b`, "i");
const ID_CELL = new RegExp(`^[\\s\`"'*]*(${UUID}|${SHORT_ID})`, "i");

/** Domains nobody can receive mail at (RFC 2606 and 6761), and our own. */
const OPEN_DOMAIN = /(?:@|%40)(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost|internal|local|strale\.io|strale\.dev)$/i;
/** git@github.com:…, logo@2x.png. */
const NOT_MAIL = /^git@|@\dx\.(?:png|jpe?g|webp|gif|svg|avif)$/i;
/** Private, loopback, shared, documentation, test and multicast ranges, a mask, a public resolver, or not an address at all. */
const OPEN_IP = /^(?:0|10|127|22[4-9]|2[3-9]\d|[3-9]\d\d)\.|^(?:192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|192\.0\.[02]|192\.88\.99|198\.51\.100|203\.0\.113)\.|^(?:1\.1\.1\.1|1\.0\.0\.1|8\.8\.[48]\.[48]|9\.9\.9\.9|1\.2\.3\.4)$/;
/** 0x000…01, 0xabcabc…: typed by hand, not somebody's wallet. */
const isMadeUpHex = (hex) => /^0*[0-9a-f]?$/i.test(hex) || /^(.{1,4})\1+$/i.test(hex) || "1234567890abcdef1234567890abcdef".startsWith(hex.toLowerCase());

function isMadeUp(kind, value) {
  if (kind === "email address") return OPEN_DOMAIN.test(value.replace(/ ?[[(]at[\])] ?/, "@")) || NOT_MAIL.test(value);
  if (kind === "IP address") return OPEN_IP.test(value);
  const id = value.replace(/^0x/i, "").replace(/^(?:x402|user):(?:v\d+:)?/i, "").replace(/^(?:cs_live|[a-z]+)_/, "");
  // Words such as "facade" are hex too; an id has a digit.
  return !/\d/.test(id) || isMadeUpHex(id.replaceAll("-", ""));
}

/** One value and its reason per line, as `<value> :: <reason>`. */
export function parseAllowlist(text) {
  const entries = new Map();
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.startsWith("#")) return;
    const [value, reason] = line.split(" :: ").map((part) => part.trim());
    if (!value || !reason) throw new Error(`${ALLOWLIST_PATH}:${i + 1} needs "<value> :: <reason>"`);
    if (entries.has(value.toLowerCase())) throw new Error(`${ALLOWLIST_PATH}:${i + 1} repeats an earlier line`);
    entries.set(value.toLowerCase(), i + 1);
  });
  return entries;
}

/** Findings as { line, kind }; adds every list entry it relied on to `used`. */
export function scanText(text, allowlist, used = new Set()) {
  const findings = new Map();
  const check = (kind, found, line) => {
    const value = found.toLowerCase().replace("%40", "@");
    if (isMadeUp(kind, value)) return;
    // A shortened wallet is fine when it is the start of a listed one.
    const listed = allowlist.has(value) ? value
      : kind.startsWith("shortened") ? [...allowlist.keys()].find((entry) => entry.startsWith(value)) : undefined;
    if (listed) used.add(listed);
    else findings.set(`${line()} ${kind}`, { line: line(), kind });
  };
  for (const { kind, re, before, after, beside, notBefore } of PATTERNS) {
    for (const found of text.matchAll(re)) {
      if (before || after || beside || notBefore) {
        const end = found.index + found[0].length;
        const left = text.slice(Math.max(0, found.index - 60), found.index).split("\n").at(-1);
        const right = text.slice(end, end + 40).split("\n")[0];
        if (notBefore?.test(left)) continue;
        if (before && !before.test(left)) continue;
        if (after && !after.test(right)) continue;
        if (beside && !beside.test(left.slice(-40)) && !beside.test(right)) continue;
      }
      check(kind, found[1], () => lineAt(text, found.index));
    }
  }
  for (const { id, line } of idsInTables(text)) check("account or payer id", id, () => line);
  return [...findings.values()].sort((a, b) => a.line - b.line);
}

/** Ids in the columns of Markdown tables whose heading says who. */
function* idsInTables(text) {
  if (!/^\s*\|[ :|-]*-[ :|-]*\|\s*$/m.test(text)) return;
  const lines = text.split("\n");
  let columns = [];
  lines.forEach((line, i) => { lines[i] = line.trimStart(); });
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].startsWith("|")) columns = [];
    else if (/^\|[ :|-]*-[ :|-]*\|\s*$/.test(lines[i])) {
      columns = lines[i - 1].split("|").flatMap((cell, at) => (WHO_COLUMN.test(cell) ? [at] : []));
    } else if (columns.length > 0) {
      const cells = lines[i].split("|");
      for (const at of columns) {
        const id = ID_CELL.exec(cells[at] ?? "")?.[1];
        if (id) yield { id, line: i + 1 };
      }
    }
  }
}

function lineAt(text, index) {
  let line = 1;
  for (let at = text.indexOf("\n"); at !== -1 && at < index; at = text.indexOf("\n", at + 1)) line++;
  return line;
}

/** Tracked files, and new ones not yet added, so it also works before a commit. */
function noteFiles(root) {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCOPES], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(listed.split("\0").filter(Boolean))].filter((file) => statSync(resolve(root, file), { throwIfNoEntry: false })?.isFile());
}

export function checkNotes(root) {
  const allowlist = parseAllowlist(readFileSync(resolve(root, ALLOWLIST_PATH), "utf8"));
  const used = new Set();
  const problems = [];
  const files = requireInputs(noteFiles(root), "notes in git");
  for (const file of files) {
    const text = readFileSync(resolve(root, file), "utf8");
    if (text.includes("\0")) continue;
    for (const { line, kind } of scanText(text, allowlist, used)) problems.push(`${file}:${line} ${kind}`);
  }
  for (const [value, line] of allowlist) if (!used.has(value)) problems.push(`${ALLOWLIST_PATH}:${line} is on the list but in no note; remove the line`);
  return { files: files.length, problems };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const { files, problems } = checkNotes(resolve(fileURLToPath(import.meta.url), "../.."));
  if (problems.length > 0) {
    console.error(`check-note-identifiers: ${problems.length} problem(s). Values are left out on purpose.\n`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(`\nDescribe the person or wallet instead ("the card customer", "one wallet"). A supplier contact, an\naddress of our own or a made-up example goes in ${ALLOWLIST_PATH} with its reason.`);
    process.exitCode = 1;
  } else console.log(`check-note-identifiers: clean (${files} files)`);
}
