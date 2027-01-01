import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { ALLOWLIST_PATH, checkNotes, parseAllowlist, scanText } from "./check-note-identifiers.mjs";

// Every value here is made up. They are joined at run time so that none of
// them reads as a real identifier in this file.
const email = ["someone", "a-shop.co"].join("@");
const wallet = `0x${"5c1e9a70b2".repeat(4)}`;
const key = "5c1e9a70b2d4f836";
const uuid = ["5c1e9a70", "b2d4", "4836", "9a17", "c3e5d7f90b12"].join("-");
const ip = [81, 2, 69, 142].join(".");
const txHash = `0x${"5c1e9a70b2d4f836".repeat(4)}`;
const stripeId = ["cus", "Q5c1E9a70B2d4F"].join("_");
const none = new Map();
const kinds = (text, allowlist = none) => scanText(text, allowlist).map((f) => f.kind);

test("an identifier in a note is found, with its line", () => {
  for (const [line, kind] of [
    [`They wrote from ${email}.`, "email address"],
    [`/v1/users?q=${email.replace("@", "%40")}`, "email address"],
    [`Paid by ${wallet}.`, "wallet address"],
    [`Paid by ${wallet.toUpperCase().replace("0X", "0x")}.`, "wallet address"],
    [`Paid by ${wallet.slice(0, 8)}…${wallet.slice(-4)}.`, "shortened wallet address"],
    [`Paid by ${wallet.slice(0, 6)}...`, "shortened wallet address"],
    [`largest \`x402:v1:${key}\``, "payer key"],
    [`largest \`x402:v1:${key.slice(0, 6)}…\``, "payer key"],
    [`| \`user:${key.slice(0, 8)}\` |`, "payer key"],
    [`\`user:v1:${uuid}\` came back`, "payer key"],
    [`The account with id ${uuid} came back`, "account or payer id"],
    [`Account \`${key.slice(0, 8)}…\` ran it`, "account or payer id"],
    [`wallet_id: ${uuid}`, "account or payer id"],
    [`payer ${key}`, "account or payer id"],
    [`\`${key.slice(0, 8)}\` is the second buyer`, "account or payer id"],
    [`\`${key.slice(0, 6)}\` 105 calls on Friday`, "account or payer id"],
    [`From ${email.replace("@", "[at]")}.`, "email address"],
    [`From ${email.replace("@", " (at) ").replace(".co", " (dot) co")}.`, "email address"],
    [`Settled in ${txHash}.`, "payment or block hash"],
    [`https://basescan.org/tx/${txHash}`, "payment or block hash"],
    [`https://basescan.org/tx/${txHash.slice(0, 10)}`, "payment or block hash"],
    [`Stripe customer ${stripeId}`, "Stripe id"],
    [`It came from ${ip}.`, "IP address"],
    [`http://${ip}:8080/ and ${ip}/32`, "IP address"],
    [`"ipHash": "${key}"`, "IP address hash"],
    [`ip_hash \`${key.slice(0, 8)}\``, "IP address hash"],
    [`{"payer":"${key}"}`, "account or payer id"],
    [`{\\"payer_hash\\": \\"${key}\\"}`, "account or payer id"],
    [`"userId": "${uuid}",`, "account or payer id"],
    [`"customerId": "${key.slice(0, 4)}…"`, "account or payer id"],
    [`\`${key.slice(0, 8)}\` is the card account`, "account or payer id"],
    [`\`${uuid}\`, the newest customer`, "account or payer id"],
    [`| \`${key.slice(0, 8)}\` | third buyer | 12 |`, "account or payer id"],
    [`\`${key.slice(0, 4)}…\` (a new wallet)`, "account or payer id"],
    [`Two customers came back, led by \`${key.slice(0, 4)}…\`.`, "account or payer id"],
  ]) {
    const found = scanText(`first line\n${line}`, none);
    assert.ok(found.some((f) => f.kind === kind), `expected a ${kind}: ${line}`);
    assert.ok(found.every((f) => f.line === 2));
  }
});

test("ordinary notes pass", () => {
  for (const line of [
    "The largest buyer came back; 1,055 calls in a day.",
    "user@example.com, a@shop.test, system@strale.internal, hello@strale.io",
    "payTo 0x0000000000000000000000000000000000000001, or 0x1234...",
    "merged as `5c1e9a7`, run 20260101123456",
    "buyer facade, customer added, account decade",
    `C:/Users/someone/Temp/${uuid}/scratchpad`,
    "npm i @scope/pkg@1.2.3 and node:22@sha256",
    "`x402:abc` is not a key",
    "Production `5c1e9a7` served 12 calls",
    "Merged `5c1e9a7` (buyer page).",
    "Merge commit `5c1e9a7` is the customer page",
    "git clone git@github.com:someone/else.git, logo@2x.png",
    "customer 100000 rows, account: 20260101",
    "127.0.0.1, 10.1.2.3, 192.168.1.1, 203.0.113.9 and 1.1.1.1",
    "Chrome/120.5.6.7, RFC 9309 §2.3.1.3, 188.0.0.0/8, v1.2.3",
    "company-data in_liquidation, Austria (AT) firm.at",
    "| Who | Merged as | Calls |\n|---|---|---|\n| one session | `5c1e9a7` | 100000 |",
  ]) assert.deepEqual(kinds(line), [], line);
});

test("an id in a table is found in the column that says who", () => {
  for (const heading of ["Buyer", "Wallet id", "Who"]) {
    for (const cell of [`\`${key.slice(0, 8)}\``, `${key.slice(0, 4)}…`, uuid]) {
      const table = `Week 1\n\n| Rank | ${heading} | Calls |\n|---:|:---|---|\n| 1 | one wallet | 9 |\n| 2 | ${cell} | 8 |\n`;
      assert.deepEqual(scanText(table, none), [{ line: 6, kind: "account or payer id" }], table);
    }
  }
});

test("a listed value passes, and only that value", () => {
  const list = parseAllowlist(`# contacts\n${email} :: supplier\n${wallet} :: our wallet\n`);
  assert.deepEqual(kinds(`${email.toUpperCase()} ${wallet} ${wallet.slice(0, 6)}…`, list), []);
  assert.deepEqual(kinds(`x${email}`, list), ["email address"]);
  assert.deepEqual(kinds("0x9b1c…", list), ["shortened wallet address"]);
});

test("a list line needs a reason and appears once", () => {
  assert.throws(() => parseAllowlist("a@b.co"), /:1 needs/);
  assert.throws(() => parseAllowlist("a@b.co :: x\nA@b.co :: y"), /:2 repeats/);
  // The message names the line, not the value.
  assert.throws(() => parseAllowlist("a@b.co"), (error) => !error.message.includes("a@b.co"));
});

function withRepo(files, run) {
  const root = mkdtempSync(join(tmpdir(), "note-identifiers-"));
  try {
    for (const [file, text] of Object.entries({ [ALLOWLIST_PATH]: "", ...files })) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    execFileSync("git", ["init", "-q"], { cwd: root });
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("every note folder and the root are read and the report never holds the value", () => {
  const note = `Intent: x\n\nFrom ${email}, paid by ${wallet}.\n`;
  const read = ["README.md", "apps/api/docs/e.md", "archive/c.json", "design/f.md", "docs/a.md", "handoff/_general/b.md"];
  const { problems } = withRepo(Object.fromEntries([...read, "apps/d.md"].map((file) => [file, note])), checkNotes);
  assert.deepEqual([...problems].sort(), read.flatMap((f) => [`${f}:3 email address`, `${f}:3 wallet address`]));
  assert.ok(!problems.join().includes(email) && !problems.join().includes(wallet));
});

test("a list line that no note uses fails, without showing it", () => {
  const { problems } = withRepo({ "docs/a.md": "nothing here\n", [ALLOWLIST_PATH]: `${email} :: supplier\n` }, checkNotes);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /allowlist\.txt:1 is on the list but in no note/);
  assert.ok(!problems[0].includes(email));
});

test("no notes at all is an error, not a pass", () => {
  assert.throws(() => withRepo({}, checkNotes), /EMPTY_INPUT/);
});

test("the notes in this repository pass", () => {
  assert.deepEqual(checkNotes(join(import.meta.dirname, "..")).problems, []);
});
