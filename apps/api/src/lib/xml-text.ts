/**
 * The text inside an XML element as it reads: XML writes "&" as "&amp;". Each mark is read once, so
 * text that went through here must not go through it again. A number that is no character stays as
 * it came: a NUL or half of a surrogate pair would be refused by the database.
 */
export function decodeXmlText(value: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, entity => {
    const key = entity.slice(1, -1);
    if (!key.startsWith("#")) return entities[key.toLowerCase()] ?? entity;
    const point = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });
}
