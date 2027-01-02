/**
 * One value written to two places of one write is stored as each place holds
 * it, though one of the two takes it as it stood.
 */
import { Arr, Num, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const { Int, Struct, Union } = Schema
const Numbers = Union([Struct({ v: Int }), Struct({ v: Int, w: Int })])
const Options = Struct({ v: Schema.Option(Int) })
const List = Union([Schema.Array(Int), Struct({ z: Int })])
const ListOfOptions = Schema.Array(Schema.Option(Int))

const NumbersFirst = Struct({ a: Numbers, b: Options })
const OptionsFirst = Struct({ b: Options, a: Numbers })
const Lists = Struct({ a: List, b: ListOfOptions })

it.each([
  ['a record, as it stood first', Numbers, NumbersFirst, { v: 1 }, { v: Option.some(1) }],
  ['a record, as it stood last', Numbers, OptionsFirst, { v: 1 }, { v: Option.some(1) }],
  ['a list', List, Lists, [1, 2], [Option.some(1), Option.some(2)]],
])('%s', (_, From, To: any, held, stored) => {
  const State = Struct({ from: From, to: Schema.NullOr(To) })
  const move: Transition.Transition<any, any, any, any> = Transition.make({
    state: State as any,
    input: Struct({}),
    apply: ({ state }: any) => [
      Transition.set(state.to, (Rec as any).make(To, { a: state.from, b: state.from })),
    ],
  })
  const start = { from: held, to: null }
  const next = { from: held, to: { a: held, b: stored } }
  expect(Result.getOrThrow(Transition.run(move, start, {}, {}))).toEqual(next)
  expect(Compile.transition(move)(start, {}, {})).toMatchObject({ ok: true, state: next })
})

it('rows kept of a list go to each place as it holds them', () => {
  const To = Struct({ a: Schema.Array(Numbers), b: Schema.Array(Options) })
  const State = Struct({ from: Schema.Array(Numbers), to: Schema.NullOr(To) })
  const kept = (rows: any) => Arr.keep(rows, (row: any) => Num.gt(row.v, 0))
  const move: Transition.Transition<any, any, any, any> = Transition.make({
    state: State as any,
    input: Struct({}),
    apply: ({ state }: any) => [
      Transition.set(state.to, (Rec as any).make(To, { a: kept(state.from), b: kept(state.from) })),
    ],
  })
  const start = { from: [{ v: 1 }, { v: 0 }], to: null }
  const next = { ...start, to: { a: [{ v: 1 }], b: [{ v: Option.some(1) }] } }
  expect(Result.getOrThrow(Transition.run(move, start, {}, {}))).toEqual(next)
  expect(Compile.transition(move)(start, {}, {})).toMatchObject({ ok: true, state: next })
})
