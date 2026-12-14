import { Option } from 'effect'
import { absenceOf } from '../build.js'
import * as Node from '../node.js'
import { cannotRefuse } from '../ops/kind.js'
import { relatedSlotKey } from './facts.js'
import { lowerListFold } from './lowerLists.js'
import type { LowerCtx } from './lowerTerms.js'
import { unsupported, type Term } from './lowerTypes.js'

const guaranteedNonNullValue = (value: Option.Option<Node.Node>): boolean =>
  Option.exists(value, node =>
    Node.$is('Lit')(node)
      ? node.value !== null && node.value !== undefined
      : Node.$is('Path')(node) && Option.exists(node.ast, ast => !absenceOf(ast).mayBeAbsent),
  )

const bodyCannotRefuse = (rows: Node.Rows): boolean =>
  Option.match(rows.where, { onNone: () => true, onSome: cannotRefuse }) &&
  Option.match(rows.value, { onNone: () => true, onSome: cannotRefuse })

/**
 * A count, `any` or `every` over the rows a relation reaches, read as integers the model chooses,
 * any number of rows whatever the relation's declared cardinality; a fold over a list, unrolled
 * over its elements (`lowerListFold`). Any other fold is undecided.
 *
 * No Schema declares the related slot, so a value of the Schema may hold none (decoding drops
 * it), and then evaluation reads the fold as null; or it may hold one evaluation refuses (some of
 * the rows, `whole: false`, or no `{ rows, whole }` at all). Slot refusal (`relRefused`) is
 * kept separate from body refusal (`relBodyRefused`), so `Prove.whole` clears only the slot's
 * absence and partiality and never clears a refusable `where` or `value` body.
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
    (rows.fold.id === 'count' ||
      rows.fold.id === 'countDistinct' ||
      rows.fold.id === 'any' ||
      rows.fold.id === 'every')
  ) {
    const ofTerm = lower(over.of)
    const slotKey = relatedSlotKey(over.of, over.relation, over.ref, over.id)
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
    const whereKey = Option.match(rows.where, {
      onNone: () => '',
      onSome: whereNode => Node.keyWithin(whereNode, [rows.binder]),
    })
    const valueKey = Option.match(rows.value, {
      onNone: () => '',
      onSome: valueNode => Node.keyWithin(valueNode, [rows.binder]),
    })
    const bodyRefused = bodyCannotRefuse(rows)
      ? z3.Bool.val(false)
      : flagVar(`relBodyRefused:${slotKey}:${whereKey}:${valueKey}`)
    const foldRefused = z3.Or(slotRefused, bodyRefused)
    const matching = Option.match(rows.where, {
      onNone: () => total,
      onSome: () => {
        const matchKey = `relMatch:${slotKey}:${whereKey}`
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
    if (rows.fold.id === 'count') return strict('num', operands, matching, foldRefused)
    if (rows.fold.id === 'countDistinct') {
      const distinctKey = `relDistinct:${slotKey}:${whereKey}:${valueKey}`
      let distinct = lengths.get(distinctKey)
      if (distinct === undefined) {
        distinct = z3.Int.const(distinctKey)
        lengths.set(distinctKey, distinct)
        opaque.set(distinctKey, distinct)
        solver.add(distinct.ge(0))
        solver.add(distinct.le(matching))
        if (guaranteedNonNullValue(rows.value)) {
          solver.add(z3.Implies(matching.ge(1), distinct.ge(1)))
        }
      }
      return strict('num', operands, distinct, foldRefused)
    }
    if (rows.fold.id === 'any') return strict('bool', operands, matching.ge(1), foldRefused)
    return strict('bool', operands, matching.eq(total), foldRefused)
  }
  if (Node.RowsOver.$is('List')(over)) return lowerListFold(ctx, lower, rows, over.list)
  throw unsupported(`the fold rows.${rows.fold.id}`)
}
