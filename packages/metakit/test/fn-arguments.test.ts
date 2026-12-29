import { Eq, Expr, Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const params = { n: Schema.Int }
const identity = Fn.make(params, ({ n }) => n)
const constrained = identity.where(({ n }) => Num.gt(n, 0)).where(({ n }) => Num.lt(n, 2))

it.each([
  ['guarded', (args: { n: number }) => constrained(args)],
  ['compose', (args: { n: number }) => Fn.compose(identity, constrained, () => args)],
  ['contramap', (args: { n: number }) => Fn.contramap(constrained, params, () => args)],
] as const)('%s rejects an accessor before it can bypass the parameter obligation', (_, build) => {
  let reads = 0
  expect(() =>
    build({
      get n() {
        return ++reads === 1 ? 1 : 1.5
      },
    }),
  ).toThrow(/data property/)
  expect(reads).toBe(0)
})

it.each([
  [
    'compose',
    (args: { n: number }) =>
      Fn.run(
        Fn.compose(identity, constrained, () => args),
        { n: 0 },
      ),
  ],
  [
    'contramap',
    (args: { n: number }) =>
      Fn.run(
        Fn.contramap(constrained, params, () => args),
        { n: 0 },
      ),
  ],
  ['precondition', (args: { n: number }) => Expr.evaluate(constrained.precondition(args), {})],
] as const)('%s uses one argument across every clause', (name, run) => {
  let reads = 0
  const args = new Proxy(
    { n: 1 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'n')
          return { configurable: true, enumerable: true, value: ++reads === 1 ? 1 : 3.5 }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  expect(run(args)).toBe(name === 'precondition' ? true : 1)
  expect(reads).toBe(1)
})

const pair = {
  a: Schema.Struct({ r: Schema.Struct({ n: Schema.Number }) }),
  b: Schema.Struct({ r: Schema.Struct({ n: Schema.Int }) }),
}
type Pair = Fn.ParamValues<typeof pair>
const same = Fn.make(pair, ({ a, b }) => Eq.is(a.r.n, b.r.n))
const requiresSame = same.where(({ a, b }) => Eq.is(a.r.n, b.r.n))

describe.each(['shared argument', 'shared nested record'])('%s', shape => {
  it.each([
    [
      'compose',
      (args: Pair) =>
        Fn.run(
          Fn.compose(identity, same, () => args),
          { n: 0 },
        ),
    ],
    [
      'contramap',
      (args: Pair) =>
        Fn.run(
          Fn.contramap(same, params, () => args),
          { n: 0 },
        ),
    ],
    ['bare', (args: Pair) => Expr.evaluate(same.bare(args), {})],
    ['guarded', (args: Pair) => Expr.evaluate(same(args), {})],
    ['precondition', (args: Pair) => Expr.evaluate(requiresSame.precondition(args), {})],
  ] as const)('%s reads one snapshot under both declarations', (_, run) => {
    let reads = 0
    const r = new Proxy(
      { n: 1 },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'n') return { configurable: true, enumerable: true, value: ++reads }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const a = { r }
    expect(run({ a, b: shape === 'shared argument' ? a : { r } })).toBe(true)
    expect(reads).toBe(1)
  })
})
