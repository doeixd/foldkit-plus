/**
 * Every target refuses a term it cannot lower with the one
 * `LowerUnsupportedError`: its own name, the lowering pass of its pipeline,
 * and a part naming the term by reference, the very node the definition holds.
 * The shared term calls a custom operation on a number its argument Schema
 * (an integer) does not take: JavaScript writes no custom operation, SQL
 * cannot tell the argument is within the Schema, and the solver models none.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Expr, Ord } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Node from '@doeixd/metakit/node'
import * as Operation from '@doeixd/metakit/operation'
import { LowerUnsupportedError, Pipeline, Target, type PassMeta } from '@doeixd/metakit/pass'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const halve = Operation.define({
  id: 'shared.halve',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const Row = Schema.Struct({ n: Schema.Number })
const positive = Expr.in({ row: Row }, ({ row }) => Ord.gt(halve(row.n), 0))

/** The call of `halve` inside `positive`: the node every refusal must name. */
const call = (() => {
  const outer = Path.nodeOf(positive)
  if (!Node.$is('Call')(outer)) throw new Error('positive is a call of Ord.gt')
  return outer.args[0]
})()

/** What every target's refusal must hold: its name, a pass of its pipeline, one part naming `call`. */
const expectShape = (
  error: unknown,
  target: { readonly id: string },
  pipeline: { readonly passes: ReadonlyArray<{ readonly meta: PassMeta }> },
) => {
  expect(error).toBeInstanceOf(LowerUnsupportedError)
  if (!(error instanceof LowerUnsupportedError)) return
  expect(error.target).toBe(target.id)
  expect(pipeline.passes.map(pass => pass.meta)).toContainEqual(error.pass)
  expect(error.parts).toHaveLength(1)
  expect(Option.getOrUndefined(error.parts[0].node)).toBe(call)
  expect(error.message.startsWith(`[${target.id}/${error.pass.id}@${error.pass.version}] `)).toBe(
    true,
  )
}

describe('every target refuses one shared term with the same LowerUnsupportedError', () => {
  it('JavaScript', () => {
    const pipeline = Target.capability(Compile.jsTarget, 'lowerExpr')
    const lowered = Pipeline.runSync(pipeline, Path.nodeOf(positive))
    expectShape(Result.isFailure(lowered) && lowered.failure, Compile.jsTarget, pipeline)
  })

  it('SQL', () => {
    const pipeline = Target.capability(Sql.sqlTarget, 'lowerExpr')
    const lowered = Pipeline.runSync(pipeline, {
      node: Path.nodeOf(positive),
      options: undefined,
      observe: 'truth',
    })
    expectShape(Result.isFailure(lowered) && lowered.failure, Sql.sqlTarget, pipeline)
  })

  it('the solver', async () => {
    const pipeline = Prove.z3Target.capabilities.prove
    const answered = await Effect.runPromise(
      Effect.result(
        Pipeline.runEffect(pipeline, {
          slices: [[['row'], Row]],
          given: [],
          goals: [Path.nodeOf(positive)],
          timeoutMs: 10_000,
        }),
      ),
    )
    expectShape(Result.isFailure(answered) && answered.failure, Prove.z3Target, pipeline)
  })

  it('the doors that throw or answer give the same refusal: Compile throws it, Sql fails with it', () => {
    const thrown = (() => {
      try {
        Compile.expr(positive)
      } catch (error) {
        return error
      }
    })()
    expectShape(thrown, Compile.jsTarget, Target.capability(Compile.jsTarget, 'lowerExpr'))
    const where = Sql.toWhere(positive)
    expectShape(
      Result.isFailure(where) && where.failure,
      Sql.sqlTarget,
      Target.capability(Sql.sqlTarget, 'lowerExpr'),
    )
  })
})
