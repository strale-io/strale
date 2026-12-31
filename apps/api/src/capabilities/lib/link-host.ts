/** The host in an address as written, found without parsing the address (broken-link-check). */

/** Where the host (with any login) starts and ends in an address that names one, or null for a relative address. */
export function hostSpan(written: string): [number, number] | null {
  const start = /^[\x00-\x20]*(?:[a-z][a-z0-9+.\t\r\n-]*:)?[\s\\/]*/i.exec(written)![0].length;
  if (!/:|[\\/]\s*[\\/]/.test(written.slice(0, start))) return null;
  const length = written.slice(start).search(/[\\/?#]/);
  return [start, length < 0 ? written.length : start + length];
}

/** Longest name, and longest part between two dots, that the DNS allows. An international one only gets longer in ASCII. */
const MAX_NAME = 253;
const MAX_LABEL = 63;
/** Characters of international host names converted per page: 5,000 links with 40 each. Takes under 0.1 s. */
export const PAGE_HOST_CHARS = 200_000;

/**
 * Converting an international host name to ASCII takes time that grows with
 * the square of its length. Returns the number of characters to convert, 0 for
 * a plain ASCII host, or Infinity for a name that cannot exist.
 */
export function hostWork(written: string): number {
  const span = hostSpan(written);
  if (!span) return 0;
  const host = written.slice(...span);
  if (!/%|[^\x00-\x7f]/.test(host)) return 0;
  // In "%C3%A9" three characters stand for one byte, so its parts are not measured.
  const tooLong = host.length > MAX_NAME || (!host.includes("%") && host.split(/[.\u3002\uff0e\uff61]/).some(label => label.length > MAX_LABEL));
  return tooLong ? Infinity : host.length;
}

/** Whether an address of one page may be parsed: its host can exist, and the page has not used up PAGE_HOST_CHARS. */
export function pageHostBudget(): (written: string) => boolean {
  let left = PAGE_HOST_CHARS;
  return written => {
    const work = hostWork(written);
    if (work === Infinity) return false;
    left -= work;
    return work === 0 || left >= 0;
  };
}
