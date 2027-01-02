/**
 * A literal written whole is asked as the write stores it (#915 follow-up).
 * The step stores a literal through the writer's plan, which leaves out a key
 * its place does not declare, so `{ x: 1, y: 2 }` written at a place of
 * `{ x }` stores `{ x: 1 }`. The checker and the prover ask whether that
 * stored value is one the place takes (`storesExactly`), not the literal as
 * written: each case is proved, and the step replays the proof. Each step
 * carries an `ensures`, which sends the prover past the checker's `True` to
 * the solver, so the solver's own reading is held as well as the checker's.
 * `pnpm mutate packages/metakit/test/write-literal-stored.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Ord, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'

const X = Schema.Struct({ x: Schema.Int })
const Closed = Schema.TaggedStruct('Closed', {})
const Editing = Schema.TaggedStruct('Editing', { draft: Schema.String })
const Variant = Schema.Struct({ id: Schema.Int, phase: Schema.Union([Closed, Editing]) })
const Flat = Schema.Struct({ id: Schema.Int, r: X })
const Optional = Schema.Struct({
  id: Schema.Int,
  r: Schema.Struct({ o: Schema.Option(Schema.Int) }),
})
const In = Schema.Struct({ in: X })
const Nested = Schema.Struct({ id: Schema.Int, r: In })
const HoldsOption = Schema.Struct({ in: Optional.fields.r })
const Held = Schema.Struct({ id: Schema.Int, r: HoldsOption })
const Row = Schema.Struct({ port: Schema.Int, meta: X })
const Rows = Schema.Struct({ id: Schema.Int, services: Arr.keyed(Row, each => each.port) })
const Port = Schema.Struct({ port: Schema.Int })

// Bound first, so each literal keeps its undeclared key past TypeScript's excess-property check.
const closedWithDraft = { _tag: 'Closed' as const, draft: 'x' }
const editingWithJunk = { _tag: 'Editing' as const, draft: 'x', junk: 1 }
const xy = { x: 1, y: 2 }
const nestedXy = { in: { x: 1, y: 2 } }
const metaXy = { meta: { x: 1, y: 2 } }

/** Whether `schema` takes `value` with no key it does not declare. */
const takes = (schema: Schema.Top, value: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(schema))(value, { onExcessProperty: 'error' }),
  )

/**
 * The step from `start` stores a state the Schema takes exactly, the prover
 * proves the step, and the checker answers `checker` and never False.
 */
const holds = async <S extends Schema.Codec<unknown>>(
  state: S,
  transition: Transition.Transition<S['Type'], typeof Port.Type>,
  start: S['Type'],
  checker: boolean,
) => {
  const stepped = Transition.step(transition, start, { port: 1 })
  expect(Result.isSuccess(stepped)).toBe(true)
  if (Result.isFailure(stepped)) return
  expect(covers(state)(stepped.success.state)).toBe(true)
  expect(takes(state, stepped.success.state)).toBe(true)

  const proved = await Effect.runPromise(Prove.transition(state, transition, { timeoutMs: 10_000 }))
  expect(Verdict.isTrue(proved)).toBe(true)
  const checked = Abstract.checkTransition(state, transition)
  expect(Verdict.isTrue(checked)).toBe(checker)
  expect(Verdict.isFalse(checked)).toBe(false)
}

describe('a literal written whole is asked as the write stores it', () => {
  it('a variant leaving the one that declares the key', () =>
    holds(
      Variant,
      Transition.make({
        state: Variant,
        input: Port,
        apply: ({ state }) => [Transition.set(state.phase, closedWithDraft)],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, phase: { _tag: 'Editing', draft: 'a' } },
      true,
    ))

  it('a variant with a key no variant declares', () =>
    holds(
      Variant,
      Transition.make({
        state: Variant,
        input: Port,
        apply: ({ state }) => [Transition.set(state.phase, editingWithJunk)],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, phase: { _tag: 'Closed' } },
      true,
    ))

  it('a variant one branch of a value writes as a literal', () =>
    holds(
      Variant,
      Transition.make({
        state: Variant,
        input: Port,
        apply: ({ state, input }) => [
          Transition.set(
            state.phase,
            Expr.when(Ord.gt(input.port, 0), {
              then: closedWithDraft,
              else: Rec.make(Editing, { draft: 'a' }),
            }),
          ),
        ],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, phase: { _tag: 'Editing', draft: 'a' } },
      true,
    ))

  it('a struct', () =>
    holds(
      Flat,
      Transition.make({
        state: Flat,
        input: Port,
        apply: ({ state }) => [Transition.set(state.r, xy)],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { x: 0 } },
      true,
    ))

  it('a struct whose field is an Option, given null', () =>
    holds(
      Optional,
      Transition.make({
        state: Optional,
        input: Port,
        apply: ({ state }) => [Transition.set(state.r, { o: null })],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { o: Option.some(1) } },
      true,
    ))

  it('a nested struct', () =>
    holds(
      Nested,
      Transition.make({
        state: Nested,
        input: Port,
        apply: ({ state }) => [Transition.set(state.r, nestedXy)],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { in: { x: 0 } } },
      true,
    ))

  it('a struct field of a record Rec.make builds', () =>
    holds(
      Nested,
      Transition.make({
        state: Nested,
        input: Port,
        apply: ({ state }) => [Transition.set(state.r, Rec.make(In, { in: xy }))],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { in: { x: 0 } } },
      true,
    ))

  // An Option given null is null in the literal and a none in the state: only the stored value is one the place takes.
  it('an Option given null in a struct field of a record Rec.make builds', () =>
    holds(
      Held,
      Transition.make({
        state: Held,
        input: Port,
        apply: ({ state }) => [Transition.set(state.r, Rec.make(HoldsOption, { in: { o: null } }))],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { in: { o: Option.some(1) } } },
      true,
    ))

  it('an Option given null in a struct one branch of a value writes as a literal', () =>
    holds(
      Optional,
      Transition.make({
        state: Optional,
        input: Port,
        apply: ({ state, input }) => [
          Transition.set(
            state.r,
            Expr.when(Ord.gt(input.port, 0), {
              then: { o: null },
              else: Rec.make(Optional.fields.r, { o: input.port }),
            }),
          ),
        ],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      { id: 1, r: { o: Option.some(1) } },
      true,
    ))

  // The checker does not read a patch's row field and stays Unknown; the solver asks it.
  it('a patch stores null in a nested Option as none', async () => {
    const Service = Schema.Struct({ port: Schema.Int, meta: Optional.fields.r })
    const State = Schema.Struct({ id: Schema.Int, services: Arr.keyed(Service, each => each.port) })
    const patch = Transition.make({
      state: State,
      input: Port,
      apply: ({ state, input }) => [
        Transition.patch(state.services, input.port, () => ({ meta: { o: null } })),
      ],
      ensures: ({ state, next }) => Eq.is(next.id, state.id),
    })
    const initial = Schema.decodeUnknownSync(State)({
      id: 1,
      services: [{ port: 1, meta: { o: Option.some(3) } }],
    })
    const { state } = Result.getOrThrow(Transition.step(patch, initial, { port: 1 }))
    expect(Keyed.toArray(state.services)).toEqual([{ port: 1, meta: { o: Option.none() } }])
    await holds(State, patch, initial, false)
  })

  it("a keyed row's struct field a patch sets", () =>
    holds(
      Rows,
      Transition.make({
        state: Rows,
        input: Port,
        apply: ({ state, input }) => [Transition.patch(state.services, input.port, () => metaXy)],
        ensures: ({ state, next }) => Eq.is(next.id, state.id),
      }),
      Schema.decodeUnknownSync(Rows)({ id: 1, services: [{ port: 1, meta: { x: 0 } }] }),
      false,
    ))
})
