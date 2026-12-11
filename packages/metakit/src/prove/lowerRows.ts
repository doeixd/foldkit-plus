import { Option } from 'effect'
import * as Node from '../node.js'
import { lowerListFold } from './lowerLists.js'
import type { LowerCtx } from './lowerTerms.js'
import { Unsupported, type Term } from './lowerTypes.js'

/**
 * A count, `any` or `every` over the rows a relation reaches, read as integers the model chooses,
 * any number of rows whatever the relation's declared cardinality; a fold over a list, unrolled
 * over its elements (`lowerListFold`). Any other fold is undecided.
 */
export const lowerRows = (
  ctx: LowerCtx,
  lower: (node: Node.Node) => Term,
  rows: Extract<Node.Node, { readonly _tag: 'Rows' }>,
): Term => {
  const { z3, solver, strict, lengths, opaque } = ctx
  const over = rows.over
  if (
    Node.RowsOver.$is('Related')(over) &&
    (rows.fold.id === 'count' || rows.fold.id === 'any' || rows.fold.id === 'every')
  ) {
    const ofTerm = lower(over.of)
    const baseKey = `relCount:${Node.key(over.of)}:${over.relation}`
    let total = lengths.get(baseKey)
    if (total === undefined) {
      total = z3.Int.const(baseKey)
      lengths.set(baseKey, total)
      opaque.set(baseKey, total)
      // Only `total >= 0`: no Schema holds the related slot, so a declared
      // cardinality bounds nothing evaluation sees (#755).
      solver.add(total.ge(0))
    }
    const matching = Option.match(rows.where, {
      onNone: () => total,
      onSome: whereNode => {
        const matchKey = `relMatch:${Node.key(over.of)}:${over.relation}:${Node.keyWithin(whereNode, [rows.binder])}`
        let m = lengths.get(matchKey)
        if (m === undefined) {
          m = z3.Int.const(matchKey)
          lengths.set(matchKey, m)
          opaque.set(matchKey, m)
          solver.add(m.ge(0))
          solver.add(m.le(total))
        }
        return m
      },
    })
    if (rows.fold.id === 'count') return strict('num', [ofTerm], matching)
    if (rows.fold.id === 'any') return strict('bool', [ofTerm], matching.ge(1))
    return strict('bool', [ofTerm], matching.eq(total))
  }
  if (Node.RowsOver.$is('List')(over)) return lowerListFold(ctx, lower, rows, over.list)
  throw new Unsupported(`the fold rows.${rows.fold.id}`)
}
