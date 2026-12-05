import { inspect } from 'node:util'
import { Arr, Eq, Expr, Node, Opt, Num, Path, Verdict } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { sameAnswer } from '@doeixd/metakit/build'
import { Follows, generate, type Env } from './support/generate.js'
import { shapeCounts, shapes } from './support/shapes.js'

const seed = 20261128

it('prepared Match refuses a NUL subject before taking its fallback', async () => {
  const { text } = Path.forSchema(Schema.Struct({ text: Schema.String }))
  const expr = Expr.matchOrElse(text, { a: 1 }, 0)
  const env = { text: '\u0000' }
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))

  expect(prepared.evaluateSync(env)).toMatchObject({ reason: 'unportable', at: 'match' })
})

it('prepared Match agrees with the reference on a record subject', async () => {
  const Subject = Schema.Struct({ direct: Schema.String, optional: Schema.Option(Schema.String) })
  const Env = Schema.Struct({ subject: Subject })
  const { subject } = Path.forSchema(Env)
  const expr = Expr.fromNode<typeof Env.Type, number>(
    Node.Match({ on: subject.node, cases: [], otherwise: Option.some(Expr.lit(0).node) }),
  )
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))
  const clean = { direct: 'clean', optional: Option.none<string>() }
  expect(prepared.evaluateSync({ subject: clean })).toBe(0)

  // Generated: a Match over the record, alone or under an operator, in a record holding
  // or lacking NUL text, held to the reference.
  type Env = typeof Env.Type
  const shape = shapes.matchRecordNul
  const drawn = shapeCounts([shape])
  const random = mulberry32(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const nulTexts: ReadonlyArray<string> = shape.values
  const text = () => pick(['clean', '', ...nulTexts])
  const match = (fallback: Expr.Expr<Env, number>) =>
    Expr.fromNode<Env, number>(
      Node.Match({ on: subject.node, cases: [], otherwise: Option.some(fallback.node) }),
    )
  for (let n = 0; n < 200; n++) {
    const record = { direct: text(), optional: pick([Option.none<string>(), Option.some(text())]) }
    const held = [record.direct, ...Option.toArray(record.optional)].some(each =>
      nulTexts.includes(each),
    )
    const fallback = pick([Expr.lit(0), Expr.lit(7)])
    const generated = pick([
      match(fallback),
      Num.add(match(fallback), 1),
      Expr.when(Expr.lit(true), { then: match(fallback), else: fallback }),
    ])
    const env = { subject: record }
    if (held) drawn.drew(shape)
    const reference = Result.merge(Expr.evalResult(generated, env))
    if (held) expect(reference).toMatchObject({ reason: 'unportable', at: 'match' })
    expect(
      sameAnswer(
        reference,
        (await Effect.runPromise(Interpreter.prepare(generated))).evaluateSync(env),
      ),
      `${Expr.show(generated)} over ${inspect(env)}`,
    ).toBe(true)
  }
  expect(drawn.missing()).toEqual([])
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
    shapes.partialRelated,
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

it("agrees across readers on a list read and written at a computed index (row 78's computedIndex)", async () => {
  const Indexed = Schema.Struct({
    list: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
    index: Schema.NullOr(Schema.Number),
    value: Schema.NullOr(Schema.Int),
  })
  const $ = Path.forSchema(Indexed)
  const indexes: ReadonlyArray<number | null> = shapes.computedIndex.values
  const lists = [null, [], [7], [1, null, 3]]
  const random = mulberry32(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const index = () =>
    pick<Expr.Expr<typeof Indexed.Type, number | null>>([
      $.index,
      Expr.lit(pick(indexes.filter(each => each !== null))),
      Num.add($.index, 1),
    ])
  type Env = typeof Indexed.Type
  const predicates = (): Expr.Expr<Env, boolean | null> =>
    pick<() => Expr.Expr<Env, boolean | null>>([
      () => Eq.is(Arr.at($.list, index()), $.value),
      () => Opt.isNone(Arr.at($.list, index())),
      () => Eq.equals(Arr.count(Arr.with($.list, index(), 0)), 2),
    ])()
  const terms = (): readonly [
    Expr.Expr<Env, unknown>,
    Option.Option<Expr.Expr<Env, boolean | null>>,
  ] =>
    pick<() => readonly [Expr.Expr<Env, unknown>, Option.Option<Expr.Expr<Env, boolean | null>>]>([
      () => [Arr.at($.list, index()), Option.none()],
      () => [Arr.with($.list, index(), $.value), Option.none()],
      () => [Arr.at(Arr.with($.list, index(), $.value), index()), Option.none()],
      () => [Opt.getOrElse(Arr.at($.list, index()), $.value), Option.none()],
      () => {
        const asked = predicates()
        return [asked, Option.some(asked)]
      },
    ])()
  const drawn = shapeCounts([shapes.computedIndex])
  const failures: Array<string> = []
  for (let n = 0; n < 600; n++) {
    const env = { list: pick(lists), index: pick(indexes), value: pick([null, 0, 3]) }
    const [expr, asked] = terms()
    drawn.drew(shapes.computedIndex)
    const reference = Result.merge(Expr.evalResult(expr, env))
    const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
    const partials = [{ list: env.list }, { index: env.index }, { value: env.value }, {}]
    const residuals = partials.map(known =>
      Result.merge(Expr.evalResult(Expr.residualize(expr, known), env)),
    )
    const judged = Option.toArray(asked).flatMap(predicate =>
      partials.map(known => {
        const value = Result.merge(Expr.evalResult(predicate, env))
        return Verdict.match(Expr.judge(predicate, known), {
          True: () => value === true,
          False: ({ witness }) =>
            Option.match(witness, {
              onNone: () => value === false || value === null,
              onSome: refusal => Node.isRefusal(value) && sameAnswer(refusal, value),
            }),
          Unknown: () => true,
        })
      }),
    )
    const agrees =
      sameAnswer(reference, prepared) &&
      residuals.every(residual => sameAnswer(reference, residual)) &&
      judged.every(Boolean)
    if (!agrees) {
      failures.push(
        [Expr.show(expr), inspect({ env, reference, prepared, residuals, judged })].join('\n'),
      )
    }
  }
  expect(failures.slice(0, 3), `${failures.length} disagreements`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
}, 30_000)

/** Mulberry32, the generator `support/generate.ts` draws with. */
const mulberry32 = (start: number) => {
  let state = start
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The partial environment of pair `index`: each field kept or left out by a
 * mask the seed fixes, row 78's list known in part, each of whose elements
 * is held without its key `n` (untyped data, as from the wire), and its
 * related-rows record known in part, under an owner row held whole or not.
 */
const partialOf = (index: number, env: Env) => {
  const mask = Math.imul(seed + index, 0x9e3779b1) >>> 16
  const points = env.points.map(point => ('m' in point ? { m: point.m } : {}))
  return Object.fromEntries([
    ...Object.entries(env).filter((_, field) => (mask & (1 << field)) !== 0),
    ['points', points],
    ['owner', ownerInPart(index, env)],
  ])
}

const segment = Node.relatedSegment(Follows.name)

/** `env`'s owner row with its related rows held without `rows`, without `whole`, or each without `n`, by `index`. */
const ownerInPart = (index: number, env: Env) => {
  const slot = new Map(Object.entries(env.owner)).get(segment)
  const record = new Map(slot !== null && typeof slot === 'object' ? Object.entries(slot) : [])
  const rows = record.get('rows')
  const held = [
    { rows },
    { whole: record.get('whole') },
    { rows: Array.isArray(rows) ? rows.map(() => ({})) : rows, whole: record.get('whole') },
    { rows: Array.isArray(rows) ? rows.slice(0, 1) : rows, whole: false },
  ][index % 4]
  return { ...(index % 2 === 0 ? { id: env.owner.id } : {}), [segment]: held }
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
    shapes.partialRelated,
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
