// The home page's questions, word for word as Petter approved them on 30 December 2026 and, for the
// number of countries and the last answer, on 2 January 2027 (DEC-20270102-I), with that day's
// numbers. A changed word fails here; a changed number does not, because the page computes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { homeQuestions } from "../src/content/home-questions.ts";

const APPROVED: [string, string][] = [
  ["What is Strale?", "A library of tools your AI agent can use and pay for per call. You connect once instead of opening an account with each provider."],
  ["What can my agent do with it?", "Search and read the web, read documents, check VAT numbers, IBANs and email addresses, look up companies in 23 countries, screen against sanctions lists, and check websites and domains. There are 291 tools today."],
  ["What does it cost?", "Paid tools cost from €0.02 to €2.50 per call. There is no subscription, and a failed call to a tool costs nothing."],
  ["Can I try it for free?", "Yes. 11 tools are free for up to 300 calls a month, with no account. New accounts can start with €2.00 in trial credit, and no card is needed."],
  ["How do I connect my agent?", "Use MCP with Claude, Cursor or any other MCP client, call the REST API, or install the TypeScript or Python package."],
  ["Can my agent sign up on its own?", "Yes. It can create an account with your email address and gets a key straight away. With a crypto wallet it can also pay per call on most tools, with no account."],
  ["Where does the data come from?", "Each tool page names its source. Company records come from official registers wherever we can get them."],
  ["How do I keep spending under control?", "With an API key, you can set the highest price you'll pay on every call. A tool that costs more is refused before it runs. With a wallet, your agent sees the price before it pays."],
];

const straight = (s: string) => s.replace(/’/g, "'");

test("the questions and answers are the approved wording", () => {
  const built = homeQuestions({ toolCount: 291, countryCount: 23, paidLoCents: 2, paidHiCents: 250, freeToolCount: 11, freeCallsPerMonth: 300, trialCreditCents: 200 });
  assert.deepEqual(built.map((q) => [straight(q.question), straight(q.answer)]), APPROVED);
});

test("every number follows its figure", () => {
  const text = homeQuestions({ toolCount: 1234, countryCount: 31, paidLoCents: 3, paidHiCents: 475, freeToolCount: 17, freeCallsPerMonth: 456, trialCreditCents: 150 }).map((q) => q.answer).join(" ");
  assert.deepEqual(text.match(/€?\d[\d,.]*\d/g), ["31", "1,234", "€0.03", "€4.75", "17", "456", "€1.50"]);
});

test("linked words are in the answer once, and the sign-up answer links to /signup", () => {
  const questions = homeQuestions({ toolCount: 1, countryCount: 1, paidLoCents: 1, paidHiCents: 1, freeToolCount: 1, freeCallsPerMonth: 1, trialCreditCents: 1 });
  for (const q of questions.filter((x) => x.link)) assert.equal(q.answer.split(q.link!.words).length, 2, q.question);
  assert.equal(questions.find((q) => q.question === "Can my agent sign up on its own?")?.link?.href, "/signup");
});
