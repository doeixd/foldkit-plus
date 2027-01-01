/**
 * Soundness regressions for #922 (H3: record-then-narrow across writes in both
 * `Abstract` and `Prove`) and #924 (M5: disabled emits in `abstract/replay.ts`).
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Num, Opt, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Prove from '@doeixd/metakit/prove'

const asInt = <Env>(value: Expr.Expr<never, unknown>): Expr.Expr<Env, number> =>
  Expr.fromNode<Env, number>(Path.nodeOf(value))

const whyTag = (stepped: Result.Result<unknown, Transition.Refused>): string =>
  Result.isSuccess(stepped) ? 'ok' : stepped.failure.why._tag

const compiledWhyTag = (outcome: Compile.Outcome<unknown, unknown>): string =>
  outcome.ok ? 'ok' : outcome.why._tag

describe('#922 (H3): record-then-narrow across writes in Abstract and Prove', () => {
  const ParentStruct = Schema.Struct({ x: Schema.Int })
  const NullableState = Schema.Struct({
    a: Schema.Int,
    r: Schema.NullOr(ParentStruct),
  })
  const NullableInput = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

  const NullFirst = Transition.make({
    state: NullableState,
    input: NullableInput,
    when: ({ state }) => Opt.isNone(state.r),
    apply: ({ state, input }) => [
      Transition.set(state.a, asInt(input.v)),
      Transition.set(state.r.x, 1),
    ],
  })

  const NullFirstLiteral = Transition.make({
    state: NullableState,
    input: NullableInput,
    when: ({ state }) => Opt.isNone(state.r),
    apply: ({ state }) => [
      Transition.set(state.a, asInt(Expr.lit(null))),
      Transition.set(state.r.x, 1),
    ],
  })

  const ParentFirst = Transition.make({
    state: NullableState,
    input: NullableInput,
    when: ({ state }) => Opt.isNone(state.r),
    apply: ({ state, input }) => [
      Transition.set(state.r.x, 1),
      Transition.set(state.a, asInt(input.v)),
    ],
  })

  it('NullFirst: neither Abstract nor Prove answers True when write 0 refuses Invalid before write 1 MissingParent', async () => {
    const start = { a: 1, r: null }
    expect(whyTag(Transition.step(NullFirst, start, { v: null }))).toBe('Invalid')
    expect(compiledWhyTag(Compile.transition(NullFirst)(start, { v: null }))).toBe('Invalid')

    const abs = Abstract.checkTransition(NullableState, NullFirst)
    expect(Verdict.isTrue(abs)).toBe(false)

    const proved = await Effect.runPromise(Prove.transition(NullableState, NullFirst))
    expect(proved._tag).toBe('False')

    const absLit = Abstract.checkTransition(NullableState, NullFirstLiteral)
    expect(absLit._tag).toBe('False')

    const provedLit = await Effect.runPromise(Prove.transition(NullableState, NullFirstLiteral))
    expect(provedLit._tag).toBe('False')
  }, 30_000)

  it('ParentFirst: both Abstract and Prove still prove True when write 0 Unwritable blocks write 1', async () => {
    const start = { a: 1, r: null }
    expect(whyTag(Transition.step(ParentFirst, start, { v: null }))).toBe('Unwritable')
    expect(compiledWhyTag(Compile.transition(ParentFirst)(start, { v: null }))).toBe('Unwritable')

    expect(Abstract.checkTransition(NullableState, ParentFirst)._tag).toBe('True')
    expect((await Effect.runPromise(Prove.transition(NullableState, ParentFirst)))._tag).toBe(
      'True',
    )
  }, 30_000)

  it('InsideOption: write 0 Invalid is not erased by write 1 under Schema.Option even with no guard', async () => {
    const OptionState = Schema.Struct({
      a: Schema.Int,
      r: Schema.Option(ParentStruct),
    })

    const NullBeforeOption = Transition.make({
      state: OptionState,
      input: NullableInput,
      apply: ({ state, input }) => [
        Transition.set(state.a, asInt(input.v)),
        Transition.set(state.r.x, 1),
      ],
    })
    const NullLiteralBeforeOption = Transition.make({
      state: OptionState,
      input: NullableInput,
      apply: ({ state }) => [
        Transition.set(state.a, asInt(Expr.lit(null))),
        Transition.set(state.r.x, 1),
      ],
    })
    const OptionBeforeNull = Transition.make({
      state: OptionState,
      input: NullableInput,
      apply: ({ state, input }) => [
        Transition.set(state.r.x, 1),
        Transition.set(state.a, asInt(input.v)),
      ],
    })

    expect(whyTag(Transition.step(NullBeforeOption, { a: 1, r: Option.none() }, { v: null }))).toBe(
      'Invalid',
    )
    expect(whyTag(Transition.step(OptionBeforeNull, { a: 1, r: Option.none() }, { v: null }))).toBe(
      'Unwritable',
    )

    expect(Verdict.isTrue(Abstract.checkTransition(OptionState, NullBeforeOption))).toBe(false)
    expect(Abstract.checkTransition(OptionState, NullLiteralBeforeOption)._tag).toBe('False')
    expect((await Effect.runPromise(Prove.transition(OptionState, NullBeforeOption)))._tag).toBe(
      'False',
    )

    expect(Abstract.checkTransition(OptionState, OptionBeforeNull)._tag).toBe('True')
    expect((await Effect.runPromise(Prove.transition(OptionState, OptionBeforeNull)))._tag).toBe(
      'True',
    )
  }, 30_000)

  it('Variant: write 0 Invalid is not erased by write 1 failing a union variant check', async () => {
    const VariantA = Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.String })
    const VariantB = Schema.Struct({ _tag: Schema.Literal('B'), y: Schema.String })
    const UnionState = Schema.Struct({
      a: Schema.Int,
      u: Schema.Union([VariantA, VariantB]),
    })
    type UnionEnv = Transition.TransitionEnv<
      typeof UnionState.Type,
      typeof NullableInput.Type,
      NoSupplied
    >
    const xOf = (u: unknown): Path.StatePath<UnionEnv, string | null> =>
      (u as { readonly x: Path.StatePath<UnionEnv, string | null> }).x

    const NullBeforeVariant = Transition.make({
      state: UnionState,
      input: NullableInput,
      when: ({ state }) => Eq.is(state.u._tag, 'B'),
      apply: ({ state, input }) => [
        Transition.set(state.a, asInt(input.v)),
        Transition.set(xOf(state.u), 'ok'),
      ],
    })
    const VariantBeforeNull = Transition.make({
      state: UnionState,
      input: NullableInput,
      when: ({ state }) => Eq.is(state.u._tag, 'B'),
      apply: ({ state, input }) => [
        Transition.set(xOf(state.u), 'ok'),
        Transition.set(state.a, asInt(input.v)),
      ],
    })

    const startB = { a: 1, u: { _tag: 'B' as const, y: 'hi' } }
    expect(whyTag(Transition.step(NullBeforeVariant, startB, { v: null }))).toBe('Invalid')
    expect(whyTag(Transition.step(VariantBeforeNull, startB, { v: null }))).toBe('Unwritable')

    expect(Verdict.isTrue(Abstract.checkTransition(UnionState, NullBeforeVariant))).toBe(false)
    expect((await Effect.runPromise(Prove.transition(UnionState, NullBeforeVariant)))._tag).toBe(
      'False',
    )
    expect((await Effect.runPromise(Prove.transition(UnionState, VariantBeforeNull)))._tag).toBe(
      'True',
    )
  }, 30_000)

  it('multi-write ordering: middle write Invalid before later MissingParent, and record write null before MissingParent', async () => {
    const ThreeState = Schema.Struct({
      b: Schema.Int,
      a: Schema.Int,
      r: Schema.NullOr(ParentStruct),
    })
    const MiddleInvalid = Transition.make({
      state: ThreeState,
      input: NullableInput,
      when: ({ state }) => Opt.isNone(state.r),
      apply: ({ state, input }) => [
        Transition.set(state.b, 2),
        Transition.set(state.a, asInt(input.v)),
        Transition.set(state.r.x, 1),
      ],
    })
    const GuardedEarlyParent = Transition.make({
      state: ThreeState,
      input: NullableInput,
      when: ({ state }) => Opt.isNone(state.r),
      apply: ({ state, input }) => [
        Transition.set(state.b, 2),
        Transition.set(state.r.x, 1),
        Transition.set(state.a, asInt(input.v)),
      ],
    })
    expect(whyTag(Transition.step(MiddleInvalid, { b: 0, a: 1, r: null }, { v: null }))).toBe(
      'Invalid',
    )
    expect(Verdict.isTrue(Abstract.checkTransition(ThreeState, MiddleInvalid))).toBe(false)
    expect((await Effect.runPromise(Prove.transition(ThreeState, MiddleInvalid)))._tag).toBe(
      'False',
    )

    expect(whyTag(Transition.step(GuardedEarlyParent, { b: 0, a: 1, r: null }, { v: null }))).toBe(
      'Unwritable',
    )
    expect(Abstract.checkTransition(ThreeState, GuardedEarlyParent)._tag).toBe('True')
    expect((await Effect.runPromise(Prove.transition(ThreeState, GuardedEarlyParent)))._tag).toBe(
      'True',
    )

    // Struct copy from input holding a null required field before a MissingParent write.
    const RecordAndParentState = Schema.Struct({
      box: ParentStruct,
      r: Schema.NullOr(ParentStruct),
    })
    const NullableBoxInput = Schema.Struct({
      box: Schema.Struct({ x: Schema.NullOr(Schema.Int) }),
    })
    const StructCopyNullFirst = Transition.make({
      state: RecordAndParentState,
      input: NullableBoxInput,
      when: ({ state }) => Opt.isNone(state.r),
      apply: ({ state, input }) => [
        Transition.set(
          state.box,
          Expr.fromNode<unknown, typeof ParentStruct.Type>(Path.nodeOf(input.box)),
        ),
        Transition.set(state.r.x, 1),
      ],
    })
    expect(
      whyTag(
        Transition.step(StructCopyNullFirst, { box: { x: 0 }, r: null }, { box: { x: null } }),
      ),
    ).toBe('Invalid')
    expect(
      Verdict.isTrue(Abstract.checkTransition(RecordAndParentState, StructCopyNullFirst)),
    ).toBe(false)
    expect(
      (await Effect.runPromise(Prove.transition(RecordAndParentState, StructCopyNullFirst)))._tag,
    ).toBe('False')
  }, 30_000)

  it('WriteOrder vs Written: non-null bound failure before Unwritable stays True, and refutes cleanly when parent can be present', async () => {
    const BoundedState = Schema.Struct({
      a: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      r: Schema.NullOr(ParentStruct),
    })

    const GuardedBoundBeforeMissing = Transition.make({
      state: BoundedState,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.r),
      apply: ({ state }) => [Transition.set(state.a, -1), Transition.set(state.r.x, 1)],
    })
    expect(whyTag(Transition.step(GuardedBoundBeforeMissing, { a: 0, r: null }, {}))).toBe(
      'Unwritable',
    )
    expect(
      (await Effect.runPromise(Prove.transition(BoundedState, GuardedBoundBeforeMissing)))._tag,
    ).toBe('True')

    const UnguardedBoundBeforeMissing = Transition.make({
      state: BoundedState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, -1), Transition.set(state.r.x, 1)],
    })
    expect(whyTag(Transition.step(UnguardedBoundBeforeMissing, { a: 0, r: { x: 0 } }, {}))).toBe(
      'Invalid',
    )
    expect(
      (await Effect.runPromise(Prove.transition(BoundedState, UnguardedBoundBeforeMissing)))._tag,
    ).toBe('False')
  }, 30_000)

  it('Record input missing key before MissingParent is not proved True', async () => {
    const RecInput = Schema.Record(Schema.String, Schema.Int)
    const MissingKeyFirst = Transition.make({
      state: NullableState,
      input: RecInput,
      when: ({ state }) => Opt.isNone(state.r),
      apply: ({ state, input }) => {
        const key = input['v']
        if (key === undefined) throw new Error('record path must expose key')
        return [Transition.set(state.a, asInt(key)), Transition.set(state.r.x, 1)]
      },
    })
    expect(whyTag(Transition.step(MissingKeyFirst, { a: 1, r: null }, {}))).toBe('Invalid')
    expect(Verdict.isTrue(Abstract.checkTransition(NullableState, MissingKeyFirst))).toBe(false)
    expect(
      Verdict.isTrue(await Effect.runPromise(Prove.transition(NullableState, MissingKeyFirst))),
    ).toBe(false)
  }, 30_000)

  it('non-null arithmetic write before a variant write proves True without spurious overflow unreplayed (#111 shape)', async () => {
    const Letters = Schema.Literals(['a', 'b', 'z'])
    const Phase = Schema.Union([
      Schema.TaggedStruct('Closed', {}),
      Schema.TaggedStruct('Editing', { draft: Letters }),
      Schema.TaggedStruct('Confirming', { draft: Letters }),
    ])
    const State111 = Schema.Struct({
      n: Schema.Int,
      t: Letters,
      ph: Phase,
    })
    type Env111 = Transition.TransitionEnv<typeof State111.Type, Record<string, never>, NoSupplied>
    const draftOf = (ph: unknown): Path.StatePath<Env111, string | null> =>
      (ph as { readonly draft: Path.StatePath<Env111, string | null> }).draft

    const IncAndDraft = Transition.make({
      state: State111,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.isNot(state.ph._tag, 'Closed'),
      apply: ({ state }) => [
        Transition.set(state.n, Num.add(state.n, 1)),
        Transition.set(draftOf(state.ph), state.t),
      ],
    })
    const verdict = await Effect.runPromise(Prove.transition(State111, IncAndDraft))
    expect(verdict._tag).toBe('True')
  }, 30_000)
})

describe('#924 (M5): Abstract replay does not evaluate disabled emits', () => {
  const State = Schema.Struct({ a: Schema.Int })
  const Input = Schema.Struct({})
  const divByZero = Num.div(Expr.lit(1), Expr.lit(0), { rounding: 'floor', onZero: 'refuse' })

  const WithoutEmit = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
  })

  const DisabledEmitLiteralFalse = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    emits: () => [Transition.emit('NeverFires', { bad: divByZero }, { when: Expr.lit(false) })],
  })

  const DisabledEmitNullWhen = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    emits: () => [
      Transition.emit(
        'NullWhen',
        { bad: divByZero },
        { when: Expr.fromNode<unknown, boolean | null>(Node.Lit({ value: null })) },
      ),
    ],
  })

  const BoundedEmitState = Schema.Struct({ a: Schema.Int.check(Schema.isLessThanOrEqualTo(10)) })
  const DisabledEmitGuarded = Transition.make({
    state: BoundedEmitState,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    emits: ({ state }) => [
      Transition.emit('OutOfRange', { bad: divByZero }, { when: Ord.gt(state.a, 100) }),
    ],
  })

  const EnabledEmitRefusing = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    emits: () => [Transition.emit('AlwaysFires', { bad: divByZero }, { when: Expr.lit(true) })],
  })

  const RefusingEmitWhen = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    emits: () => [Transition.emit('BadWhen', { ok: Expr.lit(1) }, { when: Ord.gt(divByZero, 0) })],
  })

  it('keeps False when a disabled emit body would refuse', () => {
    expect(whyTag(Transition.step(WithoutEmit, { a: 1 }, {}))).toBe('Invalid')
    expect(whyTag(Transition.step(DisabledEmitLiteralFalse, { a: 1 }, {}))).toBe('Invalid')
    expect(whyTag(Transition.step(DisabledEmitNullWhen, { a: 1 }, {}))).toBe('Invalid')
    expect(whyTag(Transition.step(DisabledEmitGuarded, { a: 1 }, {}))).toBe('Invalid')

    expect(Abstract.checkTransition(State, WithoutEmit)._tag).toBe('False')
    expect(Abstract.checkTransition(State, DisabledEmitLiteralFalse)._tag).toBe('False')
    expect(Abstract.checkTransition(State, DisabledEmitNullWhen)._tag).toBe('False')
    expect(Abstract.checkTransition(BoundedEmitState, DisabledEmitGuarded)._tag).toBe('False')
  })

  it('does not return False when an enabled emit or emit condition refuses before Writes', () => {
    expect(whyTag(Transition.step(EnabledEmitRefusing, { a: 1 }, {}))).toBe('Evaluation')
    expect(whyTag(Transition.step(RefusingEmitWhen, { a: 1 }, {}))).toBe('Evaluation')

    expect(Abstract.checkTransition(State, EnabledEmitRefusing)._tag).not.toBe('False')
    expect(Abstract.checkTransition(State, RefusingEmitWhen)._tag).not.toBe('False')

    // An enabled emit carrying a child step's `Refused(Invalid)` must not be misattributed as this transition's own `Invalid`.
    const childInvalid = new Transition.Refused({
      why: Transition.Why.Invalid({
        origin: Transition.Origin.Write({ target: ['child'] }),
        at: [{ _tag: 'Field', name: 'child' }],
      }),
    })
    const opaqueChildRefusal = Expr.fromNode<unknown, number>(
      Node.Opaque({
        gives: Node.termResult,
        name: 'child-invalid',
        reads: Option.none(),
        run: () =>
          Object.assign(
            new Node.Refusal({
              reason: 'failed',
              at: 'child',
              detail: 'child step refused Invalid',
            }),
            { cause: childInvalid },
          ),
      }),
    )
    const EnabledChildInvalidEmit = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
      emits: () => [
        Transition.emit('ChildBad', { v: opaqueChildRefusal }, { when: Expr.lit(true) }),
      ],
    })
    const DisabledChildInvalidEmit = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
      emits: () => [
        Transition.emit('ChildBad', { v: opaqueChildRefusal }, { when: Expr.lit(false) }),
      ],
    })

    expect(whyTag(Transition.step(EnabledChildInvalidEmit, { a: 1 }, {}))).toBe('Invalid')
    expect(Abstract.checkTransition(State, EnabledChildInvalidEmit)._tag).not.toBe('False')
    expect(Abstract.checkTransition(State, DisabledChildInvalidEmit)._tag).toBe('False')
  })
})
