/**
 * What a reader says of "`v` holds a value" is what evaluation says of it, at
 * every state the Schema admits. A Schema may take a `null` itself and declare
 * no absence (`Unknown`, `Json`, a declaration), so a reader that asks
 * `absenceOf` where it means `mayHold` answers for the text of the Schema and
 * not for its data: both checkers proved "`v` holds a value" of such a field.
 * A reader may say it does not know; it may not say the opposite.
 *
 * `absence-boundary.test.ts` lists the readers that ask `absenceOf`, and why.
 * `pnpm mutate packages/metakit/test/may-hold.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Effect, Layer, Option, Result, Schema, type SchemaAST } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Arr, Bool, Expr, Opt, Path, Rec, Transition, type Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { invariantUnder } from '../src/abstract/readers.js'
import { absenceOf } from '../src/absence.js'
import { fitsResult, valueFits } from '../src/artifactResult.js'
import { outputDigest } from '../src/evidenceStore.js'
import * as Node from '../src/node.js'
import { mayHold, nullWriteOf, takenForms } from '../src/mayHold.js'
import { notOp } from '../src/ops/bool.js'
import { foreignArgsWithin } from '../src/ops/lawsForeign.js'
import { astWithin } from '../src/ops/lawsSchema.js'
import { lowering } from '../src/prove/lower.js'
import { shapeOf } from '../src/prove/shape.js'
import { loadZ3 } from '../src/prove/z3Instance.js'
import { resolveAstSegments } from '../src/schemaAt.js'
import { cannotBeNull } from '../src/transitionCommutesReasons.js'
import { witnesses } from '../src/sqlPresence.js'
import { takes } from '../src/typeAdmits.js'

const NullOrFlag = Schema.declare(
  (value: unknown): value is boolean | null => value === null || typeof value === 'boolean',
)

/** Schemas that take a null with no `Schema.Null` in them, one that declares it, and one that takes none. */
const kinds: ReadonlyArray<
  readonly [name: string, schema: Schema.Codec<unknown>, takesNull: boolean]
> = [
  ['Json', Schema.Json, true],
  ['Unknown', Schema.Unknown, true],
  ['Any', Schema.Any, true],
  ['a declaration', NullOrFlag, true],
  ['suspend(Json)', Schema.suspend(() => Schema.Json), true],
  ['Union(Int, Json)', Schema.Union([Schema.Int, Schema.Json]), true],
  ['NullOr(Boolean)', Schema.NullOr(Schema.Boolean), true],
  ['Boolean', Schema.Boolean, false],
]

type Ask<A> = <State>(
  state: Schema.Codec<State>,
  goal: Expr.Expr<State, boolean | null>,
  states: ReadonlyArray<State>,
) => A

/** `ask` of a field of `schema` in each form around it: the goal is that every value held there is one. */
const inEachForm = <A>(ask: Ask<A>, schema: Schema.Codec<unknown>, takesNull: boolean) => {
  const alone = Schema.Struct({ v: schema })
  const optional = Schema.Struct({ v: Schema.optionalKey(schema) })
  const listed = Schema.Struct({ v: Schema.Array(schema) })
  const values = takesNull ? [null, true] : [true]
  return {
    alone: ask(
      alone,
      Opt.isSome(Path.from(alone).v),
      values.map(v => ({ v })),
    ),
    optional: ask(optional, Opt.isSome(Path.from(optional).v), [{}, ...values.map(v => ({ v }))]),
    listed: ask(
      listed,
      Arr.every(Path.from(listed).v, each => Opt.isSome(each)),
      values.map(v => ({ v: [v] })),
    ),
  }
}

type Reader = <State>(
  state: Schema.Codec<State>,
  goal: Expr.Expr<State, boolean | null>,
) => Verdict.Verdict<unknown> | Promise<Verdict.Verdict<unknown>>

const readers: Readonly<Record<string, Reader>> = {
  'the abstract checker': (state, goal) => invariantUnder(state, goal, []),
  'the prover': (state, goal) => Effect.runPromise(Prove.invariant(state, goal)),
}

/** The reader's verdict of the goal, and whether evaluation holds it at every state. */
const beside =
  (reader: Reader) =>
  async <State>(
    state: Schema.Codec<State>,
    goal: Expr.Expr<State, boolean | null>,
    states: ReadonlyArray<State>,
  ) => ({
    always: states.every(each => Expr.eval(goal, each) === true),
    says: (await reader(state, goal))._tag,
  })

describe.each(Object.entries(readers))('%s', (_, reader) => {
  it.each(kinds)('says of %s nothing evaluation denies', async (_, schema, takesNull) => {
    const asked = inEachForm(beside(reader), schema, takesNull)
    for (const [form, answer] of Object.entries(asked)) {
      const { always, says } = await answer
      expect(says, form).not.toBe(always ? 'False' : 'True')
    }
    // The control: a reader that knew nothing of any field would pass the lines above.
    if (!takesNull) expect((await asked.alone).says).toBe('True')
  })

  // An accessor of an `Option` of a value that declares a null is refused.
  it.each(kinds.filter(([name]) => name !== 'NullOr(Boolean)'))(
    'says of an Option of %s, and of a record of it, nothing evaluation denies',
    async (_, schema, takesNull) => {
      const ask = beside(reader)
      const values = takesNull ? [null, true] : [true]
      const inOption = Schema.Struct({ v: Schema.Option(schema) })
      const inRecord = Schema.Struct({ v: Schema.Record(Schema.String, schema) })
      const { k: atKey } = Path.from(inRecord).v
      if (atKey === undefined) throw new Error('a record has an accessor for any key')
      const answers = [
        await ask(inOption, Opt.isSome(Path.from(inOption).v), [
          { v: Option.none() },
          ...values.map(v => ({ v: Option.some(v) })),
        ]),
        await ask(inRecord, Opt.isSome(atKey), [{ v: {} }, ...values.map(k => ({ v: { k } }))]),
      ]
      for (const { always, says } of answers) expect(says).not.toBe(always ? 'False' : 'True')
    },
  )
})

/** `Schema.is` of an absence: it holds, it does not, or a check of the Schema gives no answer. */
const isOf = (schema: Schema.Codec<unknown>, absence: null | undefined) => {
  try {
    return Schema.is(schema)(absence) ? 'fits' : 'refused'
  } catch {
    return 'unknown'
  }
}
const throwsOn = (...absences: ReadonlyArray<unknown>) =>
  Schema.makeFilter<unknown>(value => {
    if (absences.includes(value)) throw new Error('not for an absence')
    return true
  })
const Throwing = Schema.declare((value: unknown): value is unknown => {
  if (value === null) throw new Error('not for a null')
  return true
})

const drawn: ReadonlyArray<readonly [string, Schema.Codec<unknown>]> = [
  ['Json', Schema.Json],
  ['Unknown', Schema.Unknown],
  ['Unknown that throws on both', Schema.Unknown.check(throwsOn(null, undefined))],
  ['Unknown that throws on a null', Schema.Unknown.check(throwsOn(null))],
  ['Unknown but null', Schema.Unknown.check(Schema.makeFilter(value => value !== null))],
  ['Void that throws on a null', Schema.Void.check(throwsOn(null))],
  ['Void but undefined', Schema.Void.check(Schema.makeFilter(value => value !== undefined))],
  [
    'a union with a Void, but null',
    Schema.Union([Schema.Never, Schema.Void]).check(Schema.makeFilter(value => value !== null)),
  ],
  ['a declaration that takes a null', NullOrFlag],
  ['a declaration that takes none', Schema.Date],
  ['a declaration that throws on a null', Throwing],
  ['suspend(Json)', Schema.suspend(() => Schema.Json)],
  ['suspend(throwing)', Schema.suspend(() => Schema.Unknown.check(throwsOn(null)))],
  ['NullOr(Int)', Schema.NullOr(Schema.Int)],
  ['Option(Int)', Schema.Option(Schema.Int)],
  ['Int', Schema.Int],
  ['a struct', Schema.Struct({ a: Schema.Int })],
  ['Never', Schema.Never],
]
/** Every union of two drawn members, in both orders and both modes, alone, suspended, and inside another. */
const unions = drawn.flatMap(([a, first]) =>
  drawn.flatMap(([b, second]) =>
    (['anyOf', 'oneOf'] as const).flatMap(mode => {
      const union: Schema.Codec<unknown> = Schema.Union([first, second], { mode })
      const label = `${mode}(${a}, ${b})`
      return [
        [label, union],
        [`suspend ${label}`, Schema.suspend(() => union)],
        [`(Int | ${label})`, Schema.Union([Schema.Int, union])],
      ] as const
    }),
  ),
)

describe('mayHold of a union', () => {
  it('never refuses an absence Schema.is takes, nor takes one it does not', () => {
    const answers = new Map<string, number>()
    for (const [label, schema] of [...drawn, ...unions]) {
      const { noValue, heldForms, absentWrite } = mayHold(schema.ast)
      const taken = takenForms(schema.ast)
      const { declaresNull, declaresUndefined } = absenceOf(schema.ast)
      const forms = { null: declaresNull, undefined: declaresUndefined }
      for (const [form, absence] of [
        ['null', null],
        ['undefined', undefined],
      ] as const) {
        const is = isOf(schema, absence)
        const answer = takes(schema.ast, absence)
        const pair = `${is}, said ${answer}`
        answers.set(pair, (answers.get(pair) ?? 0) + 1)
        // Where it does not say `unknown` it says what `Schema.is` does.
        if (answer !== 'unknown') expect(answer, `${label}: ${form}`).toBe(is)
        // It cannot tell only where Effect cannot, or of a Void.
        else if (is !== 'unknown') expect(label).toContain('Void')
        const declares = answer === 'refused' && forms[form]
        expect(heldForms[form], label).toBe(answer !== 'refused' || declares)
        if (heldForms[form]) expect(noValue, label).toBe(true)
        expect(taken[form], label).toBe(answer === 'fits' || declares)
        if (absentWrite === form)
          expect(nullWriteOf(schema.ast), label).toBe(declares ? 'fits' : answer)
      }
    }
    // How often it cannot tell: a change of these is a change of what the checkers can say.
    expect(Object.fromEntries(answers)).toEqual({
      'fits, said fits': 1225,
      'fits, said unknown': 616,
      'refused, said refused': 867,
      'refused, said unknown': 338,
      'unknown, said unknown': 878,
    })
  })

  it('says of an honest field what Schema.is says', () => {
    const Name = Schema.String.pipe(Schema.brand('Name'))
    class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}
    class Tagged extends Schema.TaggedClass<Tagged>()('Tagged', { x: Schema.Int }) {}
    const honest: ReadonlyArray<Schema.Codec<unknown, unknown>> = [
      Schema.Date,
      Schema.Json,
      Schema.NullOr(Schema.Json),
      Schema.Union([Schema.Int, Schema.Json]),
      Schema.Struct({ v: Schema.optionalKey(Schema.Unknown) }).fields.v,
      Schema.Struct({ v: Schema.optional(Schema.Unknown) }).fields.v,
      Name,
      Schema.NullOr(Name),
      Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
      Schema.NullOr(Schema.Int).check(Schema.makeFilter(value => value !== 0)),
      Schema.Unknown.check(Schema.makeFilter(value => value !== null)),
      Schema.UndefinedOr(Schema.Date),
      Schema.NullOr(Schema.Union([Schema.Int, Schema.String], { mode: 'oneOf' })),
      NullOrFlag,
      Schema.NullOr(NullOrFlag),
      Schema.Option(Schema.Json),
      Schema.ReadonlySet(Schema.Int),
      Point,
      Tagged,
      Schema.NullOr(Tagged),
      Schema.Union([Point, Tagged, Schema.Null]),
      Schema.Record(Schema.String, Schema.Json),
      Schema.TemplateLiteral(['a', Schema.String]),
    ]
    for (const [at, schema] of honest.entries())
      for (const absence of [null, undefined])
        expect(takes(schema.ast, absence), `${at}: ${absence}`).toBe(isOf(schema, absence))
  })

  it('does not say of a Schema that opens onto itself, nor of a Void', () => {
    const Loop: Schema.Codec<unknown> = Schema.Union([Schema.suspend(() => Loop), Schema.Json])
    expect(takes(Loop.ast, null)).toBe('unknown')
    expect(takes(Schema.Void.ast, null)).toBe('unknown')
    expect(mayHold(Schema.Void.ast).noValue).toBe(true)
  })

  it('never says a place holds a value where a step takes a state that holds none', () => {
    let taken = 0
    for (const [label, schema] of [...drawn, ...unions.filter((_, at) => at % 3 === 0)]) {
      const State = Schema.Struct({ v: schema, n: Schema.Int })
      const Set2 = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 2)],
      })
      for (const v of [null, undefined]) {
        const took = (() => {
          try {
            return Result.isSuccess(Transition.step(Set2, { v, n: 1 }, {}))
          } catch {
            return false
          }
        })()
        if (!took) continue
        taken++
        expect(mayHold(schema.ast).noValue, `${label}: ${v}`).toBe(true)
        expect(witnesses(schema.ast), label).toBe(false)
      }
    }
    expect(taken).toBeGreaterThan(100)
  })

  it('is asked of every variant at once, so one whose check throws makes no claim for the others', async () => {
    const State = Schema.Union([
      Schema.Struct({ k: Schema.Literal('a'), v: Schema.Unknown.check(throwsOn(null)) }),
      Schema.Struct({ k: Schema.Literal('b'), v: Schema.Json }),
    ])
    const held = { k: 'b', v: null } as const
    expect(Schema.is(State)(held)).toBe(true)
    const goal = Opt.isSome(Path.from(State).v)
    expect(Expr.eval(goal, held)).toBe(false)
    for (const reader of Object.values(readers))
      expect((await reader(State, goal))._tag).not.toBe('True')
  })
})

describe('a reader where a check gives no answer for a null', () => {
  it.each<readonly [string, Schema.Codec<unknown>]>([
    ['Unknown that throws on both', Schema.Unknown.check(throwsOn(null, undefined))],
    ['Void', Schema.Void],
  ])('claims of %s neither that a null fits nor that it is refused', async (_, schema) => {
    const State = Schema.Struct({ v: schema, n: Schema.Int })
    const Clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.v, null)],
    })
    // The reason is asked too: a claim that the null is refused ends undecided as well, at its replay.
    const unsaid = {
      _tag: 'Unknown',
      reason: expect.stringContaining('takes a null, which its own check does not say'),
    }
    expect(mayHold(schema.ast).noValue).toBe(true)
    expect(nullWriteOf(schema.ast)).toBe('unknown')
    expect(Abstract.checkTransition(State, Clear)).toMatchObject(unsaid)
    expect(await Effect.runPromise(Prove.transition(State, Clear))).toMatchObject(unsaid)
    expect(valueFits(null, schema.ast)).toBe(undefined)
    expect(valueFits(null, Schema.Union([schema, Schema.Json]).ast)).toBe(undefined)
  })
})

describe('a write of null', () => {
  const Odd = Schema.Unknown.check(throwsOn(null))
  const NoNull = Schema.NullOr(Schema.Int).check(Schema.makeFilter(value => value !== null))
  const cleared = (v: Schema.Codec<unknown> | Schema.optionalKey<Schema.Codec<unknown>>) => {
    const State = Schema.Struct({ v, n: Schema.Int })
    const Clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.v, null)],
    })
    return Transition.step(Clear, { v: 1, n: 1 }, {})
  }

  it('stores a form the Schema surely takes before one a check gives no answer for', () => {
    expect(cleared(Schema.optionalKey(Odd))).toMatchObject({ success: { state: { n: 1 } } })
    expect(mayHold(Schema.Struct({ v: Schema.optionalKey(Odd) }).fields.v.ast).absentWrite).toBe(
      'omit',
    )
    expect(cleared(Schema.Unknown.check(throwsOn(null, undefined)))).toMatchObject({
      failure: { why: { _tag: 'Unreadable' } },
    })
  })

  it('stores a null the Schema takes and does not declare, though the key may be left out', () => {
    const step = cleared(Schema.optionalKey(Schema.Json))
    expect(Result.getOrThrow(step).state).toStrictEqual({ v: null, n: 1 })
  })

  it('stores a declared null its own check refuses, so the step is refused', () => {
    expect(cleared(Schema.optionalKey(NoNull))).toMatchObject({
      failure: { why: { _tag: 'Invalid' } },
    })
  })
})

/** A Schema that declares a form of absence, with a check around it, and a value it holds. */
const spelled: ReadonlyArray<
  readonly [string, (check: SchemaAST.Filter<unknown>) => Schema.Codec<unknown>, unknown]
> = [
  ['NullOr(String)', check => Schema.NullOr(Schema.String).check(check), 'a'],
  ['NullOr(Int)', check => Schema.NullOr(Schema.Int).check(check), 1],
  ['NullOr(Json)', check => Schema.NullOr(Schema.Json).check(check), 1],
  [
    'NullOr(Struct)',
    check => Schema.NullOr(Schema.Struct({ a: Schema.Int })).check(check),
    { a: 1 },
  ],
  ['UndefinedOr(Int)', check => Schema.UndefinedOr(Schema.Int).check(check), 1],
  ['Option(Int)', check => Schema.Option(Schema.Int).check(check), Option.some(1)],
  [
    'NullOr(Boolean) in a union',
    check => Schema.Union([Schema.Int, Schema.NullOr(Schema.Boolean).check(check)]),
    1,
  ],
  [
    'suspend(NullOr(Int))',
    check => Schema.suspend(() => Schema.NullOr(Schema.Int).check(check)),
    1,
  ],
]
const holdsNone = (value: unknown) =>
  value === null || value === undefined || (Option.isOption(value) && Option.isNone(value))
const around: ReadonlyArray<readonly [string, SchemaAST.Filter<unknown>]> = [
  ['refuses the absence', Schema.makeFilter<unknown>(value => !holdsNone(value))],
  ['takes all', Schema.makeFilter<unknown>(() => true)],
]

const proves = <A, E>(verdict: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(verdict)

describe('a declared absence with a check around it', () => {
  it('is proved to fit where no check is around it, so the cases below reach the checkers', async () => {
    const State = Schema.Struct({ v: Schema.NullOr(Schema.Int), n: Schema.Int })
    const Clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.v, null)],
    })
    expect(Abstract.checkTransition(State, Clear)._tag).toBe('True')
    expect((await proves(Prove.transition(State, Clear)))._tag).toBe('True')
    expect(valueFits(null, State.fields.v.ast)).toBe(true)
  })

  it.each(
    spelled.flatMap(([name, build, value]) =>
      around.flatMap(([what, check]) =>
        [false, true].map(optional => ({ name, what, optional, schema: build(check), value })),
      ),
    ),
  )(
    '$name, whose check $what (optional: $optional): no reader says True where the step refuses',
    async ({ schema, optional, value }) => {
      const v = optional ? Schema.optionalKey(schema) : schema
      const State = Schema.Struct({ v, n: Schema.Int })
      const Clear = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.v, null)],
      })
      // The null is one arm of a choice, which each checker follows in its own way.
      const Choose = Transition.make({
        state: State,
        input: Schema.Struct({ clear: Schema.Boolean }),
        apply: ({ state, input }) => [
          Transition.set(state.v, Expr.when(input.clear, { then: null, else: state.v })),
        ],
      })
      const start = { v: value, n: 1 }
      const asked = [
        {
          commits: Result.isSuccess(Transition.step(Clear, start, {})),
          says: [
            Abstract.checkTransition(State, Clear),
            await proves(Prove.transition(State, Clear)),
          ],
        },
        {
          commits: Result.isSuccess(Transition.step(Choose, start, { clear: true })),
          says: [
            Abstract.checkTransition(State, Choose),
            await proves(Prove.transition(State, Choose)),
          ],
        },
      ]
      for (const { commits, says } of asked)
        for (const { _tag } of says) expect(_tag).not.toBe(commits ? 'False' : 'True')
      const taken = [null, undefined, Option.none()].some(Schema.is(schema))
      expect(valueFits(null, schema.ast)).not.toBe(!taken)
    },
  )
})

describe('a struct copied whole from one that may hold a null', () => {
  const copied = <A, I>(from: Schema.Codec<A, I>, to: Schema.Codec<A, I>) => {
    const State = Schema.Struct({ a: Schema.Struct({ v: from }), b: Schema.Struct({ v: to }) })
    const Copy = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.b, state.a)],
    })
    return { State, Copy }
  }

  // Effect takes any value for a `Void`, so the step commits; `takes` does not follow what one hands on.
  it.each([
    ['Void', Schema.Void],
    ['Union(Int, Void)', Schema.Union([Schema.Int, Schema.Void])],
  ] as const)('is undecided where nothing says whether %s takes it', async (_, schema) => {
    const { State, Copy } = copied<unknown, unknown>(schema, schema)
    const start = { a: { v: null }, b: { v: undefined } }
    expect(Result.isSuccess(Transition.step(Copy, start, {}))).toBe(true)
    expect(await proves(Prove.transition(State, Copy))).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('whether "state.b.v" takes a null'),
    })
  })

  it('is refuted where the target surely refuses it, as the step refuses', async () => {
    const { State, Copy } = copied<number | null, number | null>(
      Schema.NullOr(Schema.Int),
      Schema.Int,
    )
    const start = { a: { v: null }, b: { v: 1 } }
    expect(Result.isSuccess(Transition.step(Copy, start, {}))).toBe(false)
    expect((await proves(Prove.transition(State, Copy)))._tag).toBe('False')
  })
})

describe('a column that stands for its struct', () => {
  it('is one of a kind no column stores as NULL, so never of a declaration', () => {
    for (const schema of [Schema.String, Schema.Int, Schema.Boolean, Schema.Literal('a')])
      expect(witnesses(schema.ast)).toBe(true)
    for (const schema of [Schema.Date, NullOrFlag, Schema.Unknown, Schema.NullOr(Schema.Int)])
      expect(witnesses(schema.ast)).toBe(false)
  })
})

describe('a term an artifact carries', () => {
  it.each(kinds)(
    'of %s fits a Boolean only where evaluation gives one at every state',
    (_, schema, takesNull) => {
      const State = Schema.Struct({ v: schema })
      const readOf = ({ segments }: Node.PathNode) => resolveAstSegments(State.ast, segments)
      const not = Bool.not(Opt.isSome(Path.from(State).v))
      expect(fitsResult(Path.nodeOf(not), Schema.Boolean.ast, readOf)).toBe(true)
      const { v } = Path.from(State)
      const always = (takesNull ? [null, true] : [true]).every(
        each => typeof Expr.eval(v, { v: each }) === 'boolean',
      )
      const read = Node.Call({ op: notOp, args: [Path.nodeOf(v)] })
      expect(fitsResult(read, Schema.Boolean.ast, readOf)).toBe(always)
    },
  )
})

describe('a migration as a SELECT', () => {
  const written = (schema: Schema.Codec<unknown>) => {
    const From = Schema.Struct({ id: Schema.Int, v: schema })
    const To = Schema.Struct({ id: Schema.Int, w: schema })
    const move = Migration.make({
      from: From,
      to: To,
      transform: ({ from }) => Rec.make(To, { id: from.id, w: from.v }),
    })
    return { move, select: Sql.migrationSelect('t', move, { dialect: 'sqlite' }) }
  }

  it.each(kinds.filter(([, , takesNull]) => takesNull))(
    'keeps the row that holds a null of %s, as the migration does',
    (_, schema) => {
      const { move, select } = written(schema)
      expect(Migration.run(move, { id: 1, v: null })).toEqual(Result.succeed({ id: 1, w: null }))
      // A Schema whose check SQL cannot write is declined by name, which claims nothing.
      if (Result.isFailure(select)) return
      const db = new DatabaseSync(':memory:')
      db.exec('CREATE TABLE t (id INTEGER, v ANY); INSERT INTO t VALUES (1, NULL)')
      const params = select.success.params.map(each =>
        typeof each === 'number' ? each : String(each),
      )
      expect(db.prepare(select.success.text).all(...params)).toMatchObject([{ id: 1, w: null }])
    },
  )

  it('is written for an Unknown, so the cases above are not all declined', () => {
    expect(Result.isSuccess(written(Schema.Unknown).select)).toBe(true)
  })
})

describe('a proof kept by a prover that took such a field to hold a value', () => {
  const kept = new Map<string, string>()
  /** A store of `kept`; `get` answers for a key it lacks, as an earlier run left it. */
  const storeOf = (get: (key: string) => Effect.Effect<string | undefined>) =>
    Artifact.EvidenceStore.layer.pipe(
      Layer.provide(
        Layer.succeed(
          KeyValueStore.KeyValueStore,
          KeyValueStore.makeStringOnly({
            get,
            set: (key, value) => Effect.sync(() => void kept.set(key, value)),
            remove: () => Effect.void,
            clear: Effect.void,
            size: Effect.sync(() => kept.size),
            keys: Effect.sync(() => [...kept.keys()]),
          }),
        ),
      ),
    )

  /** The arm that ends in a state the Schema refuses, from a `v` of null: with `v` never null, no step commits. */
  const prove = async (store: Layer.Layer<Artifact.EvidenceStore>) => {
    vi.resetModules()
    const { Opt, Transition } = await import('@doeixd/metakit')
    const Machine = await import('@doeixd/metakit/machine')
    const Prove = await import('@doeixd/metakit/prove')
    const State = Schema.Struct({
      v: Schema.Json,
      n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const Empty = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.v),
      apply: ({ state }) => [Transition.set(state.n, -1)],
    })
    const report = await Effect.runPromise(
      Prove.machine(Machine.make({ state: State, transitions: { Empty } })).pipe(
        Effect.provide(store),
      ),
    )
    return report.entries.map(({ status, reused }) => ({ status, reused }))
  }

  afterEach(() => {
    vi.doUnmock('../src/evaluationVersion.js')
    vi.resetModules()
  })

  it('is not believed: the goal is asked again, and refuted', async () => {
    const wrong = { proved: { tier: 'zone', vacuous: true } }
    const outputHash = await Effect.runPromise(outputDigest(Schema.Json, wrong))
    vi.doMock('../src/evaluationVersion.js', () => ({ EVALUATION_VERSION: 14 }))
    const earlier = await prove(
      storeOf(key =>
        Effect.sync(() => {
          kept.set(key, JSON.stringify({ key, outputHash, value: wrong }))
          return kept.get(key)
        }),
      ),
    )
    // The entry is one a reader of its own version takes.
    expect(earlier).toEqual([{ status: 'proved', reused: true }])
    vi.doUnmock('../src/evaluationVersion.js')
    expect(await prove(storeOf(key => Effect.sync(() => kept.get(key))))).toEqual([
      { status: 'refuted', reused: false },
    ])
  }, 30_000)
})

describe('proofs of non-null reads', () => {
  it('the foreign law reader excludes absence unless the operation handles it before checking arguments', () => {
    for (const [name, schema, takesNull] of kinds) {
      const accepts = Schema.is(schema)
      expect(astWithin(schema.ast, schema.ast, accepts, false), name).toBe(!takesNull)
      expect(astWithin(schema.ast, schema.ast, accepts, true), name).toBe(true)
      const operation = Operation.define({
        id: 'test.absent-law',
        version: 1,
        args: [schema],
        returns: Schema.Boolean,
        nulls: 'own',
      })
      const read = Path.from(Schema.Struct({ v: schema })).v
      expect(foreignArgsWithin(operation.descriptor, [Path.nodeOf(read)]), name).toBe(!takesNull)
    }
  })

  it('the commutativity reader allows every absence its field can hold', () => {
    for (const [name, schema, takesNull] of kinds) {
      const State = Schema.Struct({ v: schema, n: Schema.Int })
      const tr = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const read = Path.from(Schema.Struct({ state: State })).state.v
      expect(cannotBeNull(tr, Path.nodeOf(read), Option.none()), name).toBe(!takesNull)
    }
  })

  it('a complete related row with an undeclared null need not contribute a distinct value', async () => {
    const { z3 } = await loadZ3()
    for (const schema of [Schema.Boolean, NullOrFlag, Schema.suspend(() => NullOrFlag)]) {
      const Parent = Schema.Struct({ id: Schema.String })
      const Child = Schema.Struct({ id: Schema.String, parentId: Schema.String, v: schema })
      const relation = Relation.define({
        name: 'children',
        from: Child,
        to: Parent,
        key: p => p.id,
        by: c => c.parentId,
      })
      const parent = Path.from(Parent)
      const distinct = Relation.countDistinct(parent, relation, row => row.v)
      const count = Relation.count(parent, relation)
      const takesNull = Schema.is(schema)(null)
      if (takesNull) {
        const held = Relation.withRows({ id: 'p' }, relation, [{ id: 'c', parentId: 'p', v: null }])
        expect(Expr.eval(distinct, held)).toBe(0)
      }
      const solver = new z3.Solver()
      try {
        const lowered = lowering(z3, solver, shapeOf([[[], Parent]]))
        const total = lowered.lower(Path.nodeOf(count))
        const result = lowered.lower(Path.nodeOf(distinct))
        // The count constraints must themselves allow a null row, even if
        // the checker also has to consider an opaque refusal for its value.
        solver.add(
          z3.Eq(total.value, z3.Int.val(1)),
          z3.Eq(result.value, z3.Int.val(0)),
          z3.Not(total.isNull),
          z3.Not(total.refused),
          z3.Not(result.isNull),
          z3.Not(result.refused),
        )
        expect(await solver.check()).toBe(takesNull ? 'sat' : 'unsat')
      } finally {
        solver.release()
      }
    }
  })
})
