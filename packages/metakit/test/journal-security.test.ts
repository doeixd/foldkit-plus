import {
  Cause,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  type SchemaAST,
} from 'effect'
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
import { HistoryDecodeError } from '../src/historyTypes.js'
import { withoutSecrets } from '../src/journalRedactNormalize.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'

const SENTINEL = 'SUPER_SECRET_TOKEN_77412'

const LIMITS = { maxBytes: 65_536, maxDepth: 32 }

const keyed = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) => {
  const k = keyedFromRows({ keyField: 'id', whole: true }, rows)
  if (Node.isRefusal(k)) throw new Error('unexpected keyed refusal')
  return k
}

const runStore = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(Journal.memoryStore)))

const runStoreExit = <A, E>(eff: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(Journal.memoryStore)))

describe('H1 & M4: a forged migration boundary, and a segment out of its place', () => {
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

  const twoSegments = () =>
    runStore(
      Effect.gen(function* () {
        const s = Journal.stream('bank')
        yield* Journal.open(s, BankMachine, { balance: 0 })
        yield* Journal.checkpoint(s, BankMachine)
        const store = yield* Journal.JournalStore
        return Journal.encode(yield* store.read(s))
      }),
    )

  it('H1: never passes a log whose migration nothing in it can show', async () => {
    const log = JSON.parse(await twoSegments())
    const { stateSchema } = log.segments[0].pins
    log.segments[1].baseRevision = 1
    log.segments[1].boundary = {
      _tag: 'Migration',
      migration: { _tag: 'None' },
      fromStateSchema: stateSchema,
      toStateSchema: stateSchema,
    }
    log.segments[1].start = { balance: 1_000_000_000 }
    const report = await Effect.runPromise(
      Journal.verifyDecoded(JSON.stringify(log), BankMachine, {
        budget: { steps: 20, evaluations: 20 },
        ...LIMITS,
      }),
    )
    expect(report.boundaryFailures).toEqual([])
    expect(report.givenStarts).toContainEqual({ segmentIndex: 1, boundary: 'Migration' })
    expect(Journal.passed(report)).toBe(false)
  })

  it('M4: refuses a segment whose index, revision, link or Schema does not follow', async () => {
    const text = await twoSegments()
    const other = 'sha256:0000000000000000000000000000000000000000000000000000000000000000'
    const migration = (from: string, to: string) => ({
      _tag: 'Migration',
      migration: { _tag: 'None' },
      fromStateSchema: from,
      toStateSchema: to,
    })
    const cases: ReadonlyArray<readonly [string, (log: any) => void]> = [
      ['index', log => (log.segments = [{ ...log.segments[0], index: 1 }])],
      ['index', log => (log.segments[1].index = 2)],
      ['revision', log => (log.segments = [{ ...log.segments[0], baseRevision: 5 }])],
      ['revision', log => (log.segments[1].baseRevision = 1)],
      ['previous', log => (log.segments[1].previous = { _tag: 'None' })],
      ['previous', log => (log.segments[0].previous = { _tag: 'Some', value: other })],
      ['initial', log => (log.segments[1].boundary = { _tag: 'Initial' })],
      ['initial', log => (log.segments = [{ ...log.segments[1], index: 0 }])],
      ['schema', log => (log.segments[1].pins.stateSchema = other)],
      [
        'schema',
        log => {
          log.segments[1].baseRevision = 1
          log.segments[1].boundary = migration(other, log.segments[0].pins.stateSchema)
        },
      ],
      [
        'schema',
        log => {
          log.segments[1].baseRevision = 1
          log.segments[1].boundary = migration(log.segments[0].pins.stateSchema, other)
        },
      ],
    ]
    for (const [what, tamper] of cases) {
      const log = JSON.parse(text)
      tamper(log)
      for (const refused of [
        Journal.restore(JSON.stringify(log), LIMITS),
        Journal.verifyDecoded(JSON.stringify(log), BankMachine, {
          budget: { steps: 9, evaluations: 9 },
          ...LIMITS,
        }),
      ]) {
        const error = await Effect.runPromise(
          Effect.flip(refused as Effect.Effect<unknown, HistoryDecodeError>),
        )
        expect(error).toBeInstanceOf(HistoryDecodeError)
        expect(error.detail).toContain(what)
      }
    }
  })
})

describe('H2: Journal.replayAcross takes only segments the journal made, each in its place', () => {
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

  it('refuses a copied segment, one out of place, and a migration it was not given', async () => {
    const s = Journal.stream('mig-h2')
    await runStore(
      Effect.gen(function* () {
        yield* Journal.open(s, M1, { n: 1 })
        yield* Journal.migrate(s, mm)
        yield* Journal.append(s, M2, { _tag: 'Inc', input: {} })
        const store = yield* Journal.JournalStore
        const snap = yield* store.read(s)
        const [first, second] = snap.segments
        const ok = yield* Journal.replayAcross(snap, [mm])
        expect(ok.state).toEqual({ n: 2, tag: 'v2' })
        // Its state has a `n` too, so only the Schema's hash says it is another one.
        const Other = Schema.Struct({ n: Schema.Number })
        const elsewhere = Migration.machine({
          from: Machine.make({ state: Other, transitions: {} }),
          to: M2,
          state: Migration.make({
            from: Other,
            to: V2,
            transform: () => Rec.make(V2, { n: 0, tag: 'v2' }),
          }),
          commands: () => [],
        })
        const alone = { ...snap, segments: [first!] }
        expect(yield* Effect.flip(Journal.replayAcross(alone, [elsewhere]))).toMatchObject({
          _tag: 'JournalLogError',
          reason: 'schema-changed',
        })
        const restored = yield* Journal.restore(Journal.encode(snap), LIMITS)
        expect((yield* Journal.replayAcross(restored, [mm])).state).toEqual({ n: 2, tag: 'v2' })

        const refusals = [
          ['not-owned', [first!, { ...second! }], [mm]],
          ['discontinuous', [first!, first!], [mm]],
          ['schema-changed', [first!, second!], []],
        ] as const
        for (const [reason, segments, migrations] of refusals) {
          const refused = yield* Effect.flip(
            Journal.replayAcross({ ...snap, segments }, migrations),
          )
          expect(refused).toMatchObject({ _tag: 'JournalLogError', reason })
        }
      }),
    )
  })
})

describe('H3: no live secret in a snapshot, and its checkpoint verifies', () => {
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

  it('writes no live secret in any start or entry, and verifies', async () => {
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

    for (const snap of [out.snap0, out.snap1]) {
      for (const { start } of snap.segments) {
        expect(start).toMatchObject({ secret: { _tag: 'None' } })
      }
      expect(Journal.encode(snap)).not.toContain(SENTINEL)
    }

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
      SayNote: Transition.make({
        state: PlainNoteState,
        input: Schema.Struct({
          note: Schema.Struct({ _id: Schema.String }),
          // A place for a secret, left empty: only such an arm is asked whether one was sent.
          key: Schema.NullOr(Schema.Redacted(Schema.String)),
        }),
        apply: ({ state, input }) => [Transition.set(state.note, input.note)],
      }),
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
    expect(sanProfile.secret).toEqual(Option.some({ _id: 'metakit/Redacted' }))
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

  it('M3: removes secrets inside Schema.Class, ReadonlyMap, and recursive Schema.suspend', () => {
    const scrubbed = <S>(value: S, ast: SchemaAST.AST): S =>
      Result.getOrThrow(withoutSecrets(value, ast))
    const liveClass = new Profile({ name: 'carol', secret: Option.some(Redacted.make(SENTINEL)) })
    const normLiveClass = scrubbed(liveClass, Profile.ast)
    expect(normLiveClass).toBeInstanceOf(Profile)
    expect(Option.isNone(normLiveClass.secret)).toBe(true)

    // Schema.ReadonlyMap
    const MapSchema = Schema.ReadonlyMap(
      Schema.String,
      Schema.Option(Schema.Redacted(Schema.String)),
    )
    const rawMap = new Map<string, unknown>([
      ['a', Option.some(Redacted.make(SENTINEL))],
      ['b', Option.some(Redacted.make(SENTINEL))],
    ])
    const normMap = scrubbed(rawMap, MapSchema.ast)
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
      secret: Option.some(Redacted.make(SENTINEL)),
      children: [
        {
          secret: Option.some(Redacted.make(SENTINEL)),
          children: [{ secret: Option.some(Redacted.make(SENTINEL)), children: [] }],
        },
      ],
    }
    const normTree = scrubbed(rawTree as unknown, TreeNodeSchema.ast) as TreeNode
    expect(Option.isNone(normTree.secret)).toBe(true)
    expect(Option.isNone(normTree.children[0]!.secret)).toBe(true)
    expect(Option.isNone(normTree.children[0]!.children[0]!.secret)).toBe(true)
    expect(Schema.is(TreeNodeSchema)(normTree)).toBe(true)

    // A recursive Schema with no secret changes nothing
    interface PlainTree {
      readonly label: string
      readonly children: ReadonlyArray<PlainTree>
    }
    const PlainTreeSchema: Schema.Codec<PlainTree> = Schema.Struct({
      label: Schema.String,
      children: Schema.Array(Schema.suspend(() => PlainTreeSchema)),
    })
    const plain = { label: 'a', children: [{ label: 'b', children: [] }] }
    expect(scrubbed(plain, PlainTreeSchema.ast)).toBe(plain)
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
        const note = { _id: 'metakit/Redacted' }
        yield* Journal.append(s, PlainNoteMachine, { _tag: 'SayNote', input: { note, key: null } })
        return yield* Journal.verify(s, PlainNoteMachine, {
          budget: { steps: 20, evaluations: 20 },
        })
      }),
    )
    expect(Journal.passed(report)).toBe(true)
    expect(report.totalSkipped).toEqual({ rejected: 0, redacted: 0, tainted: 0 })
    expect(report.totalCompared).toBe(2)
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

  it('refuses an answer with no segments', async () => {
    const s = Journal.stream('empty-segs-l2')
    const emptyStore = Layer.succeed(Journal.JournalStore, {
      create: () => Effect.die('unused'),
      read: () =>
        Effect.succeed({
          stream: s,
          policy: Journal.keepAll,
          entriesSinceCompact: 0,
          segments: [],
          version: '1',
        }),
      commit: () => Effect.die('unused'),
    })
    const exit = await Effect.runPromiseExit(
      Journal.append(s, SimpleMachine, { _tag: 'Inc', input: {} }).pipe(Effect.provide(emptyStore)),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toMatchObject({
        _tag: 'JournalLogError',
        reason: 'empty',
      })
    }
  })

  it('Pass 2 M1: Journal.migrate writes no secret it was supplied into the new start', async () => {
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
    // The caller gets the live state; the log holds the secret's absence, and the mode goes on.
    expect(Redacted.isRedacted(out.res.startV2.token)).toBe(true)
    expect(out.snap.segments[1]!.mode).toBe('client')
    expect(out.snap.segments[1]!.start).toEqual({ n: 1, token: null })
    expect(JSON.stringify(out.snap)).not.toContain('top-secret-migrated')
  })
})
