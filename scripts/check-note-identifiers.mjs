#!/usr/bin/env node
/**
 * Notes in docs/, handoff/ and archive/ are public. They may say "the largest
 * buyer", never which one: no email address, wallet address, payer key or
 * account id goes in them unless it is on the reviewed list beside this file
 * (note-identifiers-allowlist.txt: supplier and authority contacts, our own
 * addresses, public contracts, made-up examples).
 *
 *   npm run notes:check
 *
 * Prints the file, the line and the kind of identifier, never the identifier:
 * the log of a failed run is public too.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requireInputs } from "./require-inputs.mjs";

export const SCOPES = ["docs", "handoff", "archive"];
export const ALLOWLIST_PATH = "scripts/note-identifiers-allowlist.txt";

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const ACCOUNT_WORD = "(?<![a-z])(?:payer|buyer|customer|wallet|account|user|sign-?up)s?(?![a-z])";

/** Each pattern's first group is the identifier. `before` must match the line up to it, `beside` 40 characters on either side. */
const PATTERNS = [
  { kind: "email address", re: /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g },
  { kind: "wallet address", re: /(?<![0-9a-z])(0x[0-9a-f]{40})(?![0-9a-f])/gi },
  { kind: "shortened wallet address", re: /(?<![0-9a-z])(0x[0-9a-f]{4,39})(?:…|\.{2,3})/gi },
  { kind: "payer key", re: /\b((?:x402|user):(?:v\d+:)?[0-9a-f]{2,}[0-9a-f-]*)/gi },
  // A full id up to 40 characters after the word, unless it is part of a path.
  { kind: "account or payer id", re: new RegExp(`(?<![0-9a-z/\\\\-])(${UUID})(?![0-9a-z])`, "gi"), before: new RegExp(`${ACCOUNT_WORD}[^/\\\\]{1,40}$`, "i") },
  // A shortened id or a hash right after the word: "buyer `1a2b3c4d`", "account id 1a2b3c…".
  { kind: "account or payer id", re: new RegExp(`${ACCOUNT_WORD}(?:[ _-](?:id|hash|key))?[ :=]{1,2}["'\`(]{0,2}([0-9a-f]{6,64})(?![0-9a-z-])`, "gi") },
  // "`1a2b3c4d`, the second buyer", "`1a2b3c4d` 40 calls". Narrower words than above: a commit id looks the same.
  { kind: "account or payer id", re: /`([0-9a-f]{6,64})…?`/gi, beside: /(?<![-\w])(?:payer|buyer)s?\b|\d calls\b/i },
];

/** Domains nobody can receive mail at (RFC 2606 and 6761), and our own. */
const OPEN_DOMAIN = /(?:@|%40)(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost|internal|local|strale\.io|strale\.dev)$/i;
/** 0x000…01, 0xabcabc…: typed by hand, not somebody's wallet. */
const isMadeUpHex = (hex) => /^0*[0-9a-f]?$/i.test(hex) || /^(.{1,4})\1+$/i.test(hex) || "1234567890abcdef1234567890abcdef".startsWith(hex.toLowerCase());

function isMadeUp(kind, value) {
  if (kind === "email address") return OPEN_DOMAIN.test(value);
  const id = value.replace(/^0x/i, "").replace(/^(?:x402|user):(?:v\d+:)?/i, "");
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
  for (const { kind, re, before, beside } of PATTERNS) {
    for (const found of text.matchAll(re)) {
      if (before || beside) {
        const end = found.index + found[0].length;
        const left = text.slice(Math.max(0, found.index - 60), found.index).split("\n").at(-1);
        const right = text.slice(end, end + 40).split("\n")[0];
        if (before && !before.test(left)) continue;
        if (beside && !beside.test(left.slice(-40)) && !beside.test(right)) continue;
      }
      const value = found[1].toLowerCase().replace("%40", "@");
      if (isMadeUp(kind, value)) continue;
      // A shortened wallet is fine when it is the start of a listed one.
      const listed = allowlist.has(value) ? value
        : kind.startsWith("shortened") ? [...allowlist.keys()].find((entry) => entry.startsWith(value)) : undefined;
      if (listed) used.add(listed);
      else {
        const line = lineAt(text, found.index);
        findings.set(`${line} ${kind}`, { line, kind });
      }
    }
  }
  return [...findings.values()].sort((a, b) => a.line - b.line);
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
  const files = requireInputs(noteFiles(root), `${SCOPES.join(", ")} files in git`);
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
