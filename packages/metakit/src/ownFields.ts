/** The own fields of a record or a list, by the names a term gives them. */
import type { Option, SchemaAST } from 'effect'
import { Refusal } from './nodeOps.js'
import { directShape, type OwnShape } from './plainOption.js'
import { filter, includes, isArray, ownNames, put, same } from './platform.js'
import { mayStandForAnother, wellFormed } from './portable.js'
import { isObject } from './stateCopyMarks.js'
import { SAME_TEXT } from './termText.js'

/**
 * The key `owner` holds the field `name` under. A whole read gives each key as well-formed text and
 * refuses two that are one text then. Only a name with the character such text is written with can
 * stand for another key, so no other asks for the keys.
 */
export const storedName = (owner: object, name: string, shape: OwnShape): string | Refusal => {
  if (!mayStandForAnother(name)) return name
  const keys = filter(
    shape.ownKeys(owner),
    key => typeof key === 'string' && wellFormed(key) === name,
  )
  const key = keys[0] ?? name
  return keys.length > 1 || typeof key !== 'string'
    ? new Refusal({ reason: 'unsupported', at: 'path', detail: SAME_TEXT })
    : key
}

/** The fields a record's author gave nothing for which a write of it at a place leaves out (`leavesOut`). */
export type LeavesOut = (place: Option.Option<SchemaAST.AST>) => ReadonlyArray<string>

/** `record` with none of the fields `names`. */
export const without = (record: object, names: ReadonlyArray<string>): object => {
  const out = {}
  const keys = ownNames(record)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (!includes(names, key)) put(out, key, directShape.descriptor(record, key)?.value)
  }
  return out
}

/** A field of a record of the logical domain; null where it has none. */
export const ownField = (record: unknown, name: string): unknown =>
  isObject(record) ? (directShape.descriptor(record, name)?.value ?? null) : null

/** The rows of `held` that stand where those of `kept` do in `own`, in whose order they are; none where one is not of it. */
export const heldOfRows = (
  own: unknown,
  kept: unknown,
  held: unknown,
): ReadonlyArray<unknown> | undefined => {
  if (!isArray(own) || !isArray(kept) || !isArray(held)) return undefined
  return projectRows(own, kept, index => held[index])
}

/** Match a stable subsequence before opening rows can merge distinct values. */
export const projectRows = <A>(
  own: ReadonlyArray<unknown>,
  kept: ReadonlyArray<unknown>,
  project: (source: number, selected: number) => A,
): ReadonlyArray<A> | undefined => {
  const rows: Array<A> = []
  let at = 0
  for (let each = 0; each < kept.length; each++) {
    while (at < own.length && !same(own[at], kept[each])) at++
    if (at === own.length) return undefined
    put(rows, each, project(at++, each))
  }
  return rows
}
