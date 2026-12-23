// Run INSIDE the production image via docker exec (image-boot-smoke).
// page-speed-test runs Lighthouse in a child process, as the unprivileged user
// and with a capped heap. Whether that child can load Lighthouse from the image
// is not visible to a unit test on the CI runner. The boot smoke has no browser
// service, so the browser address here refuses the connection: a child that
// loaded says so ("browser_connect"); one that could not start or load ends
// without a word ("worker_stopped").
import assert from "node:assert/strict";

const { measureWithLighthouse } = await import("/app/apps/api/dist/capabilities/lib/lighthouse/engine.js");
const { childIdentity } = await import("/app/apps/api/dist/capabilities/lib/ocr/engine.js");
const identity = childIdentity();
assert.ok(identity && identity.uid > 0, "the Lighthouse child must not run as root");

const started = Date.now();
const err = await measureWithLighthouse({
  browserWSEndpoint: "ws://127.0.0.1:9/",
  url: "https://www.example.com/",
  strategy: "mobile",
  userAgent: "probe",
  deadline: Date.now() + 60_000,
  checkRequest: async () => {},
  checkDocument: () => {},
}).then(() => { throw new Error("a measurement without a browser cannot succeed"); }, (e) => e);
assert.equal(err.code, "browser_connect", `the Lighthouse child did not load: ${err.message}`);

console.log(JSON.stringify({ child_uid: identity.uid, load_ms: Date.now() - started }));
