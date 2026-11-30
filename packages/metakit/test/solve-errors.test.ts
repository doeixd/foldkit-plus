/** Only a failure to load z3-solver is "unavailable"; a throw from the solver or from lowering is a bug and is not hidden as a verdict. */
import { Effect, Exit, Schema } from 'effect'
import { afterEach, expect, it, vi } from 'vitest'
import { Expr, Num } from '@doeixd/metakit'
import type { Context as Z3Context } from 'z3-solver'
import { remainingBudget } from '../src/prove/solve.js'

const Row = Schema.Struct({ count: Schema.Int })
const goal = Expr.in({ row: Row }, ({ row }) => Num.gte(row.count, 0))

type Patch = (ctx: Z3Context<string>) => object

/** The real Z3 context with some members replaced; each test loads a fresh copy of the package so the memoised import does not carry over. */
const withPatchedZ3 = async (patch: Patch) => {
  vi.resetModules()
  vi.doMock('z3-solver', async importOriginal => {
    const real = await importOriginal<typeof import('z3-solver')>()
    return {
      ...real,
      init: async () => {
        const inner = await real.init()
        return {
          ...inner,
          Context: class {
            constructor(name: string) {
              const ctx = new inner.Context(name)
              return new Proxy(ctx, {
                get: (target, key) => Reflect.get(patch(target), key) ?? Reflect.get(target, key),
              })
            }
          },
        }
      },
    }
  })
  return import('../src/prove.js')
}

const run = async (Prove: typeof import('../src/prove.js')) =>
  Effect.runPromiseExit(Prove.policy({ row: Row }, goal))

afterEach(() => {
  vi.doUnmock('z3-solver')
  vi.resetModules()
})

it('a throw from solver.check is a defect, not SolverUnavailableError', async () => {
  const Prove = await withPatchedZ3(ctx => ({
    Solver: class extends ctx.Solver {
      override check(): never {
        throw new Error('check blew up')
      }
    },
  }))
  const exit = await run(Prove)
  expect(Exit.isFailure(exit) && Exit.hasDies(exit)).toBe(true)
  expect(Exit.isFailure(exit) && Exit.hasFails(exit)).toBe(false)
}, 30_000)

it('a TypeError while lowering is a defect, not an Unknown verdict', async () => {
  const Prove = await withPatchedZ3(ctx => ({
    // The goal is lowered last, into the one-argument Or over the goals; throw there, inside the lowering catch.
    Or: (...args: Array<unknown>) => {
      if (args.length === 1) throw new TypeError('lowering bug')
      return (ctx.Or as (...a: Array<unknown>) => unknown)(...args)
    },
  }))
  const exit = await run(Prove)
  expect(Exit.isFailure(exit) && Exit.hasDies(exit)).toBe(true)
}, 30_000)

it('the NUL re-check gets what the first check left, not a fresh budget', () => {
  expect(remainingBudget(10_000, 1_000, 4_000)).toBe(7_000)
  expect(remainingBudget(2_000, 1_000, 3_500)).toBeLessThan(0)
})
