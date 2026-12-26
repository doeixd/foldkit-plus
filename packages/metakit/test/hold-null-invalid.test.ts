/**
 * Row 289: a write's hold runs after its structural checks
 * (`WriteOrder`: `Variant, InsideOption, MissingParent, Hold, Mutate`), and
 * a `null` its place holds no absence for refuses the step `Invalid`, owed by
 * that write, at its stored place, at that write's turn. It is decided at the
 * write, not by the whole check, so a write that changes nothing and a step
 * that keeps no whole check refuse it too. Each door gives the same refusal.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, type Node, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { produced } from '../src/transitionRecorded.js'

const State = Schema.Struct({
  a: Schema.Int,
  r: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
})
type State = typeof State.Type
const Input = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

/** `value`, typed as never null: how a term the types cannot see is null (`Num.div`'s `onZero`) reaches an `Int`. */
const asInt = <Env>(value: { readonly node: Node.Node }): Expr.Expr<Env, number> =>
  Expr.fromNode<Env, number>(value.node)

const NullOntoInt = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.a, asInt(input.v))],
})
const NullFirst = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(state.a, asInt(input.v)),
    Transition.set(state.r.x, 1),
  ],
})
const ParentFirst = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(state.r.x, 1),
    Transition.set(state.a, asInt(input.v)),
  ],
})
const NullUnderAbsentParent = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.r.x, input.v)],
})

const start: State = { a: 1, r: null }
const field = (name: string) => ({ _tag: 'Field', name })

const invalid = (target: ReadonlyArray<string>) => ({
  _tag: 'Invalid',
  origin: { _tag: 'Write', target },
  at: target.map(field),
})

/** The reason a step refused, as plain data, or `ok`. */
const whyOf = (stepped: Result.Result<unknown, Transition.Refused>): unknown =>
  Result.isSuccess(stepped) ? 'ok' : JSON.parse(JSON.stringify(stepped.failure.why))

/** The reason a compiled step refused, or `ok`. */
const compiledWhy = (outcome: { readonly ok: boolean; readonly why?: unknown }): unknown =>
  outcome.ok ? 'ok' : JSON.parse(JSON.stringify(outcome.why))

describe('row 289: a null its place holds no absence for refuses at its write', () => {
  const cases: ReadonlyArray<
    readonly [string, Transition.Transition<State, typeof Input.Type>, object]
  > = [
    ['a null onto an Int', NullOntoInt, invalid(['a'])],
    ['a null before a write under an absent parent', NullFirst, invalid(['a'])],
    [
      'a write under an absent parent before a null',
      ParentFirst,
      { _tag: 'Unwritable', target: ['r', 'x'] },
    ],
    // `MissingParent` comes before `Hold`: the structural refusal, not the null's.
    [
      'a null under an absent parent',
      NullUnderAbsentParent,
      { _tag: 'Unwritable', target: ['r', 'x'] },
    ],
  ]

  it.each(cases)('Transition.step and the compiled step: %s', (_, transition, want) => {
    expect(whyOf(Transition.step(transition, start, { v: null }))).toMatchObject(want)
    expect(compiledWhy(Compile.transition(transition)(start, { v: null }))).toMatchObject(want)
  })

  it.each(cases)('Machine.dispatch and the compiled machine: %s', (_, transition, want) => {
    const machine = Machine.make({ state: State, transitions: { go: transition } })
    const message = { _tag: 'go', input: { v: null } } as const
    expect(whyOf(Machine.dispatch(machine, start, message))).toMatchObject(want)
    expect(compiledWhy(Compile.machine(machine)(start, message))).toMatchObject(want)
  })

  it('refuses a null onto a key the record does not hold, a write that changes nothing', () => {
    const Rows = Schema.Struct({ m: Schema.Record(Schema.String, Schema.Int) })
    const write = Transition.make({
      state: Rows,
      input: Input,
      apply: ({ state, input }) => {
        const key = state.m['k']
        if (key === undefined) throw new Error('a record path names every key')
        return [Transition.set(key, asInt(input.v))]
      },
    })
    expect(whyOf(Transition.step(write, { m: {} }, { v: null }))).toEqual(invalid(['m', 'k']))
    const machine = Machine.make({ state: Rows, transitions: { go: write } })
    expect(whyOf(Machine.dispatch(machine, { m: {} }, { _tag: 'go', input: { v: null } }))).toEqual(
      invalid(['m', 'k']),
    )
    expect(Transition.run(write, { m: {} }, { v: 3 })).toEqual(Result.succeed({ m: { k: 3 } }))
  })

  it('refuses it in a step that keeps no whole check', () => {
    const unchecked = produced({
      ...NullOntoInt,
      keeps: { ...NullOntoInt.keeps, written: Option.none() },
    })
    expect(whyOf(Transition.step(unchecked, start, { v: null }))).toEqual(invalid(['a']))
    expect(Transition.run(unchecked, start, { v: 2 })).toEqual(Result.succeed({ ...start, a: 2 }))
  })

  it('both provers replay the refusal as a counterexample', async () => {
    const ClearInt = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.a, asInt(Expr.lit(null)))],
    })
    expect(Abstract.checkTransition(State, ClearInt)._tag).toBe('False')
    expect((await Effect.runPromise(Prove.transition(State, ClearInt)))._tag).toBe('False')
  }, 30_000)

  it('writes a null where the place holds one', () => {
    const Clear = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.r, null)],
    })
    expect(Transition.run(Clear, { ...start, r: { x: 1 } }, { v: null })).toEqual(
      Result.succeed(start),
    )
    expect(Compile.transition(Clear)({ ...start, r: { x: 1 } }, { v: null })).toMatchObject({
      ok: true,
      state: start,
    })
  })
})
