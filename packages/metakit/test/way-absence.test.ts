/**
 * Whether a read may find nothing on the way to its place, asked by every
 * reader that must know: each way a place may be reached (`ways`), alone and
 * one below another, to each leaf. What is so is read off the states: every
 * state the ways give is evaluated, and a reader that says a read is never
 * null, where one of those states makes it null, fails here. A missing variant
 * field can also be present as an unchecked extra. No typed result follows in that case.
 * `pnpm mutate packages/metakit/test/way-absence.mutations.ts`.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Opt, Ord, Path, Rec, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { readReach } from '../src/caseNarrowing.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Prove from '../src/prove.js'
import * as Verdict from '../src/verdict.js'
import { referenceOutcome } from './support/holdLaw.js'
import { Leaf, cells, keyed, readFrom, records } from './support/ways.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('a read that may find nothing on the way is known to give null', () => {
  it.each(cells)('$name', async cell => {
    const Row = Schema.Struct({ x: cell.schema })
    const env = { row: Row }
    const read = readFrom(
      Path.field<Path.EnvOf<typeof env>, 'row'>('row', Option.some(Row.ast)),
      cell,
    )
    // cast: a field left out is one the row's Schema admits, as asked of each row below.
    const rows = cell.values.map(value => keyed('x', value)) as unknown as ReadonlyArray<
      typeof Row.Type
    >
    for (const row of rows) expect(Schema.is(Row)(row), JSON.stringify(row)).toBe(true)
    const answers = rows.map(row => referenceOutcome(read, { row }))
    const everNull = answers.some(answer => answer.kind === 'value' && answer.value === null)
    expect(answers.every(answer => answer.kind === 'value')).toBe(true)

    const open = cell.chain.includes('a union one variant of which lacks it')
    const wire = viaJson(await Effect.runPromise(Artifact.encodeExpr(read)))
    const nullable = await run(
      Artifact.decodeExpr(wire, { env, result: Schema.NullOr(Schema.Int) }),
    )
    if (open) {
      expect(Result.isFailure(nullable) && nullable.failure).toMatchObject({ phase: 'type' })
      // Compare the same read through a result whose type the receiver can establish.
      const presence = Opt.isSome(read)
      const encoded = viaJson(await Effect.runPromise(Artifact.encodeExpr(presence)))
      const decoded = await Effect.runPromise(
        Artifact.decodeExpr(encoded, { env, result: Schema.Boolean }),
      )
      expect(await Effect.runPromise(Artifact.fingerprint(decoded))).toBe(
        await Effect.runPromise(Artifact.fingerprint(presence)),
      )
      for (const row of rows)
        expect(Expr.evaluate(decoded, { row })).toBe(Expr.evaluate(presence, { row }))
    } else {
      expect(await Effect.runPromise(Artifact.fingerprint(Result.getOrThrow(nullable)))).toBe(
        await Effect.runPromise(Artifact.fingerprint(read)),
      )
    }
    const whole = await run(Artifact.decodeExpr(wire, { env, result: Schema.Int }))
    expect(Result.isFailure(whole), 'decoded as one that gives a value').toBe(everNull)

    // The prover, on the same read from the root of a state.
    const inState = cell.keys.reduce(
      (path, key, at) => Path.child(path, key, cell.asts[at + 1]!),
      Path.child(Path.root<typeof Row.Type>(Option.some(Row.ast)), 'x', cell.schema.ast),
    )
    const verdict = await Effect.runPromise(Prove.invariant(Row, Opt.isSome(inState)))
    if (everNull) expect(Verdict.isTrue(verdict)).toBe(false)
    else expect(Verdict.isFalse(verdict)).toBe(false)

    // The Schema of a record a step emits it in.
    const step = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Was', { it: readFrom(state, cell) })],
    })
    if (open) {
      expect(() => Machine.records(step)).toThrow('no result Schema')
    } else {
      const Records = Machine.records(step)
      for (const answer of answers)
        expect(
          answer.kind === 'value' && Schema.is(Records)({ _tag: 'Was', it: answer.value }),
          JSON.stringify(answer),
        ).toBe(true)
      expect(Schema.is(Records)({ _tag: 'Was', it: null }), 'a record holding null').toBe(everNull)
    }

    // The slot a bundle states for it, where one can hold it.
    const bundle = await run(Artifact.encodeExprBundle(read, { env, profile: Language.safeIntK3 }))
    if (Result.isSuccess(bundle))
      expect(bundle.success.slots.map(slot => slot.nullable)).toEqual([everNull])
  })

  it.each(cells)('$name, below the row of a fold', async cell => {
    const Row = Schema.Struct({ x: cell.schema })
    for (const Rows of [Schema.Array(Row), Schema.Array(Schema.suspend(() => Row))]) {
      const env = { rows: Rows }
      const list = Path.from(Schema.Struct(env)).rows
      const terms: ReadonlyArray<Expr.Expr<Path.EnvOf<typeof env>, unknown>> = [
        Arr.every(list, row => Opt.isSome(readFrom(row, cell))),
        Arr.find(
          list,
          () => true,
          row => readFrom(row, cell),
        ),
      ]
      for (const each of terms) {
        const wire = viaJson(await Effect.runPromise(Artifact.encodeExpr(each)))
        const decoded = Result.getOrThrow(
          await run(Artifact.decodeExpr(wire, { env, result: Schema.Unknown })),
        )
        for (const value of cell.values) {
          // cast: as above.
          const at = { rows: [keyed('x', value)] } as unknown as Path.EnvOf<typeof env>
          expect(referenceOutcome(decoded, at)).toEqual(referenceOutcome(each, at))
        }
      }
    }
  })

  it.each(records)('Rec.pick of $name', cell => {
    const Row = Schema.Struct({ x: cell.schema })
    const Rows = Schema.Array(Row)
    const picked = (row: object) => {
      // cast: the field at each key of the cell, read as an accessor reads it.
      const record = ['x', ...cell.keys].reduce<object>(
        (path, key) => Reflect.get(path, key) as object,
        row,
      ) as Path.Path<unknown, typeof Leaf.Type>
      return Rec.pick(record, leaf => [leaf.n])
    }
    const rows = Path.forEnv({ rows: Rows }).rows
    const step = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [Transition.emit('Was', { it: picked(state) })],
    })
    for (const value of cell.values) {
      const row = keyed('x', value)
      const env = { row, rows: [row] }
      const want = referenceOutcome(
        readFrom(Path.field<typeof env, 'row'>('row', Option.some(Row.ast)), cell),
        env,
      )
      expect(referenceOutcome(picked(Path.from(Row)), row), 'from a root').toEqual(want)
      expect(referenceOutcome(picked(Path.forEnv({ row: Row }).row), env), 'from a slot').toEqual(
        want,
      )
      // cast: a field left out is one the row's Schema admits.
      const stepped = Transition.step(step, row as unknown as typeof Row.Type, {})
      expect(Result.getOrThrow(stepped).emitted, "from a step's state").toEqual([
        { _tag: 'Was', it: want.kind === 'value' ? want.value : want },
      ])
      expect(
        referenceOutcome(
          Arr.find(rows, () => true, picked),
          env as unknown as Path.EnvOf<{ readonly rows: typeof Rows }>,
        ),
        "from a fold's row",
      ).toEqual(want)
    }
  })

  it('a key that must be there stays so beside a Suspend of a body marked optional', () => {
    const Two = Schema.Union([
      Schema.TaggedStruct('A', { f: Schema.suspend(() => Schema.optionalKey(Schema.Int)) }),
      Schema.TaggedStruct('B', { f: Schema.String }),
    ])
    expect(Option.map(Path.nodeOf(Path.from(Two).f).ast, SchemaAST.isOptional)).toEqual(
      Option.some(false),
    )
    expect(Schema.is(Two)({ _tag: 'A' })).toBe(false)
  })

  it("a step's guard says which variant it emits from", () => {
    const State = Schema.Struct({
      n: Schema.Int,
      at: Schema.Union([
        Schema.TaggedStruct('A', { k: Schema.Int }),
        Schema.TaggedStruct('B', { k: Schema.Int }),
        Schema.TaggedStruct('C', {}),
      ]),
    })
    const { state } = Path.forEnv({ state: State })
    const is = (tag: 'A' | 'B' | 'C') => Eq.is(state.at._tag, tag)
    const many = Ord.gt(state.n, 0)
    const guards = [
      [is('A'), false],
      [Bool.and(is('A'), many), false],
      [Expr.when(is('A'), { then: many, else: false }), false],
      [Bool.or(is('A'), is('B')), false],
      [Bool.or(is('A'), is('C')), true],
      [Bool.or(is('A'), many), true],
      [Bool.not(is('A')), true],
    ] as const
    for (const [guard, admitsExtras] of guards) {
      const step = Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: () => guard,
        apply: () => [],
        emits: $ => [Transition.emit('Was', { it: Path.child($.state.at, 'k', Schema.Int.ast) })],
      })
      if (admitsExtras)
        expect(() => Machine.records(step), Expr.show(guard)).toThrow('no result Schema')
      else
        expect(Schema.is(Machine.records(step))({ _tag: 'Was', it: null }), Expr.show(guard)).toBe(
          false,
        )
    }
  })

  it("a lifted step's records are read by the Schema it carries", () => {
    const Child = Schema.Struct({
      a: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
      m: Schema.Int,
    })
    const Outer = Schema.Struct({ child: Schema.NullOr(Child) })
    const step = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Was', { below: Path.child(state.a, 'n', Schema.Int.ast), sure: state.m }),
      ],
    })
    for (const path of [
      Path.make<typeof Outer.Type, typeof Child.Type>(['child']),
      Path.from(Outer).child,
    ]) {
      const lifted = Transition.lift(path, step)
      const records = Machine.records(lifted)
      const holds = Schema.is(records)
      for (const a of [null, { n: 1 }]) {
        const { emitted } = Result.getOrThrow(Transition.step(lifted, { child: { a, m: 1 } }, {}))
        expect(emitted).toEqual([{ _tag: 'Was', below: a === null ? null : 1, sure: 1 }])
        expect(emitted.every(record => holds(record))).toBe(true)
      }
      expect(holds({ _tag: 'Was', below: 1, sure: null })).toBe(false)
    }
  })

  it('a read no Schema is known above may find nothing', () => {
    const none = () => Option.none()
    expect(readReach([], undefined, ['a'], none)).toBe('optional')
    expect(readReach([], undefined, [], none)).toBe('required')
  })

  const Cases = Schema.Struct({
    at: Schema.Union([Schema.TaggedStruct('A', { k: Schema.Int }), Schema.TaggedStruct('B', {})]),
  })

  it('an otherwise branch cannot claim a field only the matched variant declares', () => {
    const step = Transition.make({
      state: Cases,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Else', {
          it: Expr.matchTags(state.at, { A: () => 0 }, Path.child(state.at, 'k', Schema.Int.ast)),
        }),
      ],
    })
    expect(Schema.is(Cases)({ at: { _tag: 'B', k: 'extra' } })).toBe(true)
    expect(() => Machine.records(step)).toThrow(/field "it".*record "Else".*no result Schema/)
  })

  it('a case says that its variant has the field', () => {
    const step = Transition.make({
      state: Cases,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Was', { it: Expr.matchTags(state.at, { A: ({ k }) => k }, 0) }),
        Transition.emit('Else', {
          it: Expr.matchTags(state.at, { A: () => 0 }, null),
        }),
      ],
    })
    const Holds = Schema.Union([
      Schema.TaggedStruct('A', { r: Leaf }),
      Schema.TaggedStruct('B', {}),
    ])
    for (const term of [
      Expr.matchTags(Path.from(Holds), { A: ({ r }) => Rec.pick(r, leaf => [leaf.n]) }, null),
      Expr.matchTags(
        Path.forEnv({ at: Holds }).at,
        { A: ({ r }) => Rec.pick(r, leaf => [leaf.n]) },
        null,
      ),
    ]) {
      const node = Path.nodeOf(term)
      expect(Node.$is('Match')(node) && node.cases.map(([, arm]) => arm._tag)).toEqual(['Call'])
    }
    // The case says its variant is there, and nothing of a place below it.
    const Below = Schema.Union([
      Schema.TaggedStruct('A', { r: Schema.NullOr(Schema.Struct({ s: Leaf })) }),
      Schema.TaggedStruct('B', {}),
    ])
    const below = Expr.matchTags(
      Path.from(Below),
      { A: ({ r }) => Rec.pick(r.s, leaf => [leaf.n]) },
      null,
    )
    for (const r of [null, { s: { n: 1 } }])
      expect(Expr.evaluate(below, { _tag: 'A', r })).toEqual(r === null ? null : r.s)
    const { Was, Else } = Machine.records(step).cases
    expect([
      Schema.is(Was)({ _tag: 'Was', it: 1 }),
      Schema.is(Was)({ _tag: 'Was', it: null }),
    ]).toEqual([true, false])
    expect(Schema.is(Else)({ _tag: 'Else', it: null })).toBe(true)
  })
})
