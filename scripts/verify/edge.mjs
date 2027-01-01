// Stand-ins, on 127.0.0.1, for the two hosts in front of production.
//   node scripts/verify/edge.mjs api <port> <API port>
// Railway's edge: adds the X-Forwarded-For the API reads the caller's address from (without one,
// signup refuses with "Unable to determine client IP"). The website build passes through untouched,
// so its hundreds of reads are not rate limited.
//   node scripts/verify/edge.mjs web <port> <built site>
// Cloudflare Pages: /tools/x serves tools/x.html, /audit/<id> serves the audit page (the one rewrite
// in public/_redirects), anything else unknown gets 404.html. Redirects are not applied.
import http from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const [mode, port, target] = process.argv.slice(2);

function toApi(req, res) {
  const headers = { ...req.headers };
  if (headers["user-agent"] !== "strale-web-build") headers["x-forwarded-for"] = "203.0.113.10, 198.51.100.1";
  const upstream = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  // The API answers a body that is too large before it has read it, then closes: that answer stands.
  upstream.on("error", () => res.headersSent || res.writeHead(502).end());
  req.pipe(upstream);
}

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".xml": "application/xml" };
function toFile(req, res) {
  const root = resolve(target);
  const path = decodeURIComponent(req.url.split("?")[0]);
  const names = path === "/" ? ["index.html"] : /^\/audit\/./.test(path) ? ["audit.html"] : [path, `${path}.html`];
  const isFile = (f) => f.startsWith(root) && statSync(f, { throwIfNoEntry: false })?.isFile();
  const found = names.map((n) => join(root, n)).find(isFile);
  const file = found ?? join(root, "404.html");
  res.writeHead(found ? 200 : 404, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}

http.createServer(mode === "api" ? toApi : toFile).listen(Number(port), "127.0.0.1");
