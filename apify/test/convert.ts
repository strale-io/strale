/** The Markdown converter on this thread; its worker thread needs the built file. */
import { boundInput } from "../../apps/api/src/capabilities/lib/readability-convert.js";
import { convertHtmlToMarkdownSync, postProcessMarkdown, type MarkdownOptions } from "../../apps/api/src/capabilities/lib/readability-convert-sync.js";

export async function convertHere(html: string, url: string, options?: MarkdownOptions) {
  const result = convertHtmlToMarkdownSync(boundInput(html), url);
  return { ...result, markdown: postProcessMarkdown(result.markdown, options) };
}
