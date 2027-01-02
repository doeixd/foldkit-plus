/**
 * The definitions this build wrote, by hash (`@doeixd/metakit/loadables`).
 * `loadables()` of `@doeixd/metakit/vite` answers this module in a build and
 * the dev server with the transitions and `Compile`-lowered steps of every
 * `*.loadable.ts` module under the root, each named by its executable hash. A
 * resume envelope or a Message names a definition by hash: a hash found here
 * was written by this build and loads with no decoding; one not found is not
 * this build's, and comes through `Artifact.decodeLoadable` instead.
 *
 * Imports nothing from Effect so a cold page can consult the index before
 * loading Effect. Without the plugin nothing was written by a build, so no
 * hash is found.
 */
import type { Transition } from './transitionShape.js'

/** A `Compile`-lowered step loaded by hash from `@doeixd/metakit/loadables`. */
export type LoadedStep = (state: unknown, input?: unknown, supplied?: unknown) => unknown

/** A definition `trusted(hash)` loads: a `Transition` (loaded or live) or a `Compile`-lowered step. */
export type LoadedDefinition = Transition<unknown, unknown, unknown, unknown> | LoadedStep

/**
 * Plain tagged absence for `trusted(hash)`, keeping Effect off a cold page:
 * `{ _tag: 'Some', value }` holds a dynamic loader for the definition this
 * build wrote; `{ _tag: 'None' }` means this build did not write that hash.
 */
export type Trusted<A = LoadedDefinition> =
  | { readonly _tag: 'Some'; readonly value: () => Promise<A> }
  | { readonly _tag: 'None' }

const none: Trusted = { _tag: 'None' }

/**
 * The definition this build wrote under `hash`, as a tagged loader: in a page,
 * the loaded `Transition` (`Interpreter.load` with only the operators it calls)
 * or the printed `Compile` step; on the server, the export as its module
 * defines it. `{ _tag: 'None' }` for a hash this build did not write.
 */
export const trusted = (_hash: string): Trusted => none
