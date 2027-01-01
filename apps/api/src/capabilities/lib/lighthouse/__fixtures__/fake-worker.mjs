// Stands in for worker.ts in engine.test.ts: no browser, no Lighthouse. The
// path of the job's URL picks what this run does.
import { writeFileSync } from "node:fs";

const report = (job) => ({
  lighthouseVersion: "13.9.1",
  chromeVersion: "121",
  score: 0.5,
  runtimeErrorCode: null,
  finalUrl: job.url,
  loadCut: false,
  warnings: [JSON.stringify({ apiSetting: process.env.BROWSERLESS_API_KEY ?? null, args: process.execArgv, argv: process.argv.slice(2), strategy: job.strategy, loadWaitMs: job.loadWaitMs })],
  audits: {},
});
let note = null;
let notEnded = false;
const answers = new Map();
let next = 1;
const ask = (url, navigation) => new Promise((resolve) => {
  answers.set(next, resolve);
  process.send({ type: "check", id: next++, url, navigation });
});

process.on("message", async (message) => {
  if (message.type === "answer") return answers.get(message.id)?.(message.allowed);
  if (message.type === "stop") {
    if (notEnded) return process.send({ type: "failed", stage: "end", message: "no answer" }, () => process.exit(0));
    if (!note) return; // does not stop: it has to be killed
    writeFileSync(note, "asked to stop");
    return process.send({ type: "failed", stage: "run", message: "Target closed" }, () => process.exit(0));
  }
  const job = message;
  const path = new URL(job.url).pathname;
  if (path === "/no-start") return; // never gets as far as asking for the page
  if (path === "/hang") return ask(`${job.url}?pid=${process.pid}`, true); // the parent's kill is the only way out
  if (path === "/full-heap") {
    await ask(job.url, true);
    process.abort(); // what Node itself does when its heap is full
  }
  if (path === "/late-run-error") {
    await ask(job.url, true);
    return setTimeout(() => process.send({ type: "failed", stage: "run", message: "Protocol error: timed out" }), Number(new URL(job.url).searchParams.get("ms")));
  }
  if (path === "/crash") process.exit(7);
  if (path === "/connect") return process.send({ type: "failed", stage: "connect", message: "socket hang up ws://browser?token=secret-value&x=1" });
  if (path === "/run-error") return process.send({ type: "failed", stage: "run", message: "Protocol error" });
  if (path === "/not-ended") return process.send({ type: "failed", stage: "end", message: "no answer ws://browser?token=secret-value" });
  if (path === "/refused-not-ended") {
    notEnded = true;
    return ask("http://10.0.0.1/", true);
  }
  if (path === "/stop") {
    note = new URL(job.url).searchParams.get("note");
    return ask("http://10.0.0.1/", true);
  }
  if (path === "/redirect") {
    await ask(job.url, true);
    await ask("http://10.0.0.1/", true);
    return process.send({ type: "report", report: report(job) }); // must never count
  }
  if (path === "/part") {
    const allowed = await ask("http://10.0.0.1/a.png", false);
    return process.send({ type: "report", report: { ...report(job), warnings: [`part allowed: ${allowed}`] } });
  }
  if (path === "/reached") {
    const id = next++;
    const allowed = await new Promise((resolve) => {
      answers.set(id, resolve);
      process.send({ type: "reached", id, url: job.url, address: "192.0.2.7" });
    });
    return process.send({ type: "report", report: { ...report(job), warnings: [`address allowed: ${allowed}`] } });
  }
  if (path === "/blocked") return process.send({ type: "document", url: job.url, status: 403, challenge: false, head: "" });
  const wait = Number(new URL(job.url).searchParams.get("ms") ?? 0);
  setTimeout(() => process.send({ type: "report", report: report(job) }), wait);
});
