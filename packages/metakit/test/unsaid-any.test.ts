/**
 * An Option of `Schema.Json` or of `Schema.Unknown` may hold `Some(null)`, and its Schema does not say
 * so. A plain null written there is a none. A `Some(null)` read inside a record or a list is stored as
 * it was held, or the term that would make it again is refused when it is built. Every way of storing
 * one stands in `stored-parts.test.ts`; here is what must not be refused, and what only one term does.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Arr, Expr, Num, Opt, Rec, Transition } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const { Int, Struct } = Schema
const none = Option.none()
const refusal = /is an Option of a value that may be null/

describe.each([
  ['Json', Schema.Json],
  ['Unknown', Schema.Unknown],
])('an Option of %s', (_name, Any) => {
  const Row = Struct({ k: Int, n: Schema.Option(Any) })
  const State = Struct({ a: Row, b: Row, list: Schema.Array(Row), n: Schema.Option(Any) })
  const held = { k: 1, n: Option.some(null) }
  const state: typeof State.Type = { a: { k: 0, n: none }, b: held, list: [held], n: none }
  type Set = Parameters<typeof Transition.make<typeof State, Schema.Struct<{}>>>[0]['apply']
  const after = (apply: Set) =>
    Result.getOrThrow(
      Transition.step(Transition.make({ state: State, input: Struct({}), apply }), state, {}),
    ).state

  it('holds a plain null as none', () => {
    const { b } = after(({ state: at }) => [Transition.set(at.b.n, null)])
    expect(Option.isNone(b.n)).toBe(true)
  })

  it('holds a plain null as none beside what is passed on', () => {
    const { b } = after(({ state: at }) => [Transition.set(at.b, Rec.with(at.b, { n: null }))])
    expect(Option.isNone(b.n)).toBe(true)
  })

  it('takes a number of the rows that hold one', () => {
    const { a } = after(({ state: at }) => [
      Transition.set(at.a, Rec.make(Row, { k: Arr.count(at.list), n: at.b.n })),
    ])
    expect(a.k).toBe(1)
  })

  it('stores a row found by such a number as it was held', () => {
    const { a } = after(({ state: at }) => [
      Transition.set(
        at.a,
        Opt.getOrElse(
          Arr.at(
            at.list,
            Arr.count(at.list, row => Num.gt(row.k, 5)),
          ),
          at.a,
        ),
      ),
    ])
    expect(a).toStrictEqual(held)
  })

  it('stores what an operation answers as it was held, and what it was given', () => {
    const same = Operation.define({
      id: 'test/same',
      version: 1,
      args: [Row],
      returns: Row,
      nulls: 'strict',
    })
    const foreign = Operation.implementations(
      'test',
      Operation.implement(same, row => row),
    )
    const put = Transition.make({
      state: State,
      input: Struct({}),
      apply: ({ state: at }) => [Transition.set(at.a, same(at.b))],
    })
    const { a } = Result.getOrThrow(Transition.step(put, state, {}, {}, { foreign })).state
    expect(a).toStrictEqual(held)
  })

  it('gives an operation no key its Schema does not declare, inside a record a term made', () => {
    const Box = Struct({ row: Row })
    const given: Array<unknown> = []
    const see = Operation.define({
      id: 'test/see',
      version: 1,
      args: [Box],
      returns: Int,
      nulls: 'strict',
    })
    const foreign = Operation.implementations(
      'test',
      Operation.implement(see, box => {
        given.push(box)
        return 1
      }),
    )
    const count = Transition.make({
      state: State,
      input: Struct({}),
      apply: ({ state: at }) => [Transition.set(at.a.k, see(Rec.make(Box, { row: at.b })))],
    })
    const extra = { ...held, more: 1 }
    Result.getOrThrow(Transition.step(count, { ...state, b: extra }, {}, {}, { foreign }))
    expect(given).toStrictEqual([{ row: held }])
  })

  it('leaves the read of one in what is left of a term, and no other', () => {
    const left = (from: typeof State.Type) =>
      Path.nodeOf(
        Expr.residualize(Fn.make({ state: State }, ({ state: at }) => at.b).body, { state: from }),
      )._tag
    expect(left(state)).toBe('Path')
    expect(left({ ...state, b: { k: 1, n: Option.some(1) }, list: [] })).toBe('Lit')
  })

  it('refuses a null in a result, which says neither absence, and gives what else is there', () => {
    const answer = (n: Option.Option<unknown>) =>
      Fn.runChecked(
        Fn.make({ state: State }, ({ state: at }) =>
          Expr.opaque({ name: 'made', reads: [at.a] }, () => ({ k: 1, n })),
        ).returns(Row),
        { state },
      )
    expect(Result.getOrThrow(answer(Option.some(2)))).toStrictEqual({ k: 1, n: Option.some(2) })
    for (const nothing of [none, Option.some(null)])
      expect(Result.getFailure(answer(nothing))).toMatchObject({
        value: { phase: 'returns', detail: expect.stringContaining('a null does not say which') },
      })
  })

  it('refuses such a null of a place read by itself in a result, and gives a record that holds one', () => {
    const of = Fn.make({ state: State }, ({ state: at }) => at.b.n).returns(Schema.Option(Any))
    expect(Result.isFailure(Fn.runChecked(of, { state }))).toBe(true)
    const whole = Fn.make({ state: State }, ({ state: at }) => at.b).returns(Row)
    expect(Result.getOrThrow(Fn.runChecked(whole, { state }))).toStrictEqual(held)
  })

  it('refuses a list a term makes again of the rows that hold one', () => {
    expect(() =>
      after(({ state: at }) => [Transition.set(at.list, Arr.with(at.list, 0, at.b))]),
    ).toThrow(refusal)
  })
})
