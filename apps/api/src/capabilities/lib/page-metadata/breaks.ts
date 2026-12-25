/**
 * Lets other requests go on while a large page is read. The readers are
 * generators that yield where they can stop; withBreaks() goes back to the
 * event loop there once a stretch has lasted long enough.
 */
export type Reading<T> = Generator<void, T, void>;

const STRETCH_MS = 25;

export async function withBreaks<T>(reading: Reading<T>): Promise<T> {
  await nextTurn();
  let started = performance.now();
  for (;;) {
    const step = reading.next();
    if (step.done) return step.value;
    if (performance.now() - started < STRETCH_MS) continue;
    await nextTurn();
    started = performance.now();
  }
}

/** Runs a reading in one go. */
export function withoutBreaks<T>(reading: Reading<T>): T {
  for (;;) {
    const step = reading.next();
    if (step.done) return step.value;
  }
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
