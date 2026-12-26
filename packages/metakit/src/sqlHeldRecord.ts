/**
 * Whether a term that writes a record whole gives one or a null. A flattened
 * row cannot say: a null struct and a struct of nulls are the same columns.
 */
import { Option } from 'effect'
import * as Node from './node.js'

type HeldRecord = 'some' | 'none' | 'unknown'

/** Whether a whole record write's term holds a record on every row (`some`), none (`none`), or either (`unknown`). */
export const heldRecord = (term: Node.Node): HeldRecord =>
  Node.$match(term, {
    Lit: ({ value }): HeldRecord => (value === null || value === undefined ? 'none' : 'some'),
    Call: ({ op }): HeldRecord => (op.id === 'rec.make' ? 'some' : 'unknown'),
    Path: (): HeldRecord => 'unknown',
    If: (): HeldRecord => 'unknown',
    Match: (): HeldRecord => 'unknown',
    Opaque: (): HeldRecord => 'unknown',
    Rows: (): HeldRecord => 'unknown',
  })

/** The term that is true on each row where `term` gives a record; none where its form does not say. */
export const givesRecord = (term: Node.Node): Option.Option<Node.Node> => {
  if (Node.$is('If')(term)) {
    return Option.map(
      Option.all([givesRecord(term.then), givesRecord(term.otherwise)]),
      ([then, otherwise]) => Node.If({ cond: term.cond, then, otherwise }),
    )
  }
  if (Node.$is('Match')(term)) {
    return Option.gen(function* () {
      const cases: Array<readonly [(typeof term.cases)[number][0], Node.Node]> = []
      for (const [label, arm] of term.cases) cases.push([label, yield* givesRecord(arm)])
      const otherwise = Option.isSome(term.otherwise)
        ? Option.some(yield* givesRecord(term.otherwise.value))
        : Option.none<Node.Node>()
      return Node.Match({ on: term.on, cases, otherwise })
    })
  }
  const held = heldRecord(term)
  return held === 'unknown' ? Option.none() : Option.some(Node.Lit({ value: held === 'some' }))
}
