/**
 * Which of a page's requests the browser may send (worker.ts asks, engine.ts
 * decides). Apart from the worker so it can be tested without a browser.
 *
 * The page's own address and every redirect it makes is asked about each time;
 * the hosts its parts come from, once each. A page can ask for any number of
 * hosts and redirects, and every one costs the API process a lookup, so both
 * are capped, and so is the length of an address.
 */
export const MAX_HOSTS = 500;
export const MAX_NAVIGATIONS = 20;
export const MAX_ADDRESS_CHARS = 8_192;

export type Ask = (url: string, navigation: boolean) => Promise<boolean>;

export function createRequestJudge(ask: Ask): Ask {
  const hosts = new Map<string, Promise<boolean>>();
  let navigations = 0;
  return (url, navigation) => {
    if (!/^https?:/i.test(url)) return Promise.resolve(true); // data:, blob:, about: never leave the browser
    if (url.length > MAX_ADDRESS_CHARS) return Promise.resolve(false);
    if (navigation) return ++navigations > MAX_NAVIGATIONS ? Promise.resolve(false) : ask(url, true);
    const { host } = new URL(url);
    const known = hosts.get(host);
    if (known) return known;
    if (hosts.size >= MAX_HOSTS) return Promise.resolve(false);
    const answer = ask(url, false);
    hosts.set(host, answer);
    return answer;
  };
}
