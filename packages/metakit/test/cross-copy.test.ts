/**
 * A term is one this copy of the package made (`term.ts`). An application holds one copy, since
 * MetaKit is a peer dependency; a term of a second copy is refused by name, never read as a value
 * or run, by the reader and by the builder that meets it.
 */
import { Effect, Result, Schema } from 'effect'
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

const state: typeof State.Type = {
  items: [{ id: 'a', n: 2, done: true }],
  count: 4,
  owner: { name: 'ada' },
}
const env = { state }
const NAMED =
  /did not make.*another copy of @doeixd\/metakit made \(is it installed or loaded twice\?\)/

it('refuses to evaluate a term, a fold or a path of another copy, which its own copy answers', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  type Term = import('../src/index.js').Expr.Expr<typeof env, unknown>
  const terms: ReadonlyArray<Term> = [
    a.Num.add(s.count, 3),
    a.Arr.any(s.items, each => each.done),
    s.owner.name,
  ]
  for (const expr of terms) {
    expect(Result.isSuccess(a.Expr.evalResult(expr, env))).toBe(true)
    const other = b.Expr.evalResult(expr, env)
    expect(Result.isFailure(other) && other.failure.reason).toBe('unsupported')
    expect(Result.isFailure(other) && other.failure.detail).toMatch(NAMED)
    expect(() => b.Expr.evaluate(expr, env)).toThrow()
    expect(b.Expr.isExpr(expr)).toBe(false)
  }
  expect(b.Expr.holds(a.Num.gte(s.count, 0), env)).toBe(false)
  expect(b.Path.isPath(s.count)).toBe(false)
})

it('refuses to step a transition of another copy, at its guard and at its writes', async () => {
  const { a, b } = await twoCopies()
  const Bump = a.Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: s, input }) => [a.Transition.add(s.count, input.by)],
  })
  expect(Result.isSuccess(a.Transition.step(Bump, state, { by: 3 }))).toBe(true)
  const other = b.Transition.step(Bump, state, { by: 3 })
  const why = Result.isFailure(other) ? other.failure.why : undefined
  expect(why?._tag === 'GuardRefused' && why.refusal.detail).toMatch(NAMED)
  // Its guard replaced by one of the second copy's, the writes are still the first copy's.
  const guarded = b.Transition.step({ ...Bump, when: b.Expr.lit(true) }, state, { by: 3 })
  expect(Result.isFailure(guarded) && guarded.failure.why._tag).toBe('Evaluation')
})

it('refuses a guard and a written value of another copy that hold no operator', async () => {
  const { a, b } = await twoCopies()
  const Mine = b.Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state: s }) => [b.Transition.set(s.count, 1)],
  })
  expect(Result.isSuccess(b.Transition.step(Mine, state, {}))).toBe(true)
  const guarded = b.Transition.step({ ...Mine, when: a.Expr.lit(true) }, state, {})
  const guard = Result.isFailure(guarded) ? guarded.failure.why : undefined
  expect(guard?._tag === 'GuardRefused' && guard.refusal.detail).toMatch(NAMED)
  const writes = Mine.writes.map(write => ({ ...write, value: a.Expr.lit(1) }))
  const written = b.Transition.step({ ...Mine, writes }, state, {})
  expect(JSON.stringify(written)).toMatch(NAMED)
})

it('refuses a guard and a written value that hold a node of this copy and are no term', async () => {
  const { b } = await twoCopies()
  const Mine = b.Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state: s }) => [b.Transition.set(s.count, 1)],
  })
  const TERM = /an expression this copy of MetaKit did not make/
  // A copy of a term has its node and its marks, and was not made.
  const spelled = <T extends object>(term: T): T => ({ ...term })
  const guarded = b.Transition.step({ ...Mine, when: spelled(b.Expr.lit(true)) }, state, {})
  expect(JSON.stringify(guarded)).toMatch(TERM)
  const writes = Mine.writes.map(write => ({ ...write, value: spelled(write.value) }))
  expect(JSON.stringify(b.Transition.step({ ...Mine, writes }, state, {}))).toMatch(TERM)
})

it('writes no artifact of a term of another copy', async () => {
  const a = await load()
  const { encodeExpr } = await import('../src/artifact.js')
  const mine = await import('../src/index.js')
  const theirs = (await twoCopies()).b
  expect(await Effect.runPromise(encodeExpr(mine.Expr.lit(1)))).toMatchObject({
    nodes: [{ _tag: 'Lit', value: 1 }],
  })
  expect(a.Expr).toBe(mine.Expr)
  for (const term of [theirs.Expr.lit(1), theirs.Num.add(1, theirs.Expr.lit(1))])
    await expect(Effect.runPromise(encodeExpr(term))).rejects.toThrow(NAMED)
})

it('refuses to build on a path or a term of another copy', async () => {
  const { a, b } = await twoCopies()
  const { state: s } = a.Path.forEnv({ state: State })
  expect(() => b.Num.add(a.Num.add(s.count, 1), 1)).toThrow(NAMED)
  expect(() => b.Num.add(1, s.count)).toThrow(NAMED)
  expect(() =>
    b.Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state: own }) => [b.Transition.set(own.count, s.count)],
    }),
  ).toThrow(NAMED)
})
