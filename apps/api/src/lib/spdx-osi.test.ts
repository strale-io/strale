import { describe, expect, it } from "vitest";
import { isOsiApprovedSpdx } from "./spdx-osi.js";
import { COPYLEFT_LICENSES } from "../capabilities/package-security-audit.js";

describe("isOsiApprovedSpdx (SPDX License List isOsiApproved)", () => {
  it("copyleft licences such as GPL, AGPL and LGPL are OSI-approved", () => {
    for (const id of ["GPL-3.0-only", "GPL-3.0-or-later", "AGPL-3.0-only", "LGPL-2.1-only", "MIT", "Apache-2.0"]) {
      expect(isOsiApprovedSpdx(id), id).toBe(true);
    }
  });
  it("SSPL, BUSL, Elastic and CC0 are not OSI-approved", () => {
    for (const id of ["SSPL-1.0", "BUSL-1.1", "Elastic-2.0", "CC0-1.0"]) expect(isOsiApprovedSpdx(id), id).toBe(false);
  });
  it("an id not on the SPDX list is unknown, not false", () => {
    expect(isOsiApprovedSpdx("MIT OR Apache-2.0")).toBeNull();
    expect(isOsiApprovedSpdx("SEE LICENSE IN LICENSE")).toBeNull();
  });
});

describe("COPYLEFT_LICENSES", () => {
  it("includes the -or-later ids", () => {
    for (const id of ["GPL-2.0-or-later", "GPL-3.0-or-later", "AGPL-3.0-or-later", "LGPL-3.0-or-later"]) {
      expect(COPYLEFT_LICENSES.has(id), id).toBe(true);
    }
  });
});
