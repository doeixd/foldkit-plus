/**
 * A term built by one copy of the package is answered by another, as when a page bundles two
 * copies. Each case builds in copy A, answers in copy B, and compares with A's own answer.
 */
import { Result, Schema } from 'effect'
import { expect, it, vi } from 'vitest'

type Copy = typeof import('../src/index.js')

const load = async (): Promise<Copy> => {
  vi.resetModules()
  return import('../src/index.js')
}

const twoCopies = async () => {
  const a = await load()
  const b = await load()
  expect(b.Expr, 'two module instances').not.toBe(a.Expr)
  return { a, b }
}

const Item = Schema.Struct({ id: Schema.String, n: Schema.Int, done: Schema.Boolean })
const State = Schema.Struct({
  items: Schema.Array(Item),
  count: Schema.Int,
  owner: Schema.Struct({ name: Schema.String }),
})
type State = typeof State.Type

const state: State = {
  items: [
    { id: 'a', n: 2, done: true },
    { id: 'b', n: 5, done: false },
  ],
  count: 4,
  owner: { name: 'ada' },
}

it('answers a plain term with an op the way the copy that built it does', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  const expr = a.Num.add(s.count, 3)
  const env = { state }
  const own = a.Expr.evalResult(expr, env)
  const other = b.Expr.evalResult(expr, env)
  expect(Result.isSuccess(own)).toBe(true)
  expect(other).toEqual(own)
  expect(Result.isSuccess(other) && other.success).toBe(7)
  expect(b.Expr.isExpr(expr)).toBe(true)
})

it('answers a fold over rows the way the copy that built it does', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  const env = { state }
  const folds = [a.Arr.any(s.items, each => each.done), a.Arr.every(s.items, each => each.done)]
  for (const expr of folds) {
    const own = a.Expr.evalResult(expr, env)
    expect(Result.isSuccess(own)).toBe(true)
    expect(b.Expr.evalResult(expr, env)).toEqual(own)
  }
  expect(
    Result.isSuccess(b.Expr.evalResult(folds[0]!, env)) && b.Expr.evaluate(folds[0]!, env),
  ).toBe(true)
  expect(b.Expr.evaluate(folds[1]!, env)).toBe(false)
})

it('reads a path the way the copy that built it does', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  const env = { state }
  const ref = s.owner.name
  const own = a.Expr.evalResult(ref, env)
  expect(b.Expr.evalResult(ref, env)).toEqual(own)
  expect(b.Expr.evaluate(s.count, env)).toBe(4)
  expect(b.Expr.evaluate(ref, env)).toBe('ada')
})

it('steps a transition the way the copy that built it does', async () => {
  const { a, b } = await twoCopies()
  const Bump = a.Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: s, input }) => [a.Transition.add(s.count, input.by)],
  })
  const own = a.Transition.step(Bump, state, { by: 3 })
  const other = b.Transition.step(Bump, state, { by: 3 })
  expect(Result.isSuccess(own)).toBe(true)
  expect(other).toEqual(own)
  expect(Result.isSuccess(other) && other.success.state.count).toBe(7)
})

it('takes a path and a term made by one copy into a term built by the other', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  const env = { state }
  expect(b.Path.isPath(s.count)).toBe(true)
  const expr = b.Num.add(a.Num.add(s.count, 1), s.count)
  expect(a.Expr.evalResult(expr, env)).toEqual(b.Expr.evalResult(expr, env))
  expect(a.Expr.evaluate(expr, env)).toBe(9)
  const Bump = b.Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: own, input }) => [b.Transition.add(own.count, b.Num.sub(s.count, input.by))],
  })
  const stepped = a.Transition.step(Bump, state, { by: 3 })
  expect(Result.isSuccess(stepped) && stepped.success.state.count).toBe(5)
})
