import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path } from '@doeixd/metakit'
import { evaluate, NotSpecified, Refused } from './spec/evaluate.js'

it('the spec reaches an opaque fallback only when no case matches', () => {
  const State = Schema.Struct({ kind: Schema.String })
  const { kind } = Path.forSchema(State)
  const host = Expr.opaque({ name: 'fallback' }, () => 2)
  const choice = Expr.matchOrElse(kind, { a: 1 }, host)
  const read = (kind: string) => evaluate(Path.nodeOf(choice), State, { kind })
  expect(read('a')).toEqual(Result.succeed(1))
  expect(read('\0')).toEqual(Result.fail(Refused.named('unportable', 'match')))
  expect(() => read('b')).toThrow(NotSpecified)
})

it('the spec distinguishes a null list from an empty one before folding', () => {
  const State = Schema.Struct({ items: Schema.NullOr(Schema.Array(Schema.Int)) })
  const { items } = Path.forSchema(State)
  const folds = [Arr.any(items, () => true), Arr.find(items, () => true)]
  const read = (items: typeof State.Type.items) =>
    folds.map(fold => Result.getOrThrow(evaluate(Path.nodeOf(fold), State, { items })))
  expect(read(null)).toEqual([null, null])
  expect(read([])).toEqual([false, null])
  expect(read([7])).toEqual([true, 7])
})

for (const held of [Option.none(), Option.some(7)]) {
  it(`the spec opens the declared row once through a choice (${held._tag})`, () => {
    const State = Schema.Struct({
      rows: Schema.Array(Schema.Option(Schema.Unknown)),
      show: Schema.Boolean,
    })
    const { rows, show } = Path.forSchema(State)
    const chosen = Expr.when(show, { then: rows, else: null })
    const env = { rows: [Option.some(held)], show: true }
    for (const list of [rows, chosen]) {
      const first = Arr.at(list, 0)
      expect(Expr.evaluate(first, env)).toEqual(held)
      expect(evaluate(Path.nodeOf(first), State, env)).toEqual(Result.succeed(held))
    }
  })
}
