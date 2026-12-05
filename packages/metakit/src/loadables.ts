/**
 * The definitions this build wrote, by hash (`@doeixd/metakit/loadables`).
 * `loadables()` of `@doeixd/metakit/vite` answers this module in a build and
 * the dev server with the transitions of every `*.loadable.ts` module under
 * the root, each named by its bundle's fingerprint (its executable hash). A
 * resume envelope or a Message names a definition by hash: a hash found here
 * was written by this build and loads with no decoding; one not found is not
 * this build's, and comes through `Artifact.decodeLoadable` instead.
 *
 * Without the plugin nothing was written by a build, so no hash is found.
 */
import { Option } from 'effect'
import type { Transition } from './transitionShape.js'

/**
 * The definition this build wrote under `hash`, as a function that loads its
 * module: in a page, the loaded `Transition` (`Interpreter.load` of what the
 * build encoded, with only the operators it calls); on the server, the
 * transition as its module defines it. None for a hash this build did not
 * write.
 */
export const trusted = (
  _hash: string,
): Option.Option<() => Promise<Transition<unknown, unknown, unknown, unknown>>> => Option.none()
