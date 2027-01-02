/**
 * What a known value leaves out of the row it was read from, which a reader may still ask for: the
 * row's related rows (`Relation.withRows` keeps them under a symbol), and what its Schema does not
 * give, as a key it does not declare. Partial evaluation asks here before it puts a known value in
 * what it leaves: one that waits stays the read it came from.
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { listRows } from '../loweredTable.js'
import { asksHeld } from './foreignArgument.js'

/** Whether `asks` holds of `node` or of a node anywhere inside it. */
export const someNode = (node: Node.Node, asks: (at: Node.Node) => boolean): boolean => {
  const within = (at: Node.Node): boolean =>
    asks(at) ||
    Node.$match(at, {
      Lit: () => false,
      Path: () => false,
      Opaque: () => false,
      Call: ({ args }) => args.some(within),
      If: ({ cond, then, otherwise }) => within(cond) || within(then) || within(otherwise),
      Match: ({ on, cases, otherwise }) =>
        within(on) || cases.some(([, arm]) => within(arm)) || Option.exists(otherwise, within),
      Rows: rows => within(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(within),
    })
  return within(node)
}

/** Whether `node` folds related rows, hands an operation what a place holds, or reads a place as `asks` says. */
const contains = (node: Node.Node, asks: (path: Node.PathNode) => boolean): boolean =>
  someNode(
    node,
    at =>
      (Node.$is('Path')(at) && asks(at)) ||
      (Node.$is('Rows')(at) && Node.RowsOver.$is('Related')(at.over)) ||
      (Node.$is('Call')(at) && at.args.some((_, index) => asksHeld(at.op, index))),
  )

/**
 * Whether a read in the body of `rows` may ask a row for more than its source gives: one with no
 * Schema gives the row as it is stored, where the source gave it by its Schema or already converted.
 * A read of an inner fold's row is asked too, since that row may be a part of this one.
 */
const asksStored =
  (rows: Node.Rows) =>
  ({ bound, ast, forms }: Node.PathNode): boolean => {
    if (bound === undefined || Option.isSome(ast)) return false
    const source = Node.rowsSource(rows.over)
    const isConverted =
      Node.$is('Path')(source) && Option.isNone(source.ast) && source.forms.terminal === 'logical'
    return !(isConverted && forms.terminal === 'logical')
  }

/**
 * Whether a fold that is kept waits on what its source leaves out of a row: it folds the related
 * rows, its body does or reads the row as it is stored, or it hands a row on to a reader that does
 * (`answer`).
 */
export const sourceWaits = (rows: Node.Rows, answer: boolean): boolean =>
  answer ||
  Node.RowsOver.$is('Related')(rows.over) ||
  Node.rowsBody(rows).some(part => contains(part, asksStored(rows)))

/** Whether a call that waits does so for what its arguments hold: an operator whose answer is a scalar hands no row on. */
export const argsWait = (op: Node.AnyOp, waits: boolean): boolean =>
  waits && (op.returns === 'object' || op.returns === 'operand')

/**
 * Whether `value` holds a row, which may yet be told its related rows. A refusal counts as one: a
 * list is refused for a row its reader may never read, and the read it came from refuses the same.
 */
export const holdsRow = (value: unknown): boolean => {
  // An Option still inside a list is itself a row. Opening it here would erase that read.
  if (typeof value !== 'object' || value === null) return false
  const rows = listRows(value)
  return rows === undefined || rows.some(holdsRow)
}
