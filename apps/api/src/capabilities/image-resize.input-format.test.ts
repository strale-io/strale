/**
 * image-resize decodes caller images with sharp, which also reads SVG (librsvg)
 * and HEIF/AVIF (libheif). Those input formats are refused from the header,
 * before a decode; common rasters still work.
 */
import { describe, it, expect } from "vitest";
import sharp from "sharp";

import "./image-resize.js";
import { getExecutor } from "./index.js";
import { ResourceLimitError } from "../lib/resource-limits.js";

const run = () => getExecutor("image-resize")!;

describe("image-resize input formats", () => {
  it("refuses an SVG source", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    await expect(
      run()({ base64: svg.toString("base64"), target_width: 5, target_height: 5 }),
    ).rejects.toThrow(ResourceLimitError);
  });

  it("refuses an AVIF/HEIF source", async () => {
    const avif = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#fff" } })
      .avif()
      .toBuffer();
    await expect(
      run()({ base64: avif.toString("base64"), target_width: 5, target_height: 5 }),
    ).rejects.toThrow(/JPEG, PNG, WebP, GIF or TIFF/);
  });

  it("still resizes a GIF and a TIFF source", async () => {
    for (const fmt of ["gif", "tiff"] as const) {
      const buf = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#fff" } })
        .toFormat(fmt)
        .toBuffer();
      const res = (await run()({ base64: buf.toString("base64"), target_width: 5, target_height: 5 })) as {
        output: { width: number };
      };
      expect(res.output.width).toBe(5);
    }
  });
});
