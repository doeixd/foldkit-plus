/** Which of Effect's class instances a declaration's values are, without the classes: `heldForms.ts` reads how each is held. */
import type { SchemaAST } from 'effect'
import { dataOf, hasOwn } from './platform.js'

type HeldKind = 'Timestamp' | 'Duration' | 'BigDecimal' | 'Set'

const kinds = {
  'effect/schema/DateTimeUtc': 'Timestamp',
  'effect/schema/Date': 'Timestamp',
  'effect/schema/Duration': 'Duration',
  'effect/schema/BigDecimal': 'BigDecimal',
  'effect/schema/ReadonlySet': 'Set',
  'effect/schema/HashSet': 'Set',
} as const satisfies Readonly<Record<string, HeldKind>>

/** The id Effect writes on a declaration of its own, or `undefined`. */
export const representationId = (ast: SchemaAST.Declaration): string | undefined => {
  const held = ast.annotations?.representation
  const id = typeof held === 'object' && held !== null ? dataOf(held, 'id') : undefined
  return typeof id === 'string' ? id : undefined
}

const isKnown = (id: string): id is keyof typeof kinds => hasOwn(kinds, id)

/** The kind of the values of `ast`, or `undefined` for one no reader has a form for. */
export const heldKindOf = (ast: SchemaAST.Declaration): HeldKind | undefined => {
  const id = representationId(ast)
  return id !== undefined && isKnown(id) ? kinds[id] : undefined
}
