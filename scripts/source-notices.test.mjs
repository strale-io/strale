// A source whose terms say nothing passes only on a notice that has run out (DEC-20270101-A, number 2).
// Each way a notice can be wrong is planted on its own; everything else on it stays right.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkRecords, checkRepository, REGISTER } from "./check-vendor-terms.mjs";
import { checkTerms } from "./new-tools-lib.mjs";
import { LIST_START, noticeProblems, queueOnMain, QUEUE, silentProblems, stockholmTime } from "./source-notices.mjs";

const SLUG = "demo-stations";
const HOST = "data.example-stations.org";
const NOW = new Date("2027-01-10T12:00:00Z");
const TERMS = `https://${HOST}/about says nothing about reuse`;
const LINE = `**N-4** · \`no objection\` · source: ${HOST} · public, not about people · ends 2027-01-09 21:00 Stockholm time · terms: ${TERMS}`;
const queue = ({ line = LINE, open = "None.", tail = "", before = "", intro = "How it works." } = {}) => `# Queue\n\n## OPEN\n\n${open}\n\n## DECIDED\n\n${before}\n\n## NOTICES\n\n${intro}\n\n${LIST_START}\n\n${line}\n${tail}`;
const RECORD = {
  vendor: "Demo Stations", hosts: [HOST], capabilities: [SLUG], resale: "silent", notice: "N-4", public_source: true, about_people: false,
  terms_url: `https://${HOST}/about`, accessed: "2027-01-05", decision_ref: `DEC-20270101-A, notice N-4`,
};
const TOOL = "slug: demo-stations\nprocesses_personal_data: false\n";

/** The problems of one change to a notice that is otherwise in order. */
function problems({ record, text = queue(), onMain, tool = TOOL, others = [], now = NOW } = {}) {
  const row = { ...RECORD, ...record };
  const files = { [QUEUE]: text, [`manifests/${SLUG}.yaml`]: tool };
  const read = path => { if (files[path] === undefined) throw new Error(`no ${path}`); return files[path]; };
  return noticeProblems(row, { read, onMain: onMain ?? (() => [text]), register: [row, ...others], now });
}

test("a notice that ran out with no objection passes", () => {
  assert.deepEqual(problems(), []);
  const two = LINE.replace(HOST, `${HOST}, files.example-stations.org`);
  assert.deepEqual(problems({ record: { hosts: [HOST, "files.example-stations.org"] }, text: queue({ line: two }) }), []);
  assert.deepEqual(problems({ text: queue({ tail: LINE.replace("N-4", "N-5") }) }), []);
  assert.deepEqual(problems({ text: queue({ tail: `${LINE.replace("N-4", "N-40")}\n\n**N-41** · a listing on lists.example.com · ends 2027-01-12 21:00 Stockholm time\n`, open: "N-44 and EN-4 are something else." }) }), []);
});

// An official register that names people (DEC-20270102-D).
const PEOPLE = { about_people: true, official_register: true };
const PEOPLE_LINE = LINE.replace("not about people", "official register that names people");
const PEOPLE_TOOL = TOOL.replace("false", "true");
test("an official register that names people passes on a notice that says so", () => {
  assert.deepEqual(problems({ record: PEOPLE, text: queue({ line: PEOPLE_LINE }), tool: PEOPLE_TOOL }), []);
  assert.deepEqual(problems({ record: PEOPLE, text: queue({ line: PEOPLE_LINE }), tool: `${PEOPLE_TOOL}personal_data_categories: [name]\n` }), []);
});

const line = (from, to) => { assert.ok(LINE.includes(from)); return { text: queue({ line: LINE.replace(from, to) }) }; };
const REFUSED = {
  "terms that forbid it": [{ record: { resale: "prohibited" } }, /resale is "prohibited"/],
  "terms nobody has read": [{ record: { resale: "unverified" } }, /resale is "unverified"/],
  "no notice on the record": [{ record: { notice: undefined } }, /no notice/],
  "no such line": [{ record: { notice: "N-5" } }, /N-5 is not a line/],
  "a queue entry instead of a notice": [{ record: { notice: "DQ-4" } }, /no notice/],
  "a source about people": [{ record: { about_people: true } }, /about_people/],
  "a source nobody said is not about people": [{ record: { about_people: undefined } }, /about_people/],
  "a source that is not public": [{ record: { public_source: false } }, /public_source/],
  "a tool with personal data": [{ tool: TOOL.replace("false", "true") }, /no personal data/],
  "a tool that lists personal data": [{ tool: `${TOOL}personal_data_categories: [name]\n` }, /no personal data/],
  "a register whose line says it is not about people": [{ record: PEOPLE, tool: PEOPLE_TOOL }, /says "not about people"/],
  "a people line for a source that is not about people": [line("not about people", "official register that names people"), /says "official register/],
  "a register tool that hides its personal data": [{ record: PEOPLE, text: queue({ line: PEOPLE_LINE }) }, /does not say that the tool returns personal data/],
  "a register tool that screens": [{ record: PEOPLE, text: queue({ line: PEOPLE_LINE }), tool: `${PEOPLE_TOOL}gdpr_art_22_classification: screening_signal\n` }, /plain lookup/],
  "a source about people that is no official register": [{ record: { ...PEOPLE, official_register: false }, text: queue({ line: PEOPLE_LINE }), tool: PEOPLE_TOOL }, /official_register: true/],
  "a tool that screens": [{ tool: `${TOOL}gdpr_art_22_classification: screening_signal\n` }, /plain lookup/],
  "a tool with no manifest": [{ record: { capabilities: ["other-tool"] } }, /manifests\/other-tool\.yaml/],
  "another record that forbids the same host": [{ others: [{ vendor: "Old row", hosts: [HOST], resale: "prohibited" }] }, /"Old row"/],
  "a record with no host": [{ record: { hosts: [] } }, /names no host/],

  "another source": [line(HOST, "data.example-trains.org"), /does not name data\.example-stations\.org/],
  "a source that only ends the same way": [line(HOST, `x${HOST}`), /does not name/],
  "one of two hosts left out": [{ record: { hosts: [HOST, "files.example-stations.org"] } }, /does not name files/],
  "no end time": [line(" · ends 2027-01-09 21:00 Stockholm time", ""), /exactly in the form/],
  "an end day without a clock time": [line("2027-01-09 21:00", "2027-01-09"), /exactly in the form/],
  "an end time in another zone": [line("Stockholm time", "UTC"), /exactly in the form/],
  "a day that does not exist": [line("2027-01-09", "2026-02-30"), /not a time/],
  "an end time still to come": [line("2027-01-09 21:00", "2027-01-10 13:01"), /runs until/],
  "an objection": [line("`no objection`", "`objection`"), /exactly in the form/],
  "an open question": [line("`no objection`", "`open question`"), /exactly in the form/],
  "an objection at the end of the line": [line(TERMS, `${TERMS}. Objected 9 January`), /not exactly in the form/],
  "a denial at the end of the line": [line(TERMS, `${TERMS}. Denied 9 January`), /not exactly in the form/],
  "one word more at the end of the line": [line(TERMS, `${TERMS} no`), /not exactly in the form/],
  "a word of its own before the terms": [line("terms: ", "terms: denied, "), /not exactly in the form/],
  "other terms than the record's": [line(`${HOST}/about`, `${HOST}/other`), /the record's terms_url is/],
  "an objection on the next line": [{ text: queue({ tail: "Petter objects.\n" }) }, /not a notice: "Petter objects/],
  "an objection in a paragraph of its own": [{ text: queue({ tail: "\nNot this one, please.\n" }) }, /not a notice: "Not this one/],
  "an objection under the explanation, by number": [{ text: queue({ intro: "How it works.\n\nPetter objects to N-4." }) }, /mentions N-4 in another place/],
  "an objection under the explanation, by site": [{ text: queue({ intro: "How it works.\n\nNot example-stations.org." }) }, /another text under ## NOTICES/],
  "an objection among the decided entries": [{ text: queue({ before: "**DQ-60** · `decided` · Petter said no to N-4." }) }, /mentions N-4 in another place/],
  "an objection under OPEN, by number": [{ text: queue({ open: "**DQ-60** Petter objects to N-4" }) }, /mentions N-4 in another place/],
  "the number written another way": [{ text: queue({ open: "Petter says no to notice 4." }) }, /mentions N-4 in another place/],
  "an objection on the line of another notice": [{ text: queue({ tail: `${LINE.replace("N-4", "N-5").replace("no objection", "objection")}\n` }) }, /another text under ## NOTICES is about/],
  "no word on what the terms say": [line(TERMS, "silent"), /form/],
  "no statement that it is not about people": [line("public, not about people", "public"), /exactly in the form/],
  "a line outside ## NOTICES": [{ text: queue({ line: "None yet.", before: LINE }) }, /not a line/],
  "the same number twice": [{ text: queue({ tail: `\n${LINE}\n` }) }, /in another place/],
  "a list without its start mark": [{ text: queue().replace(LIST_START, "") }, /not a line/],
  "two NOTICES sections": [{ text: `${queue()}\n## NOTICES\n` }, /not a line/],
  "no NOTICES section": [{ text: queue().replace("## NOTICES", "## Notices") }, /not a line/],
  "an open entry about the host": [{ text: queue({ open: `**DQ-51** · \`approval_required\` · may we use ${HOST}?` }) }, /stays Petter's/],
  "an open entry about the source by name": [{ text: queue({ open: "**DQ-51** may we use demo stations?" }) }, /stays Petter's/],
  "an open entry that names only the parent domain": [{ text: queue({ open: "**DQ-51** Petter does not want example-stations.org." }) }, /is about example-stations\.org/],
  "an open entry that names the site's front page": [{ text: queue({ open: "**DQ-51** see https://www.example-stations.org/terms" }) }, /is about www\.example-stations\.org/],
  "another record that forbids the parent domain": [{ others: [{ vendor: "Old row", hosts: ["www.example-stations.org"], resale: "unverified" }] }, /"Old row"/],
  "an open entry the record points to": [{ record: { decision_ref: "DQ-51" }, text: queue({ open: "**DQ-51** may we?" }) }, /stays Petter's/],
  "no OPEN section": [{ text: queue().replace("## OPEN", "## Open") }, /OPEN section/],

  "a line that is not on main": [{ onMain: () => [queue({ line: "None yet." })] }, /has not stood on main/],
  "a line that was changed in the 72 hours": [{ onMain: () => [queue(), queue({ line: LINE.replace("no objection", "open question") }), queue()] }, /has not stood on main/],
  "an objection elsewhere on main that came and went": [{ onMain: () => [queue(), queue({ open: "Petter objects to N-4." }), queue()] }, /has not stood on main/],
  "a main nobody can read": [{ onMain: () => { throw new Error("no origin/main"); } }, /cannot tell how long .*git fetch origin main/],
  "a main with no history": [{ onMain: () => [] }, /has not stood on main/],
};
for (const [what, [change, why]] of Object.entries(REFUSED)) {
  test(`refused: ${what}`, () => {
    const found = problems(change);
    assert.ok(found.some(p => why.test(p)), found.join("\n") || "nothing was refused");
  });
}

test("only the source itself is found under OPEN, not a word or a domain that contains its name", () => {
  const met = { vendor: "Met", hosts: ["api.met.example"] };
  const row = { ...RECORD, ...met };
  const text = open => queue({ open, line: LINE.replace(`source: ${HOST}`, `source: ${met.hosts[0]}`) });
  for (const open of ["metered calls, and the limit was met", "the notes are on notmet.example", "met.example.com is another site"]) assert.deepEqual(problems({ record: row, text: text(open) }), [], open);
  for (const open of ["may we use Met?", "may we use met.example?"]) assert.equal(problems({ record: row, text: text(open) }).length, 1, open);
  // An ending that many owners share is nobody's name.
  const gov = { hosts: ["data.stations.gov.uk"] };
  const govText = open => queue({ open, line: LINE.replace(`source: ${HOST}`, "source: data.stations.gov.uk") });
  assert.deepEqual(problems({ record: gov, text: govText("gov.uk and www.gov.uk and ons.gov.uk") }), []);
  assert.equal(problems({ record: gov, text: govText("stations.gov.uk") }).length, 1);
});

test("the end time is Stockholm's, summer and winter", () => {
  assert.equal(stockholmTime("2027-01-09 21:00").toISOString(), "2027-01-09T20:00:00.000Z");
  assert.equal(stockholmTime("2027-07-09 21:00").toISOString(), "2027-07-09T19:00:00.000Z");
  assert.equal(stockholmTime("2027-03-28 02:30"), undefined); // the clock skips it
  assert.equal(stockholmTime("2027-10-31 02:30").toISOString(), "2027-10-31T01:30:00.000Z"); // the later of two
  assert.equal(stockholmTime("2027-01-09 25:00"), undefined);
  const at = iso => problems({ now: new Date(iso) }).length;
  assert.deepEqual([at("2027-01-09T19:59:59Z"), at("2027-01-09T20:00:00Z")], [1, 0]);
});

// ── the clock, read from the history of main ──

const roots = [];
after(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));

/** A repository whose main got each queue text at the given time. */
const repo = (...history) => repoWith([RECORD], ...history);
/** The same, with this register on main. */
function repoWith(register, ...history) {
  const root = mkdtempSync(join(tmpdir(), "source-notices-"));
  roots.push(root);
  const git = (date, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: root, encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, HOME: root, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  git(history[0][0], "init", "-q", "-b", "main");
  write(`manifests/${SLUG}.yaml`, TOOL);
  write(DECISIONS, "# Decisions\n");
  for (const [date, text] of history) {
    write(QUEUE, text);
    write(REGISTER, JSON.stringify(register));
    git(date, "add", "-A");
    git(date, "commit", "-qm", "main");
  }
  git(NOW.toISOString(), "update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, write, git };
}
const DECISIONS = "docs/decisions/ACTIVE.md";
const errors = root => checkRepository(root, NOW).errors;
const NONE = queue({ line: "None yet." });

test("the register check counts 72 hours from when the line reached main", () => {
  assert.deepEqual(errors(repo(["2027-01-01T00:00:00Z", NONE], ["2027-01-07T12:00:00Z", queue()]).root), []);
  assert.match(errors(repo(["2027-01-01T00:00:00Z", NONE], ["2027-01-07T12:00:01Z", queue()]).root).join(), /has not stood on main/);
});

test("an objection that came and went starts the 72 hours again", () => {
  const objected = queue({ line: LINE.replace("no objection", "objection") });
  const { root } = repo(["2027-01-01T00:00:00Z", queue()], ["2027-01-08T00:00:00Z", objected], ["2027-01-08T01:00:00Z", queue()]);
  assert.match(errors(root).join(), /has not stood on main/);
  assert.equal(queueOnMain(root, NOW).length, 3);
});

test("a line that is only on the branch, or an objection only on the branch, is refused", () => {
  const late = repo(["2027-01-01T00:00:00Z", NONE]);
  late.write(QUEUE, queue());
  late.git("2027-01-02T00:00:00Z", "add", "-A");
  late.git("2027-01-02T00:00:00Z", "commit", "-qm", "branch, with an old date");
  assert.match(errors(late.root).join(), /has not stood on main/);
  const answered = repo(["2027-01-01T00:00:00Z", queue()]);
  assert.deepEqual(errors(answered.root), []);
  answered.write(QUEUE, queue({ line: LINE.replace("no objection", "objection") }));
  assert.match(errors(answered.root).join(), /exactly in the form/);
});

test("a history that starts too late, or no main at all, is refused", () => {
  assert.match(errors(repo(["2027-01-09T00:00:00Z", queue()]).root).join(), /does not reach 72 hours back/);
  const { root, git } = repo(["2027-01-01T00:00:00Z", queue()]);
  git(NOW.toISOString(), "update-ref", "-d", "refs/remotes/origin/main");
  assert.match(errors(root).join(), /cannot tell how long/);
  assert.match(errors(root).join(), /compared with the register on main.*git fetch origin main/);
});

// ── which record may become silent ──

const PAST = "2027-01-01T00:00:00Z";
const OLD = { vendor: "Demo Stations", hosts: [HOST], capabilities: [SLUG], resale: "prohibited" };
/** The errors of a branch that writes `next`, where main has `before`. */
function becomes(next, before, decision) {
  const { root, write, git } = repoWith(before, [PAST, queue()]);
  if (decision) {
    write(DECISIONS, decision);
    git(PAST, "commit", "-qam", "a decision on main");
    git(PAST, "update-ref", "refs/remotes/origin/main", "HEAD");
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

for (const resale of ["prohibited", "unverified", "permitted"]) {
  const old = { ...OLD, resale, ...(resale === "permitted" && { basis: "published_terms" }) };
  test(`refused: ${resale} on main, silent on the branch, with a notice that has run out`, () => {
    for (const [what, next] of Object.entries({
      "the same row": RECORD,
      "a new name for it": { ...RECORD, vendor: "Stations, again" },
      "no tool on it yet": { ...RECORD, capabilities: [] },
    })) assert.match(becomes([next], [old]).join(), /needs Petter's decision/, what);
  });
}

test("refused: a forbidden source on the parent domain, and one that left the register before", () => {
  assert.match(becomes([RECORD], [{ ...OLD, vendor: "Other", hosts: ["www.example-stations.org"] }]).join(), /needs Petter's decision/);
  const { root, write, git } = repoWith([OLD], [PAST, queue()]);
  write(REGISTER, JSON.stringify([{ ...OLD, vendor: "Other", hosts: ["example.net"] }]));
  git(PAST, "commit", "-qam", "the row goes away");
  git(PAST, "update-ref", "refs/remotes/origin/main", "HEAD");
  write(REGISTER, JSON.stringify([RECORD]));
  assert.match(errors(root).join(), /"Demo Stations" as "prohibited".*needs Petter's decision/);
});

test("Petter's decision counts when it is on main, active, and names the source", () => {
  const decided = (text, ref = "DEC-20270105-A, notice N-4") => becomes([{ ...RECORD, decision_ref: ref }], [OLD], text).filter(e => /needs Petter's decision/.test(e)).length;
  const entry = `- **DEC-20270105-A** (global, active): **A decision.** silent source: ${HOST}. More.\n`;
  assert.equal(decided(entry), 0);
  assert.equal(decided(entry, "DEC-20270101-A"), 1);
  assert.equal(decided(entry.replace("active", "superseded")), 1);
  assert.equal(decided(entry.replace(HOST, "example.net")), 1);
  assert.equal(decided(entry.replace("silent source: ", "about ")), 1);
  // Written only on the branch.
  const { root, write } = repoWith([OLD], [PAST, queue()]);
  write(DECISIONS, entry);
  write(REGISTER, JSON.stringify([{ ...RECORD, decision_ref: "DEC-20270105-A" }]));
  assert.match(errors(root).join(), /needs Petter's decision/);
  assert.equal(silentProblems(RECORD, { registers: [], register: [RECORD], decisions: "" }).length, 0);
});

// ── the two checks that use it ──

test("the register refuses a silent row in use without its three answers, and a notice on any other row", () => {
  const bad = change => checkRecords([{ ...RECORD, ...change }], () => "x").length;
  assert.equal(bad({}), 0);
  assert.equal(bad({ capabilities: [], notice: undefined, public_source: undefined, about_people: undefined }), 0);
  assert.equal(bad({ about_people: true, official_register: true }), 0);
  for (const change of [{ notice: undefined }, { public_source: undefined }, { about_people: true }, { about_people: undefined, official_register: true }, { resale: "prohibited" }, { resale: "permitted", basis: "published_terms" }]) {
    assert.equal(bad(change), 1, JSON.stringify(change));
  }
});

test("the check for new tools asks for the notice, and for no sentence to quote", () => {
  const ctx = (record, text = queue()) => ({
    terms: [{ ...RECORD, ...record }], today: "2027-01-10", now: NOW, workspace: [],
    read: path => (path === QUEUE ? text : TOOL), queueOnMain: () => [text],
    upstreams: () => ({ executor: ["x.ts"], hosts: new Map([[HOST, [{ url: `https://${HOST}/v1`, file: "x.ts" }]]]), metered: [], open: [], unread: [], unnamedVendor: [], imports: [], network: true }),
  });
  const manifest = { processes_personal_data: false, data_access: { lane: "preferred", acquisition_method: "direct_api" } };
  const codes = (...args) => checkTerms({ slug: SLUG, manifest }, ctx(...args)).map(([code]) => code);
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ notice: undefined }), ["NOTICE_NOT_SETTLED"]);
  assert.deepEqual(codes({}, NONE), ["NOTICE_NOT_SETTLED"]);
  assert.deepEqual(codes({ resale: "prohibited" }), ["RESALE_NOT_PERMITTED", "NO_DECIDING_QUOTE"]);
  assert.deepEqual(codes({ terms_url: "" }), ["NOTICE_NOT_SETTLED", "TERMS_INCOMPLETE"]);
  assert.deepEqual(codes({ accessed: "2027-01-11" }), ["TERMS_INCOMPLETE"]);
});
