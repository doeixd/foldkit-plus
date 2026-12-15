import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as Journal from '../src/journal.js'
import type { ObservedWrite } from '../src/transitionObserveSchema.js'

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

  it('aligns checkpoint boundaries after tainted-read steps too', async () => {
    const s = Journal.stream('redacted-tainted-cp-ok')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, LedgerMachine, initialLedger)
        yield* Journal.append(s, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'Hold', input: { amountCents: 10_000 } })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'AddNote', input: {} })
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )

    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, LedgerMachine, initialLedger)
        yield* Journal.append(s, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'Hold', input: { amountCents: 10_000 } })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'AddNote', input: {} })
        return yield* Journal.verify(s, LedgerMachine, {
          budget: { steps: 50, evaluations: 500 },
        })
      }),
    )

    expect(report.boundaryFailures).toEqual([])
    expect(report.totalSkipped.redacted).toBe(1)
    expect(report.totalSkipped.tainted).toBe(1)
    expect(report.totalCompared).toBe(1)

    // Also exercise a tainted-only segment whose skipped entry carries a redacted wire marker
    // alongside a plain write (causing verifySegment's schema-checked fold to fail).
    const json = await Effect.runPromise(Journal.encodeEnvelope(LedgerMachine, snap))
    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(LedgerMachine, json, { maxBytes: 65_536, maxDepth: 32 }),
    )
    const seg1 = decoded.segments[1]!
    const holdEntry = seg1.recorded.entries[0]!
    const taintedWithMarker = {
      ...decoded,
      segments: [
        decoded.segments[0]!,
        {
          ...seg1,
          recorded: {
            ...seg1.recorded,
            entries: [
              {
                ...holdEntry,
                outcome: {
                  _tag: 'Admitted' as const,
                  writes: [
                    { kind: 'path', path: ['heldCents'], value: 10_000 },
                    {
                      kind: 'path',
                      path: ['auditToken'],
                      value: Option.some({ _id: 'metakit/Redacted' }),
                    },
                  ] as ReadonlyArray<ObservedWrite>,
                  emitted: [],
                },
              },
            ],
          },
        },
        decoded.segments[2]!,
      ],
    }
    const taintedReport = await Effect.runPromise(
      Journal.verifyDecoded(taintedWithMarker, LedgerMachine, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )
    expect(taintedReport.boundaryFailures.some(f => f._tag === 'CheckpointStateMismatch')).toBe(
      false,
    )
    expect(taintedReport.totalSkipped.tainted).toBe(1)
  })

  it('still detects tampered checkpoint state after a redacted-read step', async () => {
    const s = Journal.stream('redacted-cp-tampered')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, LedgerMachine, initialLedger)
        yield* Journal.append(s, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(s, LedgerMachine)
        yield* Journal.append(s, LedgerMachine, { _tag: 'AddNote', input: {} })
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )

    const json = await Effect.runPromise(Journal.encodeEnvelope(LedgerMachine, snap))
    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(LedgerMachine, json, { maxBytes: 65_536, maxDepth: 32 }),
    )

    const tampered = {
      ...decoded,
      segments: [
        decoded.segments[0]!,
        {
          ...decoded.segments[1]!,
          recorded: {
            ...decoded.segments[1]!.recorded,
            start: { ...decoded.segments[1]!.recorded.start, balanceCents: 999_999 },
          },
        },
      ],
    }

    const report = await Effect.runPromise(
      Journal.verifyDecoded(tampered, LedgerMachine, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )

    expect(Journal.passed(report)).toBe(false)
    expect(report.boundaryFailures).toContainEqual({
      _tag: 'CheckpointStateMismatch',
      segmentIndex: 1,
      places: [['balanceCents']],
    })
  })

  it('refuses to trust partial-segment writes that fail WholeCheck or target invalid places', async () => {
    const s = Journal.stream('redacted-cp-invalid-writes')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, LedgerMachine, initialLedger)
        yield* Journal.append(s, LedgerMachine, {
          _tag: 'Deposit',
          input: { amountCents: 60_000, secretMemo: Option.some(Redacted.make(SENTINEL)) },
        })
        yield* Journal.checkpoint(s, LedgerMachine)
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )

    const json = await Effect.runPromise(Journal.encodeEnvelope(LedgerMachine, snap))
    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(LedgerMachine, json, { maxBytes: 65_536, maxDepth: 32 }),
    )

    // 1. Entry 0 writes an invalid intermediate state (heldCents: 100 > balanceCents: 0) before
    //    entry 1 restores the invariant; wholeCheck must reject the invalid intermediate step.
    const seg0 = decoded.segments[0]!
    const seg1 = decoded.segments[1]!
    const entry0 = seg0.recorded.entries[0]!
    const badSchemaEnv = {
      ...decoded,
      segments: [
        {
          ...seg0,
          endRevision: 2,
          recorded: {
            ...seg0.recorded,
            entries: [
              {
                ...entry0,
                outcome: {
                  _tag: 'Admitted' as const,
                  writes: [
                    { kind: 'path', path: ['heldCents'], value: 100 },
                  ] as ReadonlyArray<ObservedWrite>,
                  emitted: [],
                },
              },
              {
                ...entry0,
                outcome: {
                  _tag: 'Admitted' as const,
                  writes: [
                    { kind: 'path', path: ['balanceCents'], value: 60_000 },
                  ] as ReadonlyArray<ObservedWrite>,
                  emitted: [],
                },
              },
            ],
          },
        },
        {
          ...seg1,
          baseRevision: 2,
          endRevision: 2,
          recorded: {
            ...seg1.recorded,
            start: { ...seg1.recorded.start, balanceCents: 60_000, heldCents: 100 },
          },
        },
      ],
    }

    const badSchemaReport = await Effect.runPromise(
      Journal.verifyDecoded(badSchemaEnv, LedgerMachine, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )
    expect(badSchemaReport.boundaryFailures.some(f => f._tag === 'CheckpointStateMismatch')).toBe(
      true,
    )

    // 2. Entry writes target an invalid/unknown field alongside a valid field
    const badPlaceEnv = {
      ...decoded,
      segments: [
        {
          ...seg0,
          recorded: {
            ...seg0.recorded,
            entries: [
              {
                ...entry0,
                outcome: {
                  _tag: 'Admitted' as const,
                  writes: [
                    { kind: 'path', path: ['balanceCents'], value: 60_000 },
                    {
                      kind: 'path',
                      path: ['auditToken'],
                      value: Option.some({ _id: 'metakit/Redacted' }),
                    },
                    { kind: 'delete', path: ['notAField'] },
                  ] as ReadonlyArray<ObservedWrite>,
                  emitted: [],
                },
              },
            ],
          },
        },
        seg1,
      ],
    }

    const badPlaceReport = await Effect.runPromise(
      Journal.verifyDecoded(badPlaceEnv, LedgerMachine, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )
    expect(badPlaceReport.boundaryFailures.some(f => f._tag === 'CheckpointStateMismatch')).toBe(
      true,
    )
  })
})
