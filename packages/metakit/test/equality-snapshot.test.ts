import { Eq, Expr, Path, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { Effect, Schema } from 'effect'
import { expect, it } from 'vitest'

const Box = Schema.Struct({ n: Schema.Int })
const { box, rows } = Path.from(Schema.Struct({ box: Box, rows: Schema.Array(Box) }))
const one = { n: 1 }

it.each([
  ['is', Eq.is(box, one)],
  ['equals', Eq.equals(one, box)],
  ['in', Eq.in(box, [one])],
  ['among', Eq.among(box, [one])],
  ['nested', Eq.is(rows, [one])],
] as const)('%s screens and compares the same snapshot', async (_, expr) => {
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))
  const compiled = Compile.expr(expr)
  type Env = { box: typeof one; rows: (typeof one)[] }
  const readers = {
    evaluate: (env: Env) => Expr.evaluate(expr, env),
    prepared: (env: Env) => prepared.evaluateSync(env),
    compiled: (env: Env) => compiled(env),
    judge: (env: Env) => Verdict.isTrue(Expr.judge(expr, env)),
    residual: (env: Env) => Expr.evaluate(Expr.residualize(expr, env), env),
  }
  for (const [name, read] of Object.entries(readers)) {
    let keys = 0
    let descriptors = 0
    const changing = new Proxy(one, {
      ownKeys: () => (++keys === 1 ? ['n'] : []),
      getOwnPropertyDescriptor(target, key) {
        if (key === 'n') descriptors++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      get: (target, key) => (key === 'n' ? 2 : Reflect.get(target, key)),
    })
    const answer = read({ box: changing, rows: [changing] })
    expect.soft(answer, name).toEqual(name === 'compiled' ? { ok: true, value: true } : true)
    expect.soft({ keys, descriptors }, name).toEqual({ keys: 1, descriptors: 1 })
  }
})

it('keeps the original path result even after comparing a shared row', () => {
  const choose = Expr.when(Eq.is(box, one), { then: box, else: { n: 0 } })
  const shared = { n: 1 }
  const env = { box: shared, rows: [shared, shared] }
  expect(Expr.evaluate(choose, env)).toBe(shared)
  const compiled = Compile.expr(choose)(env)
  expect(compiled.ok && compiled.value).toBe(shared)
})

it('refuses a non-finite field even when later enumerations would hide it', () => {
  const test = Eq.is(box, one)
  const compiled = Compile.expr(test)
  const env = () => {
    let first = true
    return {
      rows: [],
      box: new Proxy(
        { n: NaN },
        {
          ownKeys() {
            if (!first) return []
            first = false
            return ['n']
          },
        },
      ),
    }
  }
  expect(Expr.evalResult(test, env())).toMatchObject({ failure: { reason: 'non-finite' } })
  expect(compiled(env())).toMatchObject({ ok: false, refusal: { reason: 'non-finite' } })
})
