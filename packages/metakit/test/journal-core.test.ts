import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { Effect, Option, Redacted, Result, Schema, type SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { keyedFromRows } from '../src/keyedList.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import { append, install, open } from '../src/journalOps.js'
import { withoutSecrets } from '../src/journalRedactNormalize.js'
import { replay } from '../src/journalReplay.js'
import { begin, extend, headRevision } from '../src/journalSegment.js'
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
} from '../src/journalTypes.js'

const SECRET = Redacted.make('SENTINEL')

const scrubbed = <S>(value: S, ast: SchemaAST.AST): S =>
  Result.getOrThrow(withoutSecrets(value, ast))

const runWithStore = <A, E>(eff: Effect.Effect<A, E, JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(memoryStore)))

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
      new JournalConflictError({
        stream: 's1',
        condition: { _tag: 'Revision', expected: 2, actual: 3 },
      }).message,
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

describe('withoutSecrets: a secret’s place gets its absent form in every container', () => {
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
    const initialRows = keyedFromRows({ keyField: 'id', whole: true }, [
      { id: 'r1', secret: Option.some(SECRET) },
      { id: 'r2', secret: Option.none() },
    ])

    const dirty = {
      optSecret: Option.some(SECRET),
      nullSecret: SECRET,
      omitSecret: SECRET,
      nestedOpt: Option.some({ pin: SECRET }),
      arr: [{ token: Option.some(SECRET) }, { token: Option.none() }],
      tup: ['ok', { code: SECRET }],
      variant: { _tag: 'Locked', key: Option.some(SECRET) },
      rows: initialRows,
    }

    const normalized: Record<string, unknown> = scrubbed<Record<string, unknown>>(
      dirty,
      ComplexState.ast,
    )
    {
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

  it('gives back the value it was given where the Schema holds no secret', () => {
    const Plain = Schema.Struct({ count: Schema.Number, label: Schema.String })
    const val = { count: 1, label: 'ok' }
    expect(scrubbed(val, Plain.ast)).toBe(val)
  })

  it('leaves non-matching union variants untouched', () => {
    const U = Schema.Union([
      Schema.TaggedStruct('Secret', { v: Schema.NullOr(Schema.Redacted(Schema.String)) }),
      Schema.TaggedStruct('Plain', { v: Schema.String }),
    ])
    const open = { _tag: 'Plain', v: 'hello' }
    expect(scrubbed<unknown>(open, U.ast)).toBe(open)
    const secret = { _tag: 'Secret', v: SECRET }
    expect(scrubbed<unknown>(secret, U.ast)).toEqual({ _tag: 'Secret', v: null })
  })

  it('refuses a union two of whose members take the value and leave it otherwise', () => {
    const U = Schema.Union([
      Schema.Struct({ v: Schema.NullOr(Schema.Redacted(Schema.String)) }),
      Schema.Struct({ v: Schema.Unknown }),
    ])
    expect(Result.isFailure(withoutSecrets({ v: SECRET }, U.ast))).toBe(true)
    expect(scrubbed({ v: null }, U.ast)).toEqual({ v: null })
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
  input: Schema.Struct({ secret: Schema.Option(Schema.Redacted(Schema.String)) }),
  apply: ({ state, input }) => [Transition.set(state.note, input.secret)],
})

const CounterMachine = Machine.make({
  state: CounterState,
  transitions: {
    inc: Inc,
    setNote: SetNote,
  },
})

const none = { _tag: 'None' } as const
const pins = { stateSchema: 'schema', arms: {}, foreign: {} }
const start = { count: 0, note: Option.none<Redacted.Redacted<string>>() }

describe('journalStore & journalReplay', () => {
  it('applies a commit whole against the version it was made for, or not at all', async () => {
    const sid = stream('counter-store')
    const first = Result.getOrThrow(begin({ mode: 'host', pins, start: { count: 0 } }))
    const entry = {
      command: { _tag: 'Rejected', arm: none },
      outcome: { _tag: 'Refused', why: { _tag: 'UnknownMessage' } },
    } as const
    const longer = Result.getOrThrow(extend(first, entry, pins))
    await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        const log = {
          stream: sid,
          policy: Retention.keepAll,
          segments: [first],
          entriesSinceCompact: 0,
        }
        const created = yield* store.create(log)
        expect(headRevision(created)).toBe(0)
        expect(yield* Effect.flip(store.create(log))).toMatchObject({
          condition: { _tag: 'Exists' },
        })

        const change = {
          extended: Option.some(longer),
          opened: [],
          dropBefore: Option.none(),
          entriesSinceCompact: 1,
        }
        const extended = yield* store.commit(sid, created.version, change)
        expect(headRevision(extended)).toBe(1)
        expect(extended.version).not.toBe(created.version)
        const stale = yield* Effect.flip(store.commit(sid, created.version, change))
        expect(stale).toMatchObject({ condition: { _tag: 'Version' } })
        expect(yield* store.read(sid)).toBe(extended)
        const missing = yield* Effect.flip(store.read(stream('nobody')))
        expect(missing).toBeInstanceOf(JournalNotFoundError)
      }),
    )
  })

  it('gives the state at each revision, from the last segment that had begun, and refuses the rest', async () => {
    const sid = stream('boundaries')
    await runWithStore(
      Effect.gen(function* () {
        yield* open(sid, CounterMachine, start)
        yield* append(sid, CounterMachine, { _tag: 'inc', input: { by: 2 } })
        yield* append(sid, CounterMachine, {
          _tag: 'setNote',
          input: { secret: Option.some(SECRET) },
        })
        yield* install(sid, CounterMachine, authority('ops'), [
          { kind: 'path', path: ['count'], value: 100 },
        ])
        yield* append(sid, CounterMachine, { _tag: 'inc', input: { by: 5 } })
        for (const [upTo, count] of [0, 2, 2, 100, 105].entries()) {
          const at = yield* replay(sid, { upTo, schema: CounterState })
          expect(at).toEqual({ revision: upTo, state: { count, note: Option.none() } })
          expect(Schema.is(CounterState)(at.state)).toBe(true)
        }
        for (const upTo of [-1, 5, 1.5, Number.NaN]) {
          const refused = yield* Effect.flip(replay(sid, { upTo, schema: CounterState }))
          expect(refused._tag).toBe('RevisionOutOfRangeError')
        }

        const store = yield* JournalStore
        const log = yield* store.read(sid)
        yield* store.commit(sid, log.version, {
          extended: Option.none(),
          opened: [],
          dropBefore: Option.some(1),
          entriesSinceCompact: 0,
        })
        const gone = yield* Effect.flip(replay(sid, { upTo: 1, schema: CounterState }))
        expect(gone).toMatchObject({
          _tag: 'RevisionCompactedError',
          stream: 'boundaries',
          requested: 1,
          floor: 3,
        })
      }),
    )
  })

  it('names the entry whose writes give no state', async () => {
    const sid = stream('bad-write')
    await runWithStore(
      Effect.gen(function* () {
        const store = yield* JournalStore
        const bad = (write: { readonly kind: string; readonly path: ReadonlyArray<string> }) =>
          Result.flatMap(begin({ mode: 'host', pins, start: { count: 0, note: none } }), segment =>
            extend(
              segment,
              {
                command: { _tag: 'Sent', arm: 'inc', input: { by: 1 }, supplied: {} },
                outcome: { _tag: 'Admitted', writes: [{ ...write }], emitted: [] },
              },
              { ...pins, arms: { inc: none } },
            ),
          )
        const segment = Result.getOrThrow(bad({ kind: 'delete', path: ['nowhere'] }))
        yield* store.create({
          stream: sid,
          policy: Retention.keepAll,
          segments: [segment],
          entriesSinceCompact: 1,
        })
        expect(yield* Effect.flip(replay(sid, { schema: CounterState }))).toMatchObject({
          _tag: 'JournalFoldError',
          segmentIndex: 0,
          entry: Option.some(0),
          reason: 'invalid-write',
        })
      }),
    )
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

  it('journalTypes.ts imports no module at run time, and journalRetention.ts reaches only what tells an Effect Option', () => {
    expect(localValueImports('journalTypes.ts')).toEqual([])
    expect([...closureOf('journalRetention.ts')].sort()).toEqual([
      'effectValue.ts',
      'journalRetention.ts',
      'platform.ts',
    ])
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
