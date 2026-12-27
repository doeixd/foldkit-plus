/**
 * The domain of a prover's answer (`covers`): the values a Schema admits
 * that are plain data in their declared form. A boundary state outside it is
 * one evaluation refuses by name, so no `True` is claimed of a value
 * evaluation would answer of: each such state of the provers' boundary
 * families is checked here against the predicates its family draws, but
 * those the whole check refuses and evaluation still answers of, each listed
 * with why. Every prover entry point asks the one `covers` whether a witness
 * is in the domain and whether a value a replay gave left it (#891).
 */
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { outside } from '../src/abstract/replay.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import { valid } from '../src/prove/witness.js'
import { show } from './support/holdLaw.js'
import { seeded } from './support/holdLawCases.js'
import { boundaryFamilies, outsideTheDomain } from './support/proverBoundaryCases.js'

/** States outside the domain that evaluation answers of without refusing, each to be filed. */
const answeredAnyway: ReadonlyArray<{
  readonly family: string
  readonly state: RegExp
  readonly why: string
}> = [
  {
    family: 'optionExtraKey',
    state: /"o":\{"Option":"Some","value":1,"extra"/,
    why: "an Effect Some with an extra own key at an `Option` place: the whole check refuses it (`loweredCopy`'s Option copy takes `value` alone), evaluation reads its value",
  },
  {
    family: 'extraKeys',
    state: /"a":\{"x":1,"y":/,
    why: 'a struct holding a key its Schema does not declare: not part of the declared form, so the domain excludes it, while evaluation reads the fields it declares',
  },
  {
    family: 'extraKeys',
    state: /"a":\{"class":"Point",/,
    why: 'an instance of a class where a struct is declared: `Schema.is` admits it, the domain holds plain data alone, and evaluation reads the fields the struct declares',
  },
]

describe('a key the Schema does not declare', () => {
  const Row = Schema.Struct({ x: Schema.Int })
  const S = Schema.Struct({
    a: Row,
    rows: Schema.Array(Row),
    maybe: Schema.Option(Row),
    tags: Schema.Record(Schema.String, Schema.Int),
  })
  const plain = { a: { x: 1 }, rows: [{ x: 2 }], maybe: Option.some({ x: 3 }), tags: { t: 1 } }
  const inDomain = covers(S)

  it('is outside the domain at any depth, where evaluation still reads it', () => {
    expect(inDomain(plain)).toBe(true)
    for (const state of [
      { ...plain, extra: 1 },
      { ...plain, a: { x: 1, y: 2 } },
      { ...plain, rows: [{ x: 2, y: NaN }] },
      { ...plain, maybe: Option.some({ x: 3, y: 'a' }) },
    ]) {
      expect(Schema.is(S)(state), show(state)).toBe(true)
      expect(inDomain(state), show(state)).toBe(false)
    }
    const { a } = Path.from(S)
    expect(Expr.evalResult(Eq.is(a, a), { ...plain, a: { x: 1, y: 2 } })).toEqual(
      Result.succeed(true),
    )
  })

  it("is inside it where a record's index signature declares it", () => {
    expect(inDomain({ ...plain, tags: { t: 1, u: 2 } })).toBe(true)
  })
})

const X = Schema.Struct({ x: Schema.Int })
const XY = Schema.Struct({ x: Schema.Int, y: Schema.Int })

/** Values `Schema.is` admits that are outside the domain, each beside one inside it. */
const admittedOutside = [
  { label: 'an undeclared key', schema: X, outsider: { x: 1, y: 2 }, insider: { x: 1 } },
  {
    label: 'an undeclared key one struct down',
    schema: Schema.Struct({ a: X }),
    outsider: { a: { x: 1, y: 2 } },
    insider: { a: { x: 1 } },
  },
  {
    label: 'an Effect Option where none is declared',
    schema: Schema.Struct({ value: Schema.Int }),
    outsider: Option.some(1),
    insider: { value: 1 },
  },
  // A place that declares no Option but admits one (#913): the `'value'` read refuses it there.
  {
    label: 'an Effect Option at an Unknown place',
    schema: Schema.Struct({ a: Schema.Unknown }),
    outsider: { a: Option.some(1) },
    insider: { a: 1 },
  },
  {
    label: 'an Effect Option inside an Unknown value',
    schema: Schema.Struct({ a: Schema.Unknown }),
    outsider: { a: { b: [Option.none()] } },
    insider: { a: { b: [null] } },
  },
  {
    label: 'an Effect Option in a list at an Unknown place',
    schema: Schema.Struct({ a: Schema.Unknown }),
    outsider: { a: [1, Option.some(1)] },
    insider: { a: [1, 1] },
  },
  {
    label: 'an Effect Option at an Any place',
    schema: Schema.Struct({ a: Schema.Any }),
    outsider: { a: Option.none() },
    insider: { a: null },
  },
  {
    label: 'an Effect Option at an object place',
    schema: Schema.Struct({ a: Schema.ObjectKeyword }),
    outsider: { a: Option.some(1) },
    insider: { a: { value: 1 } },
  },
  {
    label: "an Effect Option as an index signature's Unknown value",
    schema: Schema.Record(Schema.String, Schema.Unknown),
    outsider: { k: Option.some(1) },
    insider: { k: 1 },
  },
  {
    label: "an Effect Option inside an Option's Unknown value",
    schema: Schema.Struct({ a: Schema.Option(Schema.Unknown) }),
    outsider: { a: Option.some(Option.some(1)) },
    insider: { a: Option.some(1) },
  },
] as const

/** A solver that names `env` for every problem, so each entry point's replay alone decides. */
const namesOnly = (env: unknown) =>
  Layer.succeed(Prove.Solver, {
    name: 'fixture',
    encoding: 'fixture',
    solve: () => Effect.succeed(Prove.SolverAnswer.Sat({ env, flat: {} })),
  })

const unreplayed = (verdict: Verdict.Verdict<unknown>) =>
  Verdict.isUnknown(verdict) &&
  Option.exists(verdict.obligation, each => each.kind === 'unreplayed')

describe('every prover entry point asks the one domain (#891)', () => {
  it.each(admittedOutside)('admits no witness holding $label, as covers does', row => {
    expect(Schema.is(row.schema)(row.outsider)).toBe(true)
    for (const [value, inside] of [
      [row.outsider, false],
      [row.insider, true],
    ] as const) {
      expect(covers(row.schema)(value), show(value)).toBe(inside)
      expect(valid([[['v'], row.schema]], { v: value }), show(value)).toBe(inside)
      expect(outside(row.schema)(value), show(value)).toBe(!inside)
    }
  })

  // Each ensures below, n * n is not 4, fails at this n alone.
  const ensuresFails = 2

  it.each(admittedOutside)('replays no witness holding $label: Prove.transition', async row => {
    const state = Schema.Struct({ r: row.schema, n: Schema.Int })
    const keep = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, state.n)],
      ensures: ({ next }) => Bool.not(Eq.is(Num.mul(next.n, next.n), 4)),
    })
    const prove = (r: unknown) =>
      Effect.runPromise(
        Prove.transition(state, keep).pipe(
          Effect.provide(namesOnly({ state: { r, n: ensuresFails }, input: {}, supplied: {} })),
        ),
      )
    expect(Verdict.isFalse(await prove(row.insider))).toBe(true)
    expect(unreplayed(await prove(row.outsider))).toBe(true)
  })

  it.each(admittedOutside)('replays no witness holding $label: Prove.fn', async row => {
    const fn = Fn.make({ r: row.schema, n: Schema.Int }, ({ n }) => n).ensures(({ result }) =>
      Bool.not(Eq.is(Num.mul(result, result), 4)),
    )
    const prove = (r: unknown) =>
      Effect.runPromise(
        Prove.fn(fn).pipe(Effect.provide(namesOnly({ params: { r, n: ensuresFails } }))),
      )
    expect(Verdict.isFalse(await prove(row.insider))).toBe(true)
    expect(unreplayed(await prove(row.outsider))).toBe(true)
  })

  // A write stores the fields its place declares (#915), so a step from a start in the domain
  // leaves none outside it: the copy that once added `y` to `r` is no counterexample.
  it('finds the state after a struct copied onto a narrower place in the domain', async () => {
    const state = Schema.Struct({ r: X, s: XY, n: Schema.Int })
    const widen = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, state.s)],
      ensures: ({ next }) => Bool.not(Eq.is(Num.mul(next.n, next.n), 4)),
    })
    const before = { r: { x: 1 }, s: { x: 1, y: 2 }, n: 3 }
    const stepped = Transition.step(widen, before, {})
    expect(Result.isSuccess(stepped) && covers(state)(stepped.success.state)).toBe(true)
    const verdict = await Effect.runPromise(
      Prove.transition(state, widen).pipe(
        Effect.provide(namesOnly({ state: before, input: {}, supplied: {} })),
      ),
    )
    expect(unreplayed(verdict)).toBe(true)
  })

  it('counts an upcast input holding an undeclared key against Prove.machineMigration', async () => {
    const S = Schema.Struct({ n: Schema.Int })
    const from = Machine.make({
      state: S,
      transitions: { Wide: Transition.make({ state: S, input: XY, apply: () => [] }) },
    })
    const to = Machine.make({
      state: S,
      transitions: { Narrow: Transition.make({ state: S, input: X, apply: () => [] }) },
    })
    const migration = Migration.machine({
      from,
      to,
      state: Migration.make({
        from: S,
        to: S,
        transform: ({ from }) => Migration.carry(from, S, {}),
      }),
      commands: ({ from, to }) => [
        Migration.upcast(from.Wide, to.Narrow, { input: ({ input }) => input }),
      ],
    })
    const prove = (input: unknown) =>
      Effect.runPromise(
        Prove.machineMigration(migration).pipe(
          Effect.provide(namesOnly({ state: { n: 1 }, input, supplied: {} })),
        ),
      )
    const fitOf = (report: Prove.MachineMigrationReport) =>
      Option.getOrThrow(report.arms[0]!.inputFit)
    expect(Verdict.isFalse(fitOf(await prove({ x: 1, y: 2 })))).toBe(true)
  })
})

describe('the domain of an answer', () => {
  it('holds no state drawn in a shape outside it, and draws each such shape', () => {
    const inside = new Map<unknown, number>()
    const outside = new Map<unknown, number>()
    const count = (into: Map<unknown, number>, shapes: ReadonlyArray<unknown>) => {
      for (const shape of new Set(shapes)) into.set(shape, (into.get(shape) ?? 0) + 1)
    }
    for (const family of boundaryFamilies(seeded(1))) {
      family()(c => {
        for (const held of c.states) count(inside, held.shapes)
        for (const held of c.outside) count(outside, held.shapes)
      })
    }
    for (const shape of outsideTheDomain) {
      expect(inside.get(shape) ?? 0, shape.label).toBe(0)
      expect(outside.get(shape) ?? 0, shape.label).toBeGreaterThan(0)
    }
  })

  it('holds the boundary states outside it that evaluation refuses by name', () => {
    const found = new Set<(typeof answeredAnyway)[number]>()
    let refused = 0
    for (const family of boundaryFamilies(seeded(1))) {
      family()(c => {
        const p = Path.from(c.schema)
        for (const { state } of c.outside) {
          const reasons = c.atoms.flatMap(atom => {
            const answer = Expr.evalResult(atom(p), state)
            return Result.isFailure(answer) ? [answer.failure.reason] : []
          })
          if (reasons.includes('unsupported')) {
            refused++
            continue
          }
          const known = answeredAnyway.find(
            each => each.family === c.family && each.state.test(show(state)),
          )
          expect(
            known,
            `${c.family}: ${show(state)} is outside the domain and answered`,
          ).toBeDefined()
          if (known !== undefined) found.add(known)
        }
      })
    }
    expect(refused).toBeGreaterThan(0)
    expect(
      answeredAnyway.filter(each => !found.has(each)),
      'a state no longer answered outside the domain: drop its entry',
    ).toEqual([])
  })
})
