import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'

const { box } = Path.forSchema(Schema.Struct({ box: Schema.Struct({ a: Schema.Int }) }))

it('refuses a prototype trap even after the record passed its first checks', () => {
  const plan = Effect.runSync(Interpreter.prepare(box))
  const read = (env: { box: { a: number } }) => Result.merge(Expr.evalResult(box, env))
  for (const evaluate of [read, plan.evaluateSync]) {
    const sample = (at: number) => {
      let calls = 0
      const value = new Proxy(
        { a: 1 },
        {
          getPrototypeOf(target) {
            if (++calls === at) throw new Error('late prototype read')
            return Reflect.getPrototypeOf(target)
          },
        },
      )
      const result = evaluate({ box: value })
      return { calls, result }
    }
    const control = sample(Infinity)
    expect(control.result).toEqual({ a: 1 })
    for (let at = 1; at <= control.calls; at++) {
      expect(sample(at).result).toMatchObject({ reason: 'unsupported', at: 'path' })
    }
  }
})
