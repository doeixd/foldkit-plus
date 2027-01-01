/**
 * The form a record's value is held in is chosen by its key: by every index
 * signature the key falls under and by the field of that name, together, as
 * the Schema checks it (`declaredAt`). A direct target under none keeps its value.
 * A whole replacement stores only the keys its Schema declares.
 * Two that hold a value in different forms are refused where the plan is made.
 *
 * Mutations: `pnpm mutate packages/metakit/test/hold-by-key.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { covers } from '@doeixd/metakit/abstract'
import * as Relation from '@doeixd/metakit/relation'
import { Expr, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { observedPlanOf } from '../src/transitionObservePlan.js'
import { printableHoldPlan } from '../src/passes/heldPrinted.js'
import { stepAst } from '../src/passes/heldAsts.js'
import { describeHoldPlan } from '../src/writeHolds.js'
import { writePlanOf } from '../src/writeHoldsOf.js'
import { KeyLeftOut, NothingStood } from '../src/placeBefore.js'
import { sameWriteHoldsOpt } from '../src/sameDuties.js'
import { holdWritten } from './spec/held.js'

const under = <const P extends string, V extends Schema.Top>(prefix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), value)
const endingIn = <const P extends string, V extends Schema.Top>(suffix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([Schema.String, suffix]), value)

const IntOption = Schema.Option(Schema.Int)
const Held = Schema.StructWithRest(Schema.Struct({ o_named: Schema.optionalKey(IntOption) }), [
  under('o_', IntOption),
  under('n_', Schema.NullOr(Schema.Int)),
  under('s_', Sets.of(Schema.Int)),
])

/** What a write of `value` at `target` of `schema` stores. */
const stored = (schema: Schema.Top, target: ReadonlyArray<string>, value: unknown): unknown =>
  Option.match(writePlanOf(schema.ast, target), {
    onNone: () => value,
    onSome: ({ writeHolds }) => writeHolds.hold(value, NothingStood),
  })

const print = (schema: Schema.Top) =>
  printableHoldPlan(
    Option.getOrThrow(writePlanOf(schema.ast, [])).plan,
    reason => {
      throw new Error(reason)
    },
    [schema.ast],
  )

describe('a named symbol field', () => {
  const slot = Symbol('slot')
  const other = Symbol('slot')
  const nullable = Schema.Option(Schema.NullOr(Schema.Int))

  it('holds each supplied value by identity and leaves an optional key out', () => {
    const schema = Schema.Struct({ [slot]: IntOption, [other]: Schema.optionalKey(Schema.Int) })
    const given = { [other]: null, [slot]: 4 }
    const expected = { [slot]: Option.some(4) }
    expect(holdWritten([schema.ast], given)).toStrictEqual(Result.succeed(Option.some(expected)))
    expect(stored(schema, [], given)).toStrictEqual(expected)
  })

  it.each([
    ['no absence', Schema.Int, 'write'],
    ['ambiguous absence', nullable, 'write of null'],
  ] as const)('refuses a null with %s at its own site', (reason, field, at) => {
    const schema = Schema.Struct({ [slot]: field })
    const given = { [slot]: null }
    expect(holdWritten([schema.ast], given)).toStrictEqual(Result.fail(reason))
    expect(stored(schema, [], given)).toMatchObject({ reason: 'ill-typed', at })
  })

  it('visits a matched text index before conflicting named symbols', () => {
    // A lone symbol failure is deferred, so it cannot expose a reversed visit order.
    const schema = Schema.StructWithRest(Schema.Struct({ [slot]: Schema.Int, [other]: nullable }), [
      under('z_', nullable),
    ])
    const given = { [slot]: null, [other]: null, z_last: null }
    expect(holdWritten([schema.ast], given)).toStrictEqual(Result.fail('ambiguous absence'))
    expect(stored(schema, [], given)).toMatchObject({ reason: 'ill-typed', at: 'write of null' })
  })

  it('combines symbol declarations across a field and an index signature', () => {
    const schema = Schema.StructWithRest(
      Schema.Struct({ row: Schema.Struct({ [slot]: IntOption }) }),
      [Schema.Record(Schema.String, Schema.Struct({ [other]: IntOption }))],
    )
    const given = { row: { [slot]: 1, [other]: 2 } }
    expect(stored(schema, [], given)).toStrictEqual({
      row: { [slot]: Option.some(1), [other]: Option.some(2) },
    })
  })

  it('compares each child plan under its symbol independently of declaration order', () => {
    const holds = (schema: Schema.Top) => Option.getOrThrow(writePlanOf(schema.ast, [])).writeHolds
    const original = holds(Schema.Struct({ [slot]: IntOption, [other]: Schema.Int }))
    const reversed = holds(
      Schema.Struct({ [other]: Schema.Int, [slot]: Schema.Option(Schema.Int) }),
    )
    const swapped = holds(Schema.Struct({ [slot]: Schema.Int, [other]: IntOption }))
    expect(sameWriteHoldsOpt(original, reversed)).toBe(true)
    expect(sameWriteHoldsOpt(original, swapped)).toBe(false)
  })

  it.each([
    ['converted', IntOption],
    ['unchanged', Schema.NullOr(Schema.Int)],
  ] as const)('refuses to publish a plan for %s symbol fields', (_, field) => {
    const schema = Schema.Struct({ text: IntOption, [slot]: field })
    expect(() => observedPlanOf(schema)).toThrow('a symbol key')
    expect(() => print(schema)).toThrow('a symbol key')
  })
})

describe('a record whose keys choose the form', () => {
  it.each([
    ['an Option', 'o_a', 1, Option.some(1)],
    ['a none', 'o_a', null, Option.none()],
    ['a null', 'n_a', null, null],
    ['a value beside null', 'n_a', 1, 1],
    ['a set', 's_a', [2, 2], new Set([2])],
  ])('holds %s, alone and in a record written whole', (_, key, written, held) => {
    expect(stored(Held, [key], written)).toStrictEqual(held)
    expect(stored(Held, [], { [key]: written })).toStrictEqual({ [key]: held })
  })

  it.each([null, 1])(
    'leaves a direct unmatched target %s alone and drops it on replacement',
    value => {
      expect(stored(Held, ['other'], value)).toBe(value)
      expect(stored(Held, [], { other: value, n_named: null })).toStrictEqual({ n_named: null })
    },
  )

  it('stores only matching fields of a wider covered input, including declared symbols', () => {
    const tag = Symbol('declared')
    const extra = Symbol('outside')
    const wide = Schema.Struct({
      id: Schema.Int,
      n_a: Schema.NullOr(Schema.Int),
      other: Schema.Int,
      [tag]: Schema.Int,
      [extra]: Schema.Int,
    })
    const destination = Schema.StructWithRest(
      Schema.Struct({ id: Schema.Int, [tag]: Schema.Int }),
      [under('n_', Schema.NullOr(Schema.Int))],
    )
    const stateSchema = Schema.Struct({ box: destination })
    const inputSchema = Schema.Struct({ next: wide })
    const send = Transition.make({
      state: stateSchema,
      input: inputSchema,
      apply: ({ state, input }) => [Transition.set(state.box, input.next)],
    })
    const start = { box: { id: 0, [tag]: 0 } }
    const next = { id: 1, n_a: null, other: 3, [tag]: 9, [extra]: 8 }
    expect(covers(stateSchema)(start)).toBe(true)
    expect(covers(inputSchema)({ next })).toBe(true)
    const attached = Relation.withRows(
      next,
      Relation.make('related', Schema.Struct({ n: Schema.Int })),
      [{ n: 42 }],
    )
    for (const row of [next, attached]) {
      const { state } = Result.getOrThrow(Transition.step(send, start, { next: row }))
      expect(state.box).toStrictEqual({ id: 1, n_a: null, [tag]: 9 })
      expect(covers(stateSchema)(state)).toBe(true)
    }
  })

  it('round-trips an indexed record as the value its place gives, and refuses a field that says more than its name', async () => {
    const Box = under('n_', Schema.NullOr(Schema.Int))
    const Target = Schema.Struct({ box: Box })
    const expr = Expr.in({ row: Box }, ({ row }) => Rec.make(Target, { box: row }))
    const wire = await Effect.runPromise(Artifact.encodeExpr(expr))
    const receiver = { env: { row: Box }, result: Target }
    const again = await Effect.runPromise(Artifact.decodeExpr(wire, receiver))
    const row = { n_a: null, other: 1 }
    expect(Result.getOrThrow(Expr.evalResult(again, { row }))).toStrictEqual({ box: { n_a: null } })
    const says = 'rec.make lists a field that is not its name'
    const older: ReadonlyArray<readonly [Artifact.PortableLiteral, string]> = [
      [['box', false, false, { _tag: 'Absence', write: 'refused', forms: [], inner: null }], says],
      [['box', false, true], says],
      [['box', true], says],
      // A name in a list of its own is a field given nothing, so the value beside it is one too many.
      [['box'], '"rec.make" expects 1 argument(s), got 2'],
    ]
    for (const [field, detail] of older) {
      const stale: Artifact.PortableArtifact = {
        ...wire,
        nodes: wire.nodes.map(node => (node._tag === 'Lit' ? { ...node, value: [field] } : node)),
      }
      const error = await Effect.runPromise(Effect.flip(Artifact.decodeExpr(stale, receiver)))
      expect(error).toMatchObject({
        _tag: 'ArtifactDecodeError',
        detail: expect.stringContaining(detail),
      })
    }
  })

  it('normalizes numeric declarations to their own text keys', () => {
    const schema = Schema.StructWithRest(Schema.Struct({ 0: IntOption }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ])
    expect(stored(schema, ['0'], 1)).toStrictEqual(Option.some(1))
    expect(stored(schema, [], { 0: 1 })).toStrictEqual({ 0: Option.some(1) })
  })

  it('chooses the signature of the tagged member for both kinds of write', () => {
    const schema = Schema.Union([
      Schema.StructWithRest(Schema.TaggedStruct('A', {}), [under('v_', IntOption)]),
      Schema.StructWithRest(Schema.TaggedStruct('B', {}), [under('v_', Sets.of(Schema.Int))]),
    ])
    expect(stored(schema, [], { _tag: 'A', v_x: 1 })).toStrictEqual({
      _tag: 'A',
      v_x: Option.some(1),
    })
    expect(stored(schema, [], { _tag: 'B', v_x: [2] })).toStrictEqual({
      _tag: 'B',
      v_x: new Set([2]),
    })
    const direct = Option.getOrThrow(writePlanOf(schema.ast, ['v_x'])).writeHolds
    expect(direct.hold(1, KeyLeftOut, { _tag: 'A' })).toStrictEqual(Option.some(1))
    expect(direct.hold([2], KeyLeftOut, { _tag: 'B' })).toStrictEqual(new Set([2]))
  })

  it('retains a common rest through an untagged union', () => {
    const schema = Schema.Union([
      Schema.StructWithRest(Schema.Struct({ a: Schema.Int }), [under('v_', IntOption)]),
      Schema.StructWithRest(Schema.Struct({ b: Schema.String }), [under('v_', IntOption)]),
    ])
    expect(stored(schema, ['v_x'], 1)).toStrictEqual(Option.some(1))
    expect(stored(schema, [], { a: 2, v_x: null })).toStrictEqual({ a: 2, v_x: Option.none() })
    const json = { b: 'text', v_x: { _tag: 'Some', value: 1 } }
    expect(Machine.applyObserved(json, [], { schema })).toStrictEqual({
      b: 'text',
      v_x: Option.some(1),
    })
  })

  it('steps to a value of its Schema', () => {
    const State = Schema.Struct({ held: Held })
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.held, input.held)],
    })
    const given = { held: { o_a: Option.none(), n_a: null, s_a: new Set([1]) } }
    const { state } = Result.getOrThrow(Transition.step(Put, { held: {} }, given))
    expect(state).toStrictEqual(given)
    expect(() => Compile.transition(Put)).toThrow(LowerUnsupportedError)
    expect(() => print(Held)).toThrow('keys choose')
  })

  it('chooses the least indexed key even inside another record', () => {
    const bag = Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(
        Schema.String.check(Schema.isPattern(/^10$/)),
        Schema.Option(Schema.NullOr(Schema.Int)),
      ),
      Schema.Record(Schema.String.check(Schema.isPattern(/^2$/)), Schema.Int),
    ])
    const schema = Schema.Struct({ bag })
    // JS enumerates 2 first. Record keys compare as text, unlike tuple positions.
    expect(stored(schema, [], { bag: { 2: null, 10: null } })).toMatchObject({
      reason: 'ill-typed',
      at: 'write of null',
    })
  })

  it('keeps declaration order in a recorded plan with a different visit order', () => {
    const slot = Schema.Option(Schema.Int)
    const record = Schema.Struct({ z: slot, a: slot })
    const plan = describeHoldPlan(Option.getOrThrow(writePlanOf(record.ast, [])).plan)
    expect(plan).toMatchObject({
      inner: {
        fields: [
          ['z', {}],
          ['a', {}],
        ],
      },
    })
  })

  it('names the keys of each hold in the plan as data', () => {
    const plan = describeHoldPlan(Option.getOrThrow(writePlanOf(Held.ast, [])).plan)
    expect(plan).toMatchObject({
      inner: {
        closed: true,
        rest: [
          { keys: 'o_${string}' },
          { keys: 'n_${string}', plan: null },
          { keys: 's_${string}' },
        ],
      },
    })
  })
})

describe('an observed write of such a record', () => {
  const State = Schema.Struct({ held: Held, n: Schema.Int })
  const count = () =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
  const before = { held: { o_a: Option.some(1), n_a: null, s_a: new Set([1]) }, n: 0 }
  const json = { held: { o_a: { _tag: 'Some', value: 1 }, n_a: null, s_a: [1] }, n: 0 }
  const writes = [{ kind: 'path', path: ['n'], value: 1 }] as const

  it('is replayed where the Schema is', () => {
    expect(Machine.applyObserved(json, writes, { schema: State })).toStrictEqual({
      ...before,
      n: 1,
    })
    expect(Machine.make({ state: State, transitions: { Count: count() } }).stateSchema).toBe(State)
  })

  it('is refused by name on a page that holds the plan as data', () => {
    expect(() => observedPlanOf(State)).toThrow('o_${string}')
  })
})

describe('a key two declarations hold', () => {
  const field = <F extends Schema.Struct.Fields, V extends Schema.Top>(fields: F, value: V) =>
    Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, value)])

  it.each([
    ['the field, where the signature takes any value', field({ a: IntOption }, Schema.Unknown), 1],
    ['the signature, where the field takes any value', field({ a: Schema.Unknown }, IntOption), 1],
    ['both, where they agree', field({ a: IntOption }, IntOption), 1],
  ])('is held as %s says', (_, schema, written) => {
    expect(stored(schema, ['a'], written)).toStrictEqual(Option.some(written))
    expect(stored(schema, [], { a: null })).toStrictEqual({ a: Option.none() })
  })

  // Every reader that comes this far has refused such a key already, so the page's own refusal is asked alone.
  it('has no one declaration for a page to read it by', () => {
    const refuse = (why: string): never => {
      throw new Error(why)
    }
    const schema = field({ a: Schema.optionalKey(IntOption) }, Schema.UndefinedOr(Schema.Int))
    expect(() => stepAst(refuse, [schema.ast], 'a')).toThrow('cannot resolve "a"')
  })

  it('leaves out a key its field may leave out', () => {
    const schema = field({ a: Schema.optionalKey(Schema.Int) }, Schema.Int)
    expect(stored(schema, [], { a: null, b: 1 })).toStrictEqual({ b: 1 })
  })

  it('stores the form of absence both admit', () => {
    const schema = field({ a: Schema.NullishOr(Schema.Int) }, Schema.UndefinedOr(Schema.Int))
    expect(stored(schema, [], { a: null })).toStrictEqual({ a: undefined })
  })

  it.each([
    ['a field and a signature', field({ a: IntOption }, Sets.of(Schema.Int))],
    ['two forms of absence', field({ a: IntOption }, Schema.UndefinedOr(Schema.Int))],
    [
      'two signatures',
      Schema.StructWithRest(Schema.Struct({}), [
        under('o_', IntOption),
        endingIn('_s', Sets.of(Schema.Int)),
      ]),
    ],
    [
      'one signature inside another',
      Schema.StructWithRest(Schema.Struct({}), [
        under('o', IntOption),
        under('o_', Sets.of(Schema.Int)),
      ]),
    ],
  ])('refuses %s of different forms when the plan is made', (_, schema) => {
    expect(() => writePlanOf(schema.ast, [])).toThrow('in different forms')
  })

  it.each([
    ['start', under('o_', IntOption), under('s_', Sets.of(Schema.Int)), 'o_a', 's_a'],
    ['end', endingIn('_o', IntOption), endingIn('_s', Sets.of(Schema.Int)), 'a_o', 'a_s'],
  ])('takes two signatures whose keys %s apart', (_, one, other, option, set) => {
    const schema = Schema.StructWithRest(Schema.Struct({}), [one, other])
    expect(stored(schema, [], { [option]: 1, [set]: [1] })).toStrictEqual({
      [option]: Option.some(1),
      [set]: new Set([1]),
    })
  })
})
