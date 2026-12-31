/** More digits than any character's number needs. */
const LONG_REFERENCE = /&#(?:x([\da-f]{9,})|(\d{9,}))/gi;

/**
 * HTML with its very long numeric character references ("&#x000…041;") written
 * short, with the same meaning. parse5 throws "Invalid code point NaN" on one
 * of about 256 hexadecimal or 309 decimal digits, zeros in front included, and
 * the whole page is lost with it. A number past the last character becomes
 * U+FFFD, as the HTML standard says.
 *
 * Pass at most 2 MiB, as every caller does: the pattern overflows its stack on
 * one run of about 6 MiB of digits.
 */
export function shortReferences(html: string): string {
  return html.replace(LONG_REFERENCE, (_, hex: string | undefined, decimal: string | undefined) => {
    const digits = (hex ?? decimal)!.replace(/^0+/, "") || "0";
    if (hex !== undefined) return `&#x${digits.length > 8 ? "FFFD" : digits}`;
    return `&#${digits.length > 8 ? "65533" : digits}`;
  });
}
