/** The caps on what one page can make the browser and the API do. No browser. */
import { describe, expect, it, vi } from "vitest";
import { MAX_ADDRESS_CHARS, MAX_HOSTS, MAX_NAVIGATIONS, createRequestJudge } from "./guard.js";

const yes = () => vi.fn(async () => true);

describe("the requests of one page", () => {
  it("asks about each host once and about every navigation", async () => {
    const ask = vi.fn(async (url: string) => !url.includes("refused"));
    const judge = createRequestJudge(ask);
    expect(await judge("https://a.test/1.js", false)).toBe(true);
    expect(await judge("https://a.test/2.js", false)).toBe(true);
    expect(await judge("https://refused.test/x.png", false)).toBe(false);
    expect(await judge("https://a.test/", true)).toBe(true);
    expect(await judge("https://a.test/next", true)).toBe(true);
    expect(ask.mock.calls).toEqual([
      ["https://a.test/1.js", false], ["https://refused.test/x.png", false], ["https://a.test/", true], ["https://a.test/next", true],
    ]);
  });

  it("stops at a number of hosts, but the ones it knows keep loading", async () => {
    const ask = yes();
    const judge = createRequestJudge(ask);
    for (let i = 0; i < MAX_HOSTS; i++) expect(await judge(`https://h${i}.test/`, false)).toBe(true);
    expect(await judge("https://one-more.test/", false)).toBe(false);
    expect(await judge("https://h0.test/again", false)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(MAX_HOSTS);
  });

  it("stops at a number of navigations", async () => {
    const ask = yes();
    const judge = createRequestJudge(ask);
    for (let i = 0; i < MAX_NAVIGATIONS; i++) expect(await judge(`https://a.test/${i}`, true)).toBe(true);
    expect(await judge("https://a.test/again", true)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(MAX_NAVIGATIONS);
  });

  it("refuses an overlong address without asking, but not a data: image", async () => {
    const ask = yes();
    const judge = createRequestJudge(ask);
    const long = "x".repeat(MAX_ADDRESS_CHARS);
    expect(await judge(`https://a.test/${long}`, false)).toBe(false);
    expect(await judge(`https://a.test/${long}`, true)).toBe(false);
    expect(await judge(`data:image/png;base64,${long}`, false)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
