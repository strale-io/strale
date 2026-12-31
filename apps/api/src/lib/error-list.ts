/** More findings than anyone reads; the full number is always given next to the list. */
export const MAX_LISTED = 200;
const MAX_TEXT = 1_000;

/** Text the caller sent, cut when it is too long to repeat in every finding. */
export function shorten(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

/** Collects what a schema check finds: every finding is counted, the first ones are listed. */
export class ErrorList {
  count = 0;
  readonly listed: Array<{ path: string; message: string }> = [];

  constructor(private readonly max = MAX_LISTED) {}

  /** `message` is only built for a finding that is listed. */
  add(path: string, message: () => string): void {
    this.count++;
    if (this.listed.length < this.max) this.listed.push({ path: shorten(path), message: shorten(message()) });
  }

  /** The fields for the answer; says so when the list is not complete. */
  toOutput(): { errors: ErrorList["listed"]; errors_note?: string } {
    return this.count > this.listed.length
      ? { errors: this.listed, errors_note: `Lists the first ${this.listed.length} of ${this.count} errors.` }
      : { errors: this.listed };
  }
}
