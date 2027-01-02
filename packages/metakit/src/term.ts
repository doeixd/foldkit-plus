/**
 * Whether a value is a term (an `Expr` or a `Path`): one this copy of the
 * package made (`made.ts`), and nothing else. Every builder that takes a term
 * or a plain value asks here, so a decoded value that spells a term, its mark
 * included, is never run as one.
 */
import type { Option, SchemaAST } from 'effect'
import { madeAs } from './made.js'
import { notMadeHere, type Refusal, unmadePart } from './nodeOps.js'
import type { PathNode } from './nodeTree.js'
import type { AnyPath, Expr } from './path.js'

export const NodeKey: unique symbol = Symbol('metakit/Expr.node')
export const AstKey: unique symbol = Symbol('metakit/Path.ast')
export const SegmentsKey: unique symbol = Symbol('metakit/Path.segments')

export const ExprTypeId: unique symbol = Symbol.for('metakit/Expr') // global: a value that carries it and was not made here is refused by name (`claimsTerm`); it proves nothing
export const PathTypeId: unique symbol = Symbol.for('metakit/Path') // global: same reason as ExprTypeId

/** True when `value` is an `Expr` (including a `Path`) this copy of MetaKit made. */
export const isExpr = (value: unknown): value is Expr<never, unknown> => {
  const kind = madeAs(value)
  return kind === 'term' || kind === 'path'
}

/** True when `value` is a `Path` this copy of MetaKit made. */
export const isPath = (value: unknown): value is AnyPath => madeAs(value) === 'path'

export function assertPath(path: object): asserts path is AnyPath {
  if (!isPath(path)) throw new Error(`[metakit] refused ${notMadeHere('a path')}`)
}

/** The Schema declared at the path, which can differ from what its node reads. */
export const astOf = (path: AnyPath): Option.Option<SchemaAST.AST> => {
  assertPath(path)
  return path[AstKey]
}

/** The node of a path this copy made; throws for any other value, a term that is no path included. */
export const pathNode = (path: AnyPath): PathNode => {
  assertPath(path)
  return path[NodeKey]
}

/** Whether `value` carries a term's mark though this copy did not make it: decoded data, a copy of a term, or another copy's term. */
export const claimsTerm = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !isExpr(value) &&
  // reads the chain: a claim is refused wherever the mark sits, and nothing under it is read
  (ExprTypeId in value || PathTypeId in value)

/** Why a value that claims to be a term is refused. */
export const NOT_MADE_HERE = /* @__PURE__ */ notMadeHere('an expression')

/** What a reader that answers with a refusal gives for a term this copy did not make, none of which it reads. */
export const notMadeTerm = (): Refusal => unmadePart('expr', 'an expression')

const refusedTerm = () => new Error(`[metakit] refused ${NOT_MADE_HERE}`)

/** Throws where `value` claims to be a term this copy did not make. */
export const refuseClaim = (value: unknown): void => {
  if (claimsTerm(value)) throw refusedTerm()
}

/** The node of a term this copy made; throws for any other value. */
export const nodeOf = <T extends Expr<never, unknown>>(expr: T): T[typeof NodeKey] => {
  if (!isExpr(expr)) throw refusedTerm()
  return expr[NodeKey]
}
