import { inspect } from 'node:util'
import { Expr, Path, Verdict } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { sameAnswer } from '@doeixd/metakit/build'
import { generate, type Env } from './support/generate.js'
import { shapeCounts, shapes } from './support/shapes.js'

const seed = 20261128

it('prepared Match refuses a NUL subject before taking its fallback', async () => {
  const { text } = Path.forSchema(Schema.Struct({ text: Schema.String }))
  const expr = Expr.matchOrElse(text, { a: 1 }, 0)
  const env = { text: '\u0000' }
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))

  expect(prepared.evaluateSync(env)).toMatchObject({ reason: 'unportable', at: 'match' })
})

it('agrees across reference, prepared and residual evaluation on generated expressions', async () => {
  const pairs = generate(seed, 2_000)
  // Row 78: a reader-agreement term holds no SQL column and reads no Schema, so the
  // target's column names and a value breaking a Schema's rule do not apply.
  const drawn = shapeCounts([
    shapes.delimiterKey,
    shapes.controlText,
    shapes.pastSafeRange,
    shapes.listOfLists,
    shapes.calendarEnds,
    shapes.nullContainer,
    shapes.untakenBranch,
    shapes.partialList,
  ])
  for (const { shapes: held } of pairs) drawn.drew(...held)
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
  for (const [index, { expr, env }] of pairs.entries()) {
    const partial = partialOf(index, env)
    const reference = Result.merge(Expr.evalResult(expr, env))
    const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
    const residual = Result.merge(Expr.evalResult(Expr.residualize(expr, partial), env))
    const agrees = sameAnswer(reference, prepared) && sameAnswer(reference, residual)

    const diagnostic = agrees
      ? undefined
      : [
          `seed ${seed}, index ${index}`,
          Expr.show(expr),
          inspect({ env, partial, reference, prepared, residual }),
        ].join('\n')
    expect(agrees, diagnostic).toBe(true)
  }
}, 30_000)

/**
 * The partial environment of pair `index`: each field kept or left out by a
 * mask the seed fixes, and row 78's list known in part, each of whose
 * elements is held without its key `n` (untyped data, as from the wire).
 */
const partialOf = (index: number, env: Env) => {
  const mask = Math.imul(seed + index, 0x9e3779b1) >>> 16
  const points = env.points.map(point => ('m' in point ? { m: point.m } : {}))
  return Object.fromEntries([
    ...Object.entries(env).filter((_, field) => (mask & (1 << field)) !== 0),
    ['points', points],
  ])
}

it('holds each True and False of Expr.judge over generated predicates to evaluation', () => {
  const pairs = generate(seed, 2_000)
  // Row 78, over the predicates alone: no SQL and no Schema, as above.
  const drawn = shapeCounts([
    shapes.delimiterKey,
    shapes.controlText,
    shapes.pastSafeRange,
    shapes.listOfLists,
    shapes.calendarEnds,
    shapes.nullContainer,
    shapes.untakenBranch,
    shapes.partialList,
  ])
  const failures: Array<string> = []
  const counts = { true: 0, false: 0, refused: 0 }
  for (const [index, { judged, env, shapes: held }] of pairs.entries()) {
    if (Option.isNone(judged)) continue
    drawn.drew(...held)
    const full = Expr.evalResult(judged.value, env)
    const holds = Result.isSuccess(full) && full.success === true
    // Asked over the whole environment and over the part the mask keeps.
    for (const known of [env, partialOf(index, env)]) {
      const verdict = Expr.judge(judged.value, known)
      const agrees = Verdict.match(verdict, {
        True: () => {
          counts.true++
          return holds
        },
        False: ({ witness }) =>
          Option.match(witness, {
            onNone: () => {
              counts.false++
              return Result.isSuccess(full) && !holds
            },
            onSome: refusal => {
              counts.refused++
              return Result.isFailure(full) && sameAnswer(refusal, full.failure)
            },
          }),
        Unknown: () => true,
      })
      if (!agrees) {
        failures.push(
          [
            `seed ${seed}, index ${index}`,
            Expr.show(judged.value),
            inspect({ env, known, verdict, full }),
          ].join('\n'),
        )
      }
    }
  }
  expect(failures.slice(0, 3), `${failures.length} disagreements of Expr.judge`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
  expect(counts.true, inspect(counts)).toBeGreaterThan(100)
  expect(counts.false, inspect(counts)).toBeGreaterThan(100)
  expect(counts.refused, inspect(counts)).toBeGreaterThan(10)
}, 30_000)
