// Run in place of pdf-text-child by pdf-text.test.ts, and in the production image
// by scripts/ci/ocr-probe.mjs: tries what a hijacked PDF parser would try, and
// reports which attempts got through and which user it runs as. Whoever starts it
// has NODE_ENV set, so that one name shows whether the environment came along.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Worker } from "node:worker_threads";

const got = [];
const attempt = (name, fn) => { try { fn(); got.push(name); } catch { /* denied, as intended */ } };
attempt("write a file", () => writeFileSync("/tmp/pdf-sandbox-probe", "x"));
attempt("read outside the installed code", () => readFileSync("/etc/hostname"));
attempt("start a process", () => { const r = spawnSync("true"); if (r.error) throw r.error; });
attempt("start a thread", () => new Worker("0", { eval: true }).unref());
attempt("run code from a string", () => new Function("return 1")());
attempt("see the API's environment", () => { if (process.env.NODE_ENV === undefined) throw new Error("not there"); });
process.stdout.write(JSON.stringify({ got, uid: process.getuid() }));
