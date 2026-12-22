/**
 * Whether a value is a term (an `Expr` or a `Path`): one this copy of the
 * package made (`made.ts`), and nothing else. Every builder that takes a term
 * or a plain value asks here, so a decoded value that spells a term, its mark
 * included, is never run as one.
 */
import { madeAs } from './made.js'
import { Refusal } from './nodeOps.js'
import type { Node } from './nodeTree.js'
import type { AnyPath, Expr } from './path.js'

export const ExprTypeId: unique symbol = Symbol.for('metakit/Expr') // global: a value that carries it and was not made here is refused by name (`claimsTerm`); it proves nothing
export const PathTypeId: unique symbol = Symbol.for('metakit/Path') // global: same reason as ExprTypeId

/** True when `value` is an `Expr` (including a `Path`) this copy of MetaKit made. */
export const isExpr = (value: unknown): value is Expr<never, unknown> => {
  const kind = madeAs(value)
  return kind === 'term' || kind === 'path'
}

/** True when `value` is a `Path` this copy of MetaKit made. */
export const isPath = (value: unknown): value is AnyPath => madeAs(value) === 'path'

/** Whether `value` carries a term's mark though this copy did not make it: decoded data, a copy of a term, or another copy's term. */
export const claimsTerm = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !isExpr(value) &&
  // reads the chain: a claim is refused wherever the mark sits, and nothing under it is read
  (ExprTypeId in value || PathTypeId in value)

/** Why a value that claims to be a term is refused. It never shows the value, which may be a sender's. */
export const NOT_MADE_HERE =
  'an expression this copy of MetaKit did not make: data that carries its mark, a copy of an expression, or one from a second installed copy of @doeixd/metakit'

/** What a reader that answers with a refusal gives for a term this copy did not make, none of which it reads. */
export const notMadeHere = (): Refusal =>
  new Refusal({ reason: 'unsupported', at: 'expr', detail: NOT_MADE_HERE })

/** Throws where `value` claims to be a term this copy did not make. */
export const refuseClaim = (value: unknown): void => {
  if (claimsTerm(value)) throw new Error(`[metakit] refused ${NOT_MADE_HERE}`)
}

/** The node of a term this copy made; throws for any other value. */
export const nodeOf = <N extends Node>(expr: { readonly node: N }): N => {
  if (!isExpr(expr)) throw new Error(`[metakit] refused ${NOT_MADE_HERE}`)
  return expr.node
}
