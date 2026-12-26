// Preloaded (--import) by scripts/verify/up.mjs into every Node process it starts: a connection or
// DNS lookup that leaves this machine fails, so no job or capability can reach a real vendor.
import dgram from "node:dgram";
import net from "node:net";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import workers from "node:worker_threads";

const isLocal = (h) => !h || h === "localhost" || h === "::1" || h === "::ffff:127.0.0.1" || /^127(\.\d{1,3}){3}$/.test(h);
const seen = new Set();
function blocked(host, code) {
  if (!seen.has(host)) {
    seen.add(host);
    process.stderr.write(`[verify] blocked outbound: ${host}\n`);
  }
  return Object.assign(new Error(`verify: outbound blocked (${host})`), { code, hostname: host });
}

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes its arguments already normalised, as one array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" && first ? (first.path ? undefined : first.host) : typeof args[1] === "string" ? args[1] : undefined;
  if (isLocal(host)) return connect.apply(this, args);
  process.nextTick(() => this.destroy(blocked(host, "ECONNREFUSED")));
  return this;
};

const lookup = dns.lookup;
dns.lookup = (host, options, callback) => {
  if (isLocal(host) || net.isIP(host)) return lookup(host, options, callback);
  const done = typeof options === "function" ? options : callback;
  process.nextTick(done, blocked(host, "ENOTFOUND"));
};
const lookupAsync = dns.promises.lookup;
dns.promises.lookup = (host, options) =>
  isLocal(host) || net.isIP(host) ? lookupAsync(host, options) : Promise.reject(blocked(host, "ENOTFOUND"));
// A timeout is "no answer", not "no such domain": signup's mail-server check lets it through.
for (const target of [dns.promises, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target).filter((n) => /^(resolve|reverse)/.test(n))) {
    target[name] = (host) => Promise.reject(blocked(host, "ETIMEOUT"));
  }
}
for (const target of [dns, dns.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target).filter((n) => /^(resolve|reverse)/.test(n))) {
    target[name] = (host, ...rest) => process.nextTick(rest.at(-1), blocked(host, "ETIMEOUT"));
  }
}
// UDP: the address is the last string of send(), the second argument of connect().
for (const name of ["send", "connect"]) {
  const real = dgram.Socket.prototype[name];
  dgram.Socket.prototype[name] = function (...args) {
    const host = name === "connect" ? args[1] : args.slice(1).findLast((a) => typeof a === "string");
    if (typeof host !== "string" || isLocal(host)) return real.apply(this, args);
    const err = blocked(host, "ECONNREFUSED"), done = args.at(-1);
    process.nextTick(() => (typeof done === "function" ? done(err) : this.emit("error", err)));
  };
}
// A worker that sets its own execArgv would start without this file (--require: an eval worker does not wait for --import).
workers.Worker = class extends workers.Worker {
  constructor(file, options = {}) {
    const own = options.execArgv;
    super(file, own && !own.some((a) => a.includes(import.meta.filename)) ? { ...options, execArgv: [`--require=${import.meta.filename}`, ...own] } : options);
  }
};
syncBuiltinESMExports();
