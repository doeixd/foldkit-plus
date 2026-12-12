import type { Arith, ArithSort, Bool, Context, FP, SMTSet } from 'z3-solver'
import type * as Node from '../node.js'
import { refusal, type LowerUnsupportedError, type PassMeta } from '../passes/error.js'
import * as Path from '../path.js'
import type { Sort } from './shape.js'

export type Z3 = Context<'metakit'>
export type ZBool = Bool<'metakit'>
export type ZArith = Arith<'metakit'>
export type ZFP = FP<'metakit'>
export type ZSet = SMTSet<'metakit', ArithSort<'metakit'>>
export type ZExpr = ZBool | ZArith | ZFP | ZSet

/** What a term is, where the Schema or the operator says: a mismatch is undecided, not a proof. */
export type Kind = 'bool' | 'num' | 'text' | 'set' | 'null' | 'other'

/**
 * A term as evaluation gives it: a value, null, or a refusal (a number past
 * the safe range, text holding a NUL). At most one of `isNull` and `refused`
 * is true, and `value` means something only where neither is.
 */
export interface Term {
  readonly value: ZExpr
  readonly isNull: ZBool
  readonly refused: ZBool
  readonly kind: Kind
}

/** One primitive's reading, from its operands' terms and nodes. */
export type Lowerer = (args: ReadonlyArray<Term>, nodes: ReadonlyArray<Node.Node>) => Term

/** A group of primitives' readings; the keys decide which rows it holds, so the groups together must cover `CoreOpId`. */
export const rows = <const K extends Node.CoreOpId>(table: Readonly<Record<K, Lowerer>>) => table

/** The name the solver target's refusals carry (`LowerUnsupportedError.target`). */
export const z3TargetId = 'z3'

/** The lowering of a goal to the solver's terms, which every refusal of a term names. */
export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 1 }

/**
 * The refusal thrown where the lowering cannot say what evaluation would, naming `node` where
 * one term is refused; the proof is then undecided.
 */
export const unsupported = (detail: string, node?: Node.Node): LowerUnsupportedError =>
  refusal(z3TargetId, z3LowerPass, detail, { node })

/** What the refusal says, as an undecided proof's reason gives it. */
export const detailOf = (error: LowerUnsupportedError): string =>
  error.parts.map(part => part.detail).join('; ')

/** The solver's name for a read of the environment; a read of a fold's element is not lowered. */
export const readName = (path: Node.PathNode): string => {
  if (path.bound !== undefined) throw unsupported("a read of a fold's element", path)
  return Path.format(path.segments)
}

/** The solver reads no list a write makes: what it says of one is `unsupported`, by name. */
export const listWrite = (id: Node.CoreOpId): never => {
  throw unsupported(id)
}

export const sortKind: Readonly<Record<Sort, Kind>> = {
  int: 'num',
  real: 'num',
  bool: 'bool',
  text: 'text',
  struct: 'other',
  other: 'other',
}
