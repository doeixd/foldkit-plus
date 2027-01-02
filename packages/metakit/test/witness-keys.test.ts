import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '../src/prove.js'
import { named, under } from './support/witness.js'

const bit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const goal = Expr.lit(false)

it.each([
  Schema.Struct({ ['__proto__']: bit, '': bit, constructor: bit, $: bit, 'a.b': bit }),
  Schema.Struct({ ['__proto__']: Schema.Struct({}) }),
  Schema.Struct({ ['__proto__']: Schema.Struct({ ['__proto__']: bit, 'a\\b': bit }) }),
])(
  'replays every witness key as an own field, case %#',
  async schema => {
    const verdicts = [
      Abstract.checkInvariant(schema, goal),
      await Effect.runPromise(Prove.invariant(schema, goal, { timeoutMs: 20_000 })),
    ]
    for (const verdict of verdicts) {
      if (!Verdict.isFalse(verdict)) throw new Error(`expected False, got ${verdict._tag}`)
      const witness = Option.getOrThrow(verdict.witness)
      expect(Object.getPrototypeOf(witness)).toBe(Object.prototype)
      const env = named(witness)
      expect(Object.getPrototypeOf(env)).toBe(Object.prototype)
      expect(Object.keys(env).sort()).toEqual(Object.keys(schema.fields).sort())
      expect(covers(schema)(env)).toBe(true)
      if (!Schema.is(schema)(env)) throw new Error('the Schema refuses the witness')
      expect(Expr.evaluate(goal, env)).toBe(false)
    }
  },
  30_000,
)

it('distinguishes an empty environment from an empty name and an escaped root', () => {
  expect(named({ [Path.format([])]: {} })).toStrictEqual({})
  expect(named({ [Path.format([''])]: 1, [Path.format(['$'])]: 2 })).toStrictEqual({ '': 1, $: 2 })
  expect(under({}, 'constructor')).toStrictEqual({})
})
