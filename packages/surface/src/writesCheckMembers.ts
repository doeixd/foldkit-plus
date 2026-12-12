/**
 * The members of `WritesCheck`. `verify` is `update` checked after every
 * Message that changes the Model: a path that changed outside the writes its
 * transition declares is an `UndeclaredWrite`, and a closed Surface in
 * `surfaces` changed by a Message outside its `messages` is an `OutsideWrite`.
 * A Message with no transition is checked against the closed Surfaces alone.
 * Each finding goes to `report`. It walks the Model on every Message, so reach
 * it only in development, which also leaves it out of a production build:
 *
 * ```ts
 * const update = writes.track(
 *   import.meta.env.DEV ? WritesCheck.verify(writes, appUpdate, { surfaces: [Header] }) : appUpdate,
 * )
 * ```
 *
 * `fail` throws on a finding, so a test that runs the Message fails: what
 * `verify` does by default. `warn` logs a finding as a warning, through
 * `Diagnostics.report` and its default reporter.
 */
export { fail, verify, warn } from './writesCheck.js'
