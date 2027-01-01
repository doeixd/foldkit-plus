/**
 * A transition stays the one MetaKit built (rows 246 and 298): no slot of a
 * reader, note beside its parts or change of the Schema it was given makes it
 * another. And two duties are called the same only where a step answers the
 * same for both, whichever is asked first.
 *
 * `pnpm mutate packages/metakit/test/soundness-sealed-transition.mutations.ts`.
 */
import { isDeepStrictEqual } from 'node:util'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Expr, Num, Path, Sets, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { resume } from '../src/graph/resume.js'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Compile from '@doeixd/metakit/compile'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Policy from '@doeixd/metakit/policy'
import * as Sql from '@doeixd/metakit/sql'
import { unfrozenIn } from './support/frozenReach.js'
import { generateVariantTransitions } from './support/generateVariantTransitions.js'
import { $is } from '../src/node.js'
import { NothingStood } from '../src/placeBefore.js'
import { placementOf } from '../src/machineTypes.js'
import { sameWriteHoldsOpt } from '../src/sameDuties.js'
import { carriedPlaces } from '../src/migrationCarried.js'
import { transitionExecutable } from '../src/transitionHash.js'
import { noted } from '../src/transitionMade.js'
import { HoldPlan, makeWriteHolds, type WriteHolds } from '../src/writeHolds.js'
import { compileHoldPlan, writePlanOf } from '../src/writeHoldsOf.js'

const Row = Schema.Struct({ n: Schema.Int })
const Given = Schema.Struct({ v: Schema.Int })
const guarded = () =>
  Transition.make({
    state: Row,
    input: Given,
    when: ({ input }) => Num.gt(input.v, 0),
    apply: ({ state, input }) => [Transition.set(state.n, input.v)],
  })
const parts = [
  '_tag',
  'stateSchema',
  'inputSchema',
  'suppliedSchema',
  'carried',
  'accepts',
  'keeps',
  'when',
  'writes',
  'emits',
  'ensures',
]

describe('a reader is carried under a slot Kit.readerSlot made', () => {
  const slot = Kit.readerSlot<unknown>()('test/sealed')

  it('and the transition that carries it is the one it was', () => {
    const carrying = Kit.carry(guarded(), slot, 'read')
    expect(Transition.isTransition(carrying)).toBe(true)
    expect(Kit.readerOf(carrying, slot)).toBe('read')
  })

  it.each([...parts, 'internal', 'name'])('a slot written by hand for "%s" is refused', part => {
    expect(() =>
      Kit.carry(guarded(), Object.assign({ ...slot }, { symbol: part }), 'forged'),
    ).toThrow("holds another symbol than its id's")
  })

  it.each(parts)('a slot that reads as "%s" the second time is refused', part => {
    let asked = 0
    const turning = Object.defineProperty({ ...slot }, 'symbol', {
      get: () => (asked++ === 0 ? Symbol('decoy') : part),
    })
    expect(() => Kit.carry(guarded(), turning, Expr.lit(true))).toThrow(
      "holds another symbol than its id's",
    )
  })
})

describe('a slot of another copy of MetaKit', () => {
  it('has the symbol of its id, so it is the same slot', () => {
    const theirs = {
      _tag: 'ReaderSlot',
      id: 'test/other',
      symbol: Symbol.for('metakit/carrier:test/other'),
    } as const
    const ours = Kit.readerSlot<number>()('test/other')
    expect(Kit.readerOf(Kit.carry({ a: 1 }, theirs, 42), ours)).toBe(42)
    expect(Transition.isTransition(Kit.carry(guarded(), theirs, 42))).toBe(true)
  })

  it('and its id is read once', () => {
    let asked = 0
    const turning = Object.defineProperty({ ...Kit.readerSlot<number>()('test/first') }, 'id', {
      get: () => (asked++ === 0 ? 'test/first' : 'test/second'),
    })
    expect(Kit.readerOf(Kit.carry({}, turning, 1), Kit.readerSlot<number>()('test/first'))).toBe(1)
    expect(asked).toBe(1)
  })
})

describe('a note beside the parts of a transition is none of them', () => {
  it('and one that a getter gives is kept as it was given first', () => {
    let asked = 0
    const note = Object.defineProperty({}, 'internal', { get: () => asked++ === 0 })
    const copy = noted(guarded(), note)
    expect([Reflect.get(copy, 'internal'), Reflect.get(copy, 'internal')]).toEqual([true, true])
  })

  it('names every part a transition has', () => {
    expect(Reflect.ownKeys(guarded()).sort()).toEqual([...parts].sort())
  })

  it.each(parts)('a note named "%s" is refused', part => {
    // The type refuses the name of a part written out; this one is worked out.
    const note: object = { [part]: 'forged' }
    expect(() => noted(guarded(), note)).toThrow(`"${part}" is a part`)
  })

  it('and only a transition is noted', () => {
    expect(() => noted({ ...guarded() }, { name: 'x' })).toThrow('of this copy of MetaKit')
  })
})

describe('a transition holds the Schema it was built with', () => {
  const Number = Schema.Struct({ n: Schema.Number })

  it('whatever AST the program puts on the Schema it wrote', async () => {
    const State = Schema.Struct({ n: Schema.Int })
    const Input = Schema.Struct({ v: Schema.Int })
    const step = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.n, input.v)],
    })
    const answers = async () => ({
      hashes: await Effect.runPromise(Artifact.transitionHashes(step)),
      sql: Sql.toUpdate('t', step, { v: 1 }),
      refused: Result.isFailure(Transition.step(step, { n: 0 }, { v: 1.5 })),
      sqlRefused: String(Sql.toUpdate('t', step, { v: 1.5 })),
    })
    const before = await answers()
    Object.assign(State, { ast: Number.ast })
    Object.assign(Input, { ast: Schema.Struct({ v: Schema.Number }).ast })
    expect(State.ast).toBe(Number.ast)
    expect(await answers()).toEqual(before)
  })

  it('nor can one be put on the Schema it holds', () => {
    const step = guarded()
    const held = Option.getOrThrow(step.stateSchema)
    expect(() => Object.assign(held, { ast: Number.ast })).toThrow(TypeError)
    expect(held.ast).toBe(Row.ast)
  })

  it('a carried owner is held as the state Schema is', () => {
    const Loose = Schema.Struct({ n: Schema.Number })
    const Strict = Schema.Struct({ n: Schema.Int })
    const machine = Machine.make({
      state: Loose,
      transitions: {
        Go: Transition.make({
          state: Strict,
          input: Given,
          apply: ({ state, input }) => [Transition.set(state.n, input.v)],
        }),
      },
    })
    const { carried } = machine.transitions.Go
    expect(carried).toHaveLength(1)
    for (const { schema } of carried)
      expect(() => Object.assign(schema, { ast: Row.ast })).toThrow(TypeError)
  })

  it('a Schema whose AST reads otherwise the second time is read once', () => {
    let asked = 0
    const turning = Object.create(Row, {
      ast: { get: () => (asked++ === 0 ? Row.ast : Number.ast) },
    }) as typeof Row
    const Mine = Schema.Struct({ v: Schema.Int })
    const taken = Transition.assemble({ ...guarded(), inputSchema: Option.some(Mine) })
    Object.assign(Mine, { ast: Schema.Struct({ v: Schema.Number }).ast })
    expect(Option.map(taken.inputSchema, ({ ast }) => ast)).not.toEqual(Option.some(Mine.ast))
    const step = Transition.assemble({ ...guarded(), stateSchema: Option.some(turning) })
    expect(Option.map(step.stateSchema, ({ ast }) => ast)).toEqual(Option.some(Row.ast))
    expect(Result.isFailure(Transition.step(step, { n: 0.5 }, { v: 1 }))).toBe(true)
  })

  it('the placement of a lifted arm cannot be changed', () => {
    const child = Machine.make({ state: Row, transitions: { Go: guarded() } })
    const lifted = Machine.lift(Path.from(Schema.Struct({ row: Row })).row, child)
    const started = Machine.make({
      state: Row,
      start: { n: 0 },
      transitions: { Go: guarded() },
    })
    const phased = Machine.make({
      states: Machine.states({ Active: { child: started }, Idle: {} }),
    })
    const arms = [...Object.values(lifted.transitions), ...Object.values(phased.transitions)]
    const places = arms.flatMap(arm => Option.toArray(placementOf(arm)))
    expect(places.map(({ state }) => Option.isSome(state))).toEqual([false, true])
    for (const place of places) {
      expect(
        [place, place.at, place.state, place.key].filter(each => !Object.isFrozen(each)),
      ).toEqual([])
    }
  })
})

describe('what each maker gives is frozen, so no part of it is changed under its record', () => {
  const emitting = () =>
    Transition.make({
      state: Row,
      input: Given,
      when: ({ input }) => Num.gte(input.v, -0),
      apply: ({ state, input }) => [Transition.set(state.n, input.v)],
      emits: ({ input }) => [
        Transition.emit('Set', { to: Expr.lit(-0) }, { when: Num.gte(input.v, -0) }),
      ],
      ensures: ({ next }) => Num.gte(next.n, -0),
    })
  const Rows = Schema.Struct({
    rows: Arr.keyed(Schema.Struct({ id: Schema.String, n: Schema.Int }), row => row.id),
  })
  const { rows } = Path.from(Rows)
  const row = Transition.make({
    state: Schema.Struct({ id: Schema.String, n: Schema.Int }),
    input: Given,
    apply: ({ state, input }) => [Transition.set(state.n, input.v)],
  })
  const makers: Readonly<Record<string, () => unknown>> = {
    make: emitting,
    assemble: () => Transition.assemble(emitting()),
    lift: () => Transition.lift(Path.from(Schema.Struct({ row: Row })).row, emitting()),
    opaque: () =>
      Transition.opaque({
        name: 'Opaque',
        state: Row,
        input: Given,
        reads: () => [],
        writes: ({ state }) => [state.n],
        run: state => state,
      }),
    'Machine.make': () =>
      Machine.make({ state: Row, transitions: { Go: emitting() } }).transitions.Go,
    'Machine.each': () =>
      Machine.each(
        rows,
        Machine.make({
          state: Schema.Struct({ id: Schema.String, n: Schema.Int }),
          transitions: { Go: row },
        }),
      ).transitions.Go,
    'Interpreter.load': async () => {
      const written = await Effect.runPromise(
        Artifact.encodeLoadable(row, { profile: Language.safeIntK3 }),
      )
      return Result.getOrThrow(Interpreter.load(structuredClone(written), []))
    },
    'Compile.Front.transition': () => {
      const given = emitting()
      const fronted = Compile.Front.transition(Kit.Front.standard, given)
      expect([fronted.when, fronted.emits[0], fronted.ensures]).not.toContain(given.when)
      expect(fronted.emits[0]).not.toBe(given.emits[0])
      expect(fronted.ensures).not.toBe(given.ensures)
      return fronted
    },
  }

  it.each(Object.keys(makers))('%s', async name => {
    const t = (await makers[name]!()) as Transition.Transition<unknown, unknown, unknown, unknown>
    const held = [
      t,
      t.carried,
      ...t.carried,
      t.accepts,
      t.keeps,
      t.writes,
      ...t.writes,
      t.emits,
      ...t.emits.flatMap(each => [each, each.fields, ...each.fields, each.when]),
      t.ensures,
    ]
    expect(held.filter(each => !Object.isFrozen(each))).toEqual([])
    const terms = [
      t.when,
      ...t.writes.map(({ value }) => value),
      ...t.emits.flatMap(each => [...each.fields.map(field => field[1]), each.when]),
      t.ensures,
    ]
    // A literal in a guard's term, the Schema of a path, a pair in a list.
    expect(terms.flatMap(term => unfrozenIn(term))).toEqual([])
    const read = Transition.footprint(t)
    const forged = { node: { _tag: 'Lit', value: true } }
    for (const change of [{ when: forged }, { emits: [] }, { ensures: Option.some(forged) }])
      expect(() => Object.assign(t, change)).toThrow(TypeError)
    expect(() => Array.prototype.push.call(t.emits, { tag: 'Evil' })).toThrow(TypeError)
    if (Option.isSome(t.ensures)) {
      const { ensures } = t
      expect(() => Object.assign(ensures, { value: forged })).toThrow(TypeError)
    }
    expect(Transition.isTransition(t)).toBe(true)
    expect(Transition.footprint(t)).toEqual(read)
  })
})

describe('the checks of a row that Machine.each carries', () => {
  it('are not swapped for those of another machine, in a step or a compiled one', () => {
    const childOf = (n: Schema.Codec<number>) => {
      const state = Schema.Struct({ id: Schema.String, n })
      return Machine.make({
        state,
        transitions: {
          Go: Transition.make({
            state,
            input: Schema.Struct({ v: Schema.Int }),
            apply: ({ state, input }) => [Transition.set(state.n, input.v)],
          }),
        },
      })
    }
    const Any = Schema.Struct({ id: Schema.String, n: Schema.Int })
    // The list takes any whole number: the child alone asks for one above 0.
    const State = Schema.Struct({ rows: Arr.keyed(Any, row => row.id) })
    const { rows } = Path.from(State)
    const strict = Machine.each(rows, childOf(Schema.Int.check(Schema.isGreaterThan(0))))
      .transitions.Go
    const weak = Machine.each(rows, childOf(Schema.Int)).transitions.Go
    const state = Schema.decodeUnknownSync(State)({ rows: [{ id: 'x', n: 1 }] })
    const input = { id: 'x', v: -5 }
    expect(Result.isSuccess(Transition.step(weak, state, input))).toBe(true)
    const answers = () => [
      Result.isSuccess(Transition.step(strict, state, input)),
      Compile.transition(strict)(state, input).ok,
    ]
    expect(answers()).toEqual([false, false])
    const carried = (transition: typeof strict): ReadonlyArray<object> =>
      [
        Path.nodeOf(transition.when),
        ...transition.writes.map(({ value }) => Path.nodeOf(value)),
      ].flatMap(node =>
        $is('Rows')(node)
          ? Object.getOwnPropertySymbols(node.fold)
              .map(symbol => Reflect.get(node.fold, symbol))
              .filter(each => typeof each === 'object')
          : [],
      )
    const others = carried(weak)
    expect(others).toHaveLength(2)
    for (const [at, each] of carried(strict).entries())
      expect(() => Object.assign(each, others[at])).toThrow(TypeError)
    expect(answers()).toEqual([false, false])
  })
})

describe('what reads the operations of a transition asks who made it', () => {
  it('Conformance.lawObligations refuses a copy, alone and as an arm', () => {
    const copy = { ...guarded() }
    expect(Conformance.lawObligations(guarded(), [])).toEqual([])
    expect(() => Conformance.lawObligations(copy, [])).toThrow('of this copy of MetaKit')
    expect(() => Conformance.lawObligations({ transitions: { Go: copy } }, [])).toThrow(
      'of this copy of MetaKit',
    )
  })
})

const symA = Symbol('a')
const symB = Symbol('b')

/** Schemas whose plans differ in one thing each. */
const places: Readonly<Record<string, Schema.Top>> = {
  text: Schema.Struct({ x: Schema.String }),
  'text and a': Schema.Struct({ x: Schema.String, [symA]: Schema.String }),
  'text and b': Schema.Struct({ x: Schema.String, [symB]: Schema.String }),
  'text, a and b': Schema.Struct({
    x: Schema.String,
    [symA]: Schema.String,
    [symB]: Schema.String,
  }),
  'text, b and a': Schema.Struct({
    x: Schema.String,
    [symB]: Schema.String,
    [symA]: Schema.String,
  }),
  'a in the first': Schema.Struct({
    l: Schema.Struct({ [symA]: Schema.String }),
    r: Schema.Struct({}),
  }),
  'a in the second': Schema.Struct({
    l: Schema.Struct({}),
    r: Schema.Struct({ [symA]: Schema.String }),
  }),
  option: Schema.Option(Schema.Number),
  'option or text': Schema.Union([Schema.Option(Schema.Number), Schema.String]),
  'option or number': Schema.Union([Schema.Option(Schema.Number), Schema.Number]),
  'null or text': Schema.NullOr(Schema.String),
  'undefined or text': Schema.UndefinedOr(Schema.String),
  'null or option': Schema.NullOr(Schema.Option(Schema.Number)),
  tuple: Schema.Tuple([Schema.Option(Schema.Number), Schema.Number]),
  'tuple, turned': Schema.Tuple([Schema.Number, Schema.Option(Schema.Number)]),
  set: Schema.Struct({ s: Sets.of(Schema.Number) }),
}

describe('a nested symbol field with more than one form of absence', () => {
  const schema = Schema.Struct({ [symA]: Schema.optionalKey(Schema.NullOr(Schema.Int)) })

  it('keeps a migration carry mark for the record holding it', () => {
    const source = Path.from(Schema.Struct({ previous: schema })).previous
    const { places } = Option.getOrThrow(carriedPlaces(Path.nodeOf(source), schema.ast))
    expect(places.map(place => place.segments)).toEqual([['previous']])
  })

  it('refuses an executable hash even when only a recorded hold names the key', async () => {
    const step = Transition.make({
      state: Row,
      input: Given,
      apply: ({ state, input }) => [Transition.set(state.n, input.v)],
    })
    const written = await Effect.runPromise(
      Artifact.encodeLoadable(step, { profile: Language.safeIntK3 }),
    )
    const loaded = Result.getOrThrow(Interpreter.load(written, []))
    const { writeHolds } = Option.getOrThrow(writePlanOf(schema.ast, []))
    const result = await Effect.runPromise(
      Effect.result(
        transitionExecutable({
          ...loaded,
          writes: loaded.writes.map(write => ({ ...write, holds: writeHolds })),
        }),
      ),
    )
    expect(Result.getFailure(result)).toMatchObject(
      Option.some({
        _tag: 'Unhashable',
        detail: 'recorded write at writes[0] holds a symbol key with no portable form',
      }),
    )
  })
})

/** `plan` as a definition hydrates it, with no test of a union. */
const hydrated = (plan: HoldPlan): HoldPlan =>
  HoldPlan.$is('Option')(plan) ? HoldPlan.Option({ ...plan, beside: undefined }) : plan

const holds: ReadonlyArray<readonly [string, WriteHolds]> = Object.entries(places).flatMap(
  ([name, schema]) =>
    [
      ['written', writePlanOf(schema.ast, [])] as const,
      ['held', compileHoldPlan(schema.ast, [])] as const,
      // Built again, so no answer comes of the plan being one object.
      ['built again', writePlanOf(schema.annotate({ title: 'again' }).ast, [])] as const,
    ].flatMap(([how, compiled]) =>
      Option.match(compiled, {
        onNone: () => [],
        onSome: ({ plan }) => [
          [`${name}, ${how}`, makeWriteHolds(plan, Option.some(schema.ast))] as const,
          [
            `${name}, ${how}, hydrated`,
            makeWriteHolds(hydrated(plan), Option.some(schema.ast)),
          ] as const,
        ],
      }),
    ),
)

const values: ReadonlyArray<unknown> = [
  null,
  undefined,
  42,
  'x',
  Option.none(),
  Option.some(42),
  { x: 'x' },
  { x: 'x', [symA]: 'a', [symB]: 'b' },
  { l: { [symA]: 'a' }, r: { [symA]: 'a' } },
  [1, 2],
  [Option.some(1), 2],
  { s: [2, 1, 1] },
]

describe('two writes said to store a value the same way', () => {
  const pairs = holds.flatMap(([a, one]) => holds.map(([b, two]) => ({ a, b, one, two })))
  const alike = pairs.filter(({ one, two }) => sameWriteHoldsOpt(one, two))

  it('are said so whichever is asked first', () => {
    expect(
      pairs
        .filter(({ one, two }) => sameWriteHoldsOpt(one, two) !== sameWriteHoldsOpt(two, one))
        .map(({ a, b }) => `${a} | ${b}`),
    ).toEqual([])
  })

  it('store every value alike', () => {
    const stored = (hold: WriteHolds) => values.map(value => hold.hold(value, NothingStood))
    expect(
      alike
        .filter(({ one, two }) => !isDeepStrictEqual(stored(one), stored(two)))
        .map(({ a, b }) => `${a} | ${b}`),
    ).toEqual([])
  })

  it('and a plan built twice of one Schema is said so, its symbol keys in any order', () => {
    const said = new Set(alike.map(({ a, b }) => `${a} | ${b}`))
    expect(said).toContain('text and a, written | text and a, built again')
    expect(said).toContain('text, a and b, written | text, b and a, written')
    expect(said).not.toContain('text and a, written | text and b, written')
  })

  it('and one that lacks the test of its first member is not one that lacks that of its second', () => {
    const member = Schema.Union([Schema.Option(Schema.Number), Schema.String])
    const { plan } = Option.getOrThrow(compileHoldPlan(Schema.Tuple([member, member]).ast, []))
    /** `plan` with the test of the union left out at `lacking`. */
    const lacks = (lacking: number): WriteHolds => {
      if (!HoldPlan.$is('Array')(plan)) throw new Error('a tuple is held as an array')
      const elements = plan.elements.map((each, at) =>
        at === lacking ? Option.map(each, hydrated) : each,
      )
      return makeWriteHolds(HoldPlan.Array({ ...plan, elements }), Option.none())
    }
    expect([
      sameWriteHoldsOpt(lacks(0), lacks(1)),
      sameWriteHoldsOpt(lacks(1), lacks(0)),
      sameWriteHoldsOpt(lacks(0), lacks(0)),
    ]).toEqual([false, false, true])
  })
})

/** A definition as a page is sent it, with what its one write asks of the state put in place of its own. */
const loadedAsking = async <S, I>(
  step: Transition.Transition<S, I>,
  requires: ReadonlyArray<unknown>,
) => {
  const written = structuredClone(
    await Effect.runPromise(Artifact.encodeLoadable(step, { profile: Language.safeIntK3 })),
  )
  Object.assign(written.bundle.writes[0]!, { requires })
  return Result.getOrThrow(Interpreter.load(written, []))
}

describe('what a loaded write must find in the state stays beside what the Schema asks', () => {
  const NoInput = Schema.Struct({})

  const withAllowed = async (allowed: ReadonlyArray<number>) => {
    const Tagged = Schema.Union([
      Schema.Struct({ _tag: Schema.Literal(0), x: Schema.Int }),
      Schema.Struct({ _tag: Schema.Literal(1), x: Schema.Int }),
      Schema.Struct({ _tag: Schema.Literal(2), y: Schema.Int }),
    ])
    const loaded = await loadedAsking(
      Transition.make({
        state: Schema.Struct({ _tag: Schema.Int, x: Schema.Int }),
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.x, 42)],
      }),
      [{ _tag: 'Variant', slot: ['state', '_tag'], allowed }],
    )
    const beside = Transition.assemble({
      ...loaded,
      // cast: the Schema of another state is what is asked about
      stateSchema: Option.some(Tagged as unknown as Schema.Codec<{ _tag: number; x: number }>),
    })
    return { loaded, beside }
  }

  it('merges identical requirements but preserves each recorded tag spelling', async () => {
    const recorded = async (tag: number) => {
      const { beside } = await withAllowed([tag, 1])
      return Result.getOrThrow(beside.writes[0]!.variant).checks.map(check => check.allowed)
    }
    expect(await recorded(0)).toEqual([[0, 1]])
    expect(await recorded(-0)).toEqual([
      [0, 1],
      [-0, 1],
    ])
  })

  it('matches both signs of zero but still enforces a loaded restriction', async () => {
    const { loaded, beside } = await withAllowed([-0])
    for (const step of [loaded, beside]) {
      expect(Result.getOrThrow(Transition.step(step, { _tag: 0, x: 1 }, {})).state).toEqual({
        _tag: 0,
        x: 42,
      })
      expect(
        Option.map(
          Result.getFailure(Transition.step(step, { _tag: 1, x: 1 }, {})),
          ({ why }) => why._tag,
        ),
      ).toEqual(Option.some('Unwritable'))
    }
  })

  it('and a definition whose write keeps two tags is refused', async () => {
    const step = Transition.make({
      state: Schema.Struct({ a: Schema.Literals(['X', 'Y']) }),
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, 'X')],
    })
    const keeps = { _tag: 'KeepsTag', slot: ['state', 'a'] }
    await expect(loadedAsking(step, [keeps, keeps])).rejects.toThrow('a write that keeps two tags')
    expect(Transition.isTransition(await loadedAsking(step, [keeps]))).toBe(true)
  })

  it.each<readonly [string, ReadonlyArray<string>]>([
    ['nothing', []],
    ['a root alone', ['state']],
    ['a value of the input', ['input', 'a']],
    ['a place the write is not under', ['state', 'b', 'a']],
    ['a place under the write', ['state', 'a', 'b']],
  ])('and a requirement of a tag at %s is refused', async (_, slot) => {
    const step = Transition.make({
      state: Schema.Struct({ a: Schema.Literals(['X', 'Y']) }),
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, 'X')],
    })
    for (const requirement of [
      { _tag: 'KeepsTag', slot },
      { _tag: 'Variant', slot, allowed: ['X'] },
    ])
      await expect(loadedAsking(step, [requirement])).rejects.toThrow(
        'a requirement of a tag the write is not beside',
      )
  })

  it('builds disjoint writes of a literal star field and its sibling', () => {
    const State = Schema.Struct({ '*': Schema.Int, named: Schema.Int })
    expect(Path.isLiteralPrefix(['*'], ['named'])).toBe(false)
    expect(Path.isPrefix(['*'], ['named'])).toBe(true)
    const twoWrites = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state['*'], 3), Transition.set(state.named, 4)],
    })
    expect(Result.getOrThrow(Transition.step(twoWrites, { '*': 1, named: 2 }, {})).state).toEqual({
      '*': 3,
      named: 4,
    })
  })

  it('finds a loaded write’s tag by the same concrete ancestry as the Schema', async () => {
    const Tagged = Schema.Union([
      Schema.TaggedStruct('X', { n: Schema.Int }),
      Schema.TaggedStruct('Y', { n: Schema.Int }),
    ])
    const State = Schema.Struct({ '*': Tagged, named: Tagged })
    const start = { '*': { _tag: 'X', n: 1 }, named: { _tag: 'Y', n: 2 } } as const
    const tagWrite = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state['*']._tag, 'X')],
    })
    const same = await loadedAsking(tagWrite, [{ _tag: 'KeepsTag', slot: ['state', '*', '_tag'] }])
    expect(Result.getOrThrow(Transition.step(same, start, {})).state).toEqual(
      Result.getOrThrow(Transition.step(tagWrite, start, {})).state,
    )
    await expect(
      loadedAsking(tagWrite, [{ _tag: 'KeepsTag', slot: ['state', 'named', '_tag'] }]),
    ).rejects.toThrow('a requirement of a tag the write is not beside')
  })

  it('and no definition written here has a write that keeps two', async () => {
    const Inner = Schema.Union([
      Schema.TaggedStruct('X', { n: Schema.Int }),
      Schema.TaggedStruct('Y', { n: Schema.Int }),
    ])
    const Outer = Schema.Union([
      Schema.TaggedStruct('On', { inner: Inner }),
      Schema.TaggedStruct('Off', { inner: Inner }),
    ])
    // The tag of a union inside a variant of another: two unions stand over the write.
    const nested = Transition.make({
      state: Schema.Struct({ outer: Outer }),
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.outer.inner._tag, 'X')],
    })
    const kept = async <S, I>(step: Transition.Transition<S, I>) => {
      const written = await Effect.runPromise(
        Effect.option(Artifact.encodeLoadable(step, { profile: Language.safeIntK3 })),
      )
      return Option.toArray(written).flatMap(({ bundle }) =>
        bundle.writes.map(
          ({ requires = [] }) => requires.filter(({ _tag }) => _tag === 'KeepsTag').length,
        ),
      )
    }
    const drawn = generateVariantTransitions(7, 80, { replace: true })
    const counts = await Promise.all(drawn.map(({ transition }) => kept(transition)))
    expect(await kept(nested)).toEqual([1])
    expect(new Set(counts.flat())).toEqual(new Set([0, 1]))
  })

  it('and one that keeps the tag of another union is refused by name', async () => {
    const Tag = Schema.Literals(['X', 'Y'])
    const step = Transition.make({
      state: Schema.Struct({ a: Schema.Struct({ b: Tag }), other: Tag }),
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a.b, 'X')],
    })
    const Live = Schema.Struct({
      a: Schema.Union([
        Schema.Struct({ b: Schema.Literal('X'), v: Schema.Int }),
        Schema.Struct({ b: Schema.Literal('Y'), w: Schema.Int }),
      ]),
      other: Tag,
    })
    const beside = async (slot: ReadonlyArray<string>) =>
      Transition.assemble({
        ...(await loadedAsking(step, [{ _tag: 'KeepsTag', slot }])),
        stateSchema: Option.some(Live),
      })
    await expect(beside(['state', 'other'])).rejects.toThrow(
      'Transition.assemble: the write of "a.b" is of the tag "b" of "a"',
    )
    const same = await beside(['state', 'a', 'b'])
    expect(Result.isSuccess(Transition.step(same, { a: { b: 'X', v: 1 }, other: 'Y' }, {}))).toBe(
      true,
    )
    expect(Result.isFailure(Transition.step(same, { a: { b: 'Y', w: 1 }, other: 'Y' }, {}))).toBe(
      true,
    )
  })
})

describe('two Schemas of one AST are one Schema to a reader', () => {
  const Positive = Schema.Int.check(Schema.isGreaterThan(0))
  const State = Schema.Struct({ a: Positive })
  const step = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, 1)],
  })
  const held = Option.getOrThrow(step.stateSchema)

  it('a policy over the Schema a transition holds is over that of its machine', () => {
    const machine = Machine.make({ state: State, transitions: { Set: step } })
    const over = (row: typeof held) => {
      const policy = Policy.make({
        row,
        principal: Schema.Struct({}),
        rules: () => ({ public: Expr.lit(true) }),
      })
      return resume(
        machine,
        { a: 1 },
        {
          policy,
          principal: {},
          bindings: {},
          messages: [machine.transitions.Set],
          grants: [{ path: Path.from(State).a, rule: policy.rules.public }],
        },
      )
    }
    expect(Result.isSuccess(over(held))).toBe(true)
    expect(() => over(Schema.Struct({ a: Schema.Int }))).toThrow('the machine state Schema')
  })

  it('and what was assumed of both is said once', () => {
    const { a } = Path.from(State)
    /** What a proof rests on that asks `State` of one term and `also` of the other. */
    const assumed = (also: typeof held) =>
      Expr.specialize(
        Bool.and(Num.gt(a, 0), Num.gt(a, 5)),
        {},
        { facts: [Abstract.facts(State), Abstract.facts(also, { assume: [Num.gt(a, 5)] })] },
      ).receipt.assumptions.filter(Expr.Assumption.$is('Schema')).length
    expect([assumed(held), assumed(Schema.Struct({ a: Positive }))]).toEqual([1, 2])
  })
})
