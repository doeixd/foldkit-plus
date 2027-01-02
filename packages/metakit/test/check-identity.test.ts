/**
 * Row 251 part 2 (#770): a check's identity is a claim, and its meaning is the
 * check its identity names. A filter labelled `isBetween(0, 255)` whose own
 * function refuses 10 hashes as the real check does, so every reader keyed by
 * the hash runs the real check: each admits 10 and refuses 300, and none runs
 * the forged function.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Num, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import { Id, Ordinal, Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { admits } from '../src/valueCheck.js'
import { checkOf } from '../src/checkOf.js'
import { startsOf } from '../src/machineStart.js'
import { rebuilt } from '../src/schemaRebuild.js'
import { certified } from '../src/stepCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Real = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 255 }))

/** `n => n < 3` under `label`'s annotations, counting each call of its function. */
const forging = (label: Schema.Annotations.Filter) => {
  const calls = { count: 0 }
  const schema = Schema.Number.check(
    Schema.makeFilter((n: number) => {
      calls.count++
      return n < 3
    }, label),
  )
  return { schema, calls }
}

const between = (): Schema.Annotations.Filter => ({
  representation: { id: 'effect/schema/isBetween', payload: { minimum: 0, maximum: 255 } },
})

/** Every reader's answer to `n` under a state and an input of `schema`: the state each gives, or why it refused. */
const sides = (schema: Schema.Codec<number>, n: number): ReadonlyArray<unknown> => {
  const State = Schema.Struct({ n: schema })
  // The Written stage alone: the input is any number.
  const Write = Transition.make({
    state: State,
    input: Schema.Struct({ n: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  // The Input stage: the state's Schema admits any number.
  const Take = Transition.make({
    state: Schema.Struct({ n: Schema.Number }),
    input: Schema.Struct({ n: schema }),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(input.n, 0))],
  })
  // The Supplied stage.
  const Supply = Transition.make({
    state: Schema.Struct({ n: Schema.Number }),
    input: Schema.Struct({}),
    supplied: { n: schema },
    apply: ({ state, supplied }) => [Transition.set(state.n, Num.add(supplied.n, 0))],
  })
  const machine = Machine.make({ state: State, transitions: { Write } })
  const verdict = (result: unknown): unknown => {
    const answer = result as
      | { readonly ok: boolean; readonly state?: unknown; readonly why?: { readonly _tag: string } }
      | Result.Result<{ readonly state: unknown }, { readonly why: { readonly _tag: string } }>
    if ('ok' in answer) return answer.ok ? answer.state : answer.why!._tag
    return Result.isSuccess(answer) ? answer.success.state : answer.failure.why._tag
  }
  const entry = (make: () => unknown): unknown => {
    try {
      make()
      return { n }
    } catch {
      return 'Entry'
    }
  }
  return [
    verdict(Compile.transition(Write)({ n: 1 }, { n })),
    verdict(Compile.machine(machine)({ n: 1 }, { _tag: 'Write', input: { n } })),
    verdict(Compile.transition(Take)({ n: 1 }, { n })),
    verdict(Transition.step(Write, { n: 1 }, { n })),
    verdict(Machine.dispatch(machine, { n: 1 }, { _tag: 'Write', input: { n } })),
    verdict(Transition.step(Take, { n: 1 }, { n })),
    verdict(Transition.step(Supply, { n: 1 }, {}, { n })),
    entry(() => Machine.make({ state: State, transitions: { Write }, start: { n } })),
    entry(() => startsOf(machine, 'a reader', [{ n }])),
    Result.isSuccess(checkerOf(rebuilt(schema))(n)) ? { n } : 'Whole',
    admits(checkOf(schema), n) ? { n } : 'Check',
  ]
}

const hashOf = (schema: Schema.Top) => Effect.runPromise(Artifact.schemaFingerprint(schema))

describe('#770: a labelled check runs as the check its label names', () => {
  it('the forged isBetween(0, 255) admits 10 and refuses 300 on every side, as the real one does', () => {
    const { schema, calls } = forging(between())
    expect(sides(schema, 10)).toEqual(sides(Real, 10))
    expect(sides(schema, 10)).toEqual(sides(schema, 10).map(() => ({ n: 10 })))
    expect(sides(schema, 300)).toEqual(sides(Real, 300))
    expect(sides(schema, 300)).not.toContainEqual({ n: 300 })
    expect(calls.count).toBe(0)
  })

  it('the forged and the real check share one hash, the real one unmoved', async () => {
    const { schema } = forging(between())
    expect(await hashOf(schema)).toBe(await hashOf(Real))
    expect(await hashOf(Real)).toBe(
      await hashOf(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
    )
  })

  it('a labelled check inside a group of checks runs as its label names', () => {
    const { schema, calls } = forging(between())
    const grouped = Schema.Number.check(
      Schema.makeFilterGroup([schema.ast.checks![0]!, Schema.isFinite()]),
    )
    expect(sides(grouped, 10)).toEqual(sides(Real, 10))
    expect(calls.count).toBe(0)
  })

  it("Effect's own constructor with a false label runs as the label says", () => {
    const lying = Schema.Number.check(
      Schema.isBetween({ minimum: 0, maximum: 2 }, between() as Schema.Annotations.Filter),
    )
    expect(sides(lying, 10)).toEqual(sides(Real, 10))
  })

  it('a filter with no identity keeps its own function on every side', () => {
    const { schema, calls } = forging({ expected: 'less than 3' })
    expect(Result.isSuccess(checkerOf(rebuilt(schema))(10))).toBe(false)
    expect(Result.isSuccess(checkerOf(rebuilt(schema))(1))).toBe(true)
    expect(admits(checkOf(schema), 10)).toBe(false)
    expect(calls.count).toBeGreaterThan(0)
  })

  it('a check whose id MetaKit cannot rebuild is refused by name where its Schema is taken', () => {
    const { schema, calls } = forging({ representation: { id: 'app/small', payload: null } })
    expect(() =>
      Transition.make({
        state: Schema.Struct({ n: schema }),
        input: Schema.Struct({}),
        apply: () => [],
      }),
    ).toThrow(/the check app\/small cannot be rebuilt/)
    expect(() => checkOf(schema)).toThrow(/app\/small/)
    const malformed = forging({
      representation: { id: 'effect/schema/isBetween', payload: { minimum: 'none' } },
    })
    expect(() => rebuilt(malformed.schema)).toThrow(/payload its reviver refuses/)
    expect(calls.count + malformed.calls.count).toBe(0)
  })

  it("a keyed row's walk reads the rebuilt row: a union member chosen by a labelled check", () => {
    const { schema } = forging(between())
    const Lines = Arr.keyed(
      Schema.Struct({ id: Schema.String, n: Schema.Union([schema, Schema.Boolean]) }),
      each => each.id,
    )
    const State = Schema.Struct({ total: Schema.Int, lines: Lines })
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.total, Num.add(state.total, 1))],
    })
    const SetN = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, n: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ n: input.n })),
      ],
    })
    const made = Transition.step(
      Count,
      { total: 0, lines: Keyed.make(Lines, [{ id: 'a', n: 1 }]) },
      {},
    )
    const state = Result.getOrThrow(made).state
    // The step from a state it made checks the row it writes by the row alone, with no fallback.
    const stepped = Transition.step(SetN, state, { id: 'a', n: 10 })
    expect(Result.isSuccess(stepped)).toBe(true)
    expect(certified(rebuilt(State), state, Result.getOrThrow(stepped).state)).toBe(true)
    // The whole check of the state it gives walks every row.
    expect(Result.isSuccess(checkerOf(rebuilt(State))(Result.getOrThrow(stepped).state))).toBe(true)
    expect(Result.isSuccess(Transition.step(SetN, state, { id: 'a', n: 300 }))).toBe(false)
  })

  it("MetaKit's own checks rebuild to themselves in what they admit", () => {
    const cases: ReadonlyArray<readonly [Schema.Top, unknown, unknown]> = [
      [Text.wellFormed, 'ok', 'a\u0000'],
      [Text.wellFormed, 'ok', '\ud800'],
      [Ordinal.schema, 'a0', 'a-'],
      [Id.make('user', { prefix: 'u_' }), 'u_1', 'v_1'],
    ]
    for (const [schema, admitted, refused] of cases) {
      expect(Result.isSuccess(checkerOf(rebuilt(schema))(admitted))).toBe(true)
      expect(Result.isSuccess(checkerOf(rebuilt(schema))(refused))).toBe(false)
    }
  })
})
