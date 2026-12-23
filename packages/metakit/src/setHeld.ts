/**
 * Runtime reading, canonical ordering, rebuilding, equality, and set write
 * helpers for sets declared with `Sets.of(Element)`. Carried on the
 * declaration's `metakit/set` annotation so pages that declare no set keep
 * none of this module. What a write stores is the writer's plan's
 * (`writePlanOf` in `writeHoldsOf.ts`), which reads this declaration.
 */
import type { SchemaAST } from 'effect'
import type { SetListInfo } from './pathSchema.js'
import { readable } from './pathStore.js'
import { sameStored } from './storedSame.js'

const fromArray = (items: ReadonlyArray<unknown>): ReadonlySet<unknown> => new Set(items)

/**
 * A declared set's hold (shared by `Sets.of`'s annotation for `writeHoldsOf`
 * and by `writeHoldsCodec`'s wire hydration): a list is stored as a `Set`, and
 * the held set is kept only when it is the set the write stores (`sameStored`),
 * so a write that changes nothing returns what it was given.
 */
export const makeSetHold =
  (): ((value: unknown, previous?: unknown) => unknown) =>
  (value: unknown, previous?: unknown): unknown => {
    const prev = readable(previous)
    const next = Array.isArray(value) ? new Set(value) : value
    return next instanceof Set && prev instanceof Set && sameStored(prev, next) ? prev : next
  }

/** The descriptor attached to a `Sets.of(Element)` declaration's `metakit/set` annotation. */
export const setDeclaration = (element: SchemaAST.AST, list: SchemaAST.Arrays): SetListInfo => ({
  element,
  list,
  fromArray,
  hold: makeSetHold(),
})
