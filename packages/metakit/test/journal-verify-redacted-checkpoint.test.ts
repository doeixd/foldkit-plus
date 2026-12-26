import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as Journal from '../src/journal.js'

const SENTINEL = 'SECRET_DEPOSIT_MEMO_5519'

const runStore = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(Journal.memoryStore)))

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const PosInt = Schema.Int.check(Schema.isGreaterThan(0))

const LedgerState = Schema.Struct({
  balanceCents: NonNegInt,
  heldCents: NonNegInt,
  noteCount: NonNegInt,
  auditToken: Schema.Option(Schema.Redacted(Schema.String)),
}).pipe(Expr.refine($ => Num.lte($.heldCents, $.balanceCents)))

type LedgerState = typeof LedgerState.Type

const Deposit = Transition.make({
  state: LedgerState,
  input: Schema.Struct({
    amountCents: PosInt,
    secretMemo: Schema.Option(Schema.Redacted(Schema.String)),
  }),
  apply: ({ state, input }) => [
    Transition.add(state.balanceCents, input.amountCents),
    Transition.set(state.auditToken, input.secretMemo),
  ],
})

const Hold = Transition.make({
  state: LedgerState,
  input: Schema.Struct({ amountCents: PosInt }),
  when: ({ state, input }) =>
    Num.lte(Num.add(state.heldCents, input.amountCents), state.balanceCents),
  apply: ({ state, input }) => [Transition.add(state.heldCents, input.amountCents)],
})

const AddNote = Transition.make({
  state: LedgerState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.add(state.noteCount, 1)],
})

const LedgerMachine = Machine.make({
  state: LedgerState,
  transitions: { Deposit, Hold, AddNote },
})

const initialLedger: LedgerState = {
  balanceCents: 0,
  heldCents: 0,
  noteCount: 0,
  auditToken: Option.none(),
}

describe('Journal.verify across checkpoint boundaries after redacted-read steps', () => {
  it('verifies untampered redacted-read -> checkpoint -> subsequent transition with zero boundaryFailures', async () => {
    const s = Journal.stream('redacted-cp-ok')
    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, LedgerMachine, initialLedger)
        yield* Journal.append(s, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'AddNote', input: {} })
        return yield* Journal.verify(s, LedgerMachine, {
          budget: { steps: 50, evaluations: 500 },
        })
      }),
    )

    expect(report.boundaryFailures).toEqual([])
    expect(report.totalSkipped.redacted).toBe(1)
    expect(report.totalSkipped.tainted).toBe(0)
    expect(report.totalCompared).toBe(1)
    expect(report.segments[0]!.verification.run._tag).toBe('Partial')
    expect(report.segments[1]!.verification.run._tag).toBe('Agreed')
    expect(JSON.stringify(report)).not.toContain(SENTINEL)
  })

  const text = (stream: Journal.StreamId) =>
    runStore(
      Effect.gen(function* () {
        yield* Journal.open(stream, LedgerMachine, initialLedger)
        yield* Journal.append(stream, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(stream, LedgerMachine)
        yield* Journal.append(stream, LedgerMachine, {
          _tag: 'Hold',
          input: { amountCents: 10_000 },
        })
        const store = yield* Journal.JournalStore
        return Journal.encode(yield* store.read(stream))
      }),
    )

  const reportOf = async (json: string, tamper: (log: any) => void) => {
    const log = JSON.parse(json)
    tamper(log)
    return Effect.runPromise(
      Journal.verifyDecoded(JSON.stringify(log), LedgerMachine, {
        budget: { steps: 50, evaluations: 500 },
        maxBytes: 65_536,
        maxDepth: 32,
      }),
    )
  }

  it('does not run a step again whose secret is written escaped', async () => {
    const json = await text(Journal.stream('escaped-secret'))
    const report = await reportOf(json, log => {
      const { secretMemo } = log.segments[0].entries[0].command.input
      expect(secretMemo).toEqual({ _tag: 'Some', value: { _id: 'metakit/Redacted' } })
      log.segments[0].entries[0].command.input.secretMemo = {
        _tag: 'Some',
        value: { _id: 'metakit/Escape', value: secretMemo.value },
      }
    })
    expect(report.totalSkipped).toEqual({ rejected: 0, redacted: 1, tainted: 0 })
    expect(report.totalCompared).toBe(1)
    expect(Journal.passed(report)).toBe(false)
  })

  it('runs a step again that was given no secret where it may be given one', async () => {
    const stream = Journal.stream('no-secret')
    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(stream, LedgerMachine, initialLedger)
        yield* Journal.append(stream, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.none() },
        })
        return yield* Journal.verify(stream, LedgerMachine, {
          budget: { steps: 50, evaluations: 500 },
        })
      }),
    )
    expect(report.totalSkipped).toEqual({ rejected: 0, redacted: 0, tainted: 0 })
    expect(report.totalCompared).toBe(1)
    expect(Journal.passed(report)).toBe(true)
  })

  it('takes a step whose secret an editor of the text made absent for one given none', async () => {
    const json = await text(Journal.stream('erased-secret'))
    const erased = (alsoWritten: boolean) =>
      reportOf(json, log => {
        const [entry] = log.segments[0].entries
        entry.command.input.secretMemo = { _tag: 'None' }
        if (alsoWritten) entry.outcome.writes.length = 1
        // The next segment names the hash of this one, which such an editor would write again.
        log.segments.length = 1
      })
    const half = await erased(false)
    expect(half.segments[0]?.verification.run).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['auditToken'] }],
    })
    const report = await erased(true)
    expect(report.totalSkipped).toEqual({ rejected: 0, redacted: 0, tainted: 0 })
    expect(Journal.passed(report)).toBe(true)
  })

  it('finds a secret below the first level of a recursive input', async () => {
    interface Tree {
      readonly secret: Option.Option<Redacted.Redacted<string>>
      readonly children: ReadonlyArray<Tree>
    }
    const Tree: Schema.Codec<Tree, unknown> = Schema.Struct({
      secret: Schema.Option(Schema.Redacted(Schema.String)),
      children: Schema.Array(Schema.suspend(() => Tree)),
    })
    const State = Schema.Struct({ n: Schema.Int })
    const Trees = Machine.make({
      state: State,
      transitions: {
        Plant: Transition.make({
          state: State,
          input: Schema.Struct({ tree: Tree }),
          apply: ({ state }) => [Transition.add(state.n, 1)],
        }),
      },
    })
    const stream = Journal.stream('deep-secret')
    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(stream, Trees, { n: 0 })
        const leaf = { secret: Option.some(Redacted.make(SENTINEL)), children: [] }
        yield* Journal.append(stream, Trees, {
          _tag: 'Plant',
          input: { tree: { secret: Option.none(), children: [leaf] } },
        })
        return yield* Journal.verify(stream, Trees, { budget: { steps: 50, evaluations: 500 } })
      }),
    )
    expect(report.totalSkipped.redacted).toBe(1)
    expect(report.totalCompared).toBe(0)
  })

  it('runs a step again that reads what a secret step wrote, since the log holds what it wrote', async () => {
    const json = await text(Journal.stream('after-secret'))
    expect(json).not.toContain(SENTINEL)
    const report = await reportOf(json, () => undefined)
    expect(report.boundaryFailures).toEqual([])
    expect(report.totalSkipped).toEqual({ rejected: 0, redacted: 1, tainted: 0 })
    expect(report.totalCompared).toBe(1)
    // A false write by the secret step is not found there, but the next start says otherwise.
    const lying = await reportOf(json, log => {
      log.segments[0].entries[0].outcome.writes = [
        { kind: 'path', path: ['balanceCents'], value: 5 },
      ]
    })
    expect(lying.boundaryFailures).toContainEqual({
      _tag: 'CheckpointStateMismatch',
      segmentIndex: 1,
      places: [['balanceCents']],
    })
  })

  it('still detects a tampered checkpoint state after a redacted-read step', async () => {
    const json = await text(Journal.stream('tampered'))
    const report = await reportOf(json, log => (log.segments[1].start.balanceCents = 999_999))
    expect(Journal.passed(report)).toBe(false)
    expect(report.boundaryFailures).toEqual([
      { _tag: 'CheckpointStateMismatch', segmentIndex: 1, places: [['balanceCents']] },
    ])
  })

  it('stops at writes that give no admitted state, at the entry that made them', async () => {
    const json = await text(Journal.stream('invalid-writes'))
    const write = (path: string, value: number) => ({ kind: 'path', path: [path], value })
    // The second entry would mend the first one's state: each is held to the Schema by itself.
    const unmended = await reportOf(json, log => {
      const [first, second] = log.segments
      const entry = first.entries[0]
      first.entries = [
        { ...entry, outcome: { ...entry.outcome, writes: [write('heldCents', 100)] } },
        { ...entry, outcome: { ...entry.outcome, writes: [write('balanceCents', 60_000)] } },
      ]
      second.baseRevision = 2
      second.start.heldCents = 100
    })
    expect(unmended.segments[0]!.verification.run).toMatchObject({
      _tag: 'NotDecodable',
      entry: 0,
      reason: 'invalid-state',
    })
    const unknownPlace = await reportOf(json, log => {
      log.segments[0].entries[0].outcome.writes.push({ kind: 'delete', path: ['notAField'] })
    })
    expect(unknownPlace.segments[0]!.verification.run).toMatchObject({
      _tag: 'NotDecodable',
      entry: 0,
      reason: 'invalid-write',
    })
    for (const report of [unmended, unknownPlace]) expect(Journal.passed(report)).toBe(false)
  })
})
