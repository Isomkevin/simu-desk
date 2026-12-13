// Simulator test calls (the phone emulator): everything they make (bookings, texts, owner alerts, to-dos) is
// marked as a test and kept out of the lodge's real records. Work done on a test call's behalf runs inside
// `asTest`, and the places that write records ask `inTest()`.
import { AsyncLocalStorage } from "node:async_hooks";

const scope = new AsyncLocalStorage<boolean>();

export const inTest = (): boolean => scope.getStore() === true;

/** Run `fn` as part of a test call when `test` is true (nested calls keep the outer test mark). */
export function asTest<T>(test: boolean, fn: () => T): T {
  return test && !inTest() ? scope.run(true, fn) : fn();
}

/** Providers whose calls are always tests: the phone emulator. ("Try it out" chats stay as they are: Test chats.) */
export const TEST_PROVIDERS = new Set(["web-call"]);
