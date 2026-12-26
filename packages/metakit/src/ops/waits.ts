/**
 * What a reader of a known value still waits on: the related rows of a row the value holds.
 *
 * They are no part of the row's value (`Relation.withRows` keeps them under a symbol), so a value
 * can be known whole while a fold around it has yet to be told them. Partial evaluation asks here
 * before it puts a known value in what it leaves: one that waits stays the read it came from.
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { listRows } from '../loweredTable.js'
import { readable } from '../pathStore.js'

const containsRelated = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Call: ({ args }) => args.some(containsRelated),
    If: ({ cond, then, otherwise }) =>
      containsRelated(cond) || containsRelated(then) || containsRelated(otherwise),
    Match: ({ on, cases, otherwise }) =>
      containsRelated(on) ||
      cases.some(([, arm]) => containsRelated(arm)) ||
      Option.exists(otherwise, containsRelated),
    Rows: rows =>
      Node.RowsOver.$is('Related')(rows.over) ||
      containsRelated(Node.rowsSource(rows.over)) ||
      Node.rowsBody(rows).some(containsRelated),
  })

/**
 * Whether a fold that is kept waits on the related rows of what its source gives: it folds them, its
 * body does, or it hands a row on to a reader that does (`answer`).
 */
export const sourceWaits = (rows: Node.Rows, answer: boolean): boolean =>
  answer || Node.RowsOver.$is('Related')(rows.over) || Node.rowsBody(rows).some(containsRelated)

/** Whether a call that waits does so for what its arguments hold: an operator whose answer is a scalar hands no row on. */
export const argsWait = (op: Node.AnyOp, waits: boolean): boolean =>
  waits && (op.returns === 'object' || op.returns === 'operand')

/**
 * Whether `value` holds a row, which may yet be told its related rows. A refusal counts as one: a
 * list is refused for a row its reader may never read, and the read it came from refuses the same.
 */
export const holdsRow = (value: unknown): boolean => {
  const held = readable(value)
  if (typeof held !== 'object' || held === null) return false
  const rows = listRows(held)
  return rows === undefined || rows.some(holdsRow)
}
