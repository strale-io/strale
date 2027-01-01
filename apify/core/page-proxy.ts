/**
 * The way out for one measured page. Chrome is given this address as its
 * proxy and may look no name up itself, so every connection the page makes
 * (WebSockets included) is opened here, by the same function that the other
 * tools open theirs with: public addresses only.
 *
 * It listens on this machine only, changes nothing in what passes through, and
 * ends with the measurement.
 */
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { connectTcpVetted } from "../../apps/api/src/lib/vetted-connect.js";

const CONNECT_MS = 10_000;
/** Chrome asks for its proxy under this name; no page can (names ending in .invalid do not exist). */
const PROXY_NAME = "page-proxy.invalid";

export interface PageProxy {
  /** What Chrome is started with to use it. */
  flags: string[];
  stop(): void;
}

/** Keeps connections to a site open between requests, as Chrome itself does. */
class VettedAgent extends http.Agent {
  constructor() {
    super({ keepAlive: true });
  }

  override createConnection(
    options: http.ClientRequestArgs,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): undefined {
    connectTcpVetted({ host: String(options.host), port: Number(options.port), timeoutMs: CONNECT_MS }).then(
      (socket) => callback?.(null, socket),
      (err: Error) => callback?.(err, undefined as unknown as Duplex),
    );
    return undefined;
  }
}

const withoutProxyHeaders = (raw: string[]): string[] =>
  raw.filter((_, i) => !/^proxy-/i.test(raw[i - (i % 2)]!));

export async function startPageProxy(): Promise<PageProxy> {
  const agent = new VettedAgent();
  const open = new Set<Duplex>();
  let over = false;
  const keep = (socket: Duplex) => {
    if (over) socket.destroy();
    open.add(socket);
    socket.once("close", () => open.delete(socket));
    socket.on("error", () => socket.destroy());
  };

  const server = http.createServer((request, response) => {
    // Only what a proxy is asked for: a whole http address.
    const target = URL.canParse(request.url!) ? new URL(request.url!) : null;
    if (target?.protocol !== "http:") return void request.socket.destroy();
    const onward = http.request({
      agent,
      host: target.hostname.replace(/^\[|\]$/g, ""),
      port: target.port || 80,
      method: request.method,
      path: target.pathname + target.search,
      headers: withoutProxyHeaders(request.rawHeaders),
    }, (answer) => {
      response.writeHead(answer.statusCode!, answer.statusMessage, answer.rawHeaders);
      answer.pipe(response);
      answer.once("error", () => response.destroy());
    });
    // No answer of our own: Chrome reports a connection that failed, as it would without a proxy.
    onward.once("error", () => request.socket.destroy());
    response.once("close", () => onward.destroy());
    request.pipe(onward);
  });
  server.on("connection", keep);
  server.on("connect", (request: http.IncomingMessage, client: Duplex, head: Buffer) => {
    const target = URL.canParse(`http://${request.url}`) ? new URL(`http://${request.url}`) : null;
    if (!target) return void client.destroy();
    connectTcpVetted({
      host: target.hostname.replace(/^\[|\]$/g, ""), port: Number(target.port || 80), timeoutMs: CONNECT_MS,
    }).then((site) => {
      keep(site);
      if (client.destroyed) return void site.destroy();
      client.once("close", () => site.destroy());
      site.once("close", () => client.destroy());
      (site as net.Socket).setNoDelay(true);
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      if (head.length > 0) site.write(head);
      site.pipe(client).pipe(site);
    }, () => client.destroy());
  });
  server.on("clientError", (_err, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as net.AddressInfo;
  return {
    flags: [
      `--proxy-server=http://${PROXY_NAME}:${port}`,
      "--proxy-bypass-list=<-loopback>", // this machine's own addresses too: Chrome otherwise skips the proxy for them
      `--host-resolver-rules=MAP ${PROXY_NAME} 127.0.0.1,MAP * ~NOTFOUND`,
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
    stop: () => {
      over = true;
      server.close();
      agent.destroy();
      for (const socket of open) socket.destroy();
    },
  };
}
