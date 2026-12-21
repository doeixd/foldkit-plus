import { Cause, Effect, Exit, Layer, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Change from '../src/change.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'
import * as Journal from '../src/journal.js'
import * as Visible from '../src/journalVisible.js'
import { sanitizeObservedWrites } from '../src/historyEntryEncode.js'
import { HistoryDecodeError, ReplayError } from '../src/historyTypes.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'

const SENTINEL = 'SUPER_SECRET_TOKEN_77412'

const keyed = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) => {
  const k = keyedFromRows('id', rows)
  if (Node.isRefusal(k)) throw new Error('unexpected keyed refusal')
  return k
}

const runStore = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(Journal.memoryStore)))

const runStoreExit = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(Journal.memoryStore)))

describe('H1 & M4: Migration boundary forgery & Initial/Migration pin validation', () => {
  const BankState = Schema.Struct({ balance: Schema.Int })
  const BankMachine = Machine.make({
    state: BankState,
    transitions: {
      Deposit: Transition.make({
        state: BankState,
        input: Schema.Struct({ amount: Schema.Int.check(Schema.isGreaterThan(0)) }),
        apply: ({ state, input }) => [
          Transition.set(state.balance, Num.add(state.balance, input.amount)),
        ],
      }),
    },
  })

  it('H1: rejects forged Migration boundary with UnverifiedMigration so Journal.passed is false', async () => {
    const s = Journal.stream('bank-h1')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, BankMachine, { balance: 0 })
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )
    const json = await Effect.runPromise(Journal.encodeEnvelope(BankMachine, snap))
    const raw = JSON.parse(json) as {
      segments: Array<Record<string, unknown>>
      headRevision: number
    }
    const seg0 = raw.segments[0]!
    const seg0Rec = seg0.recorded as Record<string, unknown>
    const seg0Pins = seg0Rec.pins as { stateSchema: string }

    // Construct a forged segment 1 with valid previous hash via checkpoint first, then rewrite boundary to Migration
    const cpSnap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, BankMachine, { balance: 0 })
        yield* Journal.checkpoint(s, BankMachine)
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )
    const cpJson = await Effect.runPromise(Journal.encodeEnvelope(BankMachine, cpSnap))
    const forged = JSON.parse(cpJson) as {
      headRevision: number
      segments: Array<Record<string, unknown>>
    }
    const forgedSeg1 = forged.segments[1]!
    forgedSeg1.baseRevision = 1
    forgedSeg1.endRevision = 1
    forgedSeg1.boundary = {
      _tag: 'Migration',
      migration: { _tag: 'None' },
      fromStateSchema: seg0Pins.stateSchema,
      toStateSchema: seg0Pins.stateSchema,
    }
    ;(forgedSeg1.recorded as Record<string, unknown>).start = { balance: 1_000_000_000 }
    forged.headRevision = 1

    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(BankMachine, JSON.stringify(forged), {
        maxBytes: 65_536,
        maxDepth: 32,
      }),
    )
    const report = await Effect.runPromise(
      Journal.verifyDecoded(decoded, BankMachine, { budget: { steps: 20, evaluations: 20 } }),
    )
    expect(Journal.passed(report)).toBe(false)
    expect(report.boundaryFailures).toContainEqual({
      _tag: 'UnverifiedMigration',
      segmentIndex: 1,
      reason: 'no-migration-proof',
    })
  })

  it('M4: rejects Initial index !== 0 and mismatched Migration schema pins in decodeEnvelope & verifyDecoded', async () => {
    const s = Journal.stream('bank-m4')
    const snap = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, BankMachine, { balance: 0 })
        yield* Journal.checkpoint(s, BankMachine)
        const store = yield* Journal.JournalStore
        return yield* store.read(s)
      }),
    )
    const json = await Effect.runPromise(Journal.encodeEnvelope(BankMachine, snap))

    // Initial with index: 1 rejected by decodeEnvelope
    const badInitIdx = JSON.parse(json) as { segments: Array<Record<string, unknown>> }
    badInitIdx.segments = [{ ...badInitIdx.segments[0]!, index: 1 }]
    const exitIdx = await Effect.runPromiseExit(
      Journal.decodeEnvelope(BankMachine, JSON.stringify(badInitIdx), {
        maxBytes: 65_536,
        maxDepth: 32,
      }),
    )
    expect(Exit.isFailure(exitIdx)).toBe(true)
    if (Exit.isFailure(exitIdx)) {
      expect(Cause.squash(exitIdx.cause)).toBeInstanceOf(HistoryDecodeError)
    }

    // Migration with wrong fromStateSchema rejected by decodeEnvelope
    const badMigPin = JSON.parse(json) as {
      headRevision: number
      segments: Array<Record<string, unknown>>
    }
    const seg1 = badMigPin.segments[1]!
    const seg0Pins = (badMigPin.segments[0]!.recorded as { pins: { stateSchema: string } }).pins
    seg1.baseRevision = 1
    seg1.endRevision = 1
    seg1.boundary = {
      _tag: 'Migration',
      migration: { _tag: 'None' },
      fromStateSchema: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
      toStateSchema: seg0Pins.stateSchema,
    }
    badMigPin.headRevision = 1
    const exitPin = await Effect.runPromiseExit(
      Journal.decodeEnvelope(BankMachine, JSON.stringify(badMigPin), {
        maxBytes: 65_536,
        maxDepth: 32,
      }),
    )
    expect(Exit.isFailure(exitPin)).toBe(true)

    // verifyDecoded directly on hand-mutated envelope catches Initial index !== 0 & baseRevision !== 0
    const decoded = await Effect.runPromise(
      Journal.decodeEnvelope(BankMachine, json, { maxBytes: 65_536, maxDepth: 32 }),
    )
    const badDecoded = {
      ...decoded,
      segments: [{ ...decoded.segments[0]!, index: 2, baseRevision: 5, endRevision: 5 }],
    }
    const rep = await Effect.runPromise(
      Journal.verifyDecoded(badDecoded, BankMachine, { budget: { steps: 10, evaluations: 10 } }),
    )
    expect(Journal.passed(rep)).toBe(false)
    expect(rep.boundaryFailures).toContainEqual({
      _tag: 'IndexDiscontinuity',
      segmentIndex: 2,
      expected: 0,
    })
    expect(rep.boundaryFailures).toContainEqual({
      _tag: 'RevisionDiscontinuity',
      segmentIndex: 2,
      expected: 0,
      actual: 5,
    })
  })
})

describe('H2: Journal.replayAcross enforces branding and boundary origin on Migration segments', () => {
  const V1 = Schema.Struct({ n: Schema.Int })
  const V2 = Schema.Struct({ n: Schema.Int, tag: Schema.String })
  const M1 = Machine.make({
    state: V1,
    transitions: {
      Inc: Transition.make({
        state: V1,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
      }),
    },
  })
  const M2 = Machine.make({
    state: V2,
    transitions: {
      Inc: Transition.make({
        state: V2,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
      }),
    },
  })
  const mm = Migration.machine({
    from: M1,
    to: M2,
    state: Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Rec.make(V2, { n: from.n, tag: 'v2' }),
    }),
    commands: ({ from, to }) => [Migration.keep(from.Inc, to.Inc)],
  })

  it('rejects unbranded Migration segments and Initial segments at i >= 1', async () => {
    const s = Journal.stream('mig-h2')
    const { snap, decoded } = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, M1, { n: 1 })
        yield* Journal.migrate(s, mm)
        yield* Journal.append(s, M2, { _tag: 'Inc', input: {} })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const json = yield* Journal.encodeEnvelope([M1, M2], snap)
        const decoded = yield* Journal.decodeEnvelope([M1, M2], json, {
          maxBytes: 65_536,
          maxDepth: 32,
        })
        return { snap, decoded }
      }),
    )

    // Positive control: branded segments succeed
    const ok = Journal.replayAcross(snap.segments, [mm])
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) expect(ok.success).toEqual({ n: 2, tag: 'v2' })

    // Exploit: unbranded decoded segment 1 (Migration) MUST fail with unbranded
    const unbranded = Journal.replayAcross(
      [snap.segments[0]!, decoded.segments[1]! as unknown as Journal.JournalSegment],
      [mm],
    )
    expect(Result.isFailure(unbranded)).toBe(true)
    if (Result.isFailure(unbranded)) {
      expect(unbranded.failure).toBeInstanceOf(ReplayError)
      if (unbranded.failure instanceof ReplayError) {
        expect(unbranded.failure.reason).toBe('unbranded')
      }
    }

    // Exploit: Initial boundary at i >= 1 MUST fail with invalid-origin
    const badInitial = Journal.replayAcross(
      [snap.segments[0]!, { ...snap.segments[0]!, index: 1, boundary: { _tag: 'Initial' } }],
      [mm],
    )
    expect(Result.isFailure(badInitial)).toBe(true)
    if (Result.isFailure(badInitial)) {
      expect(badInitial.failure).toBeInstanceOf(ReplayError)
      if (badInitial.failure instanceof ReplayError) {
        expect(badInitial.failure.reason).toBe('invalid-origin')
      }
    }
  })
})

describe('H3: Live Redacted scrubbed in snapshots and Checkpoint verification succeeds', () => {
  const SecretState = Schema.Struct({
    count: Schema.Int,
    secret: Schema.Option(Schema.Redacted(Schema.String)),
  })
  const SecretMachine = Machine.make({
    state: SecretState,
    transitions: {
      SetSecret: Transition.make({
        state: SecretState,
        input: Schema.Struct({ secret: Schema.Option(Schema.Redacted(Schema.String)) }),
        apply: ({ state, input }) => [Transition.set(state.secret, input.secret)],
      }),
      Inc: Transition.make({
        state: SecretState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
      }),
    },
  })

  it('scrubs live Redacted from open/append/checkpoint headState & start and verifies cleanly', async () => {
    const s = Journal.stream('secret-h3')
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(
          s,
          SecretMachine,
          { count: 0, secret: Option.some(Redacted.make(SENTINEL)) },
          { policy: Journal.makeRetention({ checkpointEvery: Option.some(1) }) },
        )
        const store = yield* Journal.JournalStore
        const snap0 = yield* store.read(s)

        yield* Journal.append(s, SecretMachine, {
          _tag: 'SetSecret',
          input: { secret: Option.some(Redacted.make(SENTINEL)) },
        })
        const snap1 = yield* store.read(s)
        const report = yield* Journal.verify(s, SecretMachine, {
          budget: { steps: 20, evaluations: 20 },
        })
        return { snap0, snap1, report }
      }),
    )

    // Initial snapshot & recorded.start must contain zero live Redacted values
    const head0 = Option.getOrThrow(out.snap0.headState) as { secret: Option.Option<unknown> }
    expect(Option.isNone(head0.secret)).toBe(true)
    const start0 = out.snap0.segments[0]!.recorded.start as { secret: Option.Option<unknown> }
    expect(Option.isNone(start0.secret)).toBe(true)

    // After redacted write + auto-checkpoint: zero live Redacted in headState or checkpoint start
    const head1 = Option.getOrThrow(out.snap1.headState) as { secret: Option.Option<unknown> }
    expect(Option.isNone(head1.secret)).toBe(true)
    const cpStart = out.snap1.segments[1]!.recorded.start as { secret: Option.Option<unknown> }
    expect(Option.isNone(cpStart.secret)).toBe(true)

    // In-memory Journal.verify MUST have zero CheckpointStateMismatch failures
    expect(out.report.boundaryFailures).toEqual([])
    expect(out.report.totalSkipped.redacted).toBe(1)
  })
})

describe('H4 & M3 & L4: Non-plain containers, __proto__ safety, recursive normalization, schema-aware taint', () => {
  class Profile extends Schema.Class<Profile>('Profile')({
    name: Schema.String,
    secret: Schema.Option(Schema.Redacted(Schema.String)),
  }) {}

  const PlainNoteState = Schema.Struct({
    note: Schema.Struct({ _id: Schema.String }),
    flag: Schema.Boolean,
  })
  const PlainNoteMachine = Machine.make({
    state: PlainNoteState,
    transitions: {
      TouchNote: Transition.make({
        state: PlainNoteState,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.is(state.note._id, 'metakit/Redacted'),
        apply: ({ state }) => [Transition.set(state.flag, true)],
      }),
    },
  })

  it('H4: scrubs live Redacted inside Schema.Class, Map, Set, KeyedTable and prevents __proto__ pollution', () => {
    // 1. __proto__ prototype safety in sanitizeObservedWrites
    const protoPayload: Record<string, unknown> = {}
    Object.defineProperty(protoPayload, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      writable: true,
      configurable: true,
    })
    const [sanitizedProto] = sanitizeObservedWrites(PlainNoteState.ast, [
      { kind: 'path', path: ['note'], value: protoPayload },
    ])
    const sanVal = (sanitizedProto as { value: Record<string, unknown> }).value
    expect(Object.hasOwn(sanVal, '__proto__')).toBe(true)
    expect('polluted' in sanVal).toBe(false)

    // 2. Schema.Class, Map, Set, KeyedTable sanitization
    const RowSchema = Schema.Struct({
      id: Schema.String,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const prof = new Profile({ name: 'alice', secret: Option.some(Redacted.make(SENTINEL)) })
    const tbl = keyed([{ id: 'r1', secret: Option.some(Redacted.make(SENTINEL)) }])
    const map = new Map([['k1', Redacted.make(SENTINEL)]])
    const set = new Set([Redacted.make(SENTINEL)])
    const sanitized = sanitizeObservedWrites(RowSchema.ast, [
      { kind: 'path', path: ['profile'], value: prof },
      { kind: 'path', path: ['tbl'], value: tbl },
      { kind: 'path', path: ['map'], value: map },
      { kind: 'path', path: ['set'], value: set },
    ])
    const sanProfile = (sanitized[0] as { value: Profile }).value
    expect(sanProfile).toBeInstanceOf(Profile)
    expect(sanProfile.secret).toEqual({ _tag: 'Some', value: { _id: 'metakit/Redacted' } })
    expect(JSON.stringify(sanProfile)).not.toContain(SENTINEL)
    expect(JSON.stringify(sanProfile)).not.toContain('<redacted>')

    const sanMap = (sanitized[2] as { value: Map<string, unknown> }).value
    expect(Redacted.isRedacted(sanMap.get('k1'))).toBe(false)
    expect(sanMap.get('k1')).toEqual({ _id: 'metakit/Redacted' })
    const sanSet = (sanitized[3] as { value: Set<unknown> }).value
    const [setElem] = Array.from(sanSet)
    expect(Redacted.isRedacted(setElem)).toBe(false)
    expect(setElem).toEqual({ _id: 'metakit/Redacted' })
  })

  it('M3: normalizes redacted markers inside Schema.Class, ReadonlyMap, and recursive Schema.suspend', () => {
    // Schema.Class (both wire marker and live Redacted, preserving prototype)
    const rawClass = Object.assign(Object.create(Profile.prototype) as Profile, {
      name: 'bob',
      secret: Option.some({ _id: 'metakit/Redacted' }),
    })
    const normClass = Journal.normalizeRedactedMarkers(rawClass, Profile.ast)
    expect(normClass).toBeInstanceOf(Profile)
    expect(Option.isNone(normClass.secret)).toBe(true)

    const liveClass = new Profile({ name: 'carol', secret: Option.some(Redacted.make(SENTINEL)) })
    const normLiveClass = Journal.normalizeRedactedMarkers(liveClass, Profile.ast)
    expect(normLiveClass).toBeInstanceOf(Profile)
    expect(Option.isNone(normLiveClass.secret)).toBe(true)

    // Schema.ReadonlyMap
    const MapSchema = Schema.ReadonlyMap(
      Schema.String,
      Schema.Option(Schema.Redacted(Schema.String)),
    )
    const rawMap = new Map<string, unknown>([
      ['a', Option.some({ _id: 'metakit/Redacted' })],
      ['b', Option.some(Redacted.make(SENTINEL))],
    ])
    const normMap = Journal.normalizeRedactedMarkers(rawMap, MapSchema.ast)
    expect(normMap).toBeInstanceOf(Map)
    expect(Option.isNone(normMap.get('a') as Option.Option<unknown>)).toBe(true)
    expect(Option.isNone(normMap.get('b') as Option.Option<unknown>)).toBe(true)

    // Recursive Schema.suspend at arbitrary depth
    interface TreeNode {
      readonly secret: Option.Option<Redacted.Redacted<string>>
      readonly children: ReadonlyArray<TreeNode>
    }
    const TreeNodeSchema: Schema.Codec<TreeNode> = Schema.Struct({
      secret: Schema.Option(Schema.Redacted(Schema.String)),
      children: Schema.Array(Schema.suspend(() => TreeNodeSchema)),
    })
    const rawTree = {
      secret: Option.some({ _id: 'metakit/Redacted' }),
      children: [
        {
          secret: Option.some({ _id: 'metakit/Redacted' }),
          children: [{ secret: Option.some(Redacted.make(SENTINEL)), children: [] }],
        },
      ],
    }
    const normTree = Journal.normalizeRedactedMarkers(
      rawTree as unknown,
      TreeNodeSchema.ast,
    ) as TreeNode
    expect(Option.isNone(normTree.secret)).toBe(true)
    expect(Option.isNone(normTree.children[0]!.secret)).toBe(true)
    expect(Option.isNone(normTree.children[0]!.children[0]!.secret)).toBe(true)
    expect(Schema.is(TreeNodeSchema)(normTree)).toBe(true)

    // Non-redacted recursive schema compiles to Option.none()
    interface PlainTree {
      readonly label: string
      readonly children: ReadonlyArray<PlainTree>
    }
    const PlainTreeSchema: Schema.Codec<PlainTree> = Schema.Struct({
      label: Schema.String,
      children: Schema.Array(Schema.suspend(() => PlainTreeSchema)),
    })
    expect(Option.isNone(Journal.redactedPlanOf(PlainTreeSchema))).toBe(true)
  })

  it('L4: plain field holding literal { _id: "metakit/Redacted" } is not spuriously tainted in Journal.verify', async () => {
    const s = Journal.stream('plain-marker-l4')
    const auth = Journal.authority('notes-sync')
    const report = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, PlainNoteMachine, {
          note: { _id: 'initial' },
          flag: false,
        })
        yield* Journal.install(s, PlainNoteMachine, auth, [
          { kind: 'path', path: ['note'], value: { _id: 'metakit/Redacted' } },
        ])
        yield* Journal.append(s, PlainNoteMachine, { _tag: 'TouchNote', input: {} })
        return yield* Journal.verify(s, PlainNoteMachine, {
          budget: { steps: 20, evaluations: 20 },
        })
      }),
    )
    expect(Journal.passed(report)).toBe(true)
    expect(report.totalSkipped.tainted).toBe(0)
    expect(report.totalCompared).toBe(1)
  })
})

describe('M1, M2, L1, L3: VisibleModel Kept consistency, foreign ops & identifier bounds', () => {
  const AccountSchema = Schema.Struct({
    id: Schema.String,
    balance: Schema.Int,
  })
  const LedgerState = Schema.Struct({
    minPrice: Schema.Int,
    accounts: Arr.keyed(AccountSchema, r => r.id),
  })
  const LedgerMachine = Machine.make({
    state: LedgerState,
    transitions: {
      Transfer: Transition.make({
        state: LedgerState,
        input: Schema.Struct({ from: Schema.String, to: Schema.String, amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.accounts,
            row => Bool.or(Eq.is(row.id, input.from), Eq.is(row.id, input.to)),
            row => ({
              balance: Expr.when(Eq.is(row.id, input.from), {
                then: Num.sub(row.balance, input.amount),
                else: Num.add(row.balance, input.amount),
              }),
            }),
          ),
        ],
      }),
      Remove: Transition.make({
        state: LedgerState,
        input: Schema.Struct({ id: Schema.String }),
        apply: ({ state, input }) => [Transition.remove(state.accounts, input.id)],
      }),
      SetMinPrice: Transition.make({
        state: LedgerState,
        input: Schema.Struct({ min: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.minPrice, input.min)],
      }),
    },
  })

  it('M1: keeps Kept pipeline fresh across Keep(Unchanged.Rows) mutation followed by row removal', () => {
    const sPath = Path.from(LedgerState)
    const maxExpr = Arr.max(sPath.accounts, r => r.balance)
    const base = {
      minPrice: 10,
      accounts: keyed([
        { id: 'a', balance: 10 },
        { id: 'b', balance: 20 },
      ]),
    }
    const autoPlans = Effect.runSync(
      Change.plans({
        transitions: Object.values(LedgerMachine.transitions) as ReadonlyArray<any>,
        values: { maxBal: maxExpr },
      }),
    )
    const plansWithKeep = {
      ...autoPlans,
      rows: autoPlans.rows.map(r => {
        if (r.transition === LedgerMachine.transitions.Transfer) {
          return {
            ...r,
            plans: {
              ...r.plans,
              maxBal: {
                ...r.plans.maxBal,
                plan: { _tag: 'Keep', because: { _tag: 'Rows' } },
              },
            },
          }
        }
        if (r.transition === LedgerMachine.transitions.Remove) {
          return {
            ...r,
            plans: {
              ...r.plans,
              maxBal: {
                ...r.plans.maxBal,
                plan: { _tag: 'Update', change: { _tag: 'Rows', list: ['accounts'] } },
              },
            },
          }
        }
        return r
      }),
    }
    const v0 = Visible.make(LedgerMachine, base, {
      derived: { maxBal: { expr: maxExpr } },
      plans: plansWithKeep as any,
    })
    expect(v0.derived.maxBal).toBe(20)

    const v1 = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 't1',
        command: {
          _tag: 'Sent',
          arm: 'Transfer',
          input: { from: 'b', to: 'a', amount: 10 },
          supplied: {},
        },
      }),
    )
    expect(v1.derived.maxBal).toBe(20)

    const v2 = Result.getOrThrow(
      Visible.enqueue(v1, {
        id: 'r1',
        command: { _tag: 'Sent', arm: 'Remove', input: { id: 'a' }, supplied: {} },
      }),
    )
    expect(v2.derived.maxBal).toBe(10)
  })

  it('M2: Visible.rebase refreshes Kept pipeline when confirmedWrites updates outer state or is empty', () => {
    const sPath = Path.from(LedgerState)
    const highCountExpr = Arr.count(sPath.accounts, r => Ord.gt(r.balance, sPath.minPrice))
    const base = {
      minPrice: 10,
      accounts: keyed([{ id: '1', balance: 15 }]),
    }
    const v0 = Visible.make(LedgerMachine, base, {
      derived: { highCount: { expr: highCountExpr } },
    })
    expect(v0.derived.highCount).toBe(1)

    const rebasedOuter = Visible.rebase(v0, { minPrice: 20, accounts: v0.base.accounts }, 1, {
      confirmedWrites: [{ kind: 'path', path: ['minPrice'], value: 20 }],
    })
    expect(rebasedOuter.derived.highCount).toBe(0)

    const rebasedEmpty = Visible.rebase(v0, { minPrice: 20, accounts: v0.base.accounts }, 1, {
      confirmedWrites: [],
    })
    expect(rebasedEmpty.derived.highCount).toBe(0)
  })

  it('L1: rejects "." identifier and bounds PendingIntent.id length & control chars', async () => {
    expect(() => Journal.stream('.')).toThrow()
    expect(() => Journal.authority('.')).toThrow()

    const base = { minPrice: 0, accounts: keyed([]) }
    const v0 = Visible.make(LedgerMachine, base)
    expect(() =>
      Visible.enqueue(v0, {
        id: 'a'.repeat(129),
        command: { _tag: 'Sent', arm: 'SetMinPrice', input: { min: 1 }, supplied: {} },
      }),
    ).toThrow()
    expect(() =>
      Visible.enqueue(v0, {
        id: 'bad\nid',
        command: { _tag: 'Sent', arm: 'SetMinPrice', input: { min: 1 }, supplied: {} },
      }),
    ).toThrow()

    const badPendingJson = JSON.stringify([
      {
        id: 'bad\x00id',
        command: { _tag: 'Sent', arm: 'SetMinPrice', input: { min: 1 }, supplied: {} },
      },
    ])
    const decExit = await Effect.runPromiseExit(
      Journal.decodePending(LedgerMachine, badPendingJson, { maxBytes: 10_000, maxDepth: 16 }),
    )
    expect(Exit.isFailure(decExit)).toBe(true)
  })

  it('L3: Visible.make accepts foreign option and safely defines "__proto__" derived keys', () => {
    const doubleOp = Operation.define({
      id: 'double',
      version: 1,
      args: [Schema.Int] as const,
      returns: Schema.Int,
    })
    const sPath = Path.from(LedgerState)
    const derivedSpecs: Record<string, Visible.DerivedSpec<typeof LedgerState.Type, unknown>> = {}
    Object.defineProperty(derivedSpecs, '__proto__', {
      value: { expr: doubleOp(sPath.minPrice) },
      enumerable: true,
      writable: true,
      configurable: true,
    })
    const foreign = Operation.implementations(
      'test-foreign',
      Operation.implement(doubleOp, n => n * 2),
    )
    const vis = Visible.make(
      LedgerMachine,
      { minPrice: 7, accounts: keyed([]) },
      {
        derived: derivedSpecs,
        foreign,
      },
    )
    expect(Object.hasOwn(vis.derived, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(vis.derived, '__proto__')?.value).toBe(14)
    expect(Object.getPrototypeOf(vis.derived)).toBe(Object.prototype)
  })
})

describe('L2: Journal.open validates policy & empty segments fail cleanly', () => {
  const SimpleState = Schema.Struct({ n: Schema.Int })
  const SimpleMachine = Machine.make({
    state: SimpleState,
    transitions: {
      Inc: Transition.make({
        state: SimpleState,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
      }),
    },
  })

  it('rejects unvalidated hand-crafted negative policy in Journal.open', async () => {
    const badPolicy = { ...Journal.keepAll, maxEntries: Option.some(-5) }
    const exit = await runStoreExit(
      Journal.open(Journal.stream('bad-pol-l2'), SimpleMachine, { n: 0 }, { policy: badPolicy }),
    )
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it('fails with JournalStoreError instead of TypeError when a store returns empty segments', async () => {
    const s = Journal.stream('empty-segs-l2')
    const emptyStore = Layer.succeed(Journal.JournalStore, {
      create: () => Effect.die('unused'),
      read: () =>
        Effect.succeed({
          stream: s,
          policy: Journal.keepAll,
          floorRevision: 0,
          headRevision: 0,
          entriesSinceCompact: 0,
          segments: [],
          headState: Option.none(),
        }),
      commit: () => Effect.die('unused'),
      truncateBefore: () => Effect.die('unused'),
    })
    const exit = await Effect.runPromiseExit(
      Journal.append(s, SimpleMachine, { _tag: 'Inc', input: {} }).pipe(Effect.provide(emptyStore)),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Journal.JournalStoreError)
    }
  })

  it('Pass 2 M1: Journal.migrate scrubs live Redacted supplied into M2 recorded.start', async () => {
    const StateV1 = Schema.Struct({ n: Schema.Int })
    const StateV2 = Schema.Struct({
      n: Schema.Int,
      token: Schema.NullOr(Schema.Redacted(Schema.String)),
    })
    const M1 = Machine.make({
      state: StateV1,
      transitions: {
        Inc: Transition.make({
          state: StateV1,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })
    const M2 = Machine.make({
      state: StateV2,
      transitions: {
        Inc: Transition.make({
          state: StateV2,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })
    const stateMig = Migration.make({
      from: StateV1,
      to: StateV2,
      supplied: { secret: Schema.Redacted(Schema.String) },
      transform: ({ from, supplied }) => Rec.make(StateV2, { n: from.n, token: supplied.secret }),
    })
    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: stateMig as any,
      commands: ({ from, to }) => [Migration.keep(from.Inc, to.Inc)],
    })
    const s = Journal.stream('migrate-redacted-m1')
    const out = await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, M1, { n: 1 }, { mode: 'client' })
        const res = yield* Journal.migrate(s, mm, {
          supplied: { secret: Redacted.make('top-secret-migrated') } as any,
        })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        return { res, snap }
      }),
    )
    // Live caller receives the unredacted startV2; stored recorded.start and headState are scrubbed,
    // and client mode is preserved across the scrubbed migration segment.
    expect(Redacted.isRedacted(out.res.startV2.token)).toBe(true)
    expect(out.snap.segments[1]!.recorded.mode).toBe('client')
    const committed = out.snap.segments[1]!.recorded.start as { readonly token: unknown }
    expect(Redacted.isRedacted(committed.token)).toBe(false)
    expect(committed.token).toBeNull()
    expect(JSON.stringify(out.snap)).not.toContain('top-secret-migrated')
  })
})
