/**
 * Runtime reading, canonical ordering, rebuilding, equality, and set write
 * helpers for sets declared with `Sets.of(Element)`. Carried on the
 * declaration's `metakit/set` annotation so pages that declare no set keep
 * none of this module. What a write stores is the writer's plan's
 * (`writePlanOf` in `writeHoldsOf.ts`), which reads this declaration.
 */
import { Equal, Option, type SchemaAST } from 'effect'
import { textIdentity } from './nodeText.js'
import type { SetListInfo } from './pathSchema.js'
import { readable, readAt, storeAt } from './pathStore.js'

const readSet = (value: unknown): unknown => (value instanceof Set ? textIdentity(value) : value)

const fromArray = (items: ReadonlyArray<unknown>): ReadonlySet<unknown> => new Set(items)

/** Whether two values are identical, or two `Set`s with the same canonical members. */
const sameSet = (held: unknown, next: unknown): boolean => {
  if (Object.is(held, next)) return true
  if (held instanceof Set && next instanceof Set) {
    return Equal.equals(textIdentity(held), textIdentity(next))
  }
  return false
}

const writeSet = (
  segments: ReadonlyArray<string>,
  env: unknown,
  value: unknown,
  option: boolean,
): unknown => {
  const empty = segments.length === 0
  const held = empty ? Option.some(env) : readAt(segments, env)
  const built = Array.isArray(value) ? new Set(value) : value
  const stored = option ? (value === null ? Option.none() : Option.some(built)) : built
  if (Option.exists(held, current => sameSet(option ? readable(current) : current, built))) {
    return env
  }
  return empty ? stored : storeAt(segments, env, stored)
}

/** The descriptor attached to a `Sets.of(Element)` declaration's `metakit/set` annotation. */
export const setDeclaration = (element: SchemaAST.AST, list: SchemaAST.Arrays): SetListInfo => ({
  element,
  list,
  read: readSet,
  fromArray,
  write: writeSet,
})
