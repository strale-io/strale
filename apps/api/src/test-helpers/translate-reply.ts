export const TRANSLATE_HEADER = "source_language: English\nconfidence: high\n";

/**
 * A stand-in for the model in translate's tests. The markers are new for each
 * call, so it reads them from the request, as the model does.
 */
export function translateReply(write: (open: string, close: string) => string, stop_reason = "end_turn") {
  return async (body: { messages: Array<{ content: string }> }) => {
    const name = /<(translated_text[^>]*)>/.exec(body.messages[0].content)![1];
    return { stop_reason, content: [{ type: "text", text: write(`<${name}>`, `</${name}>`) }] };
  };
}
