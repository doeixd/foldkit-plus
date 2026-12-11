import { Option } from 'effect'
import * as Node from '../node.js'
import { lowerListFold } from './lowerLists.js'
import type { LowerCtx } from './lowerTerms.js'
import { Unsupported, type Term } from './lowerTypes.js'

/**
 * A count, `any` or `every` over the rows a relation reaches, read as integers the model chooses,
 * any number of rows whatever the relation's declared cardinality; a fold over a list, unrolled
 * over its elements (`lowerListFold`). Any other fold is undecided.
 *
 * No Schema declares the related slot, so a value of the Schema may hold none (decoding drops
 * it), and then evaluation reads the fold as null; or it may hold one evaluation refuses (some of
 * the rows, `whole: false`, or no `{ rows, whole }` at all). Each is a free choice of the model,
 * shared by every fold over the same row and relation.
 */
export const lowerRows = (
  ctx: LowerCtx,
  lower: (node: Node.Node) => Term,
  rows: Extract<Node.Node, { readonly _tag: 'Rows' }>,
): Term => {
  const { z3, solver, strict, lengths, opaque, flagVar } = ctx
  const over = rows.over
  if (
    Node.RowsOver.$is('Related')(over) &&
    (rows.fold.id === 'count' || rows.fold.id === 'any' || rows.fold.id === 'every')
  ) {
    const ofTerm = lower(over.of)
    const slotKey = `${Node.key(over.of)}:${over.relation}`
    const baseKey = `relCount:${slotKey}`
    let total = lengths.get(baseKey)
    if (total === undefined) {
      total = z3.Int.const(baseKey)
      lengths.set(baseKey, total)
      opaque.set(baseKey, total)
      // Only `total >= 0`: no Schema holds the related slot, so a declared
      // cardinality bounds nothing evaluation sees.
      solver.add(total.ge(0))
    }
    // The slot as an operand: null where the row holds none, refused where evaluation refuses it.
    const slot: Term = {
      value: total,
      isNull: flagVar(`relAbsent:${slotKey}`),
      refused: z3.Bool.val(false),
      kind: 'num',
    }
    const slotRefused = flagVar(`relRefused:${slotKey}`)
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
    const operands = [ofTerm, slot]
    if (rows.fold.id === 'count') return strict('num', operands, matching, slotRefused)
    if (rows.fold.id === 'any') return strict('bool', operands, matching.ge(1), slotRefused)
    return strict('bool', operands, matching.eq(total), slotRefused)
  }
  if (Node.RowsOver.$is('List')(over)) return lowerListFold(ctx, lower, rows, over.list)
  throw new Unsupported(`the fold rows.${rows.fold.id}`)
}
