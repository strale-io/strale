/** The proxy a measured page goes through: what it passes on, what it refuses, and that it ends. */
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const { opened } = vi.hoisted(() => ({ opened: [] as string[] }));
/** The real function, except that two names lead to this test's own servers. */
vi.mock("../../apps/api/src/lib/vetted-connect.js", async (original) => {
  const real = await original<typeof import("../../apps/api/src/lib/vetted-connect.js")>();
  return {
    ...real,
    connectTcpVetted: async (options: { host: string; port: number; timeoutMs: number }) => {
      opened.push(options.host);
      if (options.host !== "site.example") return real.connectTcpVetted(options);
      const socket = net.connect(options.port, "127.0.0.1");
      await new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
      return socket;
    },
  };
});
import { startPageProxy, type PageProxy } from "../core/page-proxy.js";

const seen: http.IncomingMessage[] = [];
const site = http.createServer((request, response) => {
  seen.push(request);
  if (request.url === "/cut") { response.writeHead(200, { "content-length": "100" }); return void response.write("half", () => response.destroy()); }
  request.pipe(response.writeHead(203, { "x-own": "kept", "set-cookie": ["a=1", "b=2"] }));
});
let port = 0;
let proxy: PageProxy;
let proxyPort = 0;

beforeAll(async () => {
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  port = (site.address() as AddressInfo).port;
  proxy = await startPageProxy();
  proxyPort = Number(/:(\d+)$/.exec(proxy.flags[0]!)![1]);
});
beforeEach(() => { seen.length = 0; opened.length = 0; });
afterAll(() => { proxy.stop(); site.closeAllConnections(); site.close(); });

const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
function ask(path: string, method = "GET", body = ""): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http.request({ agent, host: "127.0.0.1", port: proxyPort, path, method, headers: { host: "site.example", "user-agent": "Ours", "proxy-connection": "keep-alive" } }, (answer) => {
      let text = "";
      answer.on("data", (chunk) => { text += chunk; }).on("end", () => resolve({ status: answer.statusCode!, headers: answer.headers, body: text })).on("error", reject);
    }).on("error", reject).end(body);
  });
}
/** Asks for a tunnel and sends one request through it; resolves with everything that came back. */
function tunnel(target: string): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    const socket = net.connect(proxyPort, "127.0.0.1", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    socket.on("data", (chunk) => {
      if (text === "") socket.write("GET /through HTTP/1.1\r\nHost: site.example\r\nConnection: close\r\n\r\n");
      text += chunk;
    }).on("close", () => resolve(text)).on("error", () => undefined);
  });
}

it("passes a page's requests and answers on as they are, over connections that stay open", async () => {
  const answer = await ask(`http://site.example:${port}/form?q=1`, "POST", "words");
  expect(answer).toMatchObject({ status: 203, body: "words", headers: { "x-own": "kept", "set-cookie": ["a=1", "b=2"] } });
  expect(seen[0]).toMatchObject({ url: "/form?q=1", method: "POST", headers: { host: "site.example", "user-agent": "Ours" } });
  expect(seen[0]!.headers).not.toHaveProperty("proxy-connection");
  await ask(`http://site.example:${port}/again`);
  expect(opened).toEqual(["site.example"]);
});

it("opens a tunnel for everything else", async () => {
  expect(await tunnel(`site.example:${port}`)).toMatch(/^HTTP\/1\.1 200 [^]*HTTP\/1\.1 203 /);
});

it("connects to no private address and gives no answer of its own", async () => {
  for (const host of ["127.0.0.1", "[::1]", "localhost"]) {
    await expect(ask(`http://${host}:${port}/`), host).rejects.toThrow();
    expect(await tunnel(`${host}:${port}`), host).toBe("");
  }
  expect(opened.sort()).toEqual(["127.0.0.1", "127.0.0.1", "::1", "::1", "localhost", "localhost"]);
  for (const path of ["/", "ftp://site.example/", "https://site.example/"]) await expect(ask(path), path).rejects.toThrow();
  expect(seen).toEqual([]);
});

it("a connection the site cuts is cut for the page too", async () => {
  await expect(ask(`http://site.example:${port}/cut`)).rejects.toThrow();
});

it("ends with the measurement, open tunnels too", async () => {
  const own = await startPageProxy();
  const ownPort = Number(/:(\d+)$/.exec(own.flags[0]!)![1]);
  const socket = net.connect(ownPort, "127.0.0.1", () => socket.write(`CONNECT site.example:${port} HTTP/1.1\r\n\r\n`));
  await new Promise((resolve) => socket.once("data", resolve));
  const closed = new Promise((resolve) => socket.once("close", resolve));
  own.stop();
  await closed;
  await expect(new Promise((_, reject) => net.connect(ownPort, "127.0.0.1").once("error", reject))).rejects.toThrow(/ECONNREFUSED/);
});
