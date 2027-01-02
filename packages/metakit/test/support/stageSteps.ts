/**
 * The steps `smallMachines.ts` has none of, for the stages of
 * `docs/semantics.md` §6 those cannot reach: supplied values, emitted records
 * that refuse beside a refused write, a write under a union of structs and of
 * its tag alone, a Schema carried at a place, and two writes that each fail a
 * check of their own. Starts, inputs and supplied values are every one
 * `smallValues` gives, admitted and not.
 */
import {
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Transition,
  type NoSupplied,
  type TransitionDef,
} from '@doeixd/metakit'
import { Schema, type Result } from 'effect'
import { isRecord } from '../spec/held.js'

/** What is asked of a step, with its own types and the Schemas its values are drawn from. */
export type StageUse<R> = <State, Input, Emit, Supplied>(
  transition: TransitionDef<State, Input, Emit, Supplied>,
  drawn: Drawn<State, Input, Emit, Supplied>,
) => R

interface Drawn<State, Input, Emit, Supplied> {
  readonly state: Takes<State>
  readonly input: Takes<Input>
  readonly supplied: Takes<Supplied>
  /** The reference's step, called where the supplied values' type is known. */
  readonly step: (state: State, input: Input, supplied: Supplied) => Stepped<State, Emit>
}

export type Stepped<State, Emit> = Result.Result<
  { readonly state: State; readonly emitted: ReadonlyArray<Emit> },
  Transition.Refused
>

/** A Schema to draw from, and whether a caller's untyped data could be handed over as its type: any record. */
interface Takes<A> {
  readonly schema: Schema.Top
  readonly is: (value: unknown) => value is A
}

const Now = { now: Schema.Int }

const takes = <A>(schema: Schema.Codec<A>): Takes<A> => ({
  schema,
  is: (value): value is A => isRecord(value),
})

export interface StageStep {
  readonly label: string
  readonly use: <R>(use: StageUse<R>) => R
}

const stageStep = <State, Input, Emit, Supplied>(
  label: string,
  transition: TransitionDef<State, Input, Emit, Supplied>,
  drawn: Drawn<State, Input, Emit, Supplied>,
): StageStep => ({ label, use: use => use(transition, drawn) })

const NoInput = Schema.Struct({})

/** A step that is supplied nothing. */
const plainStep = <State, Input, Emit>(
  label: string,
  transition: TransitionDef<State, Input, Emit, NoSupplied>,
  drawn: Pick<Drawn<State, Input, Emit, NoSupplied>, 'state' | 'input'>,
): StageStep =>
  stageStep(label, transition, {
    ...drawn,
    supplied: takes<NoSupplied>(Schema.Struct({})),
    step: (state, input) => Transition.step(transition, state, input),
  })

/** A step that is supplied the time. */
const timedStep = <State, Input, Emit>(
  label: string,
  transition: TransitionDef<State, Input, Emit, { readonly now: number }>,
  drawn: Pick<Drawn<State, Input, Emit, { readonly now: number }>, 'state' | 'input'>,
): StageStep =>
  stageStep(label, transition, {
    ...drawn,
    supplied: takes(Schema.Struct(Now)),
    step: (state, input, supplied) => Transition.step(transition, state, input, supplied),
  })

// --- Supplied values, and emits beside writes ---

const Count = Schema.Struct({ a: Schema.Int })
const Amount = Schema.Struct({ v: Schema.Int })

const emitting = timedStep(
  'when a <= now + 1, a := a + v, emit Next { n: v + now } when now + a >= 0, emit Was { a }',
  Transition.make({
    state: Count,
    input: Amount,
    supplied: Now,
    when: $ => Ord.lte($.state.a, Num.add($.supplied.now, 1)),
    apply: $ => [Transition.set($.state.a, Num.add($.state.a, $.input.v))],
    emits: $ => [
      Transition.emit(
        'Next',
        { n: Num.add($.input.v, $.supplied.now) },
        { when: Ord.gte(Num.add($.supplied.now, $.state.a), 0) },
      ),
      Transition.emit('Was', { a: $.state.a }),
    ],
  }),
  { state: takes(Count), input: takes(Amount) },
)

// The first emit can fail its record check before the next field overflows.
// Both read the original count, even when the write changes it.
const declared = plainStep(
  'a := v, emit v when a >= 0, then emit 2v + 1, both with the old a in Some',
  Transition.contract({ state: Count, input: Amount })
    .emits(
      Schema.TaggedStruct('Sent', {
        n: Schema.Int.check(Schema.isGreaterThan(0)),
        prior: Schema.Option(Schema.Int),
      }),
    )
    .implement({
      apply: $ => [Transition.set($.state.a, $.input.v)],
      emits: $ => [
        Transition.emit(
          'Sent',
          { n: $.input.v, prior: $.state.a },
          { when: Ord.gte($.state.a, 0) },
        ),
        Transition.emit('Sent', { n: Num.add(Num.mul($.input.v, 2), 1), prior: $.state.a }),
      ],
    }),
  {
    state: takes(Count),
    // The only positive Int drawn at these sizes overflows 2v + 1. Also
    // draw 1 so both emits can succeed, in order, before a changes.
    input: takes(Schema.Struct({ v: Schema.Union([Schema.Int, Schema.Literal(1)]) })),
  },
)

/** The write and each part of the emit refuse at an operator of their own, so which came first is seen. */
const refusing = timedStep(
  'a := a + v, emit Off { d: v - now } when -now * v < 0',
  Transition.make({
    state: Count,
    input: Amount,
    supplied: Now,
    apply: $ => [Transition.set($.state.a, Num.add($.state.a, $.input.v))],
    emits: $ => [
      Transition.emit(
        'Off',
        { d: Num.sub($.input.v, $.supplied.now) },
        { when: Ord.lt(Num.mul(Num.neg($.supplied.now), $.input.v), 0) },
      ),
    ],
  }),
  { state: takes(Count), input: takes(Amount) },
)

/** `a` as a boolean, which it is not: a guard of the wrong type, as data from the wire can hold. */
const illTyped = plainStep(
  'when a, a := v',
  Transition.make({
    state: Count,
    input: Amount,
    when: $ =>
      Expr.fromNode<Transition.TransitionEnv<typeof Count.Type, typeof Amount.Type>, boolean>(
        Path.nodeOf($.state.a),
      ),
    apply: $ => [Transition.set($.state.a, $.input.v)],
  }),
  { state: takes(Count), input: takes(Amount) },
)

/** A number, a list and an `Option` written back, and a list written afresh: which of them is a change. */
const Kept = Schema.Struct({
  n: Schema.Number,
  l: Schema.Array(Schema.Int),
  s: Schema.Option(Schema.Array(Schema.Int)),
})
const Afresh = Schema.Struct({ l: Schema.Array(Schema.Int) })
const keeping = [
  plainStep(
    'n := n, l := l, s := s',
    Transition.make({
      state: Kept,
      input: NoInput,
      apply: $ => [
        Transition.set($.state.n, $.state.n),
        Transition.set($.state.l, $.state.l),
        Transition.set($.state.s, $.state.s),
      ],
    }),
    { state: takes(Kept), input: takes(NoInput) },
  ),
  plainStep(
    'l := input.l',
    Transition.make({
      state: Kept,
      input: Afresh,
      apply: $ => [Transition.set($.state.l, $.input.l)],
    }),
    { state: takes(Kept), input: takes(Afresh) },
  ),
]

// --- A union of structs ---

const Closed = Schema.TaggedStruct('Closed', { seen: Schema.Boolean })
const Editing = Schema.TaggedStruct('Editing', { seen: Schema.Boolean, draft: Schema.String })
const Phases = Schema.Struct({ phase: Schema.Union([Closed, Editing]) })
type Phases = typeof Phases.Type
type PhasesEnv = Transition.TransitionEnv<Phases, typeof NoInput.Type>

/** A write the typed accessor cannot name, as data from the wire can. */
const writing = (field: 'draft' | '_tag', value: string) => ({
  _tag: 'WriteEquation' as const,
  target: ['phase', field],
  value: Expr.fromNode<PhasesEnv, unknown>(Path.nodeOf(Expr.lit(value))),
})

const variants = [
  plainStep(
    'phase.draft := "x"',
    Transition.make({ state: Phases, input: NoInput, apply: () => [writing('draft', 'x')] }),
    { state: takes(Phases), input: takes(NoInput) },
  ),
  plainStep(
    'phase._tag := "Editing"',
    Transition.make({ state: Phases, input: NoInput, apply: () => [writing('_tag', 'Editing')] }),
    { state: takes(Phases), input: takes(NoInput) },
  ),
  plainStep(
    'when phase._tag = "Closed", phase.seen := true',
    Transition.make({
      state: Phases,
      input: NoInput,
      when: $ => Eq.is($.state.phase._tag, 'Closed'),
      apply: $ => [Transition.set($.state.phase.seen, true)],
    }),
    { state: takes(Phases), input: takes(NoInput) },
  ),
]

// --- A Schema carried at a place ---

/** The child's own Schema is narrower than the place it is lifted to, so only the carried check refuses. */
const Child = Schema.Struct({ a: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
const Outer = Schema.Struct({ c: Count })
const carried = plainStep(
  'lifted to c, whose child holds a >= 0: a := a + v',
  Transition.lift(
    Path.from(Outer).c,
    Transition.make({
      state: Child,
      input: Amount,
      apply: $ => [Transition.set($.state.a, Num.add($.state.a, $.input.v))],
    }),
  ),
  { state: takes(Outer), input: takes(Amount) },
)

// --- Two writes that each fail a check of their own ---

const Two = Schema.Struct({
  p: Schema.NullOr(Schema.Struct({ a: Schema.NullOr(Schema.Int) })),
  b: Schema.Int,
  n: Schema.NullOr(Schema.Int),
})
type TwoEnv = Transition.TransitionEnv<typeof Two.Type, typeof NoInput.Type>
/** `n` as an `Int`, which it is not where it is null: how a null the types refuse reaches a place that takes none. */
const nAsInt = Expr.fromNode<TwoEnv, number>(
  Path.nodeOf(Path.from(Schema.Struct({ state: Two })).state.n),
)

const twoWrites = [
  plainStep(
    'p.a := 1, b := n',
    Transition.make({
      state: Two,
      input: NoInput,
      apply: $ => [Transition.set($.state.p.a, 1), Transition.set($.state.b, nAsInt)],
    }),
    { state: takes(Two), input: takes(NoInput) },
  ),
  plainStep(
    'when isNone(n), b := n, p.a := 1',
    Transition.make({
      state: Two,
      input: NoInput,
      when: $ => Opt.isNone($.state.n),
      apply: $ => [Transition.set($.state.b, nAsInt), Transition.set($.state.p.a, 1)],
    }),
    { state: takes(Two), input: takes(NoInput) },
  ),
]

export const stageSteps: ReadonlyArray<StageStep> = [
  emitting,
  declared,
  refusing,
  illTyped,
  ...keeping,
  ...variants,
  carried,
  ...twoWrites,
]
