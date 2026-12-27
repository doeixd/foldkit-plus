/** A terminal belongs to the read being placed. Storage on the way does not select it. */
import { Option, type SchemaAST } from 'effect'
import type { HeldRead } from './nodeTree.js'
import { sameItems } from './listItems.js'
import { filled, freeze, sliced } from './platform.js'

export interface ReadPlan {
  readonly positions: ReadonlyArray<HeldRead>
  readonly terminal: 'logical' | 'declared'
}

export const HELD_READS = [
  'option',
  'value',
  'exact',
  'storage',
] as const satisfies ReadonlyArray<HeldRead>

/** Only a newly made endpoint may select conversion from its declaration. */
export const endingAt = (
  positions: ReadonlyArray<HeldRead>,
  ast: Option.Option<SchemaAST.AST>,
): ReadPlan =>
  freeze({ positions: freeze(positions), terminal: Option.isSome(ast) ? 'declared' : 'logical' })

export const sameRead = (a: ReadPlan, b: ReadPlan): boolean =>
  a.terminal === b.terminal && sameItems(a.positions, b.positions)

export const withoutSlice = (read: ReadPlan): ReadPlan =>
  freeze({ positions: freeze(sliced(read.positions, 1)), terminal: read.terminal })

/** What a path that names no positions reads: each by its storage, and its end as `ast` declares it. */
export const storageRead = (length: number, ast: Option.Option<SchemaAST.AST>): ReadPlan =>
  endingAt(
    filled(length + 1, (): 'storage' => 'storage'),
    ast,
  )

export const freeRead = (length: number): ReadPlan => storageRead(length, Option.none())
