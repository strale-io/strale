/** What a tool is: limits, options and one function that checks one address. Everything else is shared. */

/** The one event a run is paid by: an address that was checked and has a result. PUBLISHING.md says where it is set up. */
export const PAID_EVENT = "address-checked";
/** Apify's own event for every row written. It would charge failed addresses too, so it must be switched off. */
export const ROW_EVENT = "apify-default-dataset-item";

export type Row = Record<string, unknown>;

export interface Tool<Options = unknown> {
  /** Folder name in tools/, and the Actor's name. */
  name: string;
  /** Most addresses in one run; the input form says the same. */
  maxAddresses: number;
  /** Addresses checked at the same time. */
  concurrency: number;
  /** After this an address is given up on. The checks have shorter limits of their own. */
  addressTimeoutMs: number;
  /** Reads the rest of the input form. Throws an InputError for a value it cannot use. */
  options(input: Row): Options;
  /** Checks one address. What it returns is the row; what it throws becomes a failed row that is not charged. */
  check(url: string, options: Options): Promise<Row>;
  /** Frees what the tool keeps between addresses. */
  close?(): Promise<void>;
}

/** The input itself cannot be used, so the run ends before any address is opened. */
export class InputError extends Error {}

export function defineTool<Options>(tool: Tool<Options>): Tool<Options> {
  return tool;
}

/** A tick box: absent means its default. */
export function flag(input: Row, name: string, fallback: boolean): boolean {
  const value = input[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new InputError(`"${name}" must be true or false.`);
  return value;
}

export function oneOf<T extends string>(input: Row, name: string, allowed: readonly T[], fallback: T): T {
  const value = input[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (!allowed.includes(value as T)) throw new InputError(`"${name}" must be one of: ${allowed.join(", ")}.`);
  return value as T;
}
