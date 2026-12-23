/**
 * The properties of one `Rows` fold: its row of `foldProperties`, or for a
 * `reduce` the row its operation's claims give under a rewrite policy. A
 * reader of the table and of the claims, apart from the table itself (rule
 * 26: the table imports no reader).
 */
import type { ReaderOptions } from './exprRead.js'
import type * as Node from './node.js'
import { reduceProperties } from './ops/reduceProperties.js'
import { readerOptions } from './optionReads.js'
import { foldProperties, type FoldProperties } from './properties.js'

/**
 * The properties of a `Rows` fold, deriving a `reduce` fold's row from its
 * operation under `options` (`reduceProperties`).
 */
export const foldPropertiesOf = (
  rows: Pick<Node.Rows, 'fold' | 'op'>,
  options?: ReaderOptions,
): FoldProperties => {
  const asked = readerOptions(options)
  return rows.fold.id === 'reduce' && rows.op !== undefined
    ? reduceProperties(rows.op, asked)
    : foldProperties[rows.fold.id]
}
