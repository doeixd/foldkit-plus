/**
 * The reading of `Rows` nodes: concrete evaluation (`rows.ts`) and partial
 * judgement (`partialRows.ts`), carried on each `Rows` node as `Call` carries
 * its `Op`. A page that builds no fold never imports this module and carries
 * neither half.
 */
import * as Node from '../node.js'
import { partialRows } from './partialRows.js'
import { answersBy, Elements, elementsOf, foldAnswers } from './rows.js'

/** A `Rows` node over a whole environment, its source's value already read. */
const evaluate: Node.RowsReading['evaluate'] = (rows, source, env, at, foreign) =>
  Elements.$match(elementsOf(rows, source), {
    Value: ({ value }) => value,
    // An absent key reads as null, and so do related rows a row does not hold.
    Absent: () => null,
    Held: ({ elements, whole }) =>
      whole
        ? foldAnswers(rows, elements, answersBy(rows, elements, env, at), foreign)
        : new Node.Refusal({
            reason: 'unsupported',
            at: `rows.${rows.fold}`,
            detail: 'the environment holds some of the related rows, and evaluation needs all',
          }),
  })

/** The reference reading carried by every `Rows` node built with `rows`. */
export const rowsReading: Node.RowsReading = {
  evaluate,
  judge: partialRows,
}

/** Build a `Rows` node carrying the reference reading (`rowsReading`). */
export const rows = (parts: Omit<Node.Rows, '_tag' | 'reading'>): Node.Rows =>
  Node.Rows({ ...parts, reading: rowsReading })
