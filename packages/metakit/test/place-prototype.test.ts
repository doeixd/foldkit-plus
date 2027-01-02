import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path } from '../src/index.js'
import * as Compile from '../src/compile.js'
import { shapeOnce } from '../src/copyWalk.js'
import { readGuideOf } from '../src/placeGuide.js'
import { enter } from '../src/placeReading.js'
import * as Interpreter from '../src/interpreter.js'

const { box } = Path.forSchema(Schema.Struct({ box: Schema.Struct({ a: Schema.Int }) }))

it('refuses a throwing prototype during a whole-record read', () => {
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

it('shares one prototype read between path steps and the value they select', () => {
  const field = Compile.expr(box.a)
  const record = Compile.expr(box)
  const prepared = Effect.runSync(Interpreter.prepare(box))
  for (const proto of [Object.prototype, null]) {
    let calls = 0
    const value = new Proxy(
      { a: 1 },
      {
        getPrototypeOf() {
          if (++calls > 1) throw new Error('prototype read again')
          return proto
        },
      },
    )
    const env = { box: value }
    const check = (read: () => unknown, expected: unknown) => {
      calls = 0
      const answer = read()
      expect(calls).toBe(1)
      // Deep equality can inspect a returned record's prototype itself.
      calls = -Infinity
      expect(answer).toEqual(expected)
    }
    check(() => Expr.evaluate(box.a, env), 1)
    check(() => field(env), { ok: true, value: 1 })
    check(() => Expr.evaluate(box, env), { a: 1 })
    check(() => record(env), { ok: true, value: { a: 1 } })
    check(() => prepared.evaluateSync(env), { a: 1 })
    check(() => Effect.runSync(prepared.evaluate(env)), { a: 1 })
  }
})

it('remembers a failed prototype lookup only within the current read', () => {
  const guide = readGuideOf(Schema.Struct({ a: Schema.Int }).ast)
  let calls = 0
  const value = new Proxy(
    { a: 1 },
    {
      getPrototypeOf() {
        if (++calls === 1) throw new Error('unreadable')
        return null
      },
    },
  )
  const shape = shapeOnce()
  for (let i = 0; i < 2; i++) {
    expect(enter(value, guide, shape)).toMatchObject({
      reason: 'unsupported',
      at: 'path',
      detail: 'a value whose reading throws',
    })
  }
  expect(calls).toBe(1)
  expect(shapeOnce().prototypeOf(value)).toBeNull()
  expect(calls).toBe(2)
})
