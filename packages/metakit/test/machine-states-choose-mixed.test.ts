/**
 * `choose` where one alternative stays in its state and changes a field while
 * another enters a different state. The one that leaves writes the state
 * whole, so the one that stays is written whole too: the fields it does not
 * change, an optional key it holds or not, and the children the state holds
 * are read back unchanged, never reset.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Graph from '@doeixd/metakit/graph'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { Checkout, Line, Lines } from './support/statesCart.js'

const Usd = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
const Loss = Schema.Struct({ lossUsd: Usd })

/** A desk that halts on a loss past what is available (or, `loose`, only past the bound) and otherwise stays, spending it. */
const deskOf = (loose: boolean) =>
  Machine.make({
    states: Machine.states({
      Trading: { desk: Schema.String, availableUsd: Usd },
      Halted: { desk: Schema.String, reason: Schema.String },
    }),
    start: ({ state }) => state.Trading({ desk: 'fx', availableUsd: 100 }),
    transitions: ({ state, on }) => ({
      EvaluateLimit: on(Loss)
        .from(state.Trading)
        .choose(({ state: s, input }) => [
          {
            when: Ord.gt(input.lossUsd, loose ? 1_000_000 : s.availableUsd),
            to: state.Halted,
            with: { desk: s.desk, reason: 'Margin breach' },
          },
          {
            otherwise: true,
            to: state.Trading,
            with: { availableUsd: Num.sub(s.availableUsd, input.lossUsd) },
          },
        ]),
    }),
  })

/** The same choice in a state with an optional key. */
// Each machine is built in its test, so a definition-time refusal fails that test.
const notedOf = () =>
  Machine.make({
    states: Machine.states({
      Trading: { availableUsd: Usd, note: Schema.optionalKey(Schema.String) },
      Halted: { reason: Schema.String },
    }),
    start: ({ state }) => state.Trading({ availableUsd: 100 }),
    transitions: ({ state, on }) => ({
      EvaluateLimit: on(Loss)
        .from(state.Trading)
        .choose(({ state: s, input }) => [
          {
            when: Ord.gt(input.lossUsd, s.availableUsd),
            to: state.Halted,
            with: { reason: 'Breach' },
          },
          {
            otherwise: true,
            to: state.Trading,
            with: { availableUsd: Num.sub(s.availableUsd, input.lossUsd) },
          },
        ]),
    }),
  })

/** The same choice in a state that holds a keyed list of child machines and a child machine. */
const bookOf = () =>
  Machine.make({
    states: Machine.states({
      Trading: { availableUsd: Usd, lines: Machine.each(Lines, Line), checkout: Checkout },
      Halted: { reason: Schema.String },
    }),
    start: ({ state }) => state.Trading({ availableUsd: 100 }),
    transitions: ({ state, on }) => ({
      EvaluateLimit: on(Loss)
        .from(state.Trading)
        .choose(({ state: s, input }) => [
          {
            when: Ord.gt(input.lossUsd, s.availableUsd),
            to: state.Halted,
            with: { reason: 'Breach' },
          },
          {
            otherwise: true,
            to: state.Trading,
            with: { availableUsd: Num.sub(s.availableUsd, input.lossUsd) },
          },
        ]),
    }),
  })

const evaluate = (lossUsd: number) => ({ _tag: 'EvaluateLimit' as const, input: { lossUsd } })
const trading = { _tag: 'Trading' as const, desk: 'fx', availableUsd: 100 }

describe('Machine.states choose with an alternative that stays and one that leaves', () => {
  it('takes either branch: the stay changes its field, the leave enters the other state', () => {
    const Desk = deskOf(false)
    const stayed = Result.getOrThrow(Machine.dispatch(Desk, trading, evaluate(30)))
    expect(stayed.state).toEqual({ _tag: 'Trading', desk: 'fx', availableUsd: 70 })
    const halted = Result.getOrThrow(Machine.dispatch(Desk, trading, evaluate(130)))
    expect(halted.state).toEqual({ _tag: 'Halted', desk: 'fx', reason: 'Margin breach' })
  })

  it('carries an optional key the state holds, and leaves out one it does not', () => {
    const Noted = notedOf()
    const noted = { _tag: 'Trading' as const, note: 'watch', availableUsd: 100 }
    const stayed = Result.getOrThrow(Machine.dispatch(Noted, noted, evaluate(1)))
    expect(stayed.state).toEqual({ ...noted, availableUsd: 99 })
    const bare = { _tag: 'Trading' as const, availableUsd: 100 }
    const kept = Result.getOrThrow(Machine.dispatch(Noted, bare, evaluate(1)))
    expect(kept.state).toEqual({ _tag: 'Trading', availableUsd: 99 })
    expect(Object.hasOwn(kept.state, 'note')).toBe(false)
  })

  it('keeps a keyed list of child machines and a child machine across the stay', () => {
    const Book = bookOf()
    const book = {
      _tag: 'Trading' as const,
      availableUsd: 100,
      lines: Keyed.make(Lines, [{ id: 'a', name: 'Tea', price: 4, qty: 2, stock: 3 }]),
      checkout: { _tag: 'Paying' as const, orderId: 'o-1' },
    }
    const stayed = Result.getOrThrow(Machine.dispatch(Book, book, evaluate(40))).state
    if (stayed._tag !== 'Trading') throw new Error('the stay left Trading')
    expect(stayed.availableUsd).toBe(60)
    expect(stayed.checkout).toEqual({ _tag: 'Paying', orderId: 'o-1' })
    // Still held by its key, with its row as it was: not reset to the empty list.
    expect(Keyed.isKeyed(stayed.lines)).toBe(true)
    expect(Keyed.toArray(stayed.lines)).toEqual(Keyed.toArray(book.lines))
    // The children still answer at their place after the stay.
    const added = Result.getOrThrow(
      Machine.dispatch(Book, stayed, { _tag: 'Add', input: { id: 'a' } }),
    ).state
    expect(added._tag === 'Trading' && Keyed.toArray(added.lines)[0]!.qty).toBe(3)
    const halted = Result.getOrThrow(Machine.dispatch(Book, book, evaluate(140))).state
    expect(halted).toEqual({ _tag: 'Halted', reason: 'Breach' })
  })

  it('agrees across Transition.step, Machine.dispatch and Compile.machine', () => {
    const Desk = deskOf(false)
    const compiled = Compile.machine(Desk)
    for (const loss of [0, 30, 100, 101, 130]) {
      const dispatched = Result.getOrThrow(Machine.dispatch(Desk, trading, evaluate(loss))).state
      const stepped = Result.getOrThrow(
        Transition.step(Desk.transitions.EvaluateLimit, trading, { lossUsd: loss }),
      ).state
      expect(stepped).toEqual(dispatched)
      expect(compiled(trading, evaluate(loss))).toMatchObject({ ok: true, state: dispatched })
    }
  })

  it('is proved where the stay keeps its field valid, and refuted with a witness dispatch refuses', async () => {
    const Desk = deskOf(false)
    const proved = await Effect.runPromise(Prove.machine(Desk))
    expect(proved.entries.map(entry => [entry.tag, entry.status])).toEqual([
      ['EvaluateLimit', 'proved'],
    ])
    // Halting only past the bound lets the stay spend more than is available.
    const loose = deskOf(true)
    const refuted = await Effect.runPromise(Prove.machine(loose))
    const [entry] = refuted.entries
    expect(entry!.status).toBe('refuted')
    const witness = Result.getOrThrow(Result.fromOption(entry!.witness, () => 'no witness'))
    // cast: a replayed witness is a valid state and input of the machine proved
    const before = witness.before as typeof trading
    const input = witness.input as { readonly lossUsd: number }
    expect(witness.violated.length).toBeGreaterThan(0)
    // The step the prover replayed is one dispatch refuses, and the guarded desk takes.
    const message = { _tag: 'EvaluateLimit' as const, input }
    expect(Result.isFailure(Machine.dispatch(loose, before, message))).toBe(true)
    expect(Result.getOrThrow(Machine.dispatch(Desk, before, message)).state._tag).toBe('Halted')
  }, 60_000)

  it('records both edges, and footprints say the choice writes the state whole', () => {
    const Desk = deskOf(false)
    expect(Machine.diagram(Desk)).toMatch(/Trading --> Halted: EvaluateLimit when/)
    expect(Machine.diagram(Desk)).toMatch(/Trading --> Trading: EvaluateLimit/)
    expect(Graph.footprints(Desk).EvaluateLimit!.writes.must).toEqual([['state']])
  })
})

const Progress = Schema.Struct({ done: Schema.Int, total: Schema.Int })
const Job = Schema.Struct({
  ticks: Schema.Int,
  job: Schema.Union([
    Schema.TaggedStruct('Running', {
      progress: Progress,
      maybe: Schema.NullOr(Progress),
      label: Schema.String,
    }),
    Schema.TaggedStruct('Failed', { why: Schema.String }),
  ]),
})
const jobs = Machine.phases(Job, state => state.job)

describe('Machine.phases choose with an alternative that stays and one that enters a variant', () => {
  it('folds a write inside a struct field of the variant into the whole write', () => {
    const Tick = jobs.from(jobs.phase.Running).choose(({ state, variant }) => [
      {
        when: Ord.gte(variant.progress.done, variant.progress.total),
        to: jobs.phase.Failed,
        with: { why: 'over' },
      },
      {
        otherwise: true,
        to: jobs.phase.Running,
        writes: [
          Transition.set(variant.progress.done, Num.add(variant.progress.done, 1)),
          Transition.set(state.ticks, Num.add(state.ticks, 1)),
        ],
      },
    ])
    const running = {
      ticks: 0,
      job: { _tag: 'Running' as const, progress: { done: 1, total: 2 }, maybe: null, label: 'l' },
    }
    const ticked = Result.getOrThrow(Transition.step(Tick, running, {})).state
    expect(ticked).toEqual({ ticks: 1, job: { ...running.job, progress: { done: 2, total: 2 } } })
    expect(Result.getOrThrow(Transition.step(Tick, ticked, {})).state).toEqual({
      ticks: 1,
      job: { _tag: 'Failed', why: 'over' },
    })
  })

  it('refuses at definition a write inside a field that is not a struct, naming the alternative', () => {
    expect(() =>
      jobs.from(jobs.phase.Running).choose(({ variant }) => [
        { when: Ord.gte(variant.progress.done, 3), to: jobs.phase.Failed, with: { why: 'over' } },
        {
          otherwise: true,
          to: jobs.phase.Running,
          writes: [Transition.set(variant.maybe.done as never, 0 as never)],
        },
      ]),
    ).toThrow(
      /alternative 2 stays in Running and writes "job\.maybe\.done" inside "job\.maybe", which is not a struct/,
    )
  })

  it('refuses a stay that writes a field and inside it', () => {
    expect(() =>
      jobs.from(jobs.phase.Running).choose(({ variant }) => [
        { when: Ord.gte(variant.progress.done, 3), to: jobs.phase.Failed, with: { why: 'over' } },
        {
          otherwise: true,
          to: jobs.phase.Running,
          writes: [
            Transition.set(variant.progress, { done: 0, total: 1 }),
            Transition.set(variant.progress.done, 1),
          ],
        },
      ]),
    ).toThrow(/alternative 2 writes both "job\.progress" and "job\.progress\.done" inside it/)
  })
})
