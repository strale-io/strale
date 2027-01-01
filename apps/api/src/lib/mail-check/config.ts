/**
 * Settings and sealing for the daily mail check (docs/operations/daily-mail-check.md).
 *
 * They are set on the mail-check service only. The public API process has none of
 * them, so it can neither open the stored sign-in nor recognise a mail id.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

/** A failure named by a short code. Codes are the only thing this feature logs about an error. */
export class MailCheckError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "MailCheckError";
  }
}

/** Never the message: a database or network error can quote what was sent. */
export function errorCode(err: unknown): string {
  if (err instanceof MailCheckError) return err.code;
  return `unexpected_${err instanceof Error ? err.name.replace(/[^A-Za-z]/g, "").slice(0, 40) : "error"}`;
}

export interface MailCheckConfig {
  tenantId: string;
  clientId: string;
  /** The one mailbox that is read, and the one address the summary goes to. */
  mailbox: string;
  keys: MailCheckKeys;
}

export type MailCheckSettings =
  | { state: "off" }
  | { state: "incomplete"; missing: string[] }
  | { state: "on"; config: MailCheckConfig };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;

const fromProcess = () => ({
  MAIL_CHECK_ENABLED: process.env.MAIL_CHECK_ENABLED,
  MAIL_CHECK_TENANT_ID: process.env.MAIL_CHECK_TENANT_ID,
  MAIL_CHECK_CLIENT_ID: process.env.MAIL_CHECK_CLIENT_ID,
  MAIL_CHECK_MAILBOX: process.env.MAIL_CHECK_MAILBOX,
  MAIL_CHECK_KEY: process.env.MAIL_CHECK_KEY,
  DATABASE_URL: process.env.DATABASE_URL,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
});

/** Off unless the switch says exactly "true": a typing mistake leaves it off. */
export function readMailCheckSettings(env: Partial<ReturnType<typeof fromProcess>> = fromProcess()): MailCheckSettings {
  if (env.MAIL_CHECK_ENABLED?.trim().toLowerCase() !== "true") return { state: "off" };
  const tenantId = env.MAIL_CHECK_TENANT_ID?.trim() ?? "";
  const clientId = env.MAIL_CHECK_CLIENT_ID?.trim() ?? "";
  const mailbox = env.MAIL_CHECK_MAILBOX?.trim().toLowerCase() ?? "";
  const key = env.MAIL_CHECK_KEY?.trim() ?? "";
  const missing = [
    !GUID.test(tenantId) && "MAIL_CHECK_TENANT_ID",
    !GUID.test(clientId) && "MAIL_CHECK_CLIENT_ID",
    !ADDRESS.test(mailbox) && "MAIL_CHECK_MAILBOX",
    key.length < 32 && "MAIL_CHECK_KEY",
    !env.DATABASE_URL?.trim() && "DATABASE_URL",
    !env.ANTHROPIC_API_KEY?.trim() && "ANTHROPIC_API_KEY",
    !env.RESEND_API_KEY?.trim() && "RESEND_API_KEY",
  ].filter((name): name is string => name !== false);
  if (missing.length > 0) return { state: "incomplete", missing };
  return { state: "on", config: { tenantId, clientId, mailbox, keys: new MailCheckKeys(key) } };
}

/** What MAIL_CHECK_KEY is used for, each under its own derived key. */
export class MailCheckKeys {
  readonly #seal: Buffer;
  readonly #hash: Buffer;

  constructor(secret: string) {
    const derive = (purpose: string) => Buffer.from(hkdfSync("sha256", secret, "strale-mail-check", purpose, 32));
    this.#seal = derive("seal");
    this.#hash = derive("message-id");
  }

  /** AES-256-GCM. `purpose` is bound in, so one sealed value cannot stand in for another. */
  seal(plain: string, purpose: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#seal, iv).setAAD(Buffer.from(purpose));
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
  }

  /** Throws `seal_unreadable` when the key changed or the value was altered. */
  open(sealed: string, purpose: string): string {
    try {
      const raw = Buffer.from(sealed.replace(/^v1\./, ""), "base64url");
      const decipher = createDecipheriv("aes-256-gcm", this.#seal, raw.subarray(0, 12)).setAAD(Buffer.from(purpose));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      throw new MailCheckError("seal_unreadable");
    }
  }

  /** What is stored instead of a mail's id. */
  messageKey(id: string): string {
    return createHmac("sha256", this.#hash).update(id).digest("hex");
  }
}

const stockholmParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Date, hour and month in Stockholm, whatever the season. */
export function stockholm(at: Date): { day: string; month: string; hour: number; time: string } {
  const p = Object.fromEntries(stockholmParts.formatToParts(at).map((part) => [part.type, part.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, month: `${p.year}-${p.month}`, hour: Number(p.hour), time: `${p.hour}:${p.minute}` };
}
