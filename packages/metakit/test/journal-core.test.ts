import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { Effect, Exit, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { keyedFromRows } from '../src/keyedList.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as History from '../src/history.js'
import { brandHistory, FORMAT, ReplayError, type Recorded } from '../src/historyTypes.js'
import {
  normalizeRedactedByPlan,
  normalizeRedactedMarkers,
  redactedPlanOf,
  WIRE_REDACTED_ID,
} from '../src/journalRedactNormalize.js'
import { replay } from '../src/journalReplay.js'
import * as Retention from '../src/journalRetention.js'
import { JournalStore, memoryStore } from '../src/journalStore.js'
import {
  authority,
  JournalConflictError,
  JournalInstallError,
  JournalInvalidStartError,
  JournalNotFoundError,
  JournalStoreError,
  RevisionCompactedError,
  RevisionOutOfRangeError,
  stream,
  type JournalSegment,
} from '../src/journalTypes.js'
import { observedPlanOf } from '../src/transitionObservePlan.js'

const MARKER = Object.freeze({ _id: WIRE_REDACTED_ID })

const runWithStore = <A, E>(eff: Effect.Effect<A, E, JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(memoryStore)))

const runExitWithStore = <A, E>(eff: Effect.Effect<A, E, JournalStore>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(memoryStore)))

describe('journalTypes: StreamId, AuthorityId & errors', () => {
  it('accepts valid stream and authority identifiers and freezes handles', () => {
    const s = stream('cart-1_v2.main')
    const a = authority('billing-sync')
    expect(s.name).toBe('cart-1_v2.main')
    expect(a.name).toBe('billing-sync')
    expect(Object.isFrozen(s)).toBe(true)
    expect(Object.isFrozen(a)).toBe(true)
    expect(stream('a'.repeat(128)).name.length).toBe(128)
  })

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(129)],
    ['leading space', ' cart'],
    ['trailing space', 'cart '],
    ['forward slash', 'a/b'],
    ['backslash', 'a\\b'],
    ['parent traversal', '..'],
    ['embedded traversal', 'a..b'],
    ['NUL control char', 'a\x00b'],
    ['newline control char', 'a\nb'],
    ['DEL control char', 'a\x7fb'],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['prototype', 'prototype'],
  ])('rejects invalid identifier (%s)', (_label, bad) => {
    expect(() => stream(bad)).toThrow(/\[metakit\/journal\] stream name/)
    expect(() => authority(bad)).toThrow(/\[metakit\/journal\] authority name/)
  })

  it('formats concise error messages on all Journal*Error classes', () => {
    expect(new JournalNotFoundError({ stream: 's1' }).message).toContain('s1')
    expect(
      new JournalConflictError({ stream: 's1', expectedRevision: 2, actualRevision: 3 }).message,
    ).toContain('expected revision 2, actual 3')
    expect(new RevisionCompactedError({ stream: 's1', requested: 1, floor: 5 }).message).toContain(
      'below retention floor 5',
    )
    expect(
      new RevisionOutOfRangeError({ stream: 's1', requested: 9, headRevision: 4 }).message,
    ).toContain('outside [0, 4]')
    expect(new JournalInvalidStartError({ stream: 's1', at: [] }).message).toContain(
      'invalid start state',
    )
    expect(
      new JournalInstallError({ stream: 's1', reason: 'invalid-write-place', at: ['a', 'b'] })
        .message,
    ).toContain('a.b')
    expect(
      new JournalInstallError({ stream: 's1', reason: 'invalid-state', at: [] }).message,
    ).toContain('at root')
    expect(
      new JournalStoreError({ operation: 'commit', stream: 's1', detail: 'io' }).message,
    ).toContain('store commit failed')
  })
})

describe('journalRetention: policy & floor calculation', () => {
  it('constructs frozen validated policies and round-trips through RetentionPolicySchema', () => {
    expect(Object.isFrozen(Retention.keepAll)).toBe(true)
    const policy = Retention.make({
      maxEntries: Option.some(100),
      checkpointEvery: Option.some(50),
      compactEvery: Option.some(50),
      keepRefused: false,
      collapseStreamsOnExit: true,
    })
    expect(Object.isFrozen(policy)).toBe(true)
    const encoded = Schema.encodeSync(Retention.RetentionPolicySchema)(policy)
    const decoded = Schema.decodeUnknownSync(Retention.RetentionPolicySchema)(encoded)
    expect(decoded).toEqual(policy)
  })

  it('throws synchronously on invalid retention bounds', () => {
    expect(() => Retention.make({ maxEntries: Option.some(-1) })).toThrow(/maxEntries/)
    expect(() => Retention.make({ maxEntries: Option.some(1.5) })).toThrow(/maxEntries/)
    expect(() => Retention.make({ checkpointEvery: Option.some(0) })).toThrow(/checkpointEvery/)
    expect(() => Retention.make({ compactEvery: Option.some(0) })).toThrow(/compactEvery/)
  })

  it('evaluates checkpointEvery and typed collapseOnExit predicate', () => {
    const p1 = Retention.make({ checkpointEvery: Option.some(3) })
    expect(Retention.shouldCheckpointOnAppend(p1, 2, { phase: 'a' }, { phase: 'b' })).toBe(false)
    expect(Retention.shouldCheckpointOnAppend(p1, 3, { phase: 'a' }, { phase: 'b' })).toBe(true)

    const exited = (before: { readonly active: boolean }, after: { readonly active: boolean }) =>
      before.active && !after.active
    const pOff = Retention.make({ collapseStreamsOnExit: false })
    const pOn = Retention.make({ collapseStreamsOnExit: true })
    expect(
      Retention.shouldCheckpointOnAppend(pOff, 1, { active: true }, { active: false }, exited),
    ).toBe(false)
    expect(
      Retention.shouldCheckpointOnAppend(pOn, 1, { active: true }, { active: false }, exited),
    ).toBe(true)
    expect(
      Retention.shouldCheckpointOnAppend(pOn, 1, { active: true }, { active: true }, exited),
    ).toBe(false)
  })

  it('computes retention floor and keeps unbounded streaming feeds bounded', () => {
    const policy = Retention.make({
      maxEntries: Option.some(100),
      checkpointEvery: Option.some(50),
      compactEvery: Option.some(50),
    })
    expect(Retention.computeRetentionFloor([{ index: 0, baseRevision: 0 }], 50, policy)).toEqual(
      Option.none(),
    )
    expect(
      Retention.computeRetentionFloor(
        [
          { index: 0, baseRevision: 0 },
          { index: 1, baseRevision: 50 },
        ],
        90,
        policy,
      ),
    ).toEqual(Option.none())

    // Simulate 500 ticks cutting a checkpoint every 50 entries and compacting every 50 entries
    let segments: Array<{ readonly index: number; readonly baseRevision: number }> = [
      { index: 0, baseRevision: 0 },
    ]
    let nextIndex = 1
    for (let rev = 1; rev <= 500; rev++) {
      if (rev % 50 === 0) {
        segments.push({ index: nextIndex++, baseRevision: rev })
        const floor = Retention.computeRetentionFloor(segments, rev, policy)
        if (Option.isSome(floor)) {
          segments = segments.filter(s => s.index >= floor.value.floorSegmentIndex)
        }
      }
    }
    expect(segments.length).toBeLessThanOrEqual(3)
    expect(segments[0]!.baseRevision).toBe(400)
  })
})

describe('journalRedactNormalize: RedactedPlan across all containers', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    secret: Schema.Option(Schema.Redacted(Schema.String)),
  })

  const ComplexState = Schema.Struct({
    optSecret: Schema.Option(Schema.Redacted(Schema.String)),
    nullSecret: Schema.NullOr(Schema.Redacted(Schema.String)),
    omitSecret: Schema.optionalKey(Schema.Redacted(Schema.String)),
    nestedOpt: Schema.Option(
      Schema.Struct({
        pin: Schema.NullOr(Schema.Redacted(Schema.String)),
      }),
    ),
    arr: Schema.Array(Schema.Struct({ token: Schema.Option(Schema.Redacted(Schema.String)) })),
    tup: Schema.Tuple([
      Schema.String,
      Schema.Struct({ code: Schema.NullOr(Schema.Redacted(Schema.String)) }),
    ]),
    variant: Schema.Union([
      Schema.TaggedStruct('Locked', { key: Schema.Option(Schema.Redacted(Schema.String)) }),
      Schema.TaggedStruct('Open', { label: Schema.String }),
    ]),
    rows: Arr.keyed(Row, r => r.id),
  })

  it('normalizes Option, NullOr, optionalKey, nested Option, Array, Tuple, Union, and Keyed', () => {
    const plan = redactedPlanOf(ComplexState)
    expect(Option.isSome(plan)).toBe(true)

    const initialRows = keyedFromRows('id', [
      { id: 'r1', secret: Option.some(MARKER) },
      { id: 'r2', secret: Option.none() },
    ])

    const dirty = {
      optSecret: Option.some(MARKER),
      nullSecret: MARKER,
      omitSecret: MARKER,
      nestedOpt: Option.some({ pin: MARKER }),
      arr: [{ token: { _tag: 'Some', value: MARKER } }, { token: Option.none() }],
      tup: ['ok', { code: MARKER }],
      variant: { _tag: 'Locked', key: MARKER },
      rows: initialRows,
    }

    const byPlan = normalizeRedactedByPlan(dirty, plan) as Record<string, unknown>
    const byAst = normalizeRedactedMarkers(dirty, ComplexState.ast) as Record<string, unknown>

    for (const normalized of [byPlan, byAst]) {
      expect(normalized.optSecret).toEqual(Option.none())
      expect(normalized.nullSecret).toBeNull()
      expect(Object.hasOwn(normalized, 'omitSecret')).toBe(false)
      expect(normalized.nestedOpt).toEqual(Option.some({ pin: null }))
      expect(normalized.arr).toEqual([{ token: Option.none() }, { token: Option.none() }])
      expect(normalized.tup).toEqual(['ok', { code: null }])
      expect(normalized.variant).toEqual({ _tag: 'Locked', key: Option.none() })
      const normRows = normalized.rows as {
        toArray: () => ReadonlyArray<{ id: string; secret: unknown }>
      }
      expect(normRows.toArray()).toEqual([
        { id: 'r1', secret: Option.none() },
        { id: 'r2', secret: Option.none() },
      ])
      expect(Schema.is(ComplexState)(normalized)).toBe(true)
    }
  })

  it('returns None for schemas without redacted fields and preserves reference identity', () => {
    const Plain = Schema.Struct({ count: Schema.Number, label: Schema.String })
    expect(redactedPlanOf(Plain)).toEqual(Option.none())
    const val = { count: 1, label: 'ok' }
    expect(normalizeRedactedMarkers(val, Plain.ast)).toBe(val)
  })

  it('leaves non-matching union variants untouched', () => {
    const U = Schema.Union([
      Schema.TaggedStruct('Secret', { v: Schema.NullOr(Schema.Redacted(Schema.String)) }),
      Schema.TaggedStruct('Plain', { v: Schema.String }),
    ])
    const plan = redactedPlanOf(U)
    expect(Option.isSome(plan)).toBe(true)
    const open = { _tag: 'Plain', v: 'hello' }
    expect(normalizeRedactedByPlan(open, plan)).toBe(open)
    const secret = { _tag: 'Secret', v: MARKER }
    expect(normalizeRedactedByPlan(secret, plan)).toEqual({ _tag: 'Secret', v: null })
  })

  // #903: a plain Some is the one form `plainOption` knows (own keys `_tag` and `value`, no more).
  it('reads a plain Some as plainOption does, at a redacted Option and an Option of a record', () => {
    const S = Schema.Struct({
      token: Schema.Option(Schema.Redacted(Schema.String)),
      box: Schema.Option(Schema.Struct({ pin: Schema.NullOr(Schema.Redacted(Schema.String)) })),
    })
    const plan = redactedPlanOf(S)
    const plain = {
      token: { _tag: 'Some', value: MARKER },
      box: { _tag: 'Some', value: { pin: MARKER } },
    }
    const extra = {
      token: { _tag: 'Some', value: MARKER, x: 2 },
      box: { _tag: 'Some', value: { pin: MARKER }, x: 2 },
    }
    expect(normalizeRedactedByPlan(plain, plan)).toEqual({
      token: Option.none(),
      box: { _tag: 'Some', value: { pin: null } },
    })
    expect(normalizeRedactedByPlan(extra, plan)).toBe(extra)
  })
})

const CounterState = Schema.Struct({
  count: Schema.Int,
  note: Schema.Option(Schema.Redacted(Schema.String)),
})

const Inc = Transition.make({
  state: CounterState,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})

const SetNote = Transition.make({
  state: CounterState,
  input: Schema.Struct({ secret: Schema.Redacted(Schema.String) }),
  apply: ({ state, input }) => [Transition.set(state.note, input.secret)],
})

const CounterMachine = Machine.make({
  state: CounterState,
  transitions: {
    inc: Inc,
    setNote: SetNote,
  },
})

const makeRecordedSegment = (
  start: typeof CounterState.Type,
  msgs: ReadonlyArray<
    | { readonly _tag: 'inc'; readonly input: { readonly by: number } }
    | { readonly _tag: 'setNote'; readonly input: { readonly secret: Redacted.Redacted<string> } }
  >,
): Recorded<typeof CounterMachine> => {
  let rec = Result.getOrThrow(History.recording(CounterMachine, start))
  for (const m of msgs) {
    rec = Result.getOrThrow(History.record(rec, m)).recording
  }
  return Effect.runSync(History.finish(rec))
}

describe('journalStore & journalReplay', () => {
  it('enforces expectedRevision, atomic ExtendAndCheckpoint, entriesSinceCompact, and truncateBefore', async () => {
    const sid = stream('counter-store')
    const start = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    const seg0Rec = makeRecordedSegment(start, [{ _tag: 'inc', input: { by: 1 } }])
    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 1,
      boundary: { _tag: 'Initial' },
      recorded: seg0Rec,
    }

    const result = await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        const created = yield* store.create(
          sid,
          seg0,
          { count: 1, note: Option.none() },
          Retention.keepAll,
        )
        expect(created.headRevision).toBe(1)
        expect(created.floorRevision).toBe(0)
        expect(created.entriesSinceCompact).toBe(0)
        expect(created.headState).toEqual(Option.some({ count: 1, note: Option.none() }))

        // Duplicate create fails with JournalConflictError
        const dupExit = yield* Effect.exit(store.create(sid, seg0, start, Retention.keepAll))
        expect(Exit.isFailure(dupExit)).toBe(true)

        // Wrong expectedRevision fails with JournalConflictError
        const conflictExit = yield* Effect.exit(
          store.commit(sid, 99, {
            _tag: 'ExtendHead',
            segment: seg0,
            headState: start,
            appendedEntries: 1,
          }),
        )
        expect(Exit.isFailure(conflictExit)).toBe(true)

        // Atomic ExtendAndCheckpoint
        const seg0ExtRec = makeRecordedSegment(start, [
          { _tag: 'inc', input: { by: 1 } },
          { _tag: 'inc', input: { by: 2 } },
        ])
        const headSeg: JournalSegment = {
          index: 0,
          baseRevision: 0,
          endRevision: 2,
          boundary: { _tag: 'Initial' },
          recorded: seg0ExtRec,
        }
        const cpRec = makeRecordedSegment({ count: 3, note: Option.none() }, [])
        const cpSeg: JournalSegment = {
          index: 1,
          baseRevision: 2,
          endRevision: 2,
          boundary: { _tag: 'Checkpoint' },
          recorded: cpRec,
        }
        const afterCp = yield* store.commit(sid, 1, {
          _tag: 'ExtendAndCheckpoint',
          headSegment: headSeg,
          checkpointSegment: cpSeg,
          headState: { count: 3, note: Option.none() },
          appendedEntries: 1,
        })
        expect(afterCp.segments.length).toBe(2)
        expect(afterCp.headRevision).toBe(2)
        expect(afterCp.entriesSinceCompact).toBe(1)

        // Truncate before segment 1
        const truncated = yield* store.truncateBefore(sid, 1)
        expect(truncated.segments.length).toBe(1)
        expect(truncated.floorRevision).toBe(2)
        expect(truncated.entriesSinceCompact).toBe(0)

        // Idempotent truncateBefore
        const truncatedAgain = yield* store.truncateBefore(sid, 1)
        expect(truncatedAgain).toBe(truncated)

        return truncated
      }),
    )
    expect(result.floorRevision).toBe(2)
  })

  it('replays prefixes via { schema } and cold-page { plan, redactedPlan } with redacted normalization', async () => {
    const sid = stream('counter-replay')
    const start = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    const recorded = makeRecordedSegment(start, [
      { _tag: 'inc', input: { by: 2 } },
      { _tag: 'setNote', input: { secret: Redacted.make('TOP_SECRET') } },
      { _tag: 'inc', input: { by: 5 } },
    ])
    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 3,
      boundary: { _tag: 'Initial' },
      recorded,
    }

    const plan = observedPlanOf(CounterState)
    const rPlan = redactedPlanOf(CounterState)

    await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, { count: 7, note: Option.none() }, Retention.keepAll)

        const expectedCounts = [0, 2, 2, 7]
        for (let rev = 0; rev <= 3; rev++) {
          const viaSchema = yield* replay(sid, { upTo: rev, schema: CounterState })
          const viaPlan = yield* replay<typeof CounterState.Type>(sid, {
            upTo: rev,
            plan,
            redactedPlan: rPlan,
          })
          expect(viaSchema.revision).toBe(rev)
          expect(viaSchema.state).toEqual({ count: expectedCounts[rev], note: Option.none() })
          expect(viaPlan).toEqual(viaSchema)
          expect(Schema.is(CounterState)(viaSchema.state)).toBe(true)
          expect(Schema.is(CounterState)(viaPlan.state)).toBe(true)
        }
      }),
    )
  })

  it('handles exact revision boundaries (Initial, Checkpoint, Installed, Migration) and compacted/range errors', async () => {
    const sid = stream('boundaries')
    const start0 = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    const rec0 = makeRecordedSegment(start0, [
      { _tag: 'inc', input: { by: 1 } },
      { _tag: 'inc', input: { by: 1 } },
    ])
    // Checkpoint at revision 2 (note: state is { count: 2 }, plus 1 more entry -> rev 3, count 5)
    const cpStart = { count: 2, note: Option.none<Redacted.Redacted<string>>() }
    const rec1 = makeRecordedSegment(cpStart, [{ _tag: 'inc', input: { by: 3 } }])
    // Installed at revision 4 (prev.endRevision + 1 = 4)
    const instStart = { count: 100, note: Option.none<Redacted.Redacted<string>>() }
    const rec2 = makeRecordedSegment(instStart, [])
    // Migration at revision 5 (prev.endRevision + 1 = 5), with 1 entry -> rev 6
    const migStart = { count: 200, note: Option.none<Redacted.Redacted<string>>() }
    const rec3 = makeRecordedSegment(migStart, [{ _tag: 'inc', input: { by: 7 } }])

    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 2,
      boundary: { _tag: 'Initial' },
      recorded: rec0,
    }
    const seg1: JournalSegment = {
      index: 1,
      baseRevision: 2,
      endRevision: 3,
      boundary: { _tag: 'Checkpoint' },
      recorded: rec1,
    }
    const seg2: JournalSegment = {
      index: 2,
      baseRevision: 4,
      endRevision: 4,
      boundary: { _tag: 'Installed', authority: authority('ops'), writes: [] },
      recorded: rec2,
    }
    const seg3: JournalSegment = {
      index: 3,
      baseRevision: 5,
      endRevision: 6,
      boundary: {
        _tag: 'Migration',
        migration: Option.none(),
        fromStateSchema: rec2.pins.stateSchema,
        toStateSchema: rec3.pins.stateSchema,
      },
      recorded: rec3,
    }

    await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, { count: 2, note: Option.none() }, Retention.keepAll)
        yield* store.commit(sid, 2, {
          _tag: 'PushSegment',
          segment: seg1,
          headState: { count: 5, note: Option.none() },
          appendedEntries: 1,
        })
        yield* store.commit(sid, 3, {
          _tag: 'PushSegment',
          segment: seg2,
          headState: instStart,
          appendedEntries: 1,
        })
        yield* store.commit(sid, 4, {
          _tag: 'PushSegment',
          segment: seg3,
          headState: { count: 207, note: Option.none() },
          appendedEntries: 2,
        })

        expect((yield* replay(sid, { upTo: 0, schema: CounterState })).state.count).toBe(0)
        expect((yield* replay(sid, { upTo: 2, schema: CounterState })).state.count).toBe(2)
        expect((yield* replay(sid, { upTo: 3, schema: CounterState })).state.count).toBe(5)
        expect((yield* replay(sid, { upTo: 4, schema: CounterState })).state.count).toBe(100)
        expect((yield* replay(sid, { upTo: 5, schema: CounterState })).state.count).toBe(200)
        expect((yield* replay(sid, { schema: CounterState })).state.count).toBe(207)

        // Out-of-range checks
        const negErr = yield* Effect.flip(replay(sid, { upTo: -1, schema: CounterState }))
        expect(negErr._tag).toBe('RevisionOutOfRangeError')
        const highErr = yield* Effect.flip(replay(sid, { upTo: 7, schema: CounterState }))
        expect(highErr._tag).toBe('RevisionOutOfRangeError')
        const floatErr = yield* Effect.flip(replay(sid, { upTo: 1.5, schema: CounterState }))
        expect(floatErr._tag).toBe('RevisionOutOfRangeError')

        // Truncate before segment 1 -> floorRevision becomes 2 -> upTo: 1 fails with RevisionCompactedError
        yield* store.truncateBefore(sid, 1)
        const compErr = yield* Effect.flip(replay(sid, { upTo: 1, schema: CounterState }))
        expect(compErr._tag).toBe('RevisionCompactedError')
        if (compErr._tag === 'RevisionCompactedError') {
          expect(compErr.stream).toBe('boundaries')
          expect(compErr.requested).toBe(1)
          expect(compErr.floor).toBe(2)
        }
      }),
    )
  })

  it('prefers the latest Checkpoint segment over the prior segment at the shared revision', async () => {
    const sid = stream('cp-preference')
    const start0 = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    // Construct seg0 with a bogus write that would throw if replayed, and seg1 as Checkpoint at rev 1
    const badEntry = {
      command: { _tag: 'Sent' as const, arm: 'inc' as const, input: { by: 1 }, supplied: {} },
      outcome: {
        _tag: 'Admitted' as const,
        writes: [{ kind: 'delete' as const, path: [] }],
        emitted: [],
      },
    }
    const baseRec = makeRecordedSegment(start0, [])
    const seg0Rec = brandHistory({
      ...baseRec,
      entries: [badEntry],
    }) as unknown as Recorded<typeof CounterMachine>
    const cpRec = makeRecordedSegment({ count: 42, note: Option.none() }, [])

    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 1,
      boundary: { _tag: 'Initial' },
      recorded: seg0Rec,
    }
    const seg1: JournalSegment = {
      index: 1,
      baseRevision: 1,
      endRevision: 1,
      boundary: { _tag: 'Checkpoint' },
      recorded: cpRec,
    }

    await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, start0, Retention.keepAll)
        yield* store.commit(sid, 1, {
          _tag: 'PushSegment',
          segment: seg1,
          headState: { count: 42, note: Option.none() },
          appendedEntries: 0,
        })
        // At upTo: 1, replay must pick seg1 (Checkpoint) instead of replaying seg0's throwing write
        const res = yield* replay(sid, { upTo: 1, schema: CounterState })
        expect(res.state.count).toBe(42)
      }),
    )
  })

  it('rejects unbranded segments with ReplayError(unbranded)', async () => {
    const sid = stream('unbranded-stream')
    const start = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    const real = makeRecordedSegment(start, [{ _tag: 'inc', input: { by: 1 } }])
    // Shallow clone strips the WeakSet brand
    const unbranded = { ...real } as Recorded<typeof CounterMachine>
    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 1,
      boundary: { _tag: 'Initial' },
      recorded: unbranded,
    }

    const exit = await runExitWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, start, Retention.keepAll)
        return yield* replay(sid, { schema: CounterState })
      }),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    const err = await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, start, Retention.keepAll)
        return yield* Effect.flip(replay(sid, { schema: CounterState }))
      }),
    )
    expect(err).toBeInstanceOf(ReplayError)
    if (err instanceof ReplayError) {
      expect(err.reason).toBe('unbranded')
    }
  })

  it('fails with ReplayError(write-failed) if an observed write throws', async () => {
    const sid = stream('bad-write')
    const start = { count: 0, note: Option.none<Redacted.Redacted<string>>() }
    const base = makeRecordedSegment(start, [])
    const badRec = brandHistory({
      _tag: 'Recorded' as const,
      format: FORMAT,
      mode: base.mode,
      pins: base.pins,
      previous: Option.none(),
      start,
      entries: [
        {
          command: { _tag: 'Sent' as const, arm: 'inc' as const, input: { by: 1 }, supplied: {} },
          outcome: {
            _tag: 'Admitted' as const,
            writes: [{ kind: 'delete' as const, path: [] }],
            emitted: [],
          },
        },
      ],
    }) as unknown as Recorded<typeof CounterMachine>
    const seg0: JournalSegment = {
      index: 0,
      baseRevision: 0,
      endRevision: 1,
      boundary: { _tag: 'Initial' },
      recorded: badRec,
    }

    const err = await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        yield* store.create(sid, seg0, start, Retention.keepAll)
        return yield* Effect.flip(replay(sid, { schema: CounterState }))
      }),
    )
    expect(err).toBeInstanceOf(ReplayError)
    if (err instanceof ReplayError) {
      expect(err.reason).toBe('write-failed')
      expect(err.entry).toBe(0)
    }
  })
})

describe('architecture: zero-evaluator import closure & value-side purity', () => {
  const srcDir = new URL('../src/', import.meta.url)

  const localValueImports = (relFile: string): ReadonlyArray<string> => {
    const text = readFileSync(new URL(relFile, srcDir), 'utf8')
    const out: Array<string> = []
    const re = /^import\s+(?!type\s)(?:[^'"\n]*|\{[^}]*\})\s+from\s+['"](\.[^'"]+)['"]/gm
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      out.push(posix.normalize(posix.join(posix.dirname(relFile), m[1]!.replace(/\.js$/, '.ts'))))
    }
    return out
  }

  const closureOf = (entry: string): ReadonlySet<string> => {
    const seen = new Set<string>()
    const stack = [entry]
    while (stack.length > 0) {
      const cur = stack.pop()!
      if (seen.has(cur)) continue
      seen.add(cur)
      for (const dep of localValueImports(cur)) {
        if (!seen.has(dep)) stack.push(dep)
      }
    }
    return seen
  }

  it('journalTypes.ts and journalRetention.ts have zero runtime imports from reader modules', () => {
    expect(localValueImports('journalTypes.ts')).toEqual([])
    expect(localValueImports('journalRetention.ts')).toEqual([])
  })

  it('journalReplay.ts and journalRedactNormalize.ts reach zero evaluator or transition-step modules', () => {
    const forbidden = [
      'ops/eval.ts',
      'build.ts',
      'transitionStep.ts',
      'transitionMake.ts',
      'transitionRun.ts',
      'transitionObserve.ts',
      'historyRecord.ts',
      'historyVerify.ts',
      'historyMigrate.ts',
      'historyCodec.ts',
      'historyEncode.ts',
    ]
    const replayClosure = closureOf('journalReplay.ts')
    const redactClosure = closureOf('journalRedactNormalize.ts')
    for (const bad of forbidden) {
      expect(replayClosure.has(bad), `journalReplay.ts must not reach ${bad}`).toBe(false)
      expect(redactClosure.has(bad), `journalRedactNormalize.ts must not reach ${bad}`).toBe(false)
    }
  })
})
