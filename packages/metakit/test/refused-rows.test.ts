/**
 * A fold that gives rows back, over a list with rows no reader converts: evaluated in part it answers
 * as evaluation does, to the words of the refusal, whichever rows it gives and whatever else is known.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int, any: Schema.Unknown })
type Row = typeof Row.Type
const Rows = Arr.keyed(Row, row => row.id)
const rest = { on: Schema.Int, wide: Schema.Int }
const keyed = Path.from(Schema.Struct({ xs: Rows, ...rest }))
const plain = Path.from(Schema.Struct({ xs: Schema.Array(Row), ...rest }))
const free = Path.of<{
  readonly xs: ReadonlyArray<Row>
  readonly on: number
  readonly wide: number
}>()
class Own {
  readonly x = 1
}

const held: Readonly<Record<string, () => unknown>> = {
  text: () => 'a',
  'a record': () => ({ a: [-0, { b: undefined }] }),
  'an accessor': () => ({
    get x(): number {
      throw new Error('no reader runs an accessor')
    },
  }),
  'keys that read alike': () => ({ ['\ud800']: 1, ['\ufffd']: 2 }),
  'an instance': () => new Own(),
  'an Option': () => ({ o: Option.some(1) }),
  'a set': () => new Set([1]),
  'a map': () => new Map(),
}
const kinds = Object.keys(held)

const folds = (from: typeof keyed | typeof plain | typeof free) => {
  const xs: Expr.Expr<unknown, ReadonlyArray<Row>> = Expr.fromNode(Path.nodeOf(from.xs))
  const on: Expr.Expr<unknown, number> = Expr.fromNode(Path.nodeOf(from.on))
  const wide: Expr.Expr<unknown, number> = Expr.fromNode(Path.nodeOf(from.wide))
  const kept: Expr.Expr<unknown, ReadonlyArray<Row>> = Expr.fromNode(
    Path.nodeOf(Arr.keep(xs, row => Eq.is(row.n, on))),
  )
  return {
    'keep some': Arr.keep(xs, row => Eq.is(row.n, on)),
    'keep all': Arr.keep(xs, row => Eq.is(row.n, row.n)),
    'keep, half known': Arr.keep(xs, row => Eq.is(row.n, wide)),
    'find one': Arr.find(xs, row => Eq.is(row.n, on)),
    'find, half known': Arr.find(xs, row => Eq.is(row.n, wide)),
    'keep what is kept': Arr.keep(kept, row => Eq.is(row.id, 0)),
    'find what is kept': Arr.find(kept, row => Eq.is(row.id, 1)),
  }
}

const said = (answer: unknown) =>
  Node.isRefusal(answer)
    ? { refused: { reason: answer.reason, at: answer.at, detail: answer.detail } }
    : { value: answer }

describe.each([
  ['a keyed list', folds(keyed), (rows: ReadonlyArray<Row>) => Keyed.make(Rows, rows)],
  ['a plain list', folds(plain), (rows: ReadonlyArray<Row>) => rows],
  ['a list no Schema describes', folds(free), (rows: ReadonlyArray<Row>) => rows],
] as const)('%s', (_form, terms, hold) => {
  it.each(Object.entries(terms))('%s', (_name, term) => {
    const wrong: Array<unknown> = []
    let refused = 0
    let given = 0
    for (const first of kinds)
      for (const second of kinds)
        for (const on of [0, 1, 2]) {
          const rows = [
            { id: 0, n: 0, any: held[first]!() },
            { id: 1, n: 1, any: held[second]!() },
          ]
          const known = { xs: hold(rows), on }
          const whole = { ...known, wide: on }
          const evaluated = said(Build.evalNode(Path.nodeOf(term), whole))
          const residual = said(
            Build.evalNode(Build.residualizeNode(Path.nodeOf(term), known), whole),
          )
          if ('refused' in evaluated) refused++
          else given++
          if (JSON.stringify(evaluated) !== JSON.stringify(residual))
            wrong.push({ first, second, on, evaluated, residual })
        }
    expect(wrong).toEqual([])
    expect({ refused: refused > 0, given: given > 0 }).toEqual({ refused: true, given: true })
  })
})
