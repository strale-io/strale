// Run INSIDE the production image via docker exec (image-boot-smoke).
// page-speed-test runs Lighthouse in a child process, as the unprivileged user
// and with a capped heap. Whether that child can load Lighthouse from the image
// is not visible to a unit test on the CI runner. The boot smoke has no browser
// service, so a local listener stands in for it: it takes the child's
// connection, reads which user the running child is, and hangs up. A child that
// loaded reports that ("browser_connect"); one that could not start or load
// never connects ("worker_stopped").
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:net";

const { measureWithLighthouse } = await import("/app/apps/api/dist/capabilities/lib/lighthouse/engine.js");
const { childIdentity } = await import("/app/apps/api/dist/capabilities/lib/ocr/engine.js");
const identity = childIdentity();
assert.ok(identity && identity.uid > 0, "the Lighthouse child must not run as root");

/** The user ids (real, effective, saved, file system) of every process this one started. */
function childUids() {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    let status = "";
    try {
      status = readFileSync(`/proc/${pid}/status`, "utf8");
    } catch {
      return []; // degraded-ok: a process that ended while the list was read is not our running child.
    }
    if (Number(/^PPid:\s+(\d+)/m.exec(status)?.[1]) !== process.pid) return [];
    return [/^Uid:\s+(.+)$/m.exec(status)[1].split(/\s+/).map(Number)];
  });
}
let running = null;
const listener = createServer((socket) => {
  running ??= childUids();
  socket.on("error", () => {});
  socket.destroy();
});
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));

const started = Date.now();
const err = await measureWithLighthouse({
  browserWSEndpoint: `ws://127.0.0.1:${listener.address().port}/`,
  url: "https://www.example.com/",
  strategy: "mobile",
  userAgent: "probe",
  deadline: Date.now() + 60_000,
  checkRequest: async () => {},
  checkDocument: () => {},
}).then(() => { throw new Error("a measurement without a browser cannot succeed"); }, (e) => e);
assert.equal(err.code, "browser_connect", `the Lighthouse child did not load: ${err.message}`);
listener.close();
assert.deepEqual(running, [Array(4).fill(identity.uid)], "the running Lighthouse child is not the unprivileged user");

console.log(JSON.stringify({ child_uid: identity.uid, load_ms: Date.now() - started }));
