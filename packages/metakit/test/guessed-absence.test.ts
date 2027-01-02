/**
 * An earlier version stored a none for a null at an Option of a value that may itself be absent; a
 * step refuses that null by name now. A log that admitted one is not said to differ: verifying it
 * names the entry, its arm and the place, and says what to do.
 *
 * `pnpm mutate packages/metakit/test/guessed-absence.mutations.ts`.
 */
import { Num, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const Box = Schema.Struct({ t: Schema.Option(Schema.NullOr(Schema.Int)) })
const State = Schema.Struct({ box: Box, n: Schema.Int })
const Input = Schema.Struct({ box: Box, said: Schema.NullOr(Schema.Int) })
const start: typeof State.Type = { box: { t: Option.some(1) }, n: 0 }
const input: typeof Input.Type = { box: { t: Option.none() }, said: null }

/** As the arm was understood when a null was stored as a none: it admits, and `t` is none after. */
const before = Machine.make({
  state: State,
  transitions: {
    Go: Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input: given }) => [Transition.set(state.box, given.box)],
    }),
  },
})
const now = Machine.make({
  state: State,
  transitions: {
    Go: Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input: given }) => [
        Transition.set(state.box, Rec.make(Box, { t: given.said })),
      ],
    }),
  },
})

/** What a verifier says of the log: the entry, the arm, the place, and what to do. */
const says = (detail: string) => {
  for (const part of [
    'entry 0',
    'of arm "Go"',
    'write of null to "box"',
    'an earlier version stored a none',
    'verify it again',
  ])
    expect(detail).toContain(part)
}

const recorded = async (machine: typeof before) => {
  const begun = Result.getOrThrow(History.recording(machine, start))
  const { recording } = Result.getOrThrow(History.record(begun, { _tag: 'Go', input }))
  return run(History.encode(machine, await run(History.finish(recording))))
}
const verified = async (text: string) => {
  const held = await run(History.decode(now, text, { maxBytes: 100_000, maxDepth: 64 }))
  return run(History.verify(now, held, History.runner))
}

it('a history that admitted the null is not compared, and says which entry and place and what to do', async () => {
  const verification = await verified(await recorded(before))
  expect(verification.run).toMatchObject({
    _tag: 'SpelledOtherwise',
    entry: 0,
    arm: Option.some('Go'),
  })
  if (verification.run._tag === 'SpelledOtherwise') says(verification.run.detail)
  const lines = History.pretty(verification)
  expect(lines).toContain('Not compared: entry 0 of arm "Go"')
  expect(lines).not.toContain('differs')
})

it('a journal that admitted it says the same', async () => {
  const stream = Journal.stream('guessed')
  const store = await run(Journal.makeMemoryStore)
  const inStore = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
    run(Effect.provideService(effect, Journal.JournalStore, store))
  await inStore(Journal.open(stream, before, start))
  await inStore(Journal.append(stream, before, { _tag: 'Go', input }))
  const report = await inStore(
    Journal.verify(stream, now, { budget: { steps: 50, evaluations: 500 } }),
  )
  expect(Journal.passed(report)).toBe(false)
  const { run: ran } = report.segments[0]!.verification
  expect(ran).toMatchObject({ _tag: 'SpelledOtherwise', entry: 0 })
  if (ran._tag === 'SpelledOtherwise') says(ran.detail)
})

it('a history that holds the refusal agrees', async () => {
  expect((await verified(await recorded(now))).run).toMatchObject({ _tag: 'Agreed', compared: 1 })
})

it('any other refusal of what a history admitted is a difference', async () => {
  const guarded = Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Num.gt(state.n, 0),
        apply: ({ state, input: given }) => [Transition.set(state.box, given.box)],
      }),
    },
  })
  const held = await run(
    History.decode(guarded, await recorded(before), { maxBytes: 100_000, maxDepth: 64 }),
  )
  expect((await run(History.verify(guarded, held, History.runner))).run).toMatchObject({
    _tag: 'Differs',
    fields: [{ _tag: 'OutcomeKind' }],
  })
})

it('the step and the compiled step refuse it at one site, which names the place', () => {
  const site = { _tag: 'Evaluation', refusal: { at: 'write of null to "box"' } }
  const go = now.transitions.Go
  expect(Transition.step(go, start, input)).toMatchObject({ failure: { why: site } })
  // cast: the compiled step takes the state as it is held, which this value is
  const compiled = Compile.transition(go) as unknown as (state: unknown, input: unknown) => unknown
  expect(compiled(start, input)).toMatchObject({ ok: false, why: site })
})
