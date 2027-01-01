/** A few web sites, answered from memory. */

/** Host names and their addresses; .example is set aside for tests and examples. */
const HOSTS: Record<string, string[]> = {
  "shop.example": ["93.184.215.14"],
  "blog.example": ["93.184.215.14"],
  "expired.example": ["93.184.215.14"],
  "closed.example": ["93.184.215.14"],
  "inside.example": ["10.0.0.5"],
};
export const addressesOf = (host: string): string[] | undefined => HOSTS[host];

export interface Request { url: string; method: string; userAgent: string }
export const requests: Request[] = [];

export const SHOP = `<!doctype html><html lang="en"><head><title>Harbour Shop: boat gear for small sailing boats</title>
<meta name="generator" content="WordPress 6.7.1"></head><body><header><nav><a href="/new">Ropes</a> <a href="/missing">Sails</a></nav></header>
<main><h1>Boat gear</h1><p>${"Ropes, sails and deck fittings for boats up to ten metres. ".repeat(6)}</p>
<img src="/boat.png"><a href="https://gone.example/">Old partner</a> <a href="/private/list">Price list</a></main></body></html>`;

const html = (body: string, init: ResponseInit = {}): Response =>
  new Response(body, { ...init, headers: { "content-type": "text/html; charset=utf-8", ...init.headers } });
const moved = (location: string, status = 302): Response => new Response(null, { status, headers: { location } });

function page({ hostname, pathname }: URL): Response {
  if (hostname === "closed.example") return pathname === "/robots.txt" ? new Response("User-agent: *\nDisallow: /") : html(SHOP);
  if (pathname === "/robots.txt") return new Response("User-agent: *\nDisallow: /private/\nSitemap: https://shop.example/sitemap.xml\n");
  switch (pathname) {
    case "/": return html(SHOP, { headers: { server: "nginx/1.24.0" } });
    case "/new": return html(`<!doctype html><title>Ropes</title><h1>Ropes</h1><p>${"Ropes by the metre. ".repeat(20)}</p>`);
    case "/old": return moved("/new", 301);
    case "/loop": return moved("/loop");
    case "/inside": return moved("http://169.254.169.254/latest/meta-data/");
    case "/social": return moved("https://www.linkedin.com/company/x");
    case "/login": return html("Log in", { status: 403 });
    case "/check": return html("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } });
    case "/error": return html("oops", { status: 500 });
    case "/app": return html(`<!doctype html><html lang="en"><title>App</title><div id="root"></div><script src="/app.js"></script>`);
    case "/file.pdf": return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
    case "/huge": return html("x".repeat(20 * 1024 * 1024));
    default: return html("<h1>Not found</h1>", { status: 404 });
  }
}

export const answer: typeof fetch = async (input, init) => {
  const url = new URL(String(input instanceof globalThis.Request ? input.url : input));
  const headers = new Headers(init?.headers);
  requests.push({ url: url.href, method: init?.method ?? "GET", userAgent: headers.get("user-agent") ?? "" });
  if (!addressesOf(url.hostname)) throw new TypeError("fetch failed", { cause: Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND", hostname: url.hostname }) });
  if (url.hostname === "expired.example") throw new TypeError("fetch failed", { cause: Object.assign(new Error("expired"), { code: "CERT_HAS_EXPIRED" }) });
  if (url.port === "81") throw new TypeError("fetch failed", { cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }) });
  const response = page(url);
  // A response made here has no address of its own.
  Object.defineProperty(response, "url", { value: url.href });
  return response;
};
