/**
 * Review of batch 0.6: the digest now fails when it cannot send, and the
 * snapshot was saved after the send, so a failed send also lost the day's
 * baseline. The job is a script that exits the process, so this checks the
 * order of the two calls in its source.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("./daily-digest.ts", import.meta.url)), "utf8");

describe("daily digest job", () => {
  it("saves the snapshot before it sends the email", () => {
    const snapshot = source.indexOf("await saveSnapshot(");
    const send = source.indexOf("await sendDigestEmail(");
    expect(snapshot).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(-1);
    expect(snapshot).toBeLessThan(send);
  });
});
