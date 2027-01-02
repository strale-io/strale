// The questions near the end of the home page. Petter approved these sentences word for word on
// 30 December 2026, and the last answer in its present form on 2 January 2027 (DEC-20270102-I): a
// change to the wording needs his yes, and test/home-questions.test.ts holds it.
// Only the numbers move. They come in as figures the build computes, so none is typed here.
import { formatEur, plural } from "../lib/format.ts";

export interface Question {
  question: string;
  answer: string;
  /** Words of the answer that link to a page. */
  link?: { words: string; href: string };
}

export interface HomeFigures {
  toolCount: number;
  /**
   * Countries with a company lookup in the live catalogue. 23 on 2 January 2027: the quality job took
   * `swedish-company-data` off the list while the Swedish register refuses our lookups. Sweden counts
   * again at the first build after that tool is back in the catalogue, with nothing to change here.
   */
  countryCount: number;
  /** Lowest and highest price of one call to a paid tool, in EUR cents. */
  paidLoCents: number;
  paidHiCents: number;
  freeToolCount: number;
  freeCallsPerMonth: number;
  trialCreditCents: number;
}

export function homeQuestions(f: HomeFigures): Question[] {
  return [
    {
      question: "What is Strale?",
      answer: "A library of tools your AI agent can use and pay for per call. You connect once instead of opening an account with each provider.",
    },
    {
      question: "What can my agent do with it?",
      answer: `Search and read the web, read documents, check VAT numbers, IBANs and email addresses, look up companies in ${plural(f.countryCount, "country", "countries")}, screen against sanctions lists, and check websites and domains. There are ${plural(f.toolCount, "tool")} today.`,
    },
    {
      question: "What does it cost?",
      answer: `Paid tools cost from ${formatEur(f.paidLoCents)} to ${formatEur(f.paidHiCents)} per call. There is no subscription, and a failed call to a tool costs nothing.`,
    },
    {
      question: "Can I try it for free?",
      answer: `Yes. ${plural(f.freeToolCount, "tool")} are free for up to ${plural(f.freeCallsPerMonth, "call")} a month, with no account. New accounts can start with ${formatEur(f.trialCreditCents)} in trial credit, and no card is needed.`,
    },
    {
      question: "How do I connect my agent?",
      answer: "Use MCP with Claude, Cursor or any other MCP client, call the REST API, or install the TypeScript or Python package.",
    },
    {
      question: "Can my agent sign up on its own?",
      answer: "Yes. It can create an account with your email address and gets a key straight away. With a crypto wallet it can also pay per call on most tools, with no account.",
      link: { words: "create an account", href: "/signup" },
    },
    {
      question: "Where does the data come from?",
      answer: "Each tool page names its source. Company records come from official registers wherever we can get them.",
    },
    {
      question: "How do I keep spending under control?",
      answer: "With an API key, you can set the highest price you’ll pay on every call. A tool that costs more is refused before it runs. With a wallet, your agent sees the price before it pays.",
    },
  ];
}

/** The same questions as schema.org structured data, in the form the guides use. */
export const faqJsonLd = (questions: Question[]): Record<string, unknown> => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: questions.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })),
});
