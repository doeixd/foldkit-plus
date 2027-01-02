import { Effect, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path, Verdict } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'

const declared = Symbol('tag')
const attachment = Symbol('tag')
const Tagged = Schema.Struct({ a: Schema.Int, [declared]: Schema.Int })
const makeTagged = Operation.define({
  id: 'probe.makeTagged',
  args: [Schema.Int],
  returns: Tagged,
})
const tagged = (n: number) => ({ a: 1, [declared]: n, [attachment]: n })
const foreign = Operation.implementations('probe', Operation.implement(makeTagged, tagged))
const env = { expected: { ...tagged(10), [attachment]: 20 }, n1: 10, n2: 20 }
const p = Path.forSchema(Schema.Struct({ expected: Tagged, n1: Schema.Int, n2: Schema.Int }))

it.each([
  ['distinct declared values', Eq.is(makeTagged(p.n1), makeTagged(p.n2)), false],
  ['distinct attachments', Eq.is(makeTagged(p.n1), p.expected), true],
] as const)(
  'compares operation results by their declared symbol fields: %s',
  (_, expr, expected) => {
    const plan = Effect.runSync(
      Interpreter.prepare(expr).pipe(Effect.provide(Interpreter.withForeign(foreign))),
    )
    expect(Expr.evaluate(Expr.residualize(expr, env, { foreign }), env, { foreign })).toBe(expected)
    const verdict = Expr.judge(expr, env, { foreign })
    if (expected) expect(Verdict.isFalse(verdict)).toBe(false)
    else expect(Verdict.isFalse(verdict)).toBe(true)
    expect([
      Expr.evaluate(expr, env, { foreign }),
      plan.evaluateSync(env),
      Effect.runSync(plan.evaluate(env)),
    ]).toEqual([expected, expected, expected])
  },
)
