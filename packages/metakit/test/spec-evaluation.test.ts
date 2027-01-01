import { Result, Schema } from 'effect'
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
