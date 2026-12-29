import { Expr, Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { Schema } from 'effect'
import { expect, it } from 'vitest'

const params = { n: Schema.Int }
const identity = Fn.make(params, ({ n }) => n)
const constrained = identity.where(({ n }) => Num.gt(n, 0)).where(({ n }) => Num.lt(n, 2))

it.each([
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
