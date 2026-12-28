/**
 * A value is in the domain of an answer (`covers`) where its Schema admits it
 * as it is held and as a step reads it. Small Schemas are drawn (literals,
 * patterns, lengths, unions, `NullOr`, optional keys, records, sets, keyed
 * lists), with values holding a lone surrogate, `-0`, `NaN` and each absence,
 * and steps that copy a place, copy a part of it, take it from the input or
 * write a literal. A step a reader answers `True` for is refused as `Invalid`
 * from no covered start; and a value the Schema admits is left out only where
 * a copy of it, or of a part, is refused.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Sets, Transition } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import { declaredCheck, domainCheck } from '../src/abstract/domain.js'
import { outside } from '../src/abstract/replay.js'
import { show } from './support/holdLaw.js'
import { seeded } from './support/holdLawCases.js'

const lone = '\uD800'
const replacement = '\uFFFD'
const mark = Symbol('mark')
type Field = Schema.Codec<unknown>
type Ref = Expr.Expr<unknown, unknown>

/** A drawn place: values to hold there, some of which its Schema refuses, and the parts a step can copy alone. */
interface Place {
  readonly name: string
  readonly field: Field
  readonly values: ReadonlyArray<unknown>
  readonly parts: (at: Ref) => ReadonlyArray<Ref>
  /** Whether the place holds text a pattern or a literal tells from its replacement. */
  readonly tells: boolean
}

const texts = ['', 'a', lone, replacement, `a${lone}`, 'abc']
const numbers = [0, -0, 1, -1, NaN]
const alone = () => []
const scalar = (
  name: string,
  field: Field,
  values: ReadonlyArray<unknown>,
  tells = false,
): Place => ({ name, field, values, parts: alone, tells })

const scalars: ReadonlyArray<Place> = [
  scalar('lone', Schema.Literal(lone), texts, true),
  scalar('a or lone', Schema.Literals(['a', lone]), texts, true),
  scalar('lone or its replacement', Schema.Literals([lone, replacement]), texts),
  scalar('no replacement', Schema.String.check(Schema.isPattern(/^[^\uFFFD]*$/)), texts, true),
  scalar(
    'refuses the replacement',
    Schema.String.check(Schema.makeFilter((text: string) => !text.includes(replacement))),
    texts,
    true,
  ),
  scalar('letters', Schema.String.check(Schema.isPattern(/^[a-z]*$/)), texts),
  scalar('at most 2', Schema.String.check(Schema.isMaxLength(2)), texts),
  scalar('at least 1', Schema.String.check(Schema.isMinLength(1)), texts),
  scalar('String', Schema.String, texts),
  scalar('literal -0', Schema.Literal(-0), numbers),
  scalar('Int', Schema.Int, numbers),
  scalar('Number', Schema.Number, numbers),
  scalar(
    'only -0 or above 0',
    Schema.Number.check(Schema.makeFilter((n: number) => Object.is(n, -0) || n > 0)),
    numbers,
    true,
  ),
  scalar('Boolean', Schema.Boolean, [true, false]),
]

type Random = () => number
const one = <A>(random: Random, from: ReadonlyArray<A>): A =>
  from[Math.floor(random() * from.length)]!

const wrappers: ReadonlyArray<(inner: Place, other: Place) => Place> = [
  inner => ({
    ...inner,
    name: `NullOr(${inner.name})`,
    field: Schema.NullOr(inner.field),
    values: [null, ...inner.values],
    parts: alone,
  }),
  inner => ({
    ...inner,
    name: `UndefinedOr(${inner.name})`,
    field: Schema.UndefinedOr(inner.field),
    values: [undefined, ...inner.values],
    parts: alone,
  }),
  inner => ({
    ...inner,
    name: `Option(${inner.name})`,
    field: Schema.Option(inner.field),
    values: [Option.none(), ...inner.values.map(Option.some)],
    parts: alone,
  }),
  (inner, other) => ({
    name: `Union(${inner.name}, ${other.name})`,
    field: Schema.Union([inner.field, other.field]),
    values: [...inner.values, ...other.values],
    parts: alone,
    tells: inner.tells || other.tells,
  }),
  (inner, other) => ({
    name: `Struct(${inner.name}, optional ${other.name})`,
    field: Schema.Struct({ a: inner.field, o: Schema.optionalKey(other.field) }),
    values: [
      ...inner.values.map(a => ({ a })),
      ...inner.values.flatMap(a => other.values.map(o => ({ a, o }))),
    ],
    // cast: the place is a struct holding `a` and `o`
    parts: at => {
      const { a, o } = at as unknown as Record<'a' | 'o', Ref>
      return [a, o]
    },
    tells: inner.tells || other.tells,
  }),
  inner => ({
    ...inner,
    name: `Array(${inner.name})`,
    field: Schema.Array(inner.field),
    values: [[], ...inner.values.map(each => [each])],
    parts: alone,
  }),
  inner => ({
    ...inner,
    name: `Record(${inner.name})`,
    field: Schema.Record(Schema.String, inner.field),
    values: [
      {},
      ...inner.values.flatMap(each => [
        { k: each },
        { [lone]: each },
        { [lone]: each, [replacement]: each },
        { [replacement]: each, [lone]: each },
      ]),
    ],
    parts: alone,
  }),
  inner => ({
    ...inner,
    name: `Set(${inner.name})`,
    field: Sets.of(inner.field) as Field,
    values: [new Set(), ...inner.values.map(each => new Set([each]))],
    parts: alone,
  }),
]

const drawn = (random: Random): Place => {
  const depth = Math.floor(random() * 3)
  let place = one(random, scalars)
  for (let at = 0; at < depth; at++) {
    const next = one(random, wrappers)(place, one(random, scalars))
    // A path refuses an Option of an Option by name.
    if (!/Option.*Option/.test(next.name)) place = next
  }
  return place
}

const Rows = Arr.keyed(
  Schema.Struct({ id: Schema.Int, t: Schema.Literals(['a', lone]) }),
  row => row.id,
)

interface Step {
  readonly name: string
  readonly of: Transition.Transition<any, any, any, any>
}

const stepsOf = (place: Place) => {
  const State = Schema.Struct({ x: place.field, y: place.field, b: Schema.Boolean })
  const Input = Schema.Struct({ v: place.field })
  // The writes are drawn, so their types are not the ones a call site would infer.
  const step = (
    name: string,
    writes: (state: any, input: any) => ReadonlyArray<unknown>,
  ): Step => ({
    name: `${place.name}: ${name}`,
    of: Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => writes(state, input) as never,
    }),
  })
  const partsHere = place.parts({ a: undefined, o: undefined } as never).length
  const copies = [
    step('x := x', state => [Transition.set(state.x, state.x)]),
    ...Array.from({ length: partsHere }, (_, at) =>
      step(`part ${at} of x := itself`, state => {
        const part = place.parts(state.x)[at]!
        return [Transition.set(part as never, part as never)]
      }),
    ),
  ]
  return {
    State,
    Input,
    copies,
    all: [
      ...copies,
      step('y := x', state => [Transition.set(state.y, state.x)]),
      step('x := input.v', (state, input) => [Transition.set(state.x, input.v)]),
      step('b := true', state => [Transition.set(state.b, true as never)]),
    ],
  }
}

const refusedInvalid = (step: Step, state: unknown, input: unknown): boolean => {
  const result = Transition.step(step.of, state, input, {})
  return Result.isFailure(result) && result.failure.why._tag === 'Invalid'
}

const seeds = Array.from({ length: 160 }, (_, seed) => seed)
/** The solver is asked of one place in eight; the checker of every one. */
const solved = (seed: number) => seed % 8 === 0

describe('a value is covered as it is held and as it is read', () => {
  it('no step a reader answers True for is refused as Invalid from a covered start', async () => {
    const counts = { checked: 0, solved: 0, leftOut: 0, kept: 0 }
    for (const seed of seeds) {
      const place = drawn(seeded(seed))
      const { State, Input, all } = stepsOf(place)
      const inDomain = covers(place.field)
      const values = place.values.filter(value => inDomain(value))
      counts.kept += values.length
      counts.leftOut += place.values.filter(
        value => Schema.is(place.field)(value) && !inDomain(value),
      ).length
      const first = values[0]
      if (first === undefined) continue
      for (const step of all) {
        const answers = [Abstract.checkTransition(State, step.of)._tag]
        if (solved(seed)) {
          const proved = await Effect.runPromise(
            Prove.transition(State, step.of, { timeoutMs: 5_000 }),
          )
          answers.push(proved._tag)
          if (proved._tag === 'True') counts.solved++
        }
        if (!answers.includes('True')) continue
        counts.checked++
        for (const value of values) {
          const state: typeof State.Type = { x: value, y: first, b: false }
          const input = { v: value }
          expect(covers(State)(state) && covers(Input)(input), show(state)).toBe(true)
          if (refusedInvalid(step, state, input))
            expect.fail(`${step.name} is True and refused from ${show(state)}`)
        }
      }
    }
    // The walk has shown something of each side of the claim.
    expect(counts.checked).toBeGreaterThan(300)
    expect(counts.solved).toBeGreaterThan(30)
    expect(counts.leftOut).toBeGreaterThan(50)
    expect(counts.kept).toBeGreaterThan(500)
  }, 120_000)

  it('leaves a value out only where a copy of it, or of a part, is refused', () => {
    for (const seed of seeds) {
      const place = drawn(seeded(seed))
      // The steps drawn copy no part of a list, a set, a record or a wrapped struct alone, so these are not judged.
      if (/Array|Record|Set|.Struct/.test(place.name)) continue
      const { copies } = stepsOf(place)
      const inDomain = covers(place.field)
      for (const value of place.values) {
        if (!Schema.is(place.field)(value) || inDomain(value)) continue
        const state = { x: value, y: value, b: false }
        const refused = copies.some(step => refusedInvalid(step, state, { v: value }))
        expect(refused, `${place.name} leaves out ${show(value)}, which every copy keeps`).toBe(
          true,
        )
      }
    }
  })

  it('takes such a key of a dictionary, and no Schema that declares one', () => {
    const Required = Schema.Struct({ [lone]: Schema.String })
    const value = { [lone]: 'x' }
    expect(() => declaredCheck(Required)(value)).toThrow(/declares the field "\\ud800"/)
    expect(() => covers(Required)(value)).toThrow(/declares the field "\\ud800"/)
    expect(covers(Schema.Record(Schema.String, Schema.String))(value)).toBe(true)
  })

  it.each([
    { order: 'replacement first', record: { [replacement]: 1, [lone]: 2 } },
    { order: 'replacement last', record: { [lone]: 2, [replacement]: 1 } },
  ])('a nested collision is outside the domain, $order', ({ record }) => {
    const List = Schema.Array(Schema.Record(Schema.String, Schema.Int))
    const value = [record]
    expect(Result.isSuccess(declaredCheck(List)(value))).toBe(true)
    const result = domainCheck(List)(value)
    expect(Result.isFailure(result) && result.failure).toMatchObject({ _tag: 'Invalid' })
    expect(covers(List)(value)).toBe(false)
  })

  it('keeps what is read in another form and stored again in its own', () => {
    const cases: ReadonlyArray<readonly [Field, unknown]> = [
      [Schema.Option(Schema.String), Option.some(lone)],
      [Schema.Option(Schema.String), Option.none()],
      [Schema.UndefinedOr(Schema.String), undefined],
      [Schema.Struct({ o: Schema.optional(Schema.String) }), { o: undefined }],
      [Schema.Record(Schema.String, Schema.UndefinedOr(Schema.Int)), { a: undefined }],
      [Sets.of(Schema.String) as Field, new Set([lone, 'a'])],
      [Sets.of(Schema.Int) as Field, new Set([1, 0])],
      [Schema.String.check(Schema.isMaxLength(140)), `${'a'.repeat(139)}${lone}`],
      [Schema.Int, -0],
      [Schema.Number, NaN],
      [Schema.Date, new Date(0)],
      [Schema.Struct({ t: Schema.String, [mark]: Schema.Int }), { t: lone, [mark]: 1 }],
    ]
    for (const [field, value] of cases) expect(covers(field)(value), show(value)).toBe(true)
  })

  it('reads what a list, a set, an Option, a record and a keyed row hold', () => {
    const Tells = Schema.Literals(['a', lone])
    const cases: ReadonlyArray<readonly [Field, (held: string) => unknown]> = [
      [Schema.Array(Tells), held => [held]],
      [Sets.of(Tells) as Field, held => new Set([held])],
      [Schema.Option(Tells), Option.some],
      [Schema.Record(Schema.String, Tells), held => ({ k: held })],
      [Schema.Struct({ a: Schema.Struct({ b: Tells }) }), held => ({ a: { b: held } })],
      [Rows as Field, held => Schema.decodeUnknownSync(Rows)([{ id: 1, t: held }])],
    ]
    for (const [field, of] of cases) {
      expect(covers(field)(of('a')), show(of('a'))).toBe(true)
      expect(Schema.is(field)(of(lone)), show(of(lone))).toBe(true)
      expect(covers(field)(of(lone)), show(of(lone))).toBe(false)
    }
  })
})

describe('a literal a step stores without reading it', () => {
  const State = Schema.Struct({ x: Schema.Literals(['a', lone]) })
  const step = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.x, Expr.lit(lone))],
  })

  // A term's text has no lone surrogate, so no term gives the member that is one.
  it('is the text a term reads, which the Schema does not take: refused, and not proved', async () => {
    const start = { x: 'a' } as const
    expect(covers(State)(start)).toBe(true)
    expect(Result.isFailure(Transition.step(step, start, {}))).toBe(true)
    expect(Abstract.checkTransition(State, step)._tag).not.toBe('True')
    expect((await Effect.runPromise(Prove.transition(State, step)))._tag).not.toBe('True')
  })

  it('is one term with the text it reads as, to the solver too', async () => {
    const made = Fn.make({ b: Schema.Boolean }, ({ b }) =>
      Expr.when(b, { then: Expr.lit(lone), else: Expr.lit(replacement) }),
    )
    const same = made.ensures(({ result }) => Eq.is(result, Expr.lit(lone)))
    const other = made.ensures(({ result }) => Expr.not(Eq.is(result, Expr.lit(lone))))
    expect((await Effect.runPromise(Prove.fn(same)))._tag).toBe('True')
    expect((await Effect.runPromise(Prove.fn(other)))._tag).toBe('False')
  })
})

describe('a counterexample', () => {
  it('judges a replayed result as stored, even when reading it again would break a check', () => {
    const State = Schema.Struct({ locked: Schema.Boolean, text: Schema.String }).check(
      Schema.makeFilter(row => !row.locked || row.text !== replacement),
    )
    const lock = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.locked, true)],
    })
    const before = { locked: false, text: lone }
    expect(covers(State)(before)).toBe(true)
    const { state } = Result.getOrThrow(Transition.step(lock, before, {}))
    expect(state).toEqual({ locked: true, text: lone })
    expect(covers(State)(state)).toBe(false)
    const invalid = outside(State)
    expect(invalid(state)).toBe(false)
    expect(invalid({ ...state, text: replacement })).toBe(true)
  })

  it('starts from a state and an input that are covered', () => {
    const State = Schema.Struct({ x: Schema.Literal('a') })
    const Input = Schema.Struct({ v: Schema.Literal(lone) })
    const step = Transition.make({
      state: State,
      input: Input,
      // cast: the write is ill-typed, so that a checker looks for a counterexample
      apply: ({ state, input }) => [Transition.set(state.x, input.v as never)],
    })
    expect(covers(Input)({ v: lone })).toBe(false)
    expect(Abstract.checkTransition(State, step)._tag).not.toBe('False')
  })
})
