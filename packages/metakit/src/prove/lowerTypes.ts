import type { Arith, ArithSort, Bool, Context, FP, SMTSet } from 'z3-solver'
import type * as Node from '../node.js'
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

/** Thrown where the lowering cannot say what evaluation would; the proof is then undecided. */
export class Unsupported extends Error {}

/** The solver's name for a read of the environment; a read of a fold's element is not lowered. */
export const readName = (path: Node.PathNode): string => {
  if (path.bound !== undefined) throw new Unsupported("a read of a fold's element")
  return Path.format(path.segments)
}

/** The solver reads no list a write makes: what it says of one is `unsupported`, by name. */
export const listWrite = (id: Node.CoreOpId): never => {
  throw new Unsupported(id)
}

export const sortKind: Readonly<Record<Sort, Kind>> = {
  int: 'num',
  real: 'num',
  bool: 'bool',
  text: 'text',
  struct: 'other',
  other: 'other',
}
