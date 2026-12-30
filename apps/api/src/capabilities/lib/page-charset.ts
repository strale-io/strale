/**
 * Decode a page as a browser does: byte order mark, then the header, then what
 * the page's first 1,024 bytes declare, then UTF-8. An address in a page read
 * in the wrong character set leads nowhere, so broken-link-check must not
 * assume UTF-8.
 */
import { livePage, openTags } from "./html-tags.js";

export function decodePage(body: Buffer, contentType: string): { html: string; isUtf8: boolean } {
  const decoder = decoderFor(charsetOf(body, contentType));
  return { html: decoder.decode(body), isUtf8: /^utf-/.test(decoder.encoding) };
}

function charsetOf(body: Buffer, contentType: string): string {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return "utf-8";
  if (body[0] === 0xfe && body[1] === 0xff) return "utf-16be";
  if (body[0] === 0xff && body[1] === 0xfe) return "utf-16le";
  const inHeader = charsetIn(contentType);
  if (inHeader && isKnown(inHeader)) return inHeader;
  const start = body.subarray(0, 1024).toString("latin1");
  const inPage = charsetInMeta(start) ?? unquoted(/^\s*<\?xml\s[^>]*?encoding\s*=\s*([^\s?>]+)/i.exec(start)?.[1]);
  // A declaration that can be read as ASCII is not in UTF-16, whatever it says.
  return inPage && isKnown(inPage) && !/^utf-?16/i.test(inPage) ? inPage : "utf-8";
}

/** The character set in the first meta tag that declares one, directly or as the page's content type. */
function charsetInMeta(start: string): string | undefined {
  for (const meta of openTags(livePage(start), "meta")) {
    const isContentType = meta.attr("http-equiv")?.toLowerCase() === "content-type";
    const charset = meta.attr("charset") || (isContentType && charsetIn(meta.attr("content") ?? ""));
    if (charset) return charset;
  }
  return undefined;
}

/** The charset in a content type such as "text/html; charset=utf-8". */
function charsetIn(contentType: string): string | undefined {
  return unquoted(/charset\s*=\s*([^\s;]+)/i.exec(contentType)?.[1]);
}

function unquoted(value: string | undefined): string | undefined {
  return value?.replace(/["']/g, "");
}

function decoderFor(charset: string): TextDecoder {
  return new TextDecoder(charset);
}

function isKnown(charset: string): boolean {
  try {
    return Boolean(decoderFor(charset));
  } catch {
    // degraded-ok: TextDecoder throws for a name no browser knows either; the page's next declaration, or UTF-8, is used.
    return false;
  }
}
