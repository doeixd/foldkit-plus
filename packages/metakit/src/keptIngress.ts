/**
 * The one snapshot of a row where it enters a view: the walk that reads it makes the copy, each
 * property once, and every stage hands that object on. The walk takes a row a copy of this package
 * already made for good as it is (`stateCopyMarks`), so a state's row or a view's is copied once.
 */
import { Match, Option, type SchemaAST } from 'effect'
import { copying, isStop } from './copyWalk.js'
import type { RowDelta } from './keptDelta.js'
import { inputAst, termInput, type KeptSource } from './keptMakePipeline.js'
import type { CollectionOpTop } from './keptMake.js'
import type { FoldSpecTop } from './keptMakeFolds.js'
import * as Node from './node.js'
import { NO_ROWS } from './keptSourceKeys.js'
import { rowAstOfList } from './listElement.js'
import { plainCopy } from './plainCopy.js'
import { facts } from './platform.js'
import { copyUnder } from './stateCopyForms.js'

/** The row the view holds for `row`: its copy, or the refusal of a property no reader may run. */
export type Enter = <Row>(row: Row) => Row

const copyAs =
  (ast: SchemaAST.AST): Enter =>
  <Row>(row: Row): Row => {
    if (typeof row !== 'object' || row === null) return row
    // A row of plain data, as most are, needs none of what the walk keeps.
    const plain = plainCopy(ast, row)
    // cast: a copy stands where the value it was made of did
    if (plain !== undefined) return plain as Row
    const copy = copyUnder(ast, row, undefined, copying())
    // cast: a refused row stands where the row did, and each term over it answers that refusal (`evalRowTerm`).
    return (
      isStop(copy)
        ? new Node.Refusal({
            reason: 'unsupported',
            at: 'row',
            detail: copy.kind ?? 'an accessor or a property no decoded value holds',
          })
        : copy
    ) as Row
  }

// state: a copier is an immutable function of the row's declaration
const copiers = /* @__PURE__ */ facts<SchemaAST.AST, Enter>()

/** The copy of a row declared by `ast`. */
export const enteringRow = (ast: SchemaAST.AST): Enter => {
  let enter = copiers.get(ast)
  if (enter === undefined) copiers.set(ast, (enter = copyAs(ast)))
  return enter
}

// state: which declaration a source's rows have is a function of the source's declaration
const sourceCopiers = /* @__PURE__ */ facts<SchemaAST.AST, Enter>()

/** A pipeline's rows are the elements of its source, found once: a step asks for each change. */
export const enteringSource = ({ ast }: KeptSource): Enter => {
  let enter = sourceCopiers.get(ast)
  if (enter === undefined) {
    const row = rowAstOfList(ast)
    if (Option.isNone(row)) throw new TypeError(NO_ROWS)
    sourceCopiers.set(ast, (enter = enteringRow(row.value)))
  }
  return enter
}

/** One stage's rows are the root its term reads; a stage with no term reads none. */
export const enteringStage = (op: CollectionOpTop | FoldSpecTop): Enter => {
  const input = termInput(op)
  return input === undefined ? row => row : enteringRow(inputAst(input))
}

export const enteringEntries = <Row>(
  enter: Enter,
  entries: ReadonlyArray<readonly [unknown, Row]>,
): ReadonlyArray<readonly [unknown, Row]> => entries.map(([key, row]) => [key, enter(row)] as const)

/** A row no reader takes: handed on as it came, neither read nor copied. */
export const unread: Enter = row => row

/** A fold that takes a row back by reading what the change says stood there. */
export const enteringBefore = (op: CollectionOpTop | FoldSpecTop, enter: Enter): Enter => {
  switch (op._tag) {
    case 'Sum':
    case 'Every':
    case 'Any':
    case 'Count':
      return enter
    case 'Filter':
    case 'Map':
    case 'Sort':
    case 'Group':
    case 'Distinct':
    case 'Fallback':
    case 'CountDistinct':
    case 'Min':
    case 'Max':
    case 'The':
    case 'Reduce':
      return unread
  }
}

/**
 * The deltas with each row that enters copied, and each row that stood before by `before`. A move
 * brings none in: the view holds the row.
 */
export const enteringDeltas = <Row>(
  enter: Enter,
  deltas: ReadonlyArray<RowDelta<Row, unknown>>,
  before: Enter,
): ReadonlyArray<RowDelta<Row, unknown>> => {
  return deltas.map(delta =>
    Match.valueTags(delta, {
      Added: added => ({ ...added, row: enter(added.row) }),
      Removed: removed => ({ ...removed, row: before(removed.row) }),
      Updated: updated => ({
        ...updated,
        before: before(updated.before),
        after: enter(updated.after),
      }),
      Moved: moved => moved,
    }),
  )
}
