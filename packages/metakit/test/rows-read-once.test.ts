/**
 * A row is read by its Schema once, whoever reads it. Evaluation takes the rows of a list a place
 * holds as they are stored, and those of a list a term made as values of a term. A judge and a
 * residual know such a list already read, so each reader that takes a row again (`Arr.at`, a fold,
 * a fold over the rows of a row) is asked here against evaluation, over the element Schemas a second
 * read answers or refuses apart, with the whole environment and with each part of it missing.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Sets } from '@doeixd/metakit'
import { sameAnswer } from '../src/ops/sameAnswer.js'

class Dot extends Schema.Class<Dot>('Dot')({ x: Schema.Int }) {}

/** A judge cannot say which member of a union told by no literal it holds a part of. */
const UNTOLD = 'a union an Option tells apart'

const elements: ReadonlyArray<readonly [string, Schema.Top, unknown]> = [
  ['a class', Dot, new Dot({ x: 3 })],
  ['a set', Sets.of(Schema.Int), new Set([2, 1])],
  ['an Option in a record', Schema.Struct({ v: Schema.Option(Schema.Int) }), { v: Option.some(4) }],
  [
    UNTOLD,
    Schema.Union([
      Schema.Struct({ a: Schema.Option(Schema.Int) }),
      Schema.Struct({ a: Schema.Int, b: Schema.Int }),
    ]),
    { a: Option.some(1) },
  ],
  ['a list of Options', Schema.Array(Schema.Option(Schema.Int)), [Option.some(1), Option.none()]],
  ['a record that holds a class', Schema.Struct({ dot: Dot }), { dot: new Dot({ x: 3 }) }],
]

const termsOf = (element: Schema.Top) => {
  const Row = Schema.Struct({ k: Schema.Int, items: Schema.Array(element) })
  const Env = Schema.Struct({
    items: Schema.Array(element),
    rows: Schema.Array(Row),
    row: Row,
    one: element,
    on: Schema.Boolean,
  })
  const $ = Path.forSchema(Env)
  const made = Arr.make(Schema.Array(element), [$.one])
  const madeRows = Arr.make(Schema.Array(Row), [$.row])
  const kept = Arr.keep($.items, each => Eq.is(each, each))
  return {
    'at of a held list': Arr.at($.items, 0),
    'at of a filtered list': Arr.at(kept, 0),
    'any over a held list': Arr.any($.items, each => Eq.is(each, $.one)),
    'keep over a held list': kept,
    'find in a held list': Arr.find($.items, each => Eq.is(each, $.one)),
    'any over a filtered list': Arr.any(kept, each => Eq.is(each, $.one)),
    'keep over a filtered list': Arr.keep(kept, each => Eq.is(each, $.one)),
    'any over an arm': Arr.any(Expr.when($.on, { then: $.items, else: kept }), each =>
      Eq.is(each, $.one),
    ),
    'any over a made list': Arr.any(made, each => Eq.is(each, $.one)),
    'keep over a made list': Arr.keep(made, each => Eq.is(each, $.one)),
    'any over the rows of a held row': Arr.any($.rows, row =>
      Arr.any(row.items, each => Eq.is(each, $.one)),
    ),
    'at in a held row': Arr.any($.rows, row => Eq.is(Arr.at(row.items, 0), $.one)),
    'keep in a held row': Arr.any($.rows, row =>
      Eq.is(
        Arr.keep(row.items, each => Eq.is(each, $.one)),
        $.items,
      ),
    ),
    'find in a held row': Arr.any($.rows, row =>
      Eq.is(
        Arr.find(row.items, each => Eq.is(each, $.one)),
        $.one,
      ),
    ),
    'any over the rows of a made row': Arr.any(madeRows, row =>
      Arr.any(row.items, each => Eq.is(each, $.one)),
    ),
    'at in a made row': Arr.any(madeRows, row => Eq.is(Arr.at(row.items, 0), $.one)),
    'keep of made rows': Arr.keep(madeRows, row => Arr.any(row.items, each => Eq.is(each, $.one))),
  }
}

describe.each(elements)('a row of %s', (name, element, value) => {
  const isKnownWhole = name !== UNTOLD
  const env = {
    items: [value],
    rows: [{ k: 1, items: [value] }],
    row: { k: 2, items: [value] },
    one: value,
    on: true,
  }
  const evaluate = (term: Expr.Expr<never, unknown>) =>
    Result.merge(Expr.evalResult(term, env as never)) // cast: the element's type is any of the table's

  it.each(Object.entries(termsOf(element)))('%s', (_, term) => {
    const asked = term as Expr.Expr<never, unknown>
    const answer = evaluate(asked)
    expect(answer).not.toMatchObject({ _tag: 'Refusal' })
    for (const missing of [undefined, ...Object.keys(env)]) {
      const partial = Object.fromEntries(Object.entries(env).filter(([key]) => key !== missing))
      const left = evaluate(Expr.residualize(asked, partial as never))
      expect([missing, sameAnswer(left, answer)]).toEqual([missing, true])
    }
    if (typeof answer === 'boolean')
      expect(Expr.judge(asked as Expr.Expr<never, boolean>, env as never)._tag).toBe(
        isKnownWhole ? (answer ? 'True' : 'False') : 'Unknown',
      )
  })
})
