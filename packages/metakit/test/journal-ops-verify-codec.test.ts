import { Cause, Effect, Exit, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Path from '../src/path.js'
import * as Rec from '../src/ops/rec.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Transition from '../src/transition.js'
import * as Journal from '../src/journal.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import { HistoryDecodeError, HistorySchemaError, type SentCommand } from '../src/historyTypes.js'

const keyed = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) => {
  const k = keyedFromRows('id', rows)
  if (Node.isRefusal(k)) throw new Error('unexpected keyed refusal')
  return k
}

const SENTINEL = 'SENTINEL_SECRET_99481'

const runStore = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(Journal.memoryStore)))

const runStoreExit = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(Journal.memoryStore)))

const CounterState = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  phase: Schema.Literals(['streaming', 'done']),
  secret: Schema.Option(Schema.Redacted(Schema.String)),
})
type CounterState = typeof CounterState.Type

const incTransition = Transition.make({
  state: CounterState,
  input: Schema.Struct({ by: Schema.Int.check(Schema.isGreaterThan(0)) }),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})

const finishTransition = Transition.make({
  state: CounterState,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'streaming'),
  apply: ({ state }) => [Transition.set(state.phase, 'done')],
})

const setSecretTransition = Transition.make({
  state: CounterState,
  input: Schema.Struct({ token: Schema.Option(Schema.Redacted(Schema.String)) }),
  apply: ({ state, input }) => [Transition.set(state.secret, input.token)],
})

const CounterMachine = Machine.make({
  state: CounterState,
  start: { count: 0, phase: 'streaming', secret: Option.none() },
  transitions: {
    Inc: incTransition,
    Finish: finishTransition,
    SetSecret: setSecretTransition,
  },
})

const startCounter: CounterState = { count: 0, phase: 'streaming', secret: Option.none() }

describe('Journal.open, append, appendRaw, checkpoint & compact', () => {
  it('refuses invalid start state with JournalInvalidStartError and required Redacted with HistorySchemaError', async () => {
    const s = Journal.stream('invalid-start')
    const exit = await runStoreExit(
      Journal.open(s, CounterMachine, {
        count: -5,
        phase: 'streaming',
        secret: Option.none(),
      } as CounterState),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause)
      expect(err).toBeInstanceOf(Journal.JournalInvalidStartError)
      if (err instanceof Journal.JournalInvalidStartError) {
        expect(err.stream).toBe('invalid-start')
        expect(err.at.length).toBeGreaterThan(0)
      }
    }

    const BadRedacted = Schema.Struct({ secret: Schema.Redacted(Schema.String) })
    const BadMachine = Machine.make({ state: BadRedacted, transitions: {} })
    const exit2 = await runStoreExit(
      Journal.open(Journal.stream('bad-redacted'), BadMachine, {
        secret: Redacted.make(SENTINEL),
      }),
    )
    expect(Exit.isFailure(exit2)).toBe(true)
    if (Exit.isFailure(exit2)) {
      expect(Cause.squash(exit2.cause)).toBeInstanceOf(HistorySchemaError)
    }
  })

  it('appends redacted writes and continues appending without failing WholeCheck', async () => {
    const s = Journal.stream('redacted-cont')
    const res = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        const r1 = yield* Journal.append(s, CounterMachine, {
          _tag: 'SetSecret',
          input: { token: Option.some(Redacted.make(SENTINEL)) },
        })
        const r2 = yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 3 } })
        const replayed = yield* Journal.replay(s, { schema: CounterState })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const json = yield* Journal.encodeEnvelope(CounterMachine, snap)
        return { r1, r2, replayed, json }
      }),
    )

    expect(Result.isSuccess(res.r1.result)).toBe(true)
    expect(Result.isSuccess(res.r2.result)).toBe(true)
    expect(res.r2.state.count).toBe(3)
    expect(res.replayed.state.count).toBe(3)
    expect(Option.isNone(res.replayed.state.secret)).toBe(true)
    expect(Schema.is(CounterState)(res.replayed.state)).toBe(true)
    expect(res.json).not.toContain(SENTINEL)
  })

  it('auto-checkpoints via checkpointEvery and collapseOnExit, and auto-compacts via compactEvery', async () => {
    const s = Journal.stream('auto-cp-compact')
    const policy = Journal.makeRetention({
      maxEntries: Option.some(2),
      checkpointEvery: Option.some(2),
      compactEvery: Option.some(2),
      collapseStreamsOnExit: true,
    })
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter, { policy })
        const a1 = yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        const a2 = yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 2 } })
        const a3 = yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 3 } })
        const a4 = yield* Journal.append(
          s,
          CounterMachine,
          { _tag: 'Finish', input: {} },
          {
            collapseOnExit: (before, after) =>
              before.phase === 'streaming' && after.phase === 'done',
          },
        )
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const replayed = yield* Journal.replay(s, { schema: CounterState })
        return { a1, a2, a3, a4, snap, replayed }
      }),
    )

    expect(out.a1.checkpointed).toBe(false)
    expect(out.a2.checkpointed).toBe(true)
    expect(out.a4.checkpointed).toBe(true)
    expect(out.snap.floorRevision).toBeGreaterThan(0)
    expect(out.replayed.state.count).toBe(6)
    expect(out.replayed.state.phase).toBe('done')

    const compactedExit = await runStoreExit(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter, { policy })
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        return yield* Journal.replay(s, { upTo: 0, schema: CounterState })
      }),
    )
    expect(Exit.isFailure(compactedExit)).toBe(true)
    if (Exit.isFailure(compactedExit)) {
      expect(Cause.squash(compactedExit.cause)).toBeInstanceOf(Journal.RevisionCompactedError)
    }
  })

  it('handles appendRaw step-1 rejections, keepRefused: false, and expectedRevision conflicts', async () => {
    const s = Journal.stream('raw-and-conflict')
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter, {
          policy: Journal.makeRetention({ keepRefused: false }),
        })
        const bad = yield* Journal.appendRaw(s, CounterMachine, { _tag: 'NoSuchArm', input: {} })
        const ok = yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 4 } })
        const conflictExit = yield* Effect.exit(
          Journal.append(
            s,
            CounterMachine,
            { _tag: 'Inc', input: { by: 1 } },
            { expectedRevision: 0 },
          ),
        )
        return { bad, ok, conflictExit }
      }),
    )

    expect(Result.isFailure(out.bad.result)).toBe(true)
    expect(out.bad.revision).toBe(0)
    expect(out.ok.revision).toBe(1)
    expect(Exit.isFailure(out.conflictExit)).toBe(true)
    if (Exit.isFailure(out.conflictExit)) {
      expect(Cause.squash(out.conflictExit.cause)).toBeInstanceOf(Journal.JournalConflictError)
    }
  })
})

describe('Journal.install: sanitization, validation & revision boundaries', () => {
  it('sanitizes live Redacted writes before storing boundary.writes and validates places/state', async () => {
    const s = Journal.stream('install-test')
    const auth = Journal.authority('billing-sync')
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 2 } })
        const installed = yield* Journal.install(s, CounterMachine, auth, [
          { kind: 'path', path: ['count'], value: 10 },
          { kind: 'path', path: ['secret'], value: Option.some(Redacted.make(SENTINEL)) },
        ])
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const preInstall = yield* Journal.replay(s, { upTo: 1, schema: CounterState })
        const postInstall = yield* Journal.replay(s, { upTo: 2, schema: CounterState })
        const json = yield* Journal.encodeEnvelope(CounterMachine, snap)
        const decoded = yield* Journal.decodeEnvelope(CounterMachine, json, {
          maxBytes: 65_536,
          maxDepth: 32,
        })
        const report = yield* Journal.verifyDecoded(decoded, CounterMachine, {
          budget: { steps: 50, evaluations: 50 },
        })
        return { installed, snap, preInstall, postInstall, json, report }
      }),
    )

    expect(out.installed.revision).toBe(2)
    expect(out.preInstall.state.count).toBe(2)
    expect(out.postInstall.state.count).toBe(10)
    expect(Option.isNone(out.postInstall.state.secret)).toBe(true)
    expect(out.json).not.toContain(SENTINEL)
    expect(JSON.stringify(out.snap.segments[1]!.boundary)).not.toContain(SENTINEL)
    expect(Journal.passed(out.report)).toBe(true)

    const badPlaceExit = await runStoreExit(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        return yield* Journal.install(s, CounterMachine, auth, [
          { kind: 'path', path: ['__proto__'], value: 1 },
        ])
      }),
    )
    expect(Exit.isFailure(badPlaceExit)).toBe(true)
    if (Exit.isFailure(badPlaceExit)) {
      const err = Cause.squash(badPlaceExit.cause)
      expect(err).toBeInstanceOf(Journal.JournalInstallError)
      if (err instanceof Journal.JournalInstallError) expect(err.reason).toBe('invalid-write-place')
    }

    const badStateExit = await runStoreExit(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        return yield* Journal.install(s, CounterMachine, auth, [
          { kind: 'path', path: ['count'], value: -99 },
        ])
      }),
    )
    expect(Exit.isFailure(badStateExit)).toBe(true)
    if (Exit.isFailure(badStateExit)) {
      const err = Cause.squash(badStateExit.cause)
      expect(err).toBeInstanceOf(Journal.JournalInstallError)
      if (err instanceof Journal.JournalInstallError) expect(err.reason).toBe('invalid-state')
    }
  })
})

describe('Journal.verify & verifyDecoded: cross-segment integrity, taint & budgets', () => {
  it('passes valid multi-segment streams and detects forged checkpoint, broken hash, and budget exhaustion', async () => {
    const s = Journal.stream('verify-stream')
    const { snap, validReport, exceededReport } = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 2 } })
        yield* Journal.checkpoint(s, CounterMachine)
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 5 } })
        const validReport = yield* Journal.verify(s, CounterMachine, {
          budget: { steps: 10, evaluations: 10 },
        })
        const exceededReport = yield* Journal.verify(s, CounterMachine, {
          budget: { steps: 1, evaluations: 10 },
        })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        return { snap, validReport, exceededReport }
      }),
    )

    expect(Journal.passed(validReport)).toBe(true)
    expect(validReport.totalCompared).toBe(2)
    expect(Journal.passed(exceededReport)).toBe(false)
    expect(exceededReport.segments[1]!.verification.run._tag).toBe('Exceeded')

    const json = await Effect.runPromise(Journal.encodeEnvelope(CounterMachine, snap))
    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(CounterMachine, json, { maxBytes: 65_536, maxDepth: 32 }),
    )

    const forgedCheckpoint = {
      ...decoded,
      segments: [
        decoded.segments[0]!,
        {
          ...decoded.segments[1]!,
          recorded: {
            ...decoded.segments[1]!.recorded,
            start: { ...decoded.segments[1]!.recorded.start, count: 999 },
          },
        },
      ],
    }
    const forgedReport = await Effect.runPromise(
      Journal.verifyDecoded(forgedCheckpoint, CounterMachine, {
        budget: { steps: 10, evaluations: 10 },
      }),
    )
    expect(Journal.passed(forgedReport)).toBe(false)
    expect(forgedReport.boundaryFailures.some(f => f._tag === 'CheckpointStateMismatch')).toBe(true)

    const badHash = {
      ...decoded,
      segments: [
        decoded.segments[0]!,
        {
          ...decoded.segments[1]!,
          recorded: {
            ...decoded.segments[1]!.recorded,
            previous: Option.some('sha256:0000' as any),
          },
        },
      ],
    }
    const badHashReport = await Effect.runPromise(
      Journal.verifyDecoded(badHash, CounterMachine, { budget: { steps: 10, evaluations: 10 } }),
    )
    expect(Journal.passed(badHashReport)).toBe(false)
    expect(badHashReport.boundaryFailures.some(f => f._tag === 'PreviousHashMismatch')).toBe(true)
  })

  it('threads plain-field taint across Checkpoint boundaries', async () => {
    const TaintState = Schema.Struct({
      flag: Schema.Boolean,
      count: Schema.Int,
    })
    const setFlagWithRedactedInput = Transition.make({
      state: TaintState,
      input: Schema.Struct({
        pin: Schema.Option(Schema.Redacted(Schema.String)),
        ok: Schema.Boolean,
      }),
      apply: ({ state, input }) => [Transition.set(state.flag, input.ok)],
    })
    const bumpIfFlag = Transition.make({
      state: TaintState,
      input: Schema.Struct({}),
      when: ({ state }) => state.flag,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const TaintMachine = Machine.make({
      state: TaintState,
      transitions: { SetFlag: setFlagWithRedactedInput, Bump: bumpIfFlag },
    })

    const s = Journal.stream('taint-cross-seg')
    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, TaintMachine, { flag: false, count: 0 })
        yield* Journal.append(s, TaintMachine, {
          _tag: 'SetFlag',
          input: { pin: Option.some(Redacted.make(SENTINEL)), ok: true },
        })
        yield* Journal.checkpoint(s, TaintMachine)
        yield* Journal.append(s, TaintMachine, { _tag: 'Bump', input: {} })
        return yield* Journal.verify(s, TaintMachine, {
          budget: { steps: 20, evaluations: 20 },
        })
      }),
    )

    expect(report.boundaryFailures).toHaveLength(0)
    expect(report.totalSkipped.redacted).toBe(1)
    expect(report.totalSkipped.tainted).toBe(1)
  })
})

describe('Journal.migrate, replayAcross, multi-machine codec & routeOf', () => {
  it('migrates M1 -> M2, upcasts in-flight commands, replays across, and round-trips multi-machine envelope', async () => {
    const V1State = Schema.Struct({ n: Schema.Int })
    const V2State = Schema.Struct({ n: Schema.Int, label: Schema.String })
    const M1 = Machine.make({
      state: V1State,
      transitions: {
        Add: Transition.make({
          state: V1State,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
        }),
      },
    })
    const M2 = Machine.make({
      state: V2State,
      transitions: {
        Add: Transition.make({
          state: V2State,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
        }),
      },
    })
    const stateMig = Migration.make({
      from: V1State,
      to: V2State,
      transform: ({ from }) => Rec.make(V2State, { n: from.n, label: 'migrated' }),
    })
    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: stateMig,
      commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
    })

    const s = Journal.stream('mig-stream')
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, M1, { n: 1 })
        yield* Journal.append(s, M1, { _tag: 'Add', input: { by: 4 } })
        const inFlight: ReadonlyArray<SentCommand<typeof M1>> = [
          { _tag: 'Sent', arm: 'Add', input: { by: 2 }, supplied: {} },
        ]
        const mig = yield* Journal.migrate(s, mm, { inFlight })
        yield* Journal.append(s, M2, { _tag: 'Add', input: { by: 10 } })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const json = yield* Journal.encodeEnvelope([M1, M2], snap)
        const decoded = yield* Journal.decodeEnvelope([M1, M2], json, {
          maxBytes: 65_536,
          maxDepth: 32,
        })
        const replayed = Journal.replayAcross(snap.segments, [mm])
        return { mig, snap, decoded, replayed }
      }),
    )

    expect(out.mig.finalStateV1).toEqual({ n: 5 })
    expect(out.mig.startV2).toEqual({ n: 5, label: 'migrated' })
    expect(out.mig.upcast).toHaveLength(1)
    expect(Result.isSuccess(out.mig.upcast[0]!)).toBe(true)
    expect(out.decoded.segments).toHaveLength(2)
    expect(out.decoded.segments[1]!.boundary._tag).toBe('Migration')
    expect(Result.isSuccess(out.replayed)).toBe(true)
    if (Result.isSuccess(out.replayed)) {
      expect(out.replayed.success).toEqual({ n: 15, label: 'migrated' })
    }
  })

  it('rejects malformed envelopes, bounded-decode violations, and invalid pending queues', async () => {
    const s = Journal.stream('codec-bounds')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, CounterMachine, startCounter)
        yield* Journal.append(s, CounterMachine, { _tag: 'Inc', input: { by: 1 } })
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )
    const json = await Effect.runPromise(Journal.encodeEnvelope(CounterMachine, snap))

    const tooBig = await Effect.runPromiseExit(
      Journal.decodeEnvelope(CounterMachine, 'not-json-oversized-payload', {
        maxBytes: 10,
        maxDepth: 32,
      }),
    )
    expect(Exit.isFailure(tooBig)).toBe(true)
    if (Exit.isFailure(tooBig)) {
      const err = Cause.squash(tooBig.cause)
      expect(err).toBeInstanceOf(HistoryDecodeError)
      if (err instanceof HistoryDecodeError) expect(err.phase).toBe('bytes')
    }

    const parsed = JSON.parse(json) as Record<string, unknown>
    parsed.extraField = 123
    const excessExit = await Effect.runPromiseExit(
      Journal.decodeEnvelope(CounterMachine, JSON.stringify(parsed), {
        maxBytes: 65_536,
        maxDepth: 32,
      }),
    )
    expect(Exit.isFailure(excessExit)).toBe(true)

    const pending = [
      {
        id: 'p1',
        command: { _tag: 'Sent' as const, arm: 'Inc' as const, input: { by: 2 }, supplied: {} },
      },
      {
        id: 'p2',
        command: {
          _tag: 'Sent' as const,
          arm: 'SetSecret' as const,
          input: { token: Option.some(Redacted.make(SENTINEL)) },
          supplied: {},
        },
      },
    ]
    const pJson = await Effect.runPromise(Journal.encodePending(CounterMachine, pending))
    expect(pJson).not.toContain(SENTINEL)
    const pDec = await Effect.runPromise(
      Journal.decodePending(CounterMachine, pJson, { maxBytes: 65_536, maxDepth: 32 }),
    )
    expect(pDec).toHaveLength(2)

    const dupJson = JSON.stringify([
      { id: 'p1', command: { _tag: 'Sent', arm: 'Inc', input: { by: 1 }, supplied: {} } },
      { id: 'p1', command: { _tag: 'Sent', arm: 'Inc', input: { by: 2 }, supplied: {} } },
    ])
    const dupExit = await Effect.runPromiseExit(
      Journal.decodePending(CounterMachine, dupJson, { maxBytes: 65_536, maxDepth: 32 }),
    )
    expect(Exit.isFailure(dupExit)).toBe(true)
  })

  it('extracts recursive structural routes across Machine.each', () => {
    const ItemSchema = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const ItemMachine = Machine.make({
      state: ItemSchema,
      transitions: {
        Bump: Transition.make({
          state: ItemSchema,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.qty, Num.add(state.qty, input.by))],
        }),
      },
    })
    const CartState = Schema.Struct({
      items: Arr.keyed(ItemSchema, r => r.id),
      open: Schema.Boolean,
    })
    const eachItems = Machine.each(Path.from(CartState).items, ItemMachine)
    const CartMachine = Machine.make({
      state: CartState,
      start: { items: keyed([{ id: 'a', qty: 1 }]), open: true },
      transitions: {
        ...eachItems.transitions,
        Close: Transition.make({
          state: CartState,
          input: Schema.Struct({}),
          when: ({ state }) => state.open,
          apply: ({ state }) => [Transition.set(state.open, false)],
        }),
      },
    })

    const route = Journal.routeOf(CartMachine, {
      _tag: 'Sent',
      arm: 'Bump',
      input: { id: 'a', by: 2 },
      supplied: {},
    })
    expect(route.arm).toBe('Bump')
    expect(route.placementPath).toEqual(['items'])
    expect(Option.getOrUndefined(route.childTag)).toBe('Bump')
    expect(route.eachKeys).toEqual([{ field: 'id', value: 'a' }])

    const rootRoute = Journal.routeOf(CartMachine, {
      _tag: 'Sent',
      arm: 'Close',
      input: {},
      supplied: {},
    })
    expect(rootRoute.placementPath).toEqual([])
    expect(Option.isNone(rootRoute.childTag)).toBe(true)
    expect(rootRoute.eachKeys).toEqual([])
  })
})
