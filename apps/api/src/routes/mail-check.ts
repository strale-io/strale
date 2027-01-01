/**
 * Where Microsoft returns the mailbox owner after the mail check's sign-in link.
 *
 * It keeps a one-time code for the mail-check service and nothing more. The code
 * is accepted only for the one open link, once, and is useless without the
 * verifier that the waiting run holds in memory. This process never has a mailbox token.
 */
import { Hono, type Context } from "hono";
import { logWarn } from "../lib/log.js";
import { errorCode } from "../lib/mail-check/config.js";
import { hashState } from "../lib/mail-check/sign-in.js";
import { keepSignInCode } from "../lib/mail-check/store.js";

export const mailCheckRoute = new Hono();

mailCheckRoute.get("/signed-in", async (c) => {
  const state = c.req.query("state") ?? "";
  const code = c.req.query("code") ?? "";
  if (/^[\w-]{43}$/.test(state) && /^[\x21-\x7e]{20,4096}$/.test(code)) {
    try {
      if (await keepSignInCode(hashState(state), code)) {
        return page(c, 200, "Thank you", "Your sign-in has been passed on. You can close this page. The first summary arrives by mail within a few minutes.");
      }
    } catch (err) {
      logWarn("mail-check-code-not-kept", "could not store the sign-in code", { code: errorCode(err) });
      return page(c, 503, "Please try again", "Something went wrong on our side. Open the link in the mail again.");
    }
  }
  return page(c, 400, "This link did not work", "It has been used, has run out, or Microsoft did not give permission. Open the link in the newest mail again, or wait for the next one.");
});

/** Fixed text only. Nothing from the address bar is shown. */
function page(c: Context, status: 200 | 400 | 503, title: string, text: string): Response {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex");
  return c.html(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>`
      + `<body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem"><h1 style="font-size:1.5rem">${title}</h1><p>${text}</p></body></html>`,
    status,
  );
}
