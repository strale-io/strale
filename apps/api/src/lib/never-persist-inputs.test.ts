import { describe, expect, it } from "vitest";
import {
  NEVER_PERSIST_INPUTS,
  NOT_STORED_MARKER,
  inputForFingerprint,
  inputForPersistence,
} from "./never-persist-inputs.js";

describe("inputForPersistence", () => {
  it("lists password-strength's password", () => {
    expect(NEVER_PERSIST_INPUTS.get("password-strength")).toEqual(["password"]);
  });

  it("replaces the listed field with the marker and keeps the other fields", () => {
    const input = { password: "hunter2", note: "keep me" };
    const out = inputForPersistence("password-strength", input);
    expect(out).toEqual({ password: NOT_STORED_MARKER, note: "keep me" });
    expect(JSON.stringify(out)).not.toContain("hunter2");
  });

  it("never mutates the caller's object, so the executor still sees the real value", () => {
    const input = { password: "hunter2" };
    const out = inputForPersistence("password-strength", input);
    expect(input.password).toBe("hunter2");
    expect(out).not.toBe(input);
  });

  it("returns the SAME object for an unlisted slug (other capabilities byte-for-byte unchanged)", () => {
    const input = { password: "x", vat_number: "SE1" };
    expect(inputForPersistence("vat-validate", input)).toBe(input);
  });

  it("returns the same object when a listed slug's fields are absent", () => {
    const input = { other: 1 };
    expect(inputForPersistence("password-strength", input)).toBe(input);
  });

  it("masks a present-but-empty or non-string value too", () => {
    expect(inputForPersistence("password-strength", { password: "" })).toEqual({ password: NOT_STORED_MARKER });
    expect(inputForPersistence("password-strength", { password: 12345 })).toEqual({ password: NOT_STORED_MARKER });
  });

  it("passes through null, undefined, arrays and a missing slug", () => {
    expect(inputForPersistence("password-strength", null)).toBeNull();
    expect(inputForPersistence("password-strength", undefined)).toBeUndefined();
    const arr = ["hunter2"];
    expect(inputForPersistence("password-strength", arr)).toBe(arr);
    const input = { password: "hunter2" };
    expect(inputForPersistence(null, input)).toBe(input);
    expect(inputForPersistence(undefined, input)).toBe(input);
  });
});

describe("an address that may carry a key", () => {
  const stored = (url: unknown) => (inputForPersistence("speech-to-text", { url, language: "en" }) as { url: unknown }).url;

  it("is stored without its query, its fragment or a password", () => {
    expect(stored("https://files.example/a/talk.mp3?X-Amz-Signature=abc&x=1#t=3")).toBe("https://files.example/a/talk.mp3?[not stored]");
    expect(stored("https://files.example/talk.mp3#token=abc")).toBe("https://files.example/talk.mp3?[not stored]");
    expect(stored(" HTTPS://me:word@files.example/talk.mp3")).toBe(" HTTPS://files.example/talk.mp3");
    expect(stored("https://files.example/@me/talk.mp3")).toBe("https://files.example/@me/talk.mp3");
    expect(stored(7)).toBe(7);
  });

  it("is left alone for the tool itself and for other tools", () => {
    const input = { url: "https://files.example/talk.mp3?key=abc" };
    inputForPersistence("speech-to-text", input);
    expect(input.url).toContain("key=abc");
    expect(inputForPersistence("url-to-text", input)).toBe(input);
  });

  it("still tells two files apart when a request is repeated", () => {
    const print = (q: string) => JSON.stringify(inputForFingerprint("speech-to-text", { url: `https://files.example/get?file=${q}` }));
    expect(print("1")).not.toBe(print("2"));
  });
});

describe("an input with a character PostgreSQL refuses", () => {
  const input = { company_name: "Wrong \u0000 Co", list: ["half \ud83d"] };

  it("is stored without it, and left as it was for the tool", () => {
    expect(inputForPersistence("vat-validate", input)).toEqual({ company_name: "Wrong  Co", list: ["half "] });
    expect(inputForPersistence(null, input)).toEqual({ company_name: "Wrong  Co", list: ["half "] });
    expect(input).toEqual({ company_name: "Wrong \u0000 Co", list: ["half \ud83d"] });
  });

  it("is fingerprinted as it was sent", () => {
    expect(inputForFingerprint("vat-validate", input)).toBe(input);
  });

  it("cannot carry a password past the marker", () => {
    expect(inputForPersistence("password-strength", { "pass\u0000word": "hunter2" })).toEqual({ password: NOT_STORED_MARKER });
  });
});

describe("caller-controlled slugs that name Object.prototype members", () => {
  // The slug reaches this module before matching (do.ts fingerprint) and from
  // a URL path (/v1/solutions/:slug/execute). A plain-object lookup would
  // return Object.prototype.constructor etc. and throw, turning a 404 into a 500.
  const PROTO_SLUGS = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "__defineGetter__"];
  for (const slug of PROTO_SLUGS) {
    it(`"${slug}" is treated as unlisted, not as a field list`, () => {
      const input = { password: "hunter2", value: 1 };
      expect(inputForPersistence(slug, input)).toBe(input);
      expect(inputForFingerprint(slug, input)).toBe(input);
    });
  }
});

describe("inputForFingerprint", () => {
  it("behaves like inputForPersistence when the slug is known", () => {
    const input = { password: "hunter2" };
    expect(inputForFingerprint("password-strength", input)).toEqual({ password: NOT_STORED_MARKER });
    expect(inputForFingerprint("vat-validate", input)).toBe(input);
  });

  it("masks every listed field when the slug is not yet known (task-routed request)", () => {
    const out = inputForFingerprint(null, { password: "hunter2", task_hint: "x" });
    expect(out).toEqual({ password: NOT_STORED_MARKER, task_hint: "x" });
  });

  it("returns the same object for a slug-less input with no listed fields", () => {
    const input = { vat_number: "SE1" };
    expect(inputForFingerprint(null, input)).toBe(input);
  });
});
