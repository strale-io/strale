/**
 * Alert routing (2026-12-21): the bus is the first route, email the fallback.
 *
 * Every case drives the real sendAlert with a fake GitHub (the bus) and a fake
 * Resend, and asserts on what actually left. Before this change sendAlert
 * emailed every warning and critical, so "bus ok -> no email", "busOnly -> no
 * email" and the NEEDS YOU subject all fail against the old code, and the
 * "bus down -> email" cases pin that a failed bus can never lose an alert.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const BUS_ENV = { BUS_GITHUB_TOKEN: "ghp_fake_token", BUS_REPO: "owner/bus-repo" };

function fakeGithub(opts: { commentStatus?: number } = {}) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/issues?")) {
      return new Response(JSON.stringify([{ number: 7, title: "channel: strale-planning" }]), { status: 200 });
    }
    if (init?.method === "POST") return new Response("{}", { status: opts.commentStatus ?? 201 });
    return new Response("not found", { status: 404 });
  });
}

async function load() {
  vi.resetModules();
  return import("./alerting.js");
}

const alert = { subject: "Something broke", body: "details", severity: "warning" as const };

describe("alert routing", () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: "e1" }, error: null });
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ALERT_ALLOW_IN_TEST = "true";
    delete process.env.ALERT_EMAIL_MODE;
    delete process.env.BUS_GITHUB_TOKEN;
    delete process.env.BUS_REPO;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of ["ALERT_ALLOW_IN_TEST", "ALERT_EMAIL_MODE", "BUS_GITHUB_TOKEN", "BUS_REPO", "RESEND_API_KEY"]) delete process.env[k];
  });

  it("bus ok -> posted to the bus, no email", async () => {
    Object.assign(process.env, BUS_ENV);
    const gh = fakeGithub();
    vi.stubGlobal("fetch", gh);
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed(alert);
    expect(r).toMatchObject({ delivered: true, channel: "bus", emailed: false, busPosted: true });
    expect(sendMock).not.toHaveBeenCalled();
    expect(gh.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true);
  });

  it("bus off (env unset) -> email, as before", async () => {
    const gh = fakeGithub();
    vi.stubGlobal("fetch", gh);
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed(alert);
    expect(r).toMatchObject({ delivered: true, channel: "email", emailed: true, busPosted: false });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].subject).toBe("[Strale WARNING] Something broke");
    expect(gh).not.toHaveBeenCalled();
  });

  it("bus misconfigured (token without repo) -> email", async () => {
    process.env.BUS_GITHUB_TOKEN = "ghp_fake_token";
    const { sendAlert } = await load();
    await expect(sendAlert(alert)).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("bus post fails (HTTP 502) -> email", async () => {
    Object.assign(process.env, BUS_ENV);
    vi.stubGlobal("fetch", fakeGithub({ commentStatus: 502 }));
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed({ ...alert, severity: "critical" });
    expect(r).toMatchObject({ delivered: true, channel: "email", emailed: true, busPosted: false });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("bus throws -> email", async () => {
    Object.assign(process.env, BUS_ENV);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const { sendAlert } = await load();
    await expect(sendAlert(alert)).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("bus times out (ignores its abort signal) -> email after the deadline", async () => {
    vi.useFakeTimers();
    try {
      Object.assign(process.env, BUS_ENV);
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
      const { sendAlert } = await load();
      const { BUS_DEADLINE_MS } = await import("./alert-bus.js");
      const pending = sendAlert(alert);
      await vi.advanceTimersByTimeAsync(BUS_DEADLINE_MS + 10);
      await expect(pending).resolves.toBe(true);
      expect(sendMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("founder audience -> email even though the bus is fine", async () => {
    Object.assign(process.env, BUS_ENV);
    vi.stubGlobal("fetch", fakeGithub());
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed({ ...alert, severity: "critical", audience: "founder" });
    expect(r).toMatchObject({ delivered: true, channel: "email", emailed: true });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("ALERT_EMAIL_MODE=all -> emailed as well as posted", async () => {
    Object.assign(process.env, BUS_ENV, { ALERT_EMAIL_MODE: "all" });
    vi.stubGlobal("fetch", fakeGithub());
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed(alert);
    expect(r).toMatchObject({ delivered: true, busPosted: true, emailed: true });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("busOnly -> posted, never emailed", async () => {
    Object.assign(process.env, BUS_ENV);
    vi.stubGlobal("fetch", fakeGithub());
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed({ ...alert, busOnly: true });
    expect(r).toMatchObject({ delivered: true, channel: "bus", emailed: false });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("busOnly with the bus down -> not emailed, reported undelivered so the ledger retries", async () => {
    const { sendAlertDetailed } = await load();
    const r = await sendAlertDetailed({ ...alert, busOnly: true });
    expect(r).toMatchObject({ delivered: false, channel: "none", emailed: false });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("busOnly under ALERT_EMAIL_MODE=all -> emailed (the kill switch restores old behaviour)", async () => {
    process.env.ALERT_EMAIL_MODE = "all";
    const { sendAlert } = await load();
    await expect(sendAlert({ ...alert, busOnly: true })).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("bus ok but email fails in mode all -> still delivered (the bus has it)", async () => {
    Object.assign(process.env, BUS_ENV, { ALERT_EMAIL_MODE: "all" });
    vi.stubGlobal("fetch", fakeGithub());
    sendMock.mockResolvedValueOnce({ data: null, error: { name: "x", message: "quota" } });
    const { sendAlertDetailed } = await load();
    expect(await sendAlertDetailed(alert)).toMatchObject({ delivered: true, channel: "bus", emailed: false });
  });

  it("both routes down -> not delivered (the caller sees the loss)", async () => {
    delete process.env.RESEND_API_KEY;
    const { sendAlert } = await load();
    await expect(sendAlert(alert)).resolves.toBe(false);
  });

  it("the escalation email carries the NEEDS YOU prefix", async () => {
    const { sendEscalationEmail } = await load();
    await expect(sendEscalationEmail({ subject: "Thing is down", body: "since noon" })).resolves.toBe(true);
    expect(sendMock.mock.calls[0][0].subject).toBe("[Strale NEEDS YOU] Thing is down");
  });

  it("a founder-audience critical (the fatal-startup page) is emailed even when the bus is up", async () => {
    const page = { subject: "API failed to start", body: "boom", severity: "critical" as const, audience: "founder" as const };
    Object.assign(process.env, BUS_ENV);
    vi.stubGlobal("fetch", fakeGithub());
    let mod = await load();
    await expect(mod.sendAlert(page)).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].subject).toBe("[Strale CRITICAL] API failed to start");

    sendMock.mockClear();
    vi.stubGlobal("fetch", fakeGithub({ commentStatus: 500 }));
    mod = await load();
    await expect(mod.sendAlert(page)).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });
});
