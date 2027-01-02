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
/** What a step says of a transition its copy did not build, whatever its parts are. */
const FORGED = /Transition: untrusted or forged/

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

it('refuses to step a transition of another copy, and to build one of its guard or its writes', async () => {
  const { a, b } = await twoCopies()
  const Bump = a.Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: s, input }) => [a.Transition.add(s.count, input.by)],
  })
  expect(Result.isSuccess(a.Transition.step(Bump, state, { by: 3 }))).toBe(true)
  expect(() => b.Transition.step(Bump, state, { by: 3 })).toThrow(FORGED)
  expect(() => b.Transition.assemble(Bump)).toThrow(/untrusted or forged keeps\.recorded/)
  // With the obligations of one the second copy built, its guard is refused, and then its writes.
  const { keeps } = b.Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: s, input }) => [b.Transition.add(s.count, input.by)],
  })
  expect(() => b.Transition.assemble({ ...Bump, keeps })).toThrow(NAMED)
  expect(() => b.Transition.assemble({ ...Bump, keeps, when: b.Expr.lit(true) })).toThrow(NAMED)
})

it('refuses a guard and a written value of another copy that hold no operator', async () => {
  const { a, b } = await twoCopies()
  const Mine = b.Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state: s }) => [b.Transition.set(s.count, 1)],
  })
  expect(Result.isSuccess(b.Transition.step(Mine, state, {}))).toBe(true)
  const writes = Mine.writes.map(write => ({ ...write, value: a.Expr.lit(1) }))
  for (const copy of [
    { ...Mine, when: a.Expr.lit(true) },
    { ...Mine, writes },
  ]) {
    expect(() => b.Transition.assemble(copy)).toThrow(NAMED)
    expect(() => b.Transition.step(copy, state, {})).toThrow(FORGED)
  }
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
  const writes = Mine.writes.map(write => ({ ...write, value: spelled(write.value) }))
  for (const copy of [
    { ...Mine, when: spelled(b.Expr.lit(true)) },
    { ...Mine, writes },
  ]) {
    expect(() => b.Transition.assemble(copy)).toThrow(TERM)
    expect(() => b.Transition.step(copy, state, {})).toThrow(FORGED)
  }
})

it('checks each raw root before writing the artifact table', async () => {
  const { a, b } = await twoCopies()
  const { noReads, tableWith } = await import('../src/artifactTable.js')
  const own = b.Path.nodeOf(b.Expr.lit(1))
  const other = a.Path.nodeOf(a.Expr.lit(1))
  expect((await Effect.runPromise(tableWith([own, own], noReads))).roots).toEqual([0, 0])
  await expect(Effect.runPromise(tableWith([own, other], noReads))).rejects.toThrow(NAMED)
})

it('writes no artifact of a term of another copy', async () => {
  const a = await load()
  const { encodeExpr, fingerprint } = await import('../src/artifact.js')
  const mine = await import('../src/index.js')
  const theirs = (await twoCopies()).b
  expect(await Effect.runPromise(encodeExpr(mine.Expr.lit(1)))).toMatchObject({
    nodes: [{ _tag: 'Lit', value: 1 }],
  })
  expect(a.Expr).toBe(mine.Expr)
  const refusal = {
    _tag: 'Refusal',
    at: 'expr',
    reason: 'unsupported',
    message: expect.stringMatching(NAMED),
  }
  for (const term of [theirs.Expr.lit(1), theirs.Num.add(1, theirs.Expr.lit(1))]) {
    await expect(Effect.runPromise(encodeExpr(term))).rejects.toMatchObject(refusal)
    await expect(Effect.runPromise(fingerprint(term))).rejects.toMatchObject(refusal)
  }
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
