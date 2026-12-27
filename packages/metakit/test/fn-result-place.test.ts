/**
 * A result `returns` declares is a place: `Fn.run` gives what that Schema stores of the body's
 * value, by the door a write goes through, so a value read from the parameters comes back as it was
 * held, and what `Prove.fn` proves of a result is so of the run. Called inside another term a
 * function is still a read.
 */
import { Expr, Path, Sets } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { drawnFn, drawnRows } from './support/drawnFns.js'

const { Array: List, Int, NullOr, Struct, Tuple, UndefinedOr, optional, optionalKey } = Schema
const Held = Schema.Option(Int)

/** `value` of `schema`, given back by a function that returns its parameter: `held` by `run`, `read` by a term. */
const back = <A>(schema: Schema.Codec<A>, value: A, read: unknown) => {
  const same = Fn.make({ r: schema }, ({ r }) => r)
  // cast: a generic Schema's type does not reduce, so the test of what the body gives cannot be decided
  const declared = same.returns(schema as never) as unknown as Fn.Fn<{ r: typeof schema }, A>
  return { same, declared, value, read }
}

const rows: ReadonlyArray<readonly [string, ReturnType<typeof back<any>>]> = [
  ['an undefined', back(UndefinedOr(Int), undefined, null)],
  ['a key left out', back(Struct({ a: optionalKey(Int) }), {}, { a: null })],
  ['an optional field', back(Struct({ a: optional(Int) }), {}, { a: null })],
  [
    'an optional field held undefined',
    back(Struct({ a: optional(Int) }), { a: undefined }, { a: null }),
  ],
  ['an undefined field', back(Struct({ a: UndefinedOr(Int) }), { a: undefined }, { a: null })],
  ['a null field', back(Struct({ a: NullOr(Int) }), { a: null }, { a: null })],
  ['a Some', back(Struct({ a: Held }), { a: Option.some(1) }, { a: 1 })],
  ['a None', back(Struct({ a: Held }), { a: Option.none() }, { a: null })],
  ['a list of records', back(List(Struct({ a: optionalKey(Int) })), [{}], [{ a: null }])],
  ['a list of Options', back(List(Held), [Option.some(1)], [1])],
  ['a tuple', back(Tuple([Held]), [Option.none()], [null])],
  ['a set', back(Sets.of(Int), new Set([1, 2]), [1, 2])],
  [
    'a list in a record',
    back(Struct({ l: List(UndefinedOr(Int)) }), { l: [undefined] }, { l: [null] }),
  ],
]

describe('a declared result', () => {
  it.each(rows)('gives %s back as it was held, and is proved', async (_, { declared, value }) => {
    const ran = Fn.runChecked(declared, { r: value })
    expect(ran).toStrictEqual(Result.succeed(value))
    // The prover does not follow a set given back, and says so.
    const proved = value instanceof Set ? 'Unknown' : 'True'
    expect((await Effect.runPromise(Prove.fn(declared)))._tag).toBe(proved)
  })

  it.each(rows)('gives %s as a term reads it with none declared', (_, { same, value, read }) => {
    expect(Fn.runChecked(same, { r: value })).toStrictEqual(Result.succeed(read))
  })

  it.each(rows)('is still read where a term calls it: %s', (_, { declared, value, read }) => {
    const env = { x: value }
    // cast: the Schema of a row of the table is not known here
    const x = Path.accessor<typeof env, never>(['x'], Option.some(declared.params.r.ast))
    const called = Expr.evalResult(declared.bare({ r: x }), env)
    expect(called).toStrictEqual(Result.succeed(read))
    // What the function runs to, read again from a place of its Schema.
    const ran = { x: Fn.run(declared, { r: value }) }
    expect(Expr.evalResult(x, ran)).toStrictEqual(called)
  })

  it('is placed between two functions put together, and by an operation made of one', () => {
    const Loose = Struct({ a: optionalKey(Int), o: Held })
    const first = Fn.make({ r: Loose }, ({ r }) => r).returns(Loose)
    const second = Fn.make({ x: Loose }, ({ x }) => x).returns(Loose)
    const both = Fn.compose(first, second)
    expect(Fn.runChecked(both, { r: { o: Option.none() } })).toStrictEqual(
      Result.succeed({ o: Option.none() }),
    )
    const named = Operation.derived({ id: 'test/back', definition: first, args: ({ r }) => [r] })
    const p = Path.forSchema(Struct({ r: Loose }))
    const env = { r: { o: Option.some(1) } }
    expect(
      Expr.evalResult(named(p.r), env, {
        foreign: Operation.implementations('back', named.implementation),
      }),
    ).toStrictEqual(Result.succeed({ a: null, o: 1 }))
  })

  it('is refused, as a write is, where another Schema would lose which way it held nothing', () => {
    const Nothing = Schema.Option(NullOr(Int))
    const Held = Struct({ n: Nothing, k: Int })
    const Other = Struct({ n: Nothing, k: Int, more: optionalKey(Int) })
    const lost = /stored by another Schema than it was read by, and "n" of it/
    const held = { n: Option.some(null), k: 1 }
    const same = Fn.make({ r: Held }, ({ r }) => r)
    expect(Fn.runChecked(same.returns(Held), { r: held })).toStrictEqual(Result.succeed(held))
    expect(() => same.returns(Other)).toThrow(lost)
    expect(() =>
      Fn.params({ r: Held })
        .returns(Other)
        .body(({ r }) => r),
    ).toThrow(lost)
    const next = Fn.make({ x: Other }, ({ x }) => x.k)
    expect(() => Fn.compose(same, next)).toThrow(lost)
    expect(() => Fn.contramap(next, { r: Held }, ({ r }) => ({ x: r }))).toThrow(lost)
  })

  it('is refused where its Schema has no way to hold it', () => {
    const wide = Fn.make({ r: NullOr(Int) }, ({ r }) => r)
    // cast: the type refuses a null under `Int`, as the run does
    const narrow = wide.returns(Int as never)
    expect(Fn.runChecked(narrow, { r: 1 })).toStrictEqual(Result.succeed(1))
    expect(Fn.runChecked(narrow, { r: null })).toMatchObject({ failure: { phase: 'returns' } })
    // So is what one function gives another, though the second would take it.
    const next = Fn.make({ x: NullOr(Int) }, ({ x }) => x)
    expect(Fn.runChecked(Fn.compose(narrow, next), { r: null })).toMatchObject({
      failure: { phase: 'returns' },
    })
  })
})

it('no function drawn is proved and then fails on a row its parameters take', async () => {
  const rows = drawnRows(7, 120)
  let proved = 0
  for (let seed = 1; seed <= 60; seed++) {
    const { proof, ran } = drawnFn(seed)
    const verdict = await Effect.runPromise(proof)
    if (verdict._tag !== 'True') continue
    proved++
    for (const r of rows) expect(ran(r), `seed ${seed}`).toMatchObject({ _tag: 'Success' })
  }
  expect(proved).toBeGreaterThan(20)
}, 60_000)
