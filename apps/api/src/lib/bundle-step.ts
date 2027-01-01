/**
 * Marks work done as a step of a bundle. A bundle has its own, higher price, so a
 * tool whose limit comes from its own price may take more there. Set only by
 * solution-executor.ts, never from anything the caller sends.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const scope = new AsyncLocalStorage<true>();

export const runAsBundleStep = <T>(run: () => Promise<T>): Promise<T> => scope.run(true, run);
export const inBundleStep = (): boolean => scope.getStore() === true;
