/**
 * May a source be sold although its terms leave resale open? (`resale: "unverified"`)
 *
 * Only when Petter accepted selling it in a decision, and the source's record names that decision as
 * `accepted_in`. The listing job runs in production without docs/, so it reads only that field
 * (recordPermitsResale in apps/api/src/lib/vendor-terms.ts). This file holds the field to the decision:
 * `npm run vendor-terms:check` and `npm run new-tools:check` both run it, so a field without a valid
 * decision does not reach main, and a decision that is later superseded fails until the field goes.
 *
 * What it cannot see: whether the decision covers every source on the record (a job-board system or a
 * server that came later, say), and conditions in its text. The reviewer reads the decision.
 */
import { QUEUE, section } from "./source-notices.mjs";

export const DECISIONS = "docs/decisions/ACTIVE.md";
export const DECISION_ID = /^DEC-\d{8}-[A-Z]+$/;

const ACCEPTS = /\b(?:may be sold|may go on sale|goes? on sale|(?:is|are) accepted)\b/i;
const STOPS = /\b(?:not|never|no longer|off sale|stops?|stopped|until)\b/i;
const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const questionsIn = text => [...new Set((text ?? "").match(/\bDQ-\d+\b/g) ?? [])];

/** Why this record may not be sold on the decision it names; empty when it may. `read(path)` gives a file of the branch. */
export function acceptanceProblems(record, { read }) {
  const id = record.accepted_in;
  if (record.resale !== "unverified") return [`accepted_in belongs only to a row whose terms leave resale open (unverified), and this one says "${record.resale}"`];
  if (!DECISION_ID.test(id ?? "")) return ["accepted_in must be the number of the decision in which Petter accepted selling it, such as DEC-20270102-D"];
  if (!record.capabilities?.length) return ["accepted_in is filled in, but the row names no tool"];

  let decisions, queue;
  try { decisions = read(DECISIONS); queue = read(QUEUE); } catch { return [`${DECISIONS} or ${QUEUE} cannot be read`]; }
  const entries = decisions.split(/\r?\n/).filter(line => line.startsWith(`- **${id}**`));
  if (entries.length !== 1) return [entries.length ? `${id} has ${entries.length} entries in ${DECISIONS}` : `${id} is not an entry in ${DECISIONS}`];
  const [, head, headline] = /^- \*\*[^*]+\*\* \(([^)]*)\): \*\*(.+?)\*\*/.exec(entries[0]) ?? [];
  if (!headline) return [`the entry of ${id} cannot be read: "- **DEC-…** (scope, active): **what was decided.** …"`];

  const problems = [];
  if (!/(?:^|, )active\b/.test(head) || /supersed|withdrawn|revoked/i.test(head)) problems.push(`${id} is not active: "${head}"`);
  if (!entries[0].includes("Decided by Petter")) problems.push(`${id} does not say "Decided by Petter"`);
  if (!ACCEPTS.test(headline) || STOPS.test(headline)) problems.push(`the headline of ${id} does not say that Petter accepts selling it: "${headline}"`);
  if (!new RegExp(`\\b${id}\\b`).test(record.decision_ref ?? "")) problems.push(`decision_ref does not name ${id}`);

  // What an entry lists as "Not covered" is no acceptance of it.
  const covered = entries[0].split(/\bNot covered\b/i)[0];
  const asked = questionsIn(record.decision_ref);
  const open = section(queue, "## OPEN");
  if (!open) problems.push(`${QUEUE} has no readable ## OPEN section`);
  for (const question of asked) if (open?.some(line => line.startsWith(`**${question}**`))) problems.push(`${question} is still open in ${QUEUE}, and what waits there stays Petter's`);
  const answered = questionsIn(covered).filter(question => asked.includes(question));
  for (const slug of record.capabilities) {
    const tool = new RegExp(`\`${literal(slug)}\``);
    const named = tool.test(covered) || new RegExp(`^feature: ${literal(slug)},`).test(head);
    // The question has to be about this tool: otherwise a second tool could join the record unasked.
    const byQuestion = () => answered.some(question => queue.split(/\r?\n/).some(line => line.includes(`**${question}**`) && tool.test(line)));
    if (!named && !byQuestion()) problems.push(`${id} names neither the tool "${slug}" nor a question about it that decision_ref cites`);
  }
  return problems;
}
