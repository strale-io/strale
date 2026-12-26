// A small XML reader for checking documents: it reads the text once into a tree
// of elements and rejects what is not well-formed, undeclared prefixes
// included. Names are local (the
// namespace prefix is dropped). Comments and processing instructions are
// skipped, CDATA is text, and DOCTYPE is not accepted.

export interface XmlElement {
  name: string;
  prefix: string;
  attributes: Map<string, string>;
  children: XmlElement[];
  text: string;
}

export class XmlSyntaxError extends Error {}

const NAME = /[A-Za-z_:\u00C0-\uFFFD][-.0-9A-Za-z_:\u00B7\u00C0-\uFFFD]*/y;
const SPACE = /[ \t\r\n]*/y;
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function isXmlChar(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

/** Replace the five predefined and the numeric entities; any other `&` is an error. */
function decode(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(?:(amp|lt|gt|quot|apos);|#x([0-9A-Fa-f]+);|#([0-9]+);)?/g, (match, named, hex, decimal) => {
    if (named) return PREDEFINED[named as string]!;
    const code = hex ? parseInt(hex as string, 16) : decimal ? Number(decimal) : NaN;
    if (!isXmlChar(code)) throw new XmlSyntaxError("an '&' must be written as '&amp;' or start a known entity");
    return String.fromCodePoint(code);
  });
}

const shown = (name: string) => (name.length > 60 ? `${name.slice(0, 60)}...` : name);

/**
 * The root element of `xml`. Throws XmlSyntaxError when the text is not
 * well-formed, and `tooDeep()` when elements nest more than `maxDepth` levels.
 */
export function parseXmlTree(xml: string, maxDepth: number, tooDeep: () => Error): XmlElement {
  let pos = 0;
  let root: XmlElement | undefined;
  const open: Array<{ qualified: string; element: XmlElement }> = [];
  /** How many open elements declare each namespace prefix. */
  const declared = new Map<string, number>([["xml", 1]]);

  function declare(element: XmlElement, by: 1 | -1): void {
    for (const [attribute, value] of element.attributes) {
      if (!attribute.startsWith("xmlns:") || !value) continue;
      const prefix = attribute.slice(6);
      declared.set(prefix, (declared.get(prefix) ?? 0) + by);
    }
  }

  /** Called once a start tag is read, so a tag may declare the prefix it uses. */
  function checkPrefixes(qualified: string, element: XmlElement): void {
    declare(element, 1);
    for (const name of [qualified, ...element.attributes.keys()]) {
      const colon = name.indexOf(":");
      const prefix = name.slice(0, Math.max(colon, 0));
      if (prefix && prefix !== "xmlns" && !declared.get(prefix)) throw new XmlSyntaxError(`the prefix of <${shown(name)}> is not declared`);
    }
  }

  function take(pattern: RegExp): string {
    pattern.lastIndex = pos;
    const found = pattern.exec(xml)?.[0] ?? "";
    pos += found.length;
    return found;
  }

  /** The text up to the next `marker`, moving past the marker. */
  function upTo(marker: string, what: string): string {
    const at = xml.indexOf(marker, pos);
    if (at === -1) throw new XmlSyntaxError(`${what} is never closed`);
    const text = xml.slice(pos, at);
    pos = at + marker.length;
    return text;
  }

  function addText(text: string): void {
    const current = open[open.length - 1];
    if (current) current.element.text += text;
    else if (!/^[ \t\r\n]*$/.test(text)) throw new XmlSyntaxError("there is text outside the root element");
  }

  function startTag(): void {
    const qualified = take(NAME);
    if (!qualified) throw new XmlSyntaxError("a '<' does not start a tag (write it as '&lt;')");
    const colon = qualified.indexOf(":");
    const element: XmlElement = {
      name: qualified.slice(colon + 1),
      prefix: qualified.slice(0, Math.max(colon, 0)),
      attributes: new Map(),
      children: [],
      text: "",
    };
    const parent = open[open.length - 1];
    if (parent) parent.element.children.push(element);
    else if (root) throw new XmlSyntaxError("there is a second element after the root element");
    else root = element;

    for (;;) {
      const spaced = take(SPACE) !== "";
      if (xml.startsWith("/>", pos)) {
        pos += 2;
        checkPrefixes(qualified, element);
        declare(element, -1);
        return;
      }
      if (xml[pos] === ">") {
        pos++;
        if (open.length >= maxDepth) throw tooDeep();
        checkPrefixes(qualified, element);
        open.push({ qualified, element });
        return;
      }
      const attribute = spaced ? take(NAME) : "";
      take(SPACE);
      if (!attribute || xml[pos] !== "=") throw new XmlSyntaxError(`the tag <${shown(qualified)}> is not complete or has a malformed attribute`);
      pos++;
      take(SPACE);
      const quote = xml[pos];
      if (quote !== '"' && quote !== "'") throw new XmlSyntaxError(`an attribute of <${shown(qualified)}> is not quoted`);
      pos++;
      const value = upTo(quote, "an attribute value");
      if (value.includes("<")) throw new XmlSyntaxError(`an attribute of <${shown(qualified)}> contains a '<'`);
      if (element.attributes.has(attribute)) throw new XmlSyntaxError(`<${shown(qualified)}> repeats an attribute`);
      element.attributes.set(attribute, decode(value));
    }
  }

  if (NOT_XML_CHAR.test(xml)) throw new XmlSyntaxError("there is a character XML does not allow, such as a control character");

  while (pos < xml.length) {
    if (xml[pos] !== "<") {
      const next = xml.indexOf("<", pos);
      const end = next === -1 ? xml.length : next;
      const raw = xml.slice(pos, end);
      if (raw.includes("]]>")) throw new XmlSyntaxError("']]>' in text must be written as ']]&gt;'");
      addText(decode(raw));
      pos = end;
    } else if (xml.startsWith("<!--", pos)) {
      pos += 4;
      upTo("--", "a comment");
      if (xml[pos] !== ">") throw new XmlSyntaxError("a comment is never closed or contains '--'");
      pos++;
    } else if (xml.startsWith("<![CDATA[", pos)) {
      if (open.length === 0) throw new XmlSyntaxError("there is text outside the root element");
      pos += 9;
      addText(upTo("]]>", "a CDATA section"));
    } else if (xml.startsWith("<?", pos)) {
      const first = pos === 0;
      pos += 2;
      if (take(NAME).toLowerCase() === "xml" && !first) throw new XmlSyntaxError("an XML declaration is only allowed at the start");
      upTo("?>", "a processing instruction");
    } else if (xml.startsWith("<!", pos)) {
      throw new XmlSyntaxError("DOCTYPE and other declarations are not accepted");
    } else if (xml.startsWith("</", pos)) {
      pos += 2;
      const qualified = take(NAME);
      take(SPACE);
      if (xml[pos] !== ">") throw new XmlSyntaxError("a closing tag is not complete");
      pos++;
      const current = open.pop();
      if (!current) throw new XmlSyntaxError(`</${shown(qualified)}> closes an element that is not open`);
      if (current.qualified !== qualified) throw new XmlSyntaxError(`<${shown(current.qualified)}> is closed by </${shown(qualified)}>`);
      declare(current.element, -1);
    } else {
      pos++;
      startTag();
    }
  }

  const unclosed = open[open.length - 1];
  if (unclosed) throw new XmlSyntaxError(`<${shown(unclosed.qualified)}> is never closed`);
  if (!root) throw new XmlSyntaxError("there is no root element");
  return root;
}
