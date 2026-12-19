/**
 * Row markers for the type composition tables (`type-composition-*.test-d.ts`).
 * A table file is typechecked, never run, so these do nothing at runtime; they
 * give the type census (`type-composition-census.test.ts`) a typed reference
 * to read: `row(Sql.toUpdate, …)` names a published consumer, `made(Transition.make, …)`
 * a constructor, and the census resolves each to its export, so a row whose
 * subject was renamed or deleted fails by name (plan rule 22).
 */

/** A consumer's rows: it called inline with a literal input, and its negative neighbours. */
export const row = <F extends (...args: never) => unknown>(
  _consumer: F,
  _body: () => void,
): void => {}

/** A constructor's rows: what its output is, read through the accessors. */
export const made = <F extends (...args: never) => unknown>(
  _constructor: F,
  _body: () => void,
): void => {}
