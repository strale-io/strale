/**
 * The one reader of a JSON Schema that a caller sends: JSON Schema 2020-12, and
 * draft-07 where the two differ in form. Four tools used to read it each in
 * part, and answered "valid" or "invalid" from the keywords they happened to know.
 *
 * A keyword that decides validity is either applied or refused, never skipped.
 * Annotations and unknown words pass. Run both steps inside `withTimeLimit`:
 * the caller writes the patterns and the number of branches.
 *
 * ajv is not used here: it compiles the schema into code, and these are
 * strangers' schemas. The tests use it to check the verdicts.
 */
import { inputRefusal } from "./capability-refusal.js";
import { shorten } from "./error-list.js";

export interface Finding {
  path: string;
  /** The schema keyword that was not met. */
  keyword: string;
  /** The property name, for `required` and `additionalProperties`. */
  key?: string;
  /** The values `enum` allows. */
  allowed?: unknown[];
  /** Built only when asked for, so that findings beyond the listed ones cost little. */
  message: () => string;
  expected: () => string;
  received: () => string;
}

export interface CheckOptions {
  /** Tolerate properties that `additionalProperties: false` forbids. */
  allowAdditional?: boolean;
}

export type SchemaCheck = (data: unknown, report: (finding: Finding) => void, options?: CheckOptions) => void;

type Node = Record<string, unknown>;
type Schema = boolean | Node;

const TYPES = ["null", "boolean", "object", "array", "number", "integer", "string"];
const SINGLE = ["additionalProperties", "additionalItems", "propertyNames", "contains", "not", "if", "then", "else"];
const LISTS = ["allOf", "anyOf", "oneOf", "prefixItems"];
const MAPS = ["properties", "patternProperties", "dependentSchemas"];
const COUNTS = ["minLength", "maxLength", "minItems", "maxItems", "minContains", "maxContains", "minProperties", "maxProperties"];

const isObject = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown) => Array.isArray(value) && value.every((v) => typeof v === "string");
/** An "$id" of its own gives a subschema another base, against which its references read. */
const hasOwnBase = (node: unknown) => isObject(node) && typeof node.$id === "string" && !node.$id.startsWith("#");
const json = (value: unknown) => shorten(JSON.stringify(value) ?? String(value));
/** A text as it is, anything else as JSON. */
export const plain = (value: unknown): string => (typeof value === "string" ? value : String(JSON.stringify(value)));

/** Reads the schema once. Throws an unbilled refusal for one that cannot be applied in full. */
export function compileSchema(schema: unknown, field: string): SchemaCheck {
  const patterns = new Map<string, RegExp>();
  const targets = new Map<string, Schema>();
  const values = new Map<Node, Set<string>>();
  const seen = new Set<Node>();

  const refuse = (problem: string, path: string): never => {
    throw inputRefusal(
      `'${field}' must be a JSON Schema that can be applied in full: ${shorten(problem)} at ${shorten(path)}.`,
      field,
      `Send '${field}' with that part corrected or written with keywords of JSON Schema draft-07 or 2020-12; references must start with "#/".`,
    );
  };

  if (typeof schema === "string") {
    throw inputRefusal(`'${field}' must be a JSON Schema object, not text.`, field, `Send '${field}' as a JSON object, not as text that holds one.`);
  }

  // Draft-07 and earlier ignore what stands next to "$ref".
  const version = isObject(schema) && typeof schema.$schema === "string" ? schema.$schema : "";
  const refAlone = /draft-0[467]/.test(version);

  const addPattern = (source: string, path: string) => {
    if (patterns.has(source)) return;
    let regex: RegExp | undefined;
    for (const flags of ["u", ""]) {
      try {
        regex = new RegExp(source, flags);
        break;
      } catch {
        // degraded-ok: no upstream here; a pattern that neither form accepts is refused below.
      }
    }
    patterns.set(source, regex ?? refuse(`${json(source)} is not a regular expression`, path));
  };

  const refuseNestedBase = (path: string) => refuse("'$ref' under a nested '$id' is a keyword this tool cannot follow,", path);

  const resolve = (ref: string, path: string): Schema => {
    if (ref !== "#" && !ref.startsWith("#/")) refuse(`'$ref' ${json(ref)} (another document or an anchor) is a keyword value this tool cannot follow,`, path);
    let target: unknown = schema;
    for (const part of ref.slice(2) ? ref.slice(2).split("/") : []) {
      let key = part;
      try {
        key = decodeURIComponent(part);
      } catch {
        // degraded-ok: no upstream here; a lone "%" is taken as written.
      }
      key = key.replaceAll("~1", "/").replaceAll("~0", "~");
      // The target may hold references of its own, which would be read against the wrong base.
      if (target !== schema && hasOwnBase(target)) refuseNestedBase(path);
      if (typeof target !== "object" || target === null || !Object.hasOwn(target, key)) refuse(`'$ref' ${json(ref)} points to nothing`, path);
      target = (target as Node)[key];
    }
    return target as Schema;
  };

  const read = (node: unknown, path: string, ownBase: boolean): void => {
    if (typeof node === "boolean") return;
    if (!isObject(node)) refuse("a schema must be an object or true or false, not " + json(node) + ",", path);
    const s = node as Node;
    if (seen.has(s)) return;
    seen.add(s);

    const must = (keyword: string, ok: (value: unknown) => boolean, what: string) => {
      if (Object.hasOwn(s, keyword) && !ok(s[keyword])) refuse(`'${keyword}' must be ${what}, not ${json(s[keyword])},`, `${path}/${keyword}`);
    };
    const nested = ownBase || (path !== "#" && hasOwnBase(s));

    if (Object.hasOwn(s, "$ref")) {
      must("$ref", (v) => typeof v === "string", "a string");
      const ref = s.$ref as string;
      if (nested) refuseNestedBase(path);
      if (!targets.has(ref)) {
        const target = resolve(ref, path);
        targets.set(ref, target);
        read(target, ref, false);
      }
      if (refAlone) return;
    }
    for (const keyword of ["$dynamicRef", "$recursiveRef"]) {
      if (Object.hasOwn(s, keyword)) refuse(`'${keyword}' is a keyword this tool cannot apply,`, path);
    }
    for (const keyword of ["unevaluatedProperties", "unevaluatedItems"]) {
      // `true` and `{}` let everything through, so they decide nothing.
      const value = s[keyword];
      if (Object.hasOwn(s, keyword) && value !== true && !(isObject(value) && Object.keys(value).length === 0)) {
        refuse(`'${keyword}' is a keyword this tool cannot apply,`, path);
      }
    }

    must("type", (v) => TYPES.includes(v as string) || (Array.isArray(v) && v.length > 0 && v.every((t) => TYPES.includes(t))), `one of ${TYPES.join(", ")}, or a list of them`);
    must("nullable", (v) => typeof v === "boolean", "true or false");
    must("uniqueItems", (v) => typeof v === "boolean", "true or false");
    must("required", isStrings, "a list of property names");
    must("enum", Array.isArray, "a list");
    must("format", (v) => typeof v === "string", "a string");
    must("pattern", (v) => typeof v === "string", "a string");
    for (const keyword of COUNTS) must(keyword, (v) => Number.isInteger(v) && (v as number) >= 0, "a whole number, 0 or more");
    must("minimum", Number.isFinite, "a number");
    must("maximum", Number.isFinite, "a number");
    must("exclusiveMinimum", (v) => Number.isFinite(v) || typeof v === "boolean", "a number");
    must("exclusiveMaximum", (v) => Number.isFinite(v) || typeof v === "boolean", "a number");
    must("multipleOf", (v) => Number.isFinite(v) && (v as number) > 0, "a number above 0");
    must("dependentRequired", (v) => isObject(v) && Object.values(v).every(isStrings), "an object of property name lists");
    must("dependencies", isObject, "an object");

    if (typeof s.pattern === "string") addPattern(s.pattern, `${path}/pattern`);
    for (const keyword of SINGLE) if (Object.hasOwn(s, keyword)) read(s[keyword], `${path}/${keyword}`, nested);
    for (const keyword of LISTS) {
      // An empty "anyOf" or "oneOf" can never be met; it is a mistake, not a rule.
      must(keyword, (v) => Array.isArray(v) && (v.length > 0 || keyword === "allOf" || keyword === "prefixItems"), "a list of schemas");
      if (Object.hasOwn(s, keyword)) (s[keyword] as unknown[]).forEach((sub, i) => read(sub, `${path}/${keyword}/${i}`, nested));
    }
    if (Object.hasOwn(s, "items")) {
      if (Array.isArray(s.items)) s.items.forEach((sub, i) => read(sub, `${path}/items/${i}`, nested));
      else read(s.items, `${path}/items`, nested);
    }
    for (const keyword of MAPS) {
      must(keyword, isObject, "an object of schemas");
      for (const [key, sub] of Object.entries((s[keyword] as Node | undefined) ?? {})) {
        if (keyword === "patternProperties") addPattern(key, `${path}/${keyword}`);
        read(sub, `${path}/${keyword}/${key}`, nested);
      }
    }
    for (const [key, sub] of Object.entries((s.dependencies as Node | undefined) ?? {})) {
      if (!Array.isArray(sub)) read(sub, `${path}/dependencies/${key}`, nested);
      else if (!isStrings(sub)) refuse("'dependencies' must be a list of property names or a schema,", `${path}/dependencies/${key}`);
    }
  };

  read(schema, "#", false);

  // A reference that leads back to itself without going into the data would
  // never finish. Look along the keywords that apply to the same value.
  const sameValue = (s: Node): unknown[] => {
    const ref = typeof s.$ref === "string" ? [targets.get(s.$ref)] : [];
    if (ref.length && refAlone) return ref;
    const lists = [s.allOf, s.anyOf, s.oneOf].flatMap((v) => (v as unknown[] | undefined) ?? []);
    const maps = [s.dependentSchemas, s.dependencies].flatMap((v) => Object.values((v as Node | undefined) ?? {}));
    return [...ref, ...lists, ...maps, s.not, s.if, s.then, s.else];
  };
  const open = new Set<Node>();
  const finished = new Set<Node>();
  const follow = (node: unknown): void => {
    if (!isObject(node) || finished.has(node)) return;
    if (open.has(node)) refuse("a '$ref' that leads back to itself without going into the data is a keyword use this tool cannot apply,", "#");
    open.add(node);
    sameValue(node).forEach(follow);
    open.delete(node);
    finished.add(node);
  };
  seen.forEach(follow);
  const root = schema as Schema;

  return (data, report, options = {}) => {
    const check = (value: unknown, node: Schema, path: string, say: (finding: Finding) => void, lenient: boolean): void => {
      const fail = (keyword: string, message: () => string, expected: () => string, received: () => string = () => typeName(value), more?: Partial<Finding>) =>
        say({ path, keyword, message, expected, received, ...more });

      if (node === true) return;
      if (node === false) return fail("false", () => "No value is allowed here", () => "nothing");
      const s = node;

      /** The same value against another schema, its findings reported as they are. */
      const apply = (sub: Schema) => check(value, sub, path, say, lenient);
      const meets = (sub: Schema, tolerant: boolean) => {
        let failures = 0;
        check(value, sub, path, () => failures++, tolerant);
        return failures === 0;
      };
      /** A property or item. */
      const child = (item: unknown, sub: Schema, key: string | number) => check(item, sub, `${path}/${key}`, say, lenient);

      if (typeof s.$ref === "string") {
        apply(targets.get(s.$ref)!);
        if (refAlone) return;
      }

      if (Object.hasOwn(s, "const") && canonical(value) !== canonical(s.const)) {
        return fail("const", () => `Expected constant value ${json(s.const)}, got ${json(value)}`, () => json(s.const), () => json(value));
      }
      if (Array.isArray(s.enum)) {
        let allowed = values.get(s);
        if (!allowed) values.set(s, (allowed = new Set(s.enum.map(canonical))));
        if (!allowed.has(canonical(value))) {
          const options = s.enum as unknown[];
          return fail(
            "enum",
            () => `Value must be one of: ${options.map((v) => JSON.stringify(v)).join(", ")}`,
            () => shorten(options.map(plain).join("|")),
            () => shorten(plain(value)),
            { allowed: options },
          );
        }
      }
      if (s.type !== undefined) {
        const types = ([] as unknown[]).concat(s.type) as string[];
        const actual = typeName(value);
        const ok = types.includes(actual) || (actual === "integer" && types.includes("number")) || (value === null && s.nullable === true);
        if (!ok) return fail("type", () => `Expected type ${types.join("|")}, got ${actual}`, () => types.join("|"), () => actual);
      }

      if (typeof value === "string") {
        if (s.minLength !== undefined || s.maxLength !== undefined) {
          let length = 0;
          for (const _ of value) length++;
          if (length < (s.minLength as number)) fail("minLength", () => `String length ${length} is less than minimum ${s.minLength}`, () => String(s.minLength), () => String(length));
          if (length > (s.maxLength as number)) fail("maxLength", () => `String length ${length} exceeds maximum ${s.maxLength}`, () => String(s.maxLength), () => String(length));
        }
        if (typeof s.pattern === "string" && !patterns.get(s.pattern)!.test(value)) {
          fail("pattern", () => `String does not match pattern: ${s.pattern}`, () => shorten(s.pattern as string), () => shorten(value));
        }
        if (typeof s.format === "string" && Object.hasOwn(FORMATS, s.format) && !FORMATS[s.format].ok(value)) {
          fail("format", () => FORMATS[s.format as string].message, () => s.format as string, () => shorten(value));
        }
      }

      if (typeof value === "number") {
        const bound = (keyword: string, limit: unknown, broken: (n: number) => boolean, words: string) => {
          if (typeof limit === "number" && broken(limit)) fail(keyword, () => `Value ${value} ${words} ${limit}`, () => String(limit), () => String(value));
        };
        // Draft-04 wrote "exclusive" as true next to minimum or maximum.
        bound("minimum", s.exclusiveMinimum === true ? undefined : s.minimum, (n) => value < n, "is less than minimum");
        bound("maximum", s.exclusiveMaximum === true ? undefined : s.maximum, (n) => value > n, "exceeds maximum");
        bound("exclusiveMinimum", s.exclusiveMinimum === true ? s.minimum : s.exclusiveMinimum, (n) => value <= n, "must be greater than");
        bound("exclusiveMaximum", s.exclusiveMaximum === true ? s.maximum : s.exclusiveMaximum, (n) => value >= n, "must be less than");
        bound("multipleOf", s.multipleOf, (n) => !isMultiple(value, n), "is not a multiple of");
      }

      if (isObject(value)) {
        const keys = Object.keys(value);
        const need = (keyword: string, names: unknown) => {
          for (const key of (names as string[] | undefined) ?? []) {
            if (!Object.hasOwn(value, key)) fail(keyword, () => `Required property '${key}' is missing`, () => "present", () => "missing", { path: `${path}/${key}`, key });
          }
        };
        need("required", s.required);
        for (const [key, names] of Object.entries((s.dependentRequired as Node | undefined) ?? {})) {
          if (Object.hasOwn(value, key)) need("required", names);
        }
        for (const source of [s.dependencies, s.dependentSchemas]) {
          for (const [key, sub] of Object.entries((source as Node | undefined) ?? {})) {
            if (!Object.hasOwn(value, key)) continue;
            if (Array.isArray(sub)) need("required", sub);
            else apply(sub as Schema);
          }
        }
        if (keys.length < (s.minProperties as number)) fail("minProperties", () => `Object has ${keys.length} properties, fewer than minimum ${s.minProperties}`, () => String(s.minProperties), () => String(keys.length));
        if (keys.length > (s.maxProperties as number)) fail("maxProperties", () => `Object has ${keys.length} properties, more than maximum ${s.maxProperties}`, () => String(s.maxProperties), () => String(keys.length));

        const properties = (s.properties as Record<string, Schema> | undefined) ?? {};
        for (const [key, sub] of Object.entries(properties)) {
          if (Object.hasOwn(value, key)) child(value[key], sub, key);
        }
        const byPattern = Object.entries((s.patternProperties as Record<string, Schema> | undefined) ?? {});
        const extra = s.additionalProperties as Schema | undefined;
        if (byPattern.length || extra !== undefined || s.propertyNames !== undefined) {
          for (const key of keys) {
            if (s.propertyNames !== undefined) {
              let failures = 0;
              check(key, s.propertyNames as Schema, path, () => failures++, false);
              if (failures) fail("propertyNames", () => `Property name '${key}' is not allowed`, () => "an allowed property name", () => shorten(key), { path: `${path}/${key}`, key });
            }
            let covered = Object.hasOwn(properties, key);
            for (const [source, sub] of byPattern) {
              if (!patterns.get(source)!.test(key)) continue;
              covered = true;
              child(value[key], sub, key);
            }
            if (covered || extra === undefined) continue;
            if (extra !== false) child(value[key], extra, key);
            else if (!lenient) fail("additionalProperties", () => `Additional property '${key}' is not allowed`, () => "no such property", () => "present", { path: `${path}/${key}`, key });
          }
        }
      }

      if (Array.isArray(value)) {
        const count = (keyword: string, broken: boolean, message: () => string) => {
          if (broken) fail(keyword, message, () => String(s[keyword]), () => String(value.length));
        };
        count("minItems", value.length < (s.minItems as number), () => `Array length ${value.length} is less than minimum ${s.minItems}`);
        count("maxItems", value.length > (s.maxItems as number), () => `Array length ${value.length} exceeds maximum ${s.maxItems}`);
        if (s.uniqueItems === true && new Set(value.map(canonical)).size < value.length) {
          fail("uniqueItems", () => "Array items must be unique", () => "unique items", () => "repeated items");
        }
        // 2020-12 writes the leading items as "prefixItems", draft-07 as a list in "items".
        const listed = Array.isArray(s.items);
        const first = ((listed ? s.items : s.prefixItems) as Schema[] | undefined) ?? [];
        const rest = (listed ? s.additionalItems : s.items) as Schema | undefined;
        for (let i = 0; i < value.length; i++) {
          const sub = i < first.length ? first[i] : rest;
          if (sub !== undefined) child(value[i], sub, i);
        }
        if (s.contains !== undefined) {
          let found = 0;
          for (const item of value) {
            let failures = 0;
            check(item, s.contains as Schema, path, () => failures++, false);
            if (!failures) found++;
          }
          const least = (s.minContains as number | undefined) ?? 1;
          if (found < least) fail("contains", () => `Array has ${found} items that match 'contains', fewer than ${least}`, () => String(least), () => String(found));
          if (found > (s.maxContains as number)) fail("maxContains", () => `Array has ${found} items that match 'contains', more than ${s.maxContains}`, () => String(s.maxContains), () => String(found));
        }
      }

      for (const sub of (s.allOf as Schema[] | undefined) ?? []) apply(sub);
      // A tolerant check tries the branches as written first: forbidding other
      // properties is often what tells two branches apart.
      const matching = (subs: Schema[]) => {
        const exact = subs.filter((sub) => meets(sub, false)).length;
        return exact || !lenient ? exact : subs.filter((sub) => meets(sub, true)).length;
      };
      if (s.anyOf !== undefined && matching(s.anyOf as Schema[]) === 0) {
        fail("anyOf", () => "Value does not match any of the anyOf schemas", () => "a match for one of anyOf");
      }
      if (s.oneOf !== undefined) {
        const n = matching(s.oneOf as Schema[]);
        if (n !== 1) fail("oneOf", () => `Value must match exactly one of oneOf schemas (matched ${n})`, () => "exactly one match of oneOf", () => `${n} matches`);
      }
      if (s.not !== undefined && meets(s.not as Schema, false)) {
        fail("not", () => "Value must not match the 'not' schema", () => "no match of not");
      }
      if (s.if !== undefined) {
        const branch = (meets(s.if as Schema, false) ? s.then : s.else) as Schema | undefined;
        if (branch !== undefined) apply(branch);
      }
    };

    check(data, root, "#", report, options.allowAdditional === true);
  };
}

/** "integer" for a whole number, so that messages and `type` agree. */
export function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/** One text per JSON value, whatever the order of its keys. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

/** Exact on the numbers as written: 0.3 is a multiple of 0.1, which binary division denies. */
function isMultiple(value: number, divisor: number): boolean {
  if (!Number.isFinite(value)) return false;
  const [a, b] = [value, divisor].map((n) => {
    const [mantissa, exponent = "0"] = String(n).split("e");
    const [whole, fraction = ""] = mantissa.split(".");
    return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
  });
  const scale = Math.min(a.exponent, b.exponent);
  return (a.digits * 10n ** BigInt(a.exponent - scale)) % (b.digits * 10n ** BigInt(b.exponent - scale)) === 0n;
}

/** The formats that are checked; any other is an annotation. None of the expressions can backtrack far. */
const FORMATS: Record<string, { ok: (text: string) => boolean; message: string }> = {
  email: { ok: isEmail, message: "Invalid email format" },
  // Any absolute URI: a scheme, then something, with no spaces.
  uri: { ok: (text) => /^[a-z][a-z0-9+.-]*:\S+$/i.test(text), message: "Invalid URI format" },
  date: { ok: isDate, message: "Invalid date format" },
  "date-time": { ok: isDateTime, message: "Invalid date-time format" },
  uuid: { ok: (text) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text), message: "Invalid uuid format" },
  ipv4: { ok: (text) => /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(text), message: "Invalid ipv4 format" },
  // The URL reader knows every short form; the characters are limited first so that it sees only an address.
  ipv6: { ok: (text) => /^[0-9a-f:.]{2,45}$/i.test(text) && URL.canParse(`http://[${text}]/`), message: "Invalid ipv6 format" },
  hostname: { ok: isHostname, message: "Invalid hostname format" },
};

/** Something@name.ending, without spaces; split by hand so that no input is slow. */
function isEmail(text: string): boolean {
  const [local, domain, ...more] = text.split("@");
  if (!local || !domain || more.length > 0 || /\s/.test(text)) return false;
  const dot = domain.indexOf(".", 1);
  return dot !== -1 && dot < domain.length - 1;
}

/** A day of the calendar, written "2026-12-27". */
function isDate(text: string): boolean {
  const parts = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
}

function isDateTime(text: string): boolean {
  const parts = /^(\d{4})-(\d\d)-(\d\d)[Tt](\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:[Zz]|[+-](\d\d):(\d\d))$/.exec(text);
  if (!parts) return false;
  const [hour, minute, second, offsetHour = 0, offsetMinute = 0] = parts.slice(4).map((p) => (p === undefined ? undefined : Number(p))) as number[];
  return isDate(text.slice(0, 10)) && hour <= 23 && minute <= 59 && second <= 60 && offsetHour <= 23 && offsetMinute <= 59;
}

function isHostname(text: string): boolean {
  const name = text.endsWith(".") ? text.slice(0, -1) : text;
  return name.length <= 253 && name.split(".").every((label) => label.length <= 63 && /^[a-z0-9-]+$/i.test(label) && !label.startsWith("-") && !label.endsWith("-"));
}
