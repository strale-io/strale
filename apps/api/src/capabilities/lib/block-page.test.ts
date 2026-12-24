import { describe, expect, it } from "vitest";
import { blockPage } from "./block-page.js";

describe("blockPage", () => {
  it.each([
    ["bot_challenge", null, "Are you a robot?\nPlease complete the CAPTCHA below before you continue to the site."],
    ["bot_challenge", "Just a moment...", "Verifying you are human. This may take a few seconds. example.com needs to review the security of your connection before proceeding."],
    ["bot_challenge", null, "Press and hold to confirm you’re not a bot."],
    ["bot_challenge", "Pardon Our Interruption", `As you were browsing something about your browser made us think of a machine. ${"There are a few reasons for this. ".repeat(25)}`],
    ["access_refused", null, "Access Denied\nYou don't have permission to access this page on this server. Reference #18.abcdef."],
    ["access_refused", "403 Forbidden", "nginx"],
    ["access_refused", "Error 429 - Too Many Requests", "Slow down and come back later, please."],
    ["access_refused", "Attention Required!", `Sorry, you have been blocked\nYou are unable to access example.com. ${"Why have I been blocked? This site uses a security service. ".repeat(12)}`],
    ["too_little_text", null, "JavaScript is not available.\nWe've detected that JavaScript is disabled in this browser."],
    ["too_little_text", "App", "You need to enable JavaScript to run this app."],
    ["too_little_text", null, "Page not found\nSorry, the page you were looking for does not exist. Try the search box."],
    ["too_little_text", "404 | Example", "Go back to the start page."],
    ["too_little_text", null, "Oops! That page can’t be found.\nIt looks like nothing was found at this location."],
    ["too_little_text", null, "The page you requested could not be found.\nTry again."],
  ])("%s: %s / %s", (kind, title, text) => { expect(blockPage(title, text)).toBe(kind); });

  it.each([
    ["Contact us", "Contact us\nCall or write to the office on weekdays. If you are human, leave this field blank."],
    ["How to join", "How to join\nYou need a library card. Forbidden items are listed at the desk, and access is free."],
    ["Error handling", "Error handling\nThe server answers 404 when a record is not found and 403 when the key lacks a right."],
    ["401(k) plans", "401(k) plans\nA 401(k) is a savings plan that an employer offers."],
    ["JavaScript arrays", "JavaScript arrays\nAn array in JavaScript is a list of values. It can grow and shrink."],
    ["Tests against bots", `Tests against bots\nA site asks: are you a robot? Then you must complete the CAPTCHA. If JavaScript is disabled, access is denied. ${"The history of these tests is long. ".repeat(20)}`],
    [null, ""],
  ])("leaves a page of its own alone: %s", (title, text) => { expect(blockPage(title, text)).toBeNull(); });
});
