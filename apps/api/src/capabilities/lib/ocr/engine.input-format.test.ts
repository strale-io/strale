import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { imagePageCount, OcrInputError } from "./engine.js";

describe("OCR engine input formats", () => {
  it("refuses SVG and AVIF before any decode", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    const avif = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#fff" } }).avif().toBuffer();
    await expect(imagePageCount(svg)).rejects.toThrow(OcrInputError);
    await expect(imagePageCount(avif)).rejects.toThrow(/detected: heif/);
  });
  it("accepts PNG", async () => {
    const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(imagePageCount(png)).resolves.toBe(1);
  });
});
