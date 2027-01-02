/**
 * A write stores a value in the form its place's Schema declares, so a struct
 * written onto a place stores only the fields that place declares, at every
 * depth (#915): an undeclared key never enters committed state. The reference
 * step, the compiled step and a machine's dispatch store the same, from a
 * start the readers' answers cover (`covers`) the state after is one they
 * cover, and the checker's `True` ("keeps its state Schema") holds of it.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { NothingStood } from '../src/placeBefore.js'
import { proveTransition } from '../src/prove/transition.js'
import { applyHoldPlan } from '../src/writeHolds.js'
import { fieldsPlanOf } from '../src/writeHoldsShape.js'

const X = Schema.Struct({ x: Schema.Int })
const XY = Schema.Struct({ x: Schema.Int, y: Schema.Int })
const ByPrefix = Schema.Record(Schema.TemplateLiteral(['n_', Schema.String]), Schema.Int)

interface Plain {
  readonly v: number | null
  readonly next: Plain | null
}
interface Tree {
  readonly v: Option.Option<number>
  readonly next: Tree | null
}
const Plain = Schema.Struct({
  v: Schema.NullOr(Schema.Int),
  next: Schema.NullOr(Schema.suspend((): Schema.Codec<Plain> => Plain)),
})
const Tree = Schema.Struct({
  v: Schema.Option(Schema.Int),
  next: Schema.NullOr(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})

/** One copy of a wider value `s` onto a narrower place `r`, from `start`, and the state it should leave. */
interface Case {
  readonly name: string
  readonly state: Schema.Codec<{ readonly r: unknown; readonly s: unknown }>
  readonly start: { readonly r: unknown; readonly s: unknown }
  readonly after: unknown
  /** False where `Compile` refuses the state Schema whole, for a reason of its own. */
  readonly compiles?: false
}

const struct = <R, S>(r: Schema.Codec<R>, s: Schema.Codec<S>) => Schema.Struct({ r, s })

const cases: ReadonlyArray<Case> = [
  {
    name: 'a struct',
    state: struct(X, XY),
    start: { r: { x: 0 }, s: { x: 1, y: 2 } },
    after: { x: 1 },
  },
  {
    name: 'a nested struct',
    state: struct(Schema.Struct({ in: X }), Schema.Struct({ in: XY })),
    start: { r: { in: { x: 0 } }, s: { in: { x: 1, y: 2 } } },
    after: { in: { x: 1 } },
  },
  {
    name: 'a list of structs',
    state: struct(Schema.Array(X), Schema.Array(XY)),
    start: {
      r: [],
      s: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
    },
    after: [{ x: 1 }, { x: 3 }],
  },
  {
    name: "a tagged union's variant",
    state: struct(
      Schema.Union([
        Schema.TaggedStruct('A', { x: Schema.Int }),
        Schema.TaggedStruct('B', { z: Schema.Int }),
      ]),
      Schema.TaggedStruct('A', { x: Schema.Int, y: Schema.Int }),
    ),
    start: { r: { _tag: 'B', z: 0 }, s: { _tag: 'A', x: 1, y: 2 } },
    after: { _tag: 'A', x: 1 },
  },
  {
    name: 'an untagged union of structs',
    state: struct(
      Schema.Union([X, Schema.Struct({ z: Schema.Int })]),
      Schema.Struct({ x: Schema.Int, w: Schema.Int }),
    ),
    start: { r: { z: 0 }, s: { x: 1, w: 2 } },
    after: { x: 1 },
  },
  {
    name: 'a record of structs',
    state: struct(Schema.Record(Schema.String, X), Schema.Record(Schema.String, XY)),
    start: { r: {}, s: { a: { x: 1, y: 2 } } },
    after: { a: { x: 1 } },
    // A record's whole check has no plain form.
    compiles: false,
  },
  {
    name: 'a record whose keys a pattern declares',
    state: struct(ByPrefix, Schema.Record(Schema.String, Schema.Int)),
    start: { r: {}, s: { n_a: 1, other: 2 } },
    after: { n_a: 1 },
    compiles: false,
  },
  {
    name: 'an untagged union of a struct and a record whose keys a pattern declares',
    state: struct(Schema.Union([X, ByPrefix]), Schema.Record(Schema.String, Schema.Int)),
    start: { r: { x: 0 }, s: { n_a: 1, other: 2 } },
    after: { n_a: 1 },
    compiles: false,
  },
  {
    name: 'an untagged union of a struct and a record of any text key',
    state: struct(
      Schema.Union([X, Schema.Record(Schema.String, Schema.Int)]),
      Schema.Record(Schema.String, Schema.Int),
    ),
    start: { r: { x: 0 }, s: { n_a: 1, other: 2 } },
    after: { n_a: 1, other: 2 },
    compiles: false,
  },
  {
    name: 'an Option of a struct',
    state: struct(Schema.Option(X), Schema.Option(XY)),
    start: { r: Option.none(), s: Option.some({ x: 1, y: 2 }) },
    after: Option.some({ x: 1 }),
  },
]

const copyOf = ({ state }: Case) =>
  Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.r, state.s)],
  })

/** The plain JSON of `value`, an Effect `Option` as the `{ _tag, value }` a compiled step holds. */
const plain = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_, each: unknown) =>
    typeof each === 'object' && each !== null && Object.hasOwn(each, '_id')
      ? Object.fromEntries(Object.entries(each).filter(([key]) => key !== '_id'))
      : each,
  )

describe('a write stores the fields its place declares (#915)', () => {
  it.each(cases)('$name: every door stores the declared fields alone', each => {
    const t = copyOf(each)
    expect(covers(each.state)(each.start)).toBe(true)
    const stepped = Transition.step(t, each.start, {})
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isFailure(stepped)) return
    expect(plain(stepped.success.state.r)).toEqual(plain(each.after))
    expect(covers(each.state)(stepped.success.state)).toBe(true)

    if (each.compiles !== false) {
      const compiled = Compile.transition(t)(each.start, {})
      expect(compiled.ok).toBe(true)
      if (compiled.ok) expect(plain(compiled.state.r)).toEqual(plain(each.after))
    }

    const machine = Machine.make({ state: each.state, transitions: { Copy: t } })
    const dispatched = Machine.dispatch(machine, each.start, { _tag: 'Copy', input: {} })
    expect(Result.isSuccess(dispatched)).toBe(true)
    if (Result.isSuccess(dispatched))
      expect(plain(dispatched.success.state.r)).toEqual(plain(each.after))
  })

  it.each(cases)(
    "$name: the checker's and the prover's answers agree with the step",
    async each => {
      const t = copyOf(each)
      const stepped = Transition.step(t, each.start, {})
      const kept = Result.isSuccess(stepped) && covers(each.state)(stepped.success.state)
      const checked = Abstract.checkTransition(each.state, t)
      const { verdict } = await Effect.runPromise(
        proveTransition(each.state, t, { timeoutMs: 8_000 }),
      )
      // A True says every start in the domain steps to a state in it: this start is one.
      for (const answer of [checked, verdict]) {
        if (Verdict.isTrue(answer)) expect(kept).toBe(true)
        expect(Verdict.isFalse(answer)).toBe(false)
      }
    },
  )

  it('the struct copy of #915 is proved, as the step keeps it', () => {
    expect(Abstract.checkTransition(cases[0]!.state, copyOf(cases[0]!))._tag).toBe('True')
  })
})

describe('every way of writing a value stores its declared fields', () => {
  it('the common shape of an untagged union retains keys declared by either arm only', () => {
    // A step can choose a single arm. Where declarations overlap, the shape alone must suffice.
    const shape = Option.getOrThrow(fieldsPlanOf([X.ast, ByPrefix.ast], Option.none, true))
    expect(applyHoldPlan({ x: 1, n_a: 2, other: 3 }, shape, NothingStood)).toEqual({ x: 1, n_a: 2 })
  })

  it('needs a throwing selector only when no other branch establishes membership', () => {
    const uncertain = Schema.Record(
      Schema.String.check(
        Schema.makeFilter(() => {
          throw new Error('cannot select')
        }),
      ),
      Schema.Int,
    )
    for (const members of [
      [uncertain.ast, ByPrefix.ast],
      [ByPrefix.ast, uncertain.ast],
    ]) {
      const plan = Option.getOrThrow(fieldsPlanOf(members, Option.none, true))
      expect(applyHoldPlan({ n_a: 1 }, plan, NothingStood)).toEqual({ n_a: 1 })
      expect(applyHoldPlan({ other: 1 }, plan, NothingStood)).toMatchObject({
        reason: 'failed',
        at: 'key selection',
      })
    }
  })

  const R = Schema.Struct({ in: X })
  const Row = Schema.Struct({ id: Schema.String, in: X })
  const WideRow = Schema.Struct({ id: Schema.String, in: XY })
  const Rows = Arr.keyed(Row, each => each.id)
  const WideRows = Arr.keyed(WideRow, each => each.id)
  const State = Schema.Struct({ r: R, list: Schema.Array(X), rows: Rows, wide: WideRows })
  type State = typeof State.Type
  const Wide = Schema.Struct({ p: XY })
  const start: State = {
    r: { in: { x: 0 } },
    list: [{ x: 0 }],
    rows: Keyed.make(Rows, [{ id: 'a', in: { x: 0 } }]),
    wide: Keyed.make(WideRows, [{ id: 'b', in: { x: 1, y: 2 } }]),
  }
  const input = { p: { x: 1, y: 2 } }

  const writes = {
    'a wider row appended to a keyed list': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state, input }) => [Transition.append(state.rows, { id: 'b', in: input.p })],
    }),
    'a set from the input': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state, input }) => [Transition.set(state.r.in, input.p)],
    }),
    'a setAt': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state, input }) => [Transition.setAt(state.list, 0, input.p)],
    }),
    'a replace': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state, input }) => [Transition.replace(state.r, R, { in: input.p })],
    }),
    'a Rec.with': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state, input }) => [Transition.set(state.r, Rec.with(state.r, { in: input.p }))],
    }),
    'a keyed list copied from a wider one': Transition.make({
      state: State,
      input: Wide,
      apply: ({ state }) => [Transition.set(state.rows, state.wide)],
    }),
  }

  it.each(Object.entries(writes))('%s', (name, t) => {
    const stepped = Transition.step(t, start, input)
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isFailure(stepped)) return
    expect(covers(State)(stepped.success.state)).toBe(true)
    if (name === 'a setAt') return // `Compile` has no lowering of `arr.with` on a plain list
    // A page holds a keyed list and an Option in forms of its own: compared as plain JSON.
    const compiled = Compile.transition(t)(start, input)
    expect(compiled.ok).toBe(true)
    if (compiled.ok) expect(plain(compiled.state)).toEqual(plain(stepped.success.state))
  })

  it('the checker reads a struct field Rec.make and replace build by the plan they attach', () => {
    // The fields a held form's plan reaches first: the checker stops at the first it cannot prove.
    const Rn = Schema.Struct({ k: Rows, o: Schema.Option(X), in: X })
    const S2 = Schema.Struct({ r: Rn, s: X, so: Schema.Option(X), sk: Rows })
    const verdicts = [
      Transition.make({
        state: S2,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(state.r, Rec.make(Rn, { k: state.sk, o: state.so, in: state.s })),
        ],
      }),
      Transition.make({
        state: S2,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.replace(state.r, Rn, { k: state.sk, o: state.so, in: state.s }),
        ],
      }),
    ].map(t => JSON.stringify(Abstract.checkTransition(S2, t)))
    expect(verdicts[0]).toBe(verdicts[1])
    for (const verdict of verdicts) expect(verdict).not.toContain('held representation')
  })

  it("a migration's upcast value, in the reference and the compiled migration", () => {
    const From = Schema.Struct({ r: XY })
    const To = Schema.Struct({ r: X })
    const m = Migration.make({ from: From, to: To, transform: ({ from }) => from })
    const from = { r: { x: 1, y: 2 } }
    const upcast = Migration.run(m, from)
    expect(Result.isSuccess(upcast) && upcast.success).toEqual({ r: { x: 1 } })
    expect(Compile.migration(m)(from)).toEqual({ ok: true, value: { r: { x: 1 } } })
  })

  it('a value of a recursive Schema, at every depth of it', () => {
    const plain = [4, null, 2, null].reduceRight<Plain | null>((next, v) => ({ v, next }), null)
    const held = [4, null, 2, null].reduceRight<Tree | null>(
      (next, v) => ({ v: Option.fromNullOr(v), next }),
      null,
    )
    const Holder = Schema.Struct({ r: Schema.NullOr(Tree) })
    const move = Transition.make({
      state: Holder,
      input: Schema.Struct({ t: Schema.NullOr(Plain) }),
      apply: ({ state, input }) => [Transition.set(state.r, input.t)],
    })
    const { state } = Result.getOrThrow(Transition.step(move, { r: null }, { t: plain }))
    expect(state).toEqual({ r: held })
    expect(covers(Holder)(state)).toBe(true)
    // A recursive check has no plain form, so no page runs this step.
    expect(() => Compile.transition(move)).toThrow(/a check that has no plain form/)
  })

  it('a Machine.each row written from a wider input', () => {
    const child = Machine.make({
      state: Row,
      transitions: {
        Put: Transition.make({
          state: Row,
          input: Wide,
          apply: $ => [Transition.set($.state.in, $.input.p)],
        }),
      },
    })
    const app = Machine.compose({
      state: State,
      transitions: {},
      children: { '': Machine.each(Path.from(State).rows, child) },
    })
    const stepped = Machine.dispatch(app, start, { _tag: 'Put', input: { id: 'a', ...input } })
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) expect(covers(State)(stepped.success.state)).toBe(true)
  })
})
