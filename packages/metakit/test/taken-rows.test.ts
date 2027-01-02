/**
 * A tuple says by its positions how each row is read. A row taken out of one stands at another position,
 * so where the positions are read apart `Arr.keep` and `Arr.find` are refused when the term is built, and
 * `Arr.at` of a tuple no path reads.
 *
 * `pnpm mutate packages/metakit/test/taken-rows.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Rec } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const { Int, Struct, Tuple, TupleWithRest, Unknown } = Schema
const { some } = Option
const MaybeInt = Schema.Option(Int)
const Row = <S extends Schema.Top>(n: S) => Struct({ n, k: Int })

const State = Struct({
  mixed: Tuple([Int, MaybeInt]),
  beside: Tuple([Int, Struct({ a: Int })]),
  records: Tuple([Row(MaybeInt), Row(Unknown)]),
  rest: TupleWithRest(Tuple([Int]), [Struct({ a: Int })]),
  scalars: Tuple([Int, Schema.String]),
  alike: Tuple([Struct({ a: Int }), Struct({ a: Int })]),
  inside: Struct({ mixed: Tuple([Int, MaybeInt]) }),
  at: Int,
  yes: Schema.Boolean,
})
const state = Path.from(State)
const held: typeof State.Type = {
  mixed: [1, some(2)],
  beside: [1, { a: 2 }],
  records: [
    { n: some(1), k: 1 },
    { n: some(1), k: 2 },
  ],
  rest: [1, { a: 2 }],
  scalars: [1, 'a'],
  alike: [{ a: 1 }, { a: 2 }],
  inside: { mixed: [1, some(2)] },
  at: 1,
  yes: true,
}
const all = () => Expr.lit(true)

describe('rows taken out of a tuple whose positions are read apart', () => {
  it.each([
    ['an Option beside a number', () => Arr.keep(state.mixed, all)],
    ['a record beside a number', () => Arr.keep(state.beside, all)],
    [
      'a position of a tuple no path reads',
      () =>
        Arr.at(
          Rec.get(state.inside, h => h.mixed),
          0,
        ),
    ],
    ['the same, found', () => Arr.find(state.beside, all)],
    ['records that read one field apart', () => Arr.keep(state.records, row => Eq.is(row.k, 2))],
    ['a row of the variable part', () => Arr.keep(state.rest, all)],
    [
      'a tuple an If gives',
      () => Arr.keep(Expr.when(state.yes, { then: state.records, else: state.records }), all),
    ],
  ])('are refused by name: %s', (_name, build) => {
    expect(build).toThrow(/Arr\.(keep|find|at): the positions of the tuple are not all read alike/)
  })

  it('may still be asked about, give a value taken from the row, or be read by position', () => {
    const term = Arr.find(
      state.records,
      row => Eq.is(row.k, 2),
      row => row.k,
    )
    expect(Expr.evalResult(term, held)).toEqual(Result.succeed(2))
    expect(Expr.evalResult(Arr.count(state.mixed), held)).toEqual(Result.succeed(2))
    expect(Expr.evalResult(Arr.at(state.mixed, state.at), held)).toEqual(Result.succeed(2))
  })
})

describe('rows taken out of a tuple whose positions are read alike', () => {
  it('are given', () => {
    const second = Arr.keep(state.alike, row => Eq.is(row.a, 2))
    expect(Expr.evalResult(second, held)).toEqual(Result.succeed([{ a: 2 }]))
    expect(Compile.expr(second)(held)).toEqual({ ok: true, value: [{ a: 2 }] })
    const scalars = Arr.keep(state.scalars, all)
    expect(Expr.evalResult(scalars, held)).toEqual(Result.succeed([1, 'a']))
  })
})
