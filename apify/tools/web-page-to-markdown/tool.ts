import { CONVERSION_LIMITS, ConversionBusyError, htmlToCleanMarkdown, stopConversionWorkers } from "../../../apps/api/src/capabilities/lib/readability-convert.js";
import { livePage } from "../../../apps/api/src/capabilities/lib/html-tags.js";
import { blockContent } from "../../../apps/api/src/capabilities/lib/strip-tags.js";
import { Failure } from "../../core/failures.js";
import { forgetPage, readPage } from "../../core/swaps/page-reader.js";
import { defineTool, flag } from "../../core/tool.js";

/** The converter cuts its text here. */
const MAX_MARKDOWN_CHARS = 50_000;
const MIN_WORDS = 10;

/** One page at a time goes through the converter; the others wait here and not in its own short queue. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work, work);
  last = turn.catch(() => undefined);
  return turn;
}

/** After a page that was too much for it, the converter starts again and is busy for a moment. */
async function convert(...args: Parameters<typeof htmlToCleanMarkdown>): ReturnType<typeof htmlToCleanMarkdown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await htmlToCleanMarkdown(...args);
    } catch (err) {
      if (!(err instanceof ConversionBusyError) || attempt === 5) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

/** Links and images as complete addresses, so the text can be used away from its page. Code blocks are left as they are. */
export function completeAddresses(markdown: string, pageUrl: string): string {
  return markdown.split(/(^```[\s\S]*?^```)/m).map((part, index) => (index % 2 === 1 ? part : part.replace(
    /\]\((?![a-z][a-z0-9+.-]*:)([^()\s]+)/gi,
    (whole, address: string) => {
      const url = URL.parse(address, pageUrl);
      return url ? `](${url.href}` : whole;
    },
  ))).join("");
}

export default defineTool({
  name: "web-page-to-markdown",
  maxAddresses: 1_000,
  concurrency: 5,
  addressTimeoutMs: 90_000,
  options: (input) => ({
    includeLinks: flag(input, "include_links", true),
    includeImages: flag(input, "include_images", true),
  }),
  async check(url, options) {
    const page = await readPage(url).finally(() => forgetPage(url));
    const { markdown, title, usedReadability } = await inTurn(() => convert(page.html, page.finalUrl, options));
    const words = markdown.split(/\s+/).filter(Boolean).length;
    if (words < MIN_WORDS) throw new Failure("no_readable_text");
    return {
      final_url: page.finalUrl,
      // The converter shortens "Shop: boats" to "boats"; the page's own title comes first.
      title: blockContent(livePage(page.html).html, "title")?.trim() || title || null,
      word_count: words,
      markdown: completeAddresses(markdown, page.finalUrl),
      main_content_only: usedReadability,
      truncated: markdown.length >= MAX_MARKDOWN_CHARS || page.html.length > CONVERSION_LIMITS.maxInputChars,
    };
  },
  close: stopConversionWorkers,
});
