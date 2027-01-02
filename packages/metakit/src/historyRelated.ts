/**
 * A journal must refuse related rows before recording a step. A guard may
 * read them, but replay has only the stored fields.
 */
import { Option, type SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { partsOf } from './heldParts.js'
import { shownPath } from './historySecretsWritten.js'
import { isRelationSlot } from './foldMade.js'

interface RelatedRows {
  readonly at: ReadonlyArray<string>
  readonly relation: string
}

/** The refusal of the first row in `value` that `Relation.withRows` gave rows: its place and its relation, nothing of the rows. */
export const relatedRowsIn = (value: unknown, ast: SchemaAST.AST): Option.Option<RelatedRows> => {
  const searched = new Set<object>()
  const find = (part: unknown, at: ReadonlyArray<PropertyKey>): Option.Option<RelatedRows> => {
    if (typeof part !== 'object' || part === null || searched.has(part) || isEffectRedacted(part))
      return Option.none()
    searched.add(part)
    const slot = Object.getOwnPropertySymbols(part).find(isRelationSlot)
    if (slot !== undefined) {
      return Option.some({ at: shownPath(ast, at), relation: slot.description ?? String(slot) })
    }
    for (const [key, held] of partsOf(part)) {
      const found = find(held, [...at, Array.isArray(part) ? Number(key) : key])
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  return find(value, [])
}
