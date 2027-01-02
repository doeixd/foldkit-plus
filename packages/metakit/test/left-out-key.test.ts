/**
 * A key the author of a record gave nothing for is left out wherever the place it is stored at lets
 * the key be left out, and a null they gave is stored as null: no reader puts a value there that
 * nobody gave. A term that reads the record still has every declared field, null where it holds
 * nothing. Drawn over the ways a field can say it holds nothing, each given in every way a program
 * can give one, through every way a made record reaches a place, in every reader.
 *
 * `pnpm mutate packages/metakit/test/left-out-key.mutations.ts`.
 */
import { Arr, Expr, Opt, Path, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { Effect, Option, Result, Schema } from 'effect'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'

const { Int, NullOr, Struct } = Schema
const none = Option.none()

/** The record the types see. A drawn one, whose `u` and `w` say in another way that they hold nothing, takes its place. */
const Seen = Struct({
  k: Int,
  u: Schema.optional(NullOr(Int)),
  w: Schema.optional(NullOr(Int)),
})

/** A field, and what a write of null there stores: a value of it, or that its key is left out. */
interface Kind {
  readonly schema: Schema.Top
  readonly mayMiss: boolean
  readonly ofNull: { readonly holds: unknown } | 'left out'
}
const kinds: Readonly<Record<string, Kind>> = {
  'NullOr(Int)': { schema: NullOr(Int), mayMiss: false, ofNull: { holds: null } },
  'Option(Int)': { schema: Schema.Option(Int), mayMiss: false, ofNull: { holds: none } },
  'optionalKey(Int)': { schema: Schema.optionalKey(Int), mayMiss: true, ofNull: 'left out' },
  'optional(Int)': { schema: Schema.optional(Int), mayMiss: true, ofNull: 'left out' },
  'optionalKey(NullOr(Int))': {
    schema: Schema.optionalKey(NullOr(Int)),
    mayMiss: true,
    ofNull: { holds: null },
  },
  'optional(NullOr(Int))': {
    schema: Schema.optional(NullOr(Int)),
    mayMiss: true,
    ofNull: { holds: null },
  },
  'optionalKey(Option(Int))': {
    schema: Schema.optionalKey(Schema.Option(Int)),
    mayMiss: true,
    ofNull: { holds: none },
  },
  'optional(Option(Int))': {
    schema: Schema.optional(Schema.Option(Int)),
    mayMiss: true,
    ofNull: { holds: none },
  },
}

const givings = ['not given', 'undefined', 'null', 'a read null'] as const
type Giving = (typeof givings)[number]

/** One field of a drawn record: its Schema, and how the author gives it. */
type Drawn = readonly [kind: Kind, giving: Giving]
const drawn: ReadonlyArray<readonly [string, Drawn]> = Object.entries(kinds).flatMap(
  ([name, kind]) =>
    givings.flatMap(giving =>
      // A key that may not be left out is given, or the author is refused where they write it.
      (giving === 'not given' || giving === 'undefined') && !kind.mayMiss
        ? []
        : [[`${name}, ${giving}`, [kind, giving]] as const],
    ),
)

/** A value the field of a drawn record holds. */
const valueOf = ([{ ofNull }]: Drawn): unknown =>
  ofNull !== 'left out' && ofNull.holds === none ? Option.some(5) : 5

/** Whether the author gives the field, a null or a read of one. */
const isGiven = ([, giving]: Drawn): boolean => giving === 'null' || giving === 'a read null'

const programs = (u: Drawn, w: Drawn) => {
  // cast: a drawn record stands where the types see one of the same fields
  const S = Struct({ k: Int, u: u[0].schema, w: w[0].schema }) as unknown as typeof Seen
  const Box = Struct({ v: S, z: Int })
  const Row = Struct({ id: Schema.String, v: S })
  const Rows = Arr.keyed(Row, row => row.id)
  const Start = Struct({
    yes: Schema.Boolean,
    nothing: NullOr(Int),
    nowhere: NullOr(S),
    one: Schema.Array(Struct({ z: Int })),
  })
  const start: typeof Start.Type = { yes: true, nothing: null, nowhere: null, one: [{ z: 1 }] }
  type From = Path.PathAccessor<typeof Start.Type, typeof Start.Type>

  /** The fields as their author gives them, where `nothing` is a read of a null. */
  const given = <Env>(nothing: Expr.Expr<Env, number | null>) => {
    const one = ([, giving]: Drawn) =>
      giving === 'null' ? null : giving === 'a read null' ? nothing : undefined
    // cast: the types let no `undefined` by, and an author without them gives one
    return {
      k: 1,
      ...(u[1] === 'not given' ? {} : { u: one(u) }),
      ...(w[1] === 'not given' ? {} : { w: one(w) }),
    } as { readonly k: 1; readonly u?: Expr.Expr<Env, number | null> }
  }
  const made = (from: From) => Rec.make(S, given(from.nothing))
  /** The same fields as plain data, which holds no `undefined` and no term: a read null is one given. */
  const literal: { readonly k: 1 } = {
    k: 1,
    ...(isGiven(u) ? { u: null } : {}),
    ...(isGiven(w) ? { w: null } : {}),
  }

  const holds = (one: Drawn, name: string): object => {
    const [kind] = one
    return isGiven(one) && kind.ofNull !== 'left out' ? { [name]: kind.ofNull.holds } : {}
  }
  const want = { k: 1, ...holds(u, 'u'), ...holds(w, 'w') }
  // cast: as above, for a record that holds a value under each key
  const full = { k: 7, u: valueOf(u), w: valueOf(w) } as unknown as typeof Seen.Type
  return { S, Box, Rows, Start, start, made, literal, given, want, full }
}
type Programs = ReturnType<typeof programs>

/** The state a compiled step leaves. */
const compiledStep = <State, Input extends object>(
  transition: Transition.Transition<State, Input>,
  state: State,
  input: NoInfer<Input>,
): State => {
  // cast: the compiled step takes and gives the state as it is held, which these values are
  const run = Compile.transition(transition) as unknown as (
    state: State,
    input: Input,
  ) => { readonly ok: true; readonly state: State } | { readonly ok: false }
  const after = run(state, input)
  if (!after.ok) throw new Error(JSON.stringify(after))
  return after.state
}

/** What each reader stores of `term` at a place of `into`, in a part of a record and alone. */
const readersOf = (
  { Start, start }: Programs,
  into: Schema.Top,
  term: (from: Path.PathAccessor<typeof Start.Type, typeof Start.Type>) => unknown,
): Readonly<Record<string, () => Promise<unknown> | unknown>> => {
  // cast: a reader gives any term to the place of its Schema, whose type is taken to be the record's
  const place = into as typeof Seen
  // cast: as above, for the term
  const value = term as (from: unknown) => never
  const Out = Struct({ ...Start.fields, out: NullOr(place) })
  const Part = Struct({ ...Start.fields, out: NullOr(Struct({ o: place })) })
  const set = (through: (given: never) => never) =>
    Transition.make({
      state: Out,
      input: Struct({}),
      apply: ({ state }) => [Transition.set(state.out, through(value(state)))],
    })
  const inPart = () =>
    Transition.make({
      state: Part,
      input: Struct({}),
      apply: ({ state }) => [
        Transition.set(state.out, Rec.make(Struct({ o: place }), { o: value(state) })),
      ],
    })
  const migration = () =>
    Migration.make({
      from: Start,
      to: Struct({ o: place }),
      transform: ({ from }) => Rec.make(Struct({ o: place }), { o: value(from) }),
    })
  const left = (known: object) => (given: never) =>
    // cast: what is left of a term is given to the place the term is
    Expr.residualize(given, known as never) as never
  const step = (transition: ReturnType<typeof set>) =>
    Result.getOrThrow(Transition.step(transition, { ...start, out: null }, {})).state.out
  return {
    step: () => step(set(same => same)),
    'compiled step': () =>
      compiledStep(
        set(same => same),
        { ...start, out: null },
        {},
      ).out,
    'step, in a part': () =>
      Result.getOrThrow(Transition.step(inPart(), { ...start, out: null }, {})).state.out?.o,
    'compiled step, in a part': () => compiledStep(inPart(), { ...start, out: null }, {}).out?.o,
    'step of what is left': () => step(set(left({ state: { yes: true } }))),
    'step of what is left where all is known': () => step(set(left({ state: start }))),
    'step of what is read back': async () => {
      const [written] = set(same => same).writes
      const read = await Effect.runPromise(
        Effect.flatMap(Artifact.encodeExpr(written!.value), wire =>
          Artifact.decodeExpr(wire, { env: { state: Out }, result: NullOr(place) }),
        ),
      )
      // cast: the term read back is given to the place the term is
      return step(set(() => read as never))
    },
    migration: () => Result.getOrThrow(Migration.run(migration(), start)).o,
    'compiled migration': () => {
      const to = Compile.migration(migration())(start)
      if (!to.ok) throw new Error(JSON.stringify(to))
      return to.value.o
    },
    'a result': () =>
      Fn.run(Fn.make({ from: Start }, ({ from }) => value(from)).returns(place), { from: start }),
  }
}

type Way = (each: Programs) => {
  readonly into: Schema.Top
  readonly want: unknown
  readonly term: (
    from: Path.PathAccessor<typeof each.Start.Type, typeof each.Start.Type>,
  ) => unknown
}
const ways: Readonly<Record<string, Way>> = {
  'Rec.make': ({ S, made, want }) => ({ into: S, want, term: made }),
  'an arm of Expr.when': ({ S, made, want }) => ({
    into: S,
    want,
    term: $ => Expr.when($.yes, { then: made($), else: made($) }),
  }),
  'the fallback of Opt.getOrElse': ({ S, made, want }) => ({
    into: S,
    want,
    term: $ => Opt.getOrElse($.nowhere, made($)),
  }),
  'a part of another record': ({ Box, made, want }) => ({
    into: Box,
    want: { v: want, z: 2 },
    term: $ => Rec.make(Box, { v: made($), z: 2 }),
  }),
  'a part of another record, taken out': ({ Box, S, made, want }) => ({
    into: S,
    want,
    term: $ => Rec.get(Rec.make(Box, { v: made($), z: 2 }), each => each.v),
  }),
  'an item of Arr.make': ({ S, made, want }) => ({
    into: Schema.Array(S),
    want: [want, want],
    term: $ => Arr.make(Schema.Array(S), [made($), made($)]),
  }),
  'what Arr.find reads of a row': ({ S, made, want }) => ({
    into: NullOr(S),
    want,
    term: $ =>
      Arr.find(
        $.one,
        () => $.yes,
        () => made($),
      ),
  }),
  'Rec.with another field': ({ S, made, want }) => ({
    into: S,
    want: { ...want, k: 5 },
    term: $ => Rec.with(made($), { k: 5 }),
  }),
  'Rec.pick': ({ S, made, want }) => ({
    into: S.mapFields(({ k, u }) => ({ k, u })),
    want: { k: want.k, ...('u' in want ? { u: want.u } : {}) },
    term: $ => Rec.pick(made($), each => [each.k, each.u]),
  }),
  'Rec.omit': ({ S, made, want }) => ({
    into: S.mapFields(({ k, w }) => ({ k, w })),
    want: { k: want.k, ...('w' in want ? { w: want.w } : {}) },
    term: $ => Rec.omit(made($), each => [each.u]),
  }),
  'Rec.merge': ({ S, made, want }) => ({
    into: Struct({ ...S.fields, z: Int }),
    want: { ...want, z: 3 },
    term: $ => Rec.merge(made($), Rec.make(Struct({ z: Int }), { z: 3 })),
  }),
}

/** The ways a record given as plain data reaches a place: `given` is the literal. */
type LiteralWay = (each: Programs, given: { readonly k: 1 }) => ReturnType<Way>
const literalWays: Readonly<Record<string, LiteralWay>> = {
  'the value of a write': ({ S, want }, given) => ({ into: S, want, term: () => given }),
  'an arm of Expr.when': ({ S, want }, given) => ({
    into: S,
    want,
    term: $ => Expr.when($.yes, { then: given, else: Opt.getOrElse($.nowhere, given) }),
  }),
  'an arm of Expr.match': ({ S, want }, given) => ({
    into: S,
    want,
    term: $ =>
      Expr.matchOrElse(Expr.when($.yes, { then: 'a', else: 'b' }), { a: given }, $.nowhere),
  }),
  'the fallback of Opt.getOrElse': ({ S, want }, given) => ({
    into: S,
    want,
    term: $ => Opt.getOrElse($.nowhere, given),
  }),
  'an arm of Opt.match': ({ S, want }, given) => ({
    into: S,
    want,
    term: $ => Opt.match($.nowhere, { onNone: () => given, onSome: held => held }),
  }),
  'a part of a record': ({ Box, want }, given) => ({
    into: Box,
    want: { v: want, z: 2 },
    term: () => Rec.make(Box, { v: given, z: 2 }),
  }),
  'a part of a literal': ({ Box, want }, given) => ({
    into: Box,
    want: { v: want, z: 2 },
    term: () => ({ v: given, z: 2 }),
  }),
  'a part Rec.with sets': ({ Box, made, want }, given) => ({
    into: Box,
    want: { v: want, z: 2 },
    term: $ => Rec.with(Rec.make(Box, { v: made($), z: 2 }), { v: given }),
  }),
  'an item of Arr.make': ({ S, want }, given) => ({
    into: Schema.Array(S),
    want: [want, want],
    term: () => Arr.make(Schema.Array(S), [given, given]),
  }),
  'an item of a literal list': ({ S, want }, given) => ({
    into: Schema.Array(S),
    want: [want, want],
    term: () => [given, given],
  }),
}

/** A page has no code for some operators, and an artifact is read only where its result is proven to fit: each says so by name. */
const refusals = /LowerUnsupportedError|is not proven to give only values of the expected result/

/** What `run` stores, or the text of what it throws. */
const stored = async (run: () => unknown): Promise<unknown> => {
  try {
    return await run()
  } catch (error) {
    return String(error)
  }
}

/** Every drawn field beside another, which moves on by one for each. */
const pairs = drawn.map(([name, u], at) => {
  const [beside, w] = drawn[(at * 5 + 3) % drawn.length]!
  return [`${name} beside ${beside}`, programs(u, w)] as const
})

describe('a key given nothing is left out, and a null is stored', () => {
  it.each(Object.entries(ways))('%s', async (_, way) => {
    const wrong: Array<string> = []
    const ran = new Set<string>()
    for (const [name, each] of pairs) {
      const { into, want, term } = way(each)
      for (const [reader, run] of Object.entries(readersOf(each, into, term))) {
        const got = await stored(run)
        if (typeof got === 'string' && refusals.test(got)) continue
        ran.add(reader)
        if (!isDeepStrictEqual(got, want))
          wrong.push(`${name}: ${reader}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
      }
    }
    expect(wrong).toStrictEqual([])
    expect(ran.size).toBeGreaterThan(5)
  })
})

describe('and so where the record is plain data', () => {
  it.each(Object.entries(literalWays))('%s', async (_, way) => {
    const wrong: Array<string> = []
    const ran = new Set<string>()
    for (const [name, each] of pairs) {
      const { into, want, term } = way(each, each.literal)
      for (const [reader, run] of Object.entries(readersOf(each, into, term))) {
        // What is left of a value with no term is that value.
        if (reader.startsWith('step of what is left')) continue
        const got = await stored(run)
        if (typeof got === 'string' && refusals.test(got)) continue
        ran.add(reader)
        if (!isDeepStrictEqual(got, want))
          wrong.push(`${name}: ${reader}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
      }
    }
    expect(wrong).toStrictEqual([])
    expect(ran.size).toBeGreaterThan(5)
  })
})

/** What a step and a compiled one leave at the field `at` of a state that holds `state`. */
const leaves = <State, K extends keyof State>(
  make: () => Transition.Transition<State, {}>,
  state: State,
  at: K,
): ReadonlyArray<State[K]> => [
  Result.getOrThrow(Transition.step(make(), state, {})).state[at],
  compiledStep(make(), state, {})[at],
]

describe('a write that makes a record leaves the same key out', () => {
  it.each(pairs)('%s', (_, { S, Rows, given, Start, start, want, full }) => {
    const Box = Struct({ v: S })
    const Nothing = Struct({})
    const State = Struct({ ...Start.fields, all: Schema.Array(S), rows: Rows, box: Box })
    // It holds a value under each key, so one left out was left out by the write.
    const held = full
    const row = { id: 'a', v: held }
    const state: typeof State.Type = {
      ...start,
      all: [held],
      rows: Keyed.make(Rows, [row]),
      box: { v: held },
    }
    const writes: ReadonlyArray<
      readonly [
        at: 'all' | 'rows' | 'box',
        want: unknown,
        transition: () => Transition.Transition<typeof State.Type, {}>,
      ]
    > = [
      [
        'all',
        [held, want],
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [Transition.append($.all, given($.nothing))],
          }),
      ],
      [
        'all',
        [held, want],
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [Transition.append($.all, Rec.make(S, given($.nothing)))],
          }),
      ],
      [
        'box',
        { v: want },
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [
              Transition.replace($.box, Box, { v: Rec.make(S, given($.nothing)) }),
            ],
          }),
      ],
      [
        'box',
        { v: want },
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [Transition.replace($.box.v, S, given($.nothing))],
          }),
      ],
      [
        'rows',
        [row, { id: 'b', v: want }],
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [
              Transition.insert($.rows, { id: 'b', v: Rec.make(S, given($.nothing)) }),
            ],
          }),
      ],
      [
        'rows',
        [{ id: 'a', v: want }],
        () =>
          Transition.make({
            state: State,
            input: Nothing,
            apply: ({ state: $ }) => [
              Transition.patch($.rows, 'a', () => ({ v: Rec.make(S, given($.nothing)) })),
            ],
          }),
      ],
    ]
    for (const [at, expected, transition] of writes) {
      const [stepped, compiled] = leaves(transition, state, at).map(each =>
        Keyed.isKeyed(each) ? Keyed.toArray(each) : each,
      )
      expect(stepped).toStrictEqual(expected)
      expect(compiled).toStrictEqual(expected)
    }
  })
})

describe('where a place needs the key, or says nothing of it', () => {
  const S = Struct({ k: Int, u: Schema.optionalKey(NullOr(Int)) })
  const made = () => Rec.make(S, { k: 1 })
  const setTo = (into: Schema.Top, value: () => never) => {
    // cast: a drawn place stands where the types see one of the record
    const place = into as typeof S
    const make = () =>
      Transition.make({
        state: Struct({ out: NullOr(place) }),
        input: Struct({}),
        apply: ({ state }) => [Transition.set(state.out, value())],
      })
    return leaves(make, { out: null }, 'out')
  }
  // cast: the record fits each of these places
  const value = () => made() as never

  it('a place that needs it holds null', () => {
    const Needs = Struct({ k: Int, u: NullOr(Int) })
    expect(setTo(Needs, value)).toStrictEqual([
      { k: 1, u: null },
      { k: 1, u: null },
    ])
  })
  it('a place of no Schema holds what the author gave', () => {
    expect(setTo(Schema.Unknown, value)).toStrictEqual([{ k: 1 }, { k: 1 }])
    const Box = Struct({ v: S })
    // cast: as above
    const inside = () => Rec.make(Box, { v: made() }) as never
    expect(setTo(Schema.Unknown, inside)).toStrictEqual([{ v: { k: 1 } }, { v: { k: 1 } }])
  })
  it('the member its tag tells decides', () => {
    const A = Schema.TaggedStruct('A', { u: Schema.optionalKey(NullOr(Int)) })
    const B = Schema.TaggedStruct('B', { u: NullOr(Int) })
    const Loose = Schema.TaggedStruct('B', { u: Schema.optionalKey(NullOr(Int)) })
    const either = Schema.Union([A, B])
    // cast: as above
    expect(setTo(either, () => Rec.make(A, {}) as never)).toStrictEqual([
      { _tag: 'A' },
      { _tag: 'A' },
    ])
    expect(setTo(either, () => Rec.make(Loose, {}) as never)).toStrictEqual([
      { _tag: 'B', u: null },
      { _tag: 'B', u: null },
    ])
  })
  it('a row a child of Machine.each writes whole leaves it out', () => {
    const Row = Struct({ id: Schema.String, ...S.fields })
    const Rows = Arr.keyed(Row, row => row.id)
    const State = Struct({ rows: Rows })
    const child = Machine.make({
      state: Row,
      transitions: {
        again: Transition.make({
          state: Row,
          input: Struct({}),
          apply: ({ state }) => [Transition.replace(state, Row, { id: state.id, k: 2 })],
        }),
      },
    })
    const again = Machine.each(Path.from(State).rows, child).transitions.again
    const state = { rows: Keyed.make(Rows, [{ id: 'a', k: 1, u: 5 }]) }
    const want = [{ id: 'a', k: 2 }]
    const stepped = Result.getOrThrow(Transition.step(again, state, { id: 'a' })).state.rows
    expect(Keyed.toArray(stepped)).toStrictEqual(want)
    expect(Keyed.toArray(compiledStep(again, state, { id: 'a' }).rows)).toStrictEqual(want)
  })
  it('a term that reads the record has the field, null', () => {
    expect(Expr.evaluate(made(), {})).toStrictEqual({ k: 1, u: null })
    expect(
      Expr.evaluate(
        Rec.get(made(), each => each.u),
        {},
      ),
    ).toBe(null)
    expect(Expr.evaluate(Expr.residualize(made(), {}), {})).toStrictEqual({ k: 1, u: null })
  })
  it('a field Rec.with is given as undefined is given nothing', () => {
    const Full = Rec.make(S, { k: 1, u: 2 })
    const cleared = () =>
      // cast: the types let no `undefined` by, and an author without them gives one
      Rec.with(Full, { u: undefined } as {}) as never
    expect(setTo(S, cleared)).toStrictEqual([{ k: 1 }, { k: 1 }])
  })
})

describe('a record copied from one that leaves a key out leaves it out too', () => {
  const To = Struct({ k: Int, u: Schema.optionalKey(NullOr(Int)) })
  const State = Struct({
    from: Struct({ ...To.fields, x: Int }),
    same: To,
    one: Struct({ k: Int }),
    nullable: NullOr(To),
    missing: Schema.optionalKey(To),
    holdsNull: To,
  })
  const state: typeof State.Type = {
    from: { k: 1, x: 1 },
    same: { k: 1 },
    one: { k: 1 },
    nullable: null,
    holdsNull: { k: 0, u: null },
  }
  type At = Path.PathAccessor<Transition.TransitionEnv<typeof State.Type, {}>, typeof State.Type>
  const copies = {
    'Rec.omit': ($: At) => Rec.omit($.from, each => [each.x]),
    'Rec.pick': ($: At) => Rec.pick($.from, each => [each.k, each.u]),
    'Rec.with': ($: At) => Rec.with($.same, { k: 1 }),
    'Rec.merge': ($: At) => Rec.merge($.same, $.one),
  }
  const places = ['nullable', 'missing', 'holdsNull'] as const

  // #985's neighbour: a copy reads each field, and a key left out reads as null, so a null nobody gave is stored.
  it.fails.each(
    Object.entries(copies).flatMap(([name, copy]) =>
      places.map(place => [name, place, copy] as const),
    ),
  )('%s, written to %s', (_, place, copy) => {
    const write = Transition.make({
      state: State,
      input: Struct({}),
      apply: ({ state: $ }) => [Transition.set($[place], copy($))],
    })
    const next = Result.getOrThrow(Transition.step(write, state, {})).state
    expect(next[place]).toStrictEqual({ k: 1 })
  })
})
