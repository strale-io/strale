// A source whose terms say nothing may be used at once, and Petter is told the same day (DEC-20270102-N).
// Each way a source can still be a no is planted on its own; everything else on it stays right.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkRecords, checkRepository, REGISTER } from "./check-vendor-terms.mjs";
import { checkTerms } from "./new-tools-lib.mjs";
import { QUEUE, silentProblems, silentUseProblems } from "./source-notices.mjs";

const SLUG = "demo-stations";
const HOST = "data.example-stations.org";
const NOW = new Date("2027-01-10T12:00:00Z");
const queue = (open = "None.") => `# Queue\n\n## OPEN\n\n${open}\n\n## DECIDED\n\n## NOTICES\n\nNone yet.\n`;
const RECORD = {
  vendor: "Demo Stations", hosts: [HOST], capabilities: [SLUG], resale: "silent", told_petter_on: "2027-01-10", public_source: true, about_people: false,
  terms_url: `https://${HOST}/about`, accessed: "2027-01-05", decision_ref: "DEC-20270102-N",
};
const TOOL = "slug: demo-stations\nprocesses_personal_data: false\n";

/** The problems of one change to a source that is otherwise in order. */
function problems({ record, text = queue(), tool = TOOL, others = [] } = {}) {
  const row = { ...RECORD, ...record };
  const files = { [QUEUE]: text, [`manifests/${SLUG}.yaml`]: tool };
  const read = path => { if (!files[path]) throw new Error(`no ${path}`); return files[path]; };
  return silentUseProblems(row, { read, register: [row, ...others], today: "2027-01-10" });
}

test("a public source that is not about people may be used the day Petter is told", () => {
  assert.deepEqual(problems(), []);
  assert.deepEqual(problems({ record: { told_petter_on: "2027-01-03" } }), []);
});

// An official register that names people (DEC-20270102-D).
const PEOPLE = { about_people: true, official_register: true };
const PEOPLE_TOOL = TOOL.replace("false", "true");
test("so may an official register that names people", () => {
  assert.deepEqual(problems({ record: PEOPLE, tool: PEOPLE_TOOL }), []);
  assert.deepEqual(problems({ record: PEOPLE, tool: `${PEOPLE_TOOL}personal_data_categories: [name]\n` }), []);
});

const REFUSED = {
  "terms that forbid it": [{ record: { resale: "prohibited" } }, /resale is "prohibited"/],
  "terms nobody has read": [{ record: { resale: "unverified" } }, /resale is "unverified"/],
  "no word on when Petter was told": [{ record: { told_petter_on: undefined } }, /told_petter_on/],
  "something else than a day": [{ record: { told_petter_on: "in chat" } }, /told_petter_on/],
  "a day that does not exist": [{ record: { told_petter_on: "2026-02-30" } }, /told_petter_on/],
  "a day before telling was enough": [{ record: { told_petter_on: "2027-01-01" } }, /not before 2027-01-02/],
  "a day still to come": [{ record: { told_petter_on: "2027-01-11" } }, /told_petter_on/],
  "a source about people": [{ record: { about_people: true }, tool: PEOPLE_TOOL }, /needs Petter's yes/],
  "a source about people that is no official register": [{ record: { ...PEOPLE, official_register: false }, tool: PEOPLE_TOOL }, /official_register: true/],
  "a source nobody said is not about people": [{ record: { about_people: undefined } }, /about_people/],
  "a source that is not public": [{ record: { public_source: false } }, /public_source/],
  "a tool with personal data": [{ tool: TOOL.replace("false", "true") }, /no personal data/],
  "a tool that lists personal data": [{ tool: `${TOOL}personal_data_categories: [name]\n` }, /no personal data/],
  "a register tool that hides its personal data": [{ record: PEOPLE }, /does not say that the tool returns personal data/],
  "a register tool that screens": [{ record: PEOPLE, tool: `${PEOPLE_TOOL}gdpr_art_22_classification: screening_signal\n` }, /plain lookup/],
  "a tool that screens": [{ tool: `${TOOL}gdpr_art_22_classification: screening_signal\n` }, /plain lookup/],
  "a tool with no manifest": [{ record: { capabilities: ["other-tool"] } }, /manifests\/other-tool\.yaml/],
  "a record with no host": [{ record: { hosts: [] } }, /names no host/],
  "another record that forbids the same host": [{ others: [{ vendor: "Old row", hosts: [HOST], resale: "prohibited" }] }, /"Old row"/],
  "another record that forbids the parent domain": [{ others: [{ vendor: "Old row", hosts: ["www.example-stations.org"], resale: "unverified" }] }, /"Old row"/],

  "an open entry about the host": [{ text: queue(`**DQ-51** · \`approval_required\` · may we use ${HOST}?`) }, /stays Petter's/],
  "an open entry about the source by name": [{ text: queue("**DQ-51** may we use demo stations?") }, /stays Petter's/],
  "an open entry that names only the parent domain": [{ text: queue("**DQ-51** Petter does not want example-stations.org.") }, /is about example-stations\.org/],
  "an open entry that names the site's front page": [{ text: queue("**DQ-51** see https://www.example-stations.org/terms") }, /is about www\.example-stations\.org/],
  "an open entry the record points to": [{ record: { decision_ref: "DQ-51" }, text: queue("**DQ-51** may we?") }, /is about DQ-51/],
  "no OPEN section": [{ text: queue().replace("## OPEN", "## Open") }, /OPEN section/],
  "no queue": [{ text: "" }, /cannot be read/],
};
for (const [what, [change, why]] of Object.entries(REFUSED)) {
  test(`refused: ${what}`, () => {
    const found = problems(change);
    assert.ok(found.some(p => why.test(p)), found.join("\n") || "nothing was refused");
  });
}

test("only the source itself is found under OPEN, not a word, a domain or a number that contains it", () => {
  const met = { vendor: "Met", hosts: ["api.met.example"] };
  for (const open of ["metered calls, and the limit was met", "the notes are on notmet.example", "met.example.com is another site"]) assert.deepEqual(problems({ record: met, text: queue(open) }), [], open);
  for (const open of ["may we use Met?", "may we use met.example?"]) assert.equal(problems({ record: met, text: queue(open) }).length, 1, open);
  // An ending that many owners share is nobody's name.
  const gov = { hosts: ["data.stations.gov.uk"] };
  assert.deepEqual(problems({ record: gov, text: queue("gov.uk and www.gov.uk and ons.gov.uk") }), []);
  assert.equal(problems({ record: gov, text: queue("stations.gov.uk") }).length, 1);
  assert.deepEqual(problems({ record: { decision_ref: "DQ-5" }, text: queue("**DQ-51** may we?") }), []);
});

// ── which record may become silent, read from the history of main ──

const roots = [];
after(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));

const DECISIONS = "docs/decisions/ACTIVE.md";
const PAST = "2027-01-01T00:00:00Z";
/** A repository with this register on main. */
function repoWith(register) {
  const root = mkdtempSync(join(tmpdir(), "source-notices-"));
  roots.push(root);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: root, encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, HOME: root, GIT_AUTHOR_DATE: PAST, GIT_COMMITTER_DATE: PAST } });
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const toMain = () => { git("add", "-A"); git("commit", "-qm", "main"); git("update-ref", "refs/remotes/origin/main", "HEAD"); };
  git("init", "-q", "-b", "main");
  write(`manifests/${SLUG}.yaml`, TOOL);
  write(DECISIONS, "# Decisions\n");
  write(QUEUE, queue());
  write(REGISTER, JSON.stringify(register));
  toMain();
  return { root, write, git, toMain };
}
const errors = root => checkRepository(root, new Date("2027-01-10T12:00:00Z")).errors;

test("the register check asks the same of a row in use, and needs main to compare with", () => {
  const { root, write, git } = repoWith([RECORD]);
  assert.deepEqual(errors(root), []);
  write(QUEUE, queue(`**DQ-51** Petter objects to ${HOST}`));
  assert.match(errors(root).join(), /Demo Stations: an entry under ## OPEN is about/);
  write(QUEUE, queue());
  git("update-ref", "-d", "refs/remotes/origin/main");
  assert.match(errors(root).join(), /compared with the register on main.*git fetch origin main/);
});

const OLD = { vendor: "Demo Stations", hosts: [HOST], capabilities: [SLUG], resale: "prohibited" };
/** The errors of a branch that writes `next`, where main has `before`. */
function becomes(next, before, decision) {
  const { root, write, toMain } = repoWith(before);
  if (decision) {
    write(DECISIONS, decision);
    toMain();
  }
  write(REGISTER, JSON.stringify(next));
  return errors(root);
}

test("a source that is new, or silent on main already, may be silent", () => {
  assert.deepEqual(becomes([RECORD], [{ ...OLD, vendor: "Other", hosts: ["example.net"] }]), []);
  assert.deepEqual(becomes([RECORD], [{ ...RECORD, capabilities: [] }]), []);
  // Another source on the same site, allowed and kept as it is.
  const neighbour = { ...OLD, vendor: "Other", resale: "permitted", basis: "published_terms", capabilities: [] };
  assert.deepEqual(becomes([neighbour, RECORD], [neighbour]), []);
});

test("a host added to a silent row is told to Petter on its own", () => {
  const wider = told => [{ ...RECORD, hosts: [HOST, "api.other-two.net"], told_petter_on: told }];
  const main = [{ ...RECORD, told_petter_on: "2027-01-03" }];
  assert.match(becomes(wider("2027-01-03"), main).join(), /api\.other-two\.net is new on this row/);
  assert.deepEqual(becomes(wider("2027-01-09"), main), []);
  // Told about both on the same day.
  assert.deepEqual(becomes(wider("2027-01-10"), [{ ...RECORD, told_petter_on: "2027-01-10" }]), []);
});

for (const resale of ["prohibited", "unverified", "permitted"]) {
  const old = { ...OLD, resale, ...(resale === "permitted" && { basis: "published_terms" }) };
  test(`refused: ${resale} on main, silent on the branch`, () => {
    for (const [what, next] of Object.entries({
      "the same row": RECORD,
      "a new name for it": { ...RECORD, vendor: "Stations, again" },
      "no tool on it yet": { ...RECORD, capabilities: [] },
    })) assert.match(becomes([next], [old]).join(), /needs Petter's decision/, what);
  });
}

test("refused: a forbidden source on the parent domain, and one that left the register before", () => {
  assert.match(becomes([RECORD], [{ ...OLD, vendor: "Other", hosts: ["www.example-stations.org"] }]).join(), /needs Petter's decision/);
  const { root, write, toMain } = repoWith([OLD]);
  write(REGISTER, JSON.stringify([{ ...OLD, vendor: "Other", hosts: ["example.net"] }]));
  toMain();
  write(REGISTER, JSON.stringify([RECORD]));
  assert.match(errors(root).join(), /"Demo Stations" as "prohibited".*needs Petter's decision/);
});

test("Petter's decision counts when it is on main, active, and names the source", () => {
  const decided = (text, ref = "DEC-20270105-A") => becomes([{ ...RECORD, decision_ref: ref }], [OLD], text).filter(e => /needs Petter's decision/.test(e)).length;
  const entry = `- **DEC-20270105-A** (global, active): **A decision.** silent source: ${HOST}. More.\n`;
  assert.equal(decided(entry), 0);
  assert.equal(decided(entry, "DEC-20270101-A"), 1);
  assert.equal(decided(entry.replace("active", "superseded")), 1);
  assert.equal(decided(entry.replace(HOST, "example.net")), 1);
  assert.equal(decided(entry.replace("silent source: ", "about ")), 1);
  // Written only on the branch.
  const { root, write } = repoWith([OLD]);
  write(DECISIONS, entry);
  write(REGISTER, JSON.stringify([{ ...RECORD, decision_ref: "DEC-20270105-A" }]));
  assert.match(errors(root).join(), /needs Petter's decision/);
  assert.equal(silentProblems(RECORD, { registers: [], register: [RECORD], decisions: "" }).length, 0);
});

// ── the two checks that use it ──

test("the register refuses a silent row in use without its three answers, and told_petter_on on any other row", () => {
  const bad = change => checkRecords([{ ...RECORD, ...change }], () => "x").length;
  assert.equal(bad({}), 0);
  assert.equal(bad({ capabilities: [], told_petter_on: undefined, public_source: undefined, about_people: undefined }), 0);
  assert.equal(bad({ about_people: true, official_register: true }), 0);
  for (const change of [{ told_petter_on: undefined }, { told_petter_on: "2026-02-30" }, { public_source: undefined }, { about_people: true }, { about_people: undefined, official_register: true }, { resale: "prohibited" }, { resale: "permitted", basis: "published_terms" }]) {
    assert.equal(bad(change), 1, JSON.stringify(change));
  }
});

test("the check for new tools asks whether the source may be used, and for no sentence to quote", () => {
  const ctx = (record, text = queue()) => ({
    terms: [{ ...RECORD, ...record }], today: "2027-01-10", workspace: [],
    read: path => (path === QUEUE ? text : TOOL),
    upstreams: () => ({ executor: ["x.ts"], hosts: new Map([[HOST, [{ url: `https://${HOST}/v1`, file: "x.ts" }]]]), metered: [], open: [], unread: [], unnamedVendor: [], imports: [], network: true }),
  });
  const manifest = { processes_personal_data: false, data_access: { lane: "preferred", acquisition_method: "direct_api" } };
  const codes = (...args) => checkTerms({ slug: SLUG, manifest }, ctx(...args)).map(([code]) => code);
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ told_petter_on: undefined }), ["SILENT_TERMS_NOT_READY"]);
  assert.deepEqual(codes({}, queue(`**DQ-51** may we use ${HOST}?`)), ["SILENT_TERMS_NOT_READY"]);
  assert.deepEqual(codes({ resale: "prohibited" }), ["RESALE_NOT_PERMITTED", "NO_DECIDING_QUOTE"]);
  assert.deepEqual(codes({ terms_url: "" }), ["TERMS_INCOMPLETE"]);
  assert.deepEqual(codes({ accessed: "2027-01-11" }), ["TERMS_INCOMPLETE"]);
});
