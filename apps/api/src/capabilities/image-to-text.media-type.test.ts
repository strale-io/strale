import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate, safeFetchMock } = vi.hoisted(() => ({
  messagesCreate: vi.fn(),
  safeFetchMock: vi.fn(),
}));

vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({ messages: { create: messagesCreate } }),
}));
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock }));

import { crc32 } from "node:zlib";
import sharp from "sharp";
import { getExecutor } from "./index.js";
import "./image-to-text.js";
import { isCapabilityRefusal, type CapabilityRefusalError } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { MAX_DECODED_IMAGE_BYTES } from "../lib/resource-limits.js";

const image = (format: "png" | "jpeg" | "gif" | "webp", width = 20, height = 10) =>
  sharp({ create: { width, height, channels: 3, background: "#fff" } }).toFormat(format).toBuffer();
const [PNG, JPEG, GIF, WEBP] = await Promise.all([image("png"), image("jpeg"), image("gif"), image("webp")]);
const ftyp = (brands: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brands}`, "latin1")]);

const run = (input: Record<string, unknown>) => getExecutor("image-to-text")!(input);
const sentMediaType = () => messagesCreate.mock.calls[0][0].messages[0].content[0].source.media_type;

/** A refusal in every consumer, before the paid call. */
async function refusal(input: Record<string, unknown>): Promise<Error> {
  const err = await run(input).catch((error: unknown) => error) as Error;
  expect(isCapabilityRefusal(err)).toBe(true);
  const field = input.base64 !== undefined ? "base64" : "image_url";
  expect((err as CapabilityRefusalError).details).toMatchObject({ field, fix: expect.stringContaining(`Send '${field}' as `) });
  expect(isUserInputError(err.message)).toBe(true);
  expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
  expect(messagesCreate).not.toHaveBeenCalled();
  return err;
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "offline-test-key";
  messagesCreate.mockReset().mockResolvedValue({
    content: [{ type: "text", text: '{"text":"ok","confidence":"high","language_detected":"en","text_type":"printed"}' }],
    stop_reason: "end_turn",
  });
  safeFetchMock.mockReset();
});

describe("image-to-text byte media detection", () => {
  it.each([
    ["raw JPEG", JPEG.toString("base64"), "image/jpeg"],
    ["jpg data header", `data:image/jpg;base64,${JPEG.toString("base64")}`, "image/jpeg"],
    ["disagreeing PNG header", `data:image/png;base64,${GIF.toString("base64")}`, "image/gif"],
    ["WebP", WEBP.toString("base64"), "image/webp"],
  ])("sends %s bytes with media_type %s", async (_name, base64, expected) => {
    await run({ base64 });
    expect(sentMediaType()).toBe(expected);
  });

  it.each([
    ["random bytes", Buffer.from([1, 2, 3, 4]).toString("base64")],
    ["invalid base64", "not!base64"],
  ])("refuses %s base64 in every health consumer before Anthropic", async (_name, base64) => {
    const err = await run({ base64 }).catch((error: unknown) => error) as Error;
    expect(err.message).toBe("'base64' must be a PNG, JPEG, GIF or WebP image.");
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  const OTHER_FILES: [string, Buffer][] = [
    ["this is a PDF file, which 'pdf-extract' reads", Buffer.from("%PDF-1.7\n")],
    ["this is an SVG file", Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["this is a HEIC file", ftyp("heic\0\0\0\0mif1heic")],
    ["this is an AVIF file", ftyp("mif1\0\0\0\0mif1avif")],
    ["this is a TIFF file", Buffer.from("II*\0\x08\0\0\0", "latin1")],
    ["this is a BMP file", Buffer.from("BM\x46\0\0\0\0\0\0\0\x36\0\0\0", "latin1")],
    ["this is a web page", Buffer.from("<!DOCTYPE html><html><body><svg></svg></body></html>")],
    ["the file is empty", Buffer.alloc(0)],
  ];
  it.each(OTHER_FILES)("says what was sent instead: %s", async (found, bytes) => {
    const encoded = `data:image/png;base64,${bytes.toString("base64")}`;
    const sent = await refusal({ base64: encoded });
    expect(sent.message).toBe(`'base64' must be a PNG, JPEG, GIF or WebP image; ${found}.`);
    safeFetchMock.mockResolvedValue(new Response(bytes, { headers: { "content-type": "image/png" } }));
    const linked = await refusal({ image_url: "https://example.test/image" });
    expect(linked.message).toBe(`'image_url' must be a PNG, JPEG, GIF or WebP image; ${found}.`);
  });

  it("does not guess at a file it does not know", async () => {
    expect((await refusal({ base64: Buffer.from("BMW sales, third quarter").toString("base64") })).message)
      .toBe("'base64' must be a PNG, JPEG, GIF or WebP image.");
  });

  it.each(["application/octet-stream", "image/jpg", "text/html", ""])("reads an image served as '%s'", async (label) => {
    safeFetchMock.mockResolvedValue(new Response(PNG, { headers: { "content-type": label } }));
    await run({ image_url: "https://example.test/image" });
    expect(sentMediaType()).toBe("image/png");
  });

  it.each(["png", "jpeg", "gif", "webp"] as const)("refuses a %s over 8,000 pixels on a side, and sends one of exactly 8,000", async (format) => {
    for (const [w, h] of [[8001, 4], [4, 8001]] as const) {
      const err = await refusal({ base64: (await image(format, w, h)).toString("base64") });
      expect(err.message).toBe(`'base64' must be an image of 8000 pixels or less per side; this one is ${w}x${h}, so resize it or split it.`);
    }
    await run({ base64: (await image(format, 8000, 4)).toString("base64") });
    expect(messagesCreate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["PNG", PNG.subarray(0, 20)],
    ["JPEG", JPEG.subarray(0, 40)],
    ["GIF", GIF.subarray(0, 8)],
    ["WebP", WEBP.subarray(0, 16)],
  ])("refuses a %s cut off before its size", async (_name, bytes) => {
    expect((await refusal({ base64: bytes.toString("base64") })).message)
      .toBe("'base64' must be a complete image; this file is damaged or cut off.");
  });

  it("refuses an image too large to decode here, reading only its header", async () => {
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(20_000, 16);
    huge.writeUInt32BE(20_000, 20);
    huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
    expect((await refusal({ base64: huge.toString("base64") })).message)
      .toBe("'base64' must be an image of 8000 pixels or less per side; this one is 20000x20000, so resize it or split it.");
  });

  it("does not blame the file for a failure of our own image reader", async () => {
    const own = new Error("Input image exceeds pixel limit");
    const metadata = vi.spyOn(sharp.prototype, "metadata").mockRejectedValueOnce(own);
    await expect(run({ base64: PNG.toString("base64") })).rejects.toBe(own);
    metadata.mockRestore();
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing end byte", GIF.subarray(0, -1)],
    ["text after the frame", Buffer.concat([GIF.subarray(0, -1), Buffer.from("<!-- served by cache -->\n")])],
    ["a damaged later block", Buffer.concat([GIF.subarray(0, -1), Buffer.alloc(3, 0x99), GIF.subarray(13)])],
  ])("sends a GIF whose first frame is complete, despite %s", async (_name, bytes) => {
    await run({ base64: bytes.toString("base64") });
    expect(sentMediaType()).toBe("image/gif");
  });

  it("uses JPEG bytes over a URL response's PNG content-type", async () => {
    safeFetchMock.mockResolvedValue(new Response(JPEG, { headers: { "content-type": "image/png" } }));
    await run({ image_url: "https://example.test/image" });
    expect(sentMediaType()).toBe("image/jpeg");
  });

  it("refuses HTML bytes labelled as an image before Anthropic", async () => {
    safeFetchMock.mockResolvedValue(new Response("<html></html>", { headers: { "content-type": "image/png" } }));
    const err = await run({ image_url: "https://example.test/image" }).catch((error: unknown) => error) as Error;
    expect(err.message).toBe("'image_url' must be a PNG, JPEG, GIF or WebP image; this is a web page.");
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  it("keeps the decoded size cap ahead of Anthropic", async () => {
    const oversized = Buffer.concat([PNG, Buffer.alloc(MAX_DECODED_IMAGE_BYTES)]).toString("base64");
    await expect(run({ base64: oversized })).rejects.toThrow("4.0MB or less");
    expect(messagesCreate).not.toHaveBeenCalled();
  });
});
