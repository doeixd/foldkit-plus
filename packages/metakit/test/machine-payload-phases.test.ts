/**
 * Phases that carry their own fields (plan §5.2, W5 step 5.3): a phase field
 * holding a union of tagged structs. `from` hands its callbacks `variant`,
 * the field as the phases left hold it; entering a variant with fields gives
 * them as `with` and writes it whole (`Transition.replace`); `within` scopes a
 * rule to one phase; the edges, diagram, reachability and table read the tag.
 * `pnpm mutate packages/metakit/test/machine-payload-phases.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Transition, Verdict } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const Idle = Schema.TaggedStruct('Idle', {})
const Running = Schema.TaggedStruct('Running', { ticks: Schema.Int })
const Paused = Schema.TaggedStruct('Paused', { ticks: Schema.Int, note: Schema.String })
const Timer = Schema.Struct({
  limit: Schema.Int,
  phase: Schema.Union([Idle, Running, Paused]),
})
type Timer = typeof Timer.Type

const { phase, from, within } = Machine.phases(Timer, state => state.phase)
const idle: Timer = { limit: 3, phase: { _tag: 'Idle' } }
const running = (ticks: number): Timer => ({ limit: 3, phase: { _tag: 'Running', ticks } })
const paused = (ticks: number): Timer => ({
  limit: 3,
  phase: { _tag: 'Paused', ticks, note: 'p' },
})

const Start = from(phase.Idle).to(phase.Running, () => ({ with: { ticks: 0 } }))
const Tick = from(phase.Running).choose(({ state, variant }) => [
  { when: Num.gte(variant.ticks, state.limit), to: phase.Idle },
  { otherwise: true, to: phase.Running, with: { ticks: Num.add(variant.ticks, 1) } },
])
const Pause = from(phase.Running)
  .input(Schema.Struct({ note: Schema.String }))
  .to(phase.Paused, ({ input, variant }) => ({ with: { ticks: variant.ticks, note: input.note } }))
const Resume = from(phase.Paused).to(phase.Running, ({ variant }) => ({
  with: { ticks: variant.ticks },
}))
const Stop = from(phase.Running, phase.Paused).to(phase.Idle, ({ state, variant }) => [
  Transition.set(state.limit, variant.ticks),
])
const Retitle = from(phase.Paused)
  .input(Schema.Struct({ note: Schema.String }))
  .to(phase.Paused, ({ input, variant }) => [Transition.set(variant.note, input.note)])

const Timers = Machine.make({
  state: Timer,
  start: idle,
  transitions: { Start, Tick, Pause, Resume, Stop, Retitle },
})

const after = (state: Timer, message: Machine.MessageOf<typeof Timers.transitions>) =>
  Result.getOrThrow(Machine.dispatch(Timers, state, message)).state

describe('Machine.phases over a tagged union', () => {
  it('gives one reference per variant, by its tag, in the order the union declares them', () => {
    expect(Object.keys(phase)).toEqual(['Idle', 'Running', 'Paused'])
    expect(phase.Paused).toEqual({ _tag: 'Phase', name: 'Paused' })
    expect(Start.phaseEdges.path).toEqual(['phase', '_tag'])
  })

  it('throws for a union whose members are not each a struct with its own _tag', () => {
    const Loose = Schema.Struct({
      phase: Schema.Union([Schema.Struct({ a: Schema.Int }), Schema.Struct({ b: Schema.Int })]),
    })
    // @ts-expect-error a phase field holds string literals or tagged structs
    expect(() => Machine.phases(Loose, state => state.phase)).toThrow(
      /"phase" is not a union of string literals \(Schema\.Literals\(\[\.\.\.\]\)\) nor of structs each with its own _tag/,
    )
    const Twice = Schema.Struct({
      phase: Schema.Union([
        Schema.TaggedStruct('A', {}),
        Schema.TaggedStruct('A', { n: Schema.Int }),
      ]),
    })
    // @ts-expect-error duplicate _tag is rejected at compile time
    expect(() => Machine.phases(Twice, state => state.phase)).toThrow(/names no phases/)
  })
})

describe('to and choose with a variant’s fields', () => {
  it('enters a variant whole, from fields given as with', () => {
    expect(after(idle, { _tag: 'Start', input: {} })).toEqual(running(0))
    expect(after(running(2), { _tag: 'Pause', input: { note: 'n' } })).toEqual({
      limit: 3,
      phase: { _tag: 'Paused', ticks: 2, note: 'n' },
    })
    // The fields of the variant left are gone.
    expect(after(paused(2), { _tag: 'Resume', input: {} })).toEqual(running(2))
    expect(after(paused(2), { _tag: 'Stop', input: {} })).toEqual({ ...idle, limit: 2 })
  })

  it('takes the first alternative, entering the variant it names', () => {
    expect(after(running(1), { _tag: 'Tick', input: {} })).toEqual(running(2))
    expect(after(running(3), { _tag: 'Tick', input: {} })).toEqual(idle)
  })

  it('writes the variant’s field where the phase stays and gives no with', () => {
    expect(after(paused(1), { _tag: 'Retitle', input: { note: 'q' } })).toEqual({
      limit: 3,
      phase: { _tag: 'Paused', ticks: 1, note: 'q' },
    })
    expect(Transition.footprint(Timers.transitions.Retitle).writes.must).toEqual([
      ['state', 'phase', 'note'],
    ])
  })

  it('reads variant as the variants left hold it: a field each declares', () => {
    expect(Stop.writes.map(write => write.target)).toEqual([['phase'], ['limit']])
    expect(Result.isFailure(Machine.dispatch(Timers, idle, { _tag: 'Stop', input: {} }))).toBe(true)
  })

  it('throws where a variant with fields is entered without them, or with given to one with none', () => {
    // @ts-expect-error entering Running gives its ticks
    expect(() => from(phase.Idle).to(phase.Running)).toThrow(
      /enters Running, whose fields it does not give as with/,
    )
    const extra = { ticks: 0, laps: 1 }
    expect(() => from(phase.Idle).to(phase.Running, () => ({ with: extra }))).toThrow(
      /"laps" is not a field of the value "phase" takes/,
    )
    // @ts-expect-error Idle has no fields to give
    expect(() => from(phase.Running).to(phase.Idle, () => ({ with: {} }))).toThrow(
      /gives with for Idle, which has no fields/,
    )
    expect(() =>
      from(phase.Idle).choose(() => [
        // @ts-expect-error entering Running gives its ticks
        { otherwise: true, to: phase.Running },
      ]),
    ).toThrow(/alternative 1 enters Running/)
  })

  it('throws for a write of the phase field itself', () => {
    expect(() =>
      from(phase.Running).to(phase.Idle, ({ state }) => [
        Transition.replace(state.phase, Idle, {}),
      ]),
    ).toThrow(/into Idle writes "phase", which its phase sets/)
  })
})

describe('within', () => {
  const Bounded = Timer.pipe(
    Expr.refine($ => within(phase.Running, run => Num.lte(run.ticks, $.limit)), {
      message: 'a running timer is within its limit',
    }),
  )

  it('holds outside its phase, and of the variant’s fields inside it', () => {
    expect(Schema.is(Bounded)(idle)).toBe(true)
    expect(Schema.is(Bounded)(paused(9))).toBe(true)
    expect(Schema.is(Bounded)(running(3))).toBe(true)
    expect(Schema.is(Bounded)(running(4))).toBe(false)
  })

  it('is a rule Prove.machine proves each phase transition keeps', async () => {
    const Bump = from(phase.Running).to(phase.Running, ({ variant }) => ({
      with: { ticks: Num.add(variant.ticks, 1) },
    }))
    const BoundedTick = from(phase.Running).choose(({ state, variant }) => [
      { when: Num.gte(variant.ticks, state.limit), to: phase.Idle },
      { otherwise: true, to: phase.Running, with: { ticks: Num.add(variant.ticks, 1) } },
    ])
    const prove = (transition: typeof Bump) =>
      Effect.runPromise(Prove.transition(Bounded, transition, { timeoutMs: 10_000 }))
    expect(Verdict.isTrue(await prove(BoundedTick))).toBe(true)
    expect(Verdict.isFalse(await prove(Bump))).toBe(true)
    // Entering Running from Paused keeps ticks a paused timer may hold past the limit.
    expect(Verdict.isFalse(await prove(Resume))).toBe(true)
  })

  it('throws for a phase of another field', () => {
    const other = Machine.phases(Timer, state => state.phase)
    expect(() => within(other.phase.Idle, () => Bool.not(false))).toThrow(
      /within is not a phase of "phase"/,
    )
  })
})

describe('the diagram, reachability and the table', () => {
  it('read the tag', () => {
    expect(Machine.diagram(Timers)).toBe(
      [
        'stateDiagram-v2',
        '  Idle',
        '  Running',
        '  Paused',
        '  [*] --> Idle',
        '  Idle --> Running: Start',
        '  Running --> Idle: Tick when (state.phase.ticks >= state.limit)',
        '  Running --> Running: Tick otherwise',
        '  Running --> Paused: Pause',
        '  Paused --> Running: Resume',
        '  Running --> Idle: Stop',
        '  Paused --> Idle: Stop',
        '  Paused --> Paused: Retitle',
      ].join('\n'),
    )
    expect(Machine.reachability(Timers)).toEqual({
      start: [phase.Idle],
      unreachable: [],
      deadEnds: [],
      children: [],
    })
    expect(Machine.phaseTable(Timers).format()).toBe(
      [
        '| phase | Start | Tick | Pause | Resume | Stop | Retitle |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| Idle | Running | refused | refused | refused | refused | refused |',
        '| Running | refused | Idle or Running | Paused | refused | Idle | refused |',
        '| Paused | refused | refused | refused | Running | Idle | Paused |',
      ].join('\n'),
    )
  })

  it('find the phase of a start that holds a variant', () => {
    const FromPaused = Machine.make({ state: Timer, start: paused(0), transitions: { Resume } })
    expect(Machine.reachability(FromPaused).start).toEqual([phase.Paused])
  })
})

describe('a choose whose outcome keeps the variant', () => {
  it('writes the variant held where that outcome is taken', () => {
    const Maybe = from(phase.Paused).choose(({ variant }) => [
      { when: Eq.is(variant.note, 'go'), to: phase.Running, with: { ticks: variant.ticks } },
      { otherwise: true, to: phase.Paused },
    ])
    const step = (state: Timer) => Result.getOrThrow(Transition.run(Maybe, state, {}))
    expect(step(paused(4))).toEqual(paused(4))
    expect(step({ limit: 3, phase: { _tag: 'Paused', ticks: 4, note: 'go' } })).toEqual(running(4))
  })
})
