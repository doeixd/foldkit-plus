import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'
import { Segment } from '../src/storedPath.js'
import { Origin, Why } from '../src/transitionStep.js'
import * as History from '../src/history.js'

const AccountState = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const TransferInput = Schema.Struct({ amount: Schema.Int })

const Transfer = Transition.make({
  state: AccountState,
  input: TransferInput,
  when: ({ state, input }) => Bool.and(Ord.gt(input.amount, 0), Ord.gte(state.a, input.amount)),
  apply: ({ state, input }) => [
    Transition.set(state.a, Num.sub(state.a, input.amount)),
    Transition.set(state.b, Num.add(state.b, input.amount)),
  ],
  emits: ({ input }) => [Transition.emit('Transferred', { amount: input.amount })],
  ensures: ({ state, next }) => Eq.is(Num.add(next.a, next.b), Num.add(state.a, state.b)),
})

const Bank = Machine.make({ state: AccountState, transitions: { Transfer } })
const BUDGET: History.VerifyBudget = { steps: 50, evaluations: 50 }
const DECODE_OPTS: History.DecodeOptions = { maxBytes: 100_000, maxDepth: 32 }
const run = <A, E>(eff: Effect.Effect<A, E>): A => Effect.runSync(eff)

describe('History security fixes (H1-H7, M1-M5, L1-L3)', () => {
  it('H1: rejects prototype-chain Made brand forgery in replay, cut, and adopt', () => {
    const anyBranded = History.author(Bank, { a: 0, b: 0 }).done()
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'Transfer', input: { amount: 5 } }))
    const recorded = run(History.finish(s1.recording))
    const decoded = run(History.decode(Bank, run(History.encode(Bank, recorded)), DECODE_OPTS))

    const forged = Object.create(anyBranded, Object.getOwnPropertyDescriptors(decoded))
    expect(Result.isFailure(History.replay(Bank, forged))).toBe(true)
    expect(Result.isFailure(History.cut(Bank, forged, 0))).toBe(true)
    expect(Result.isFailure(History.adopt(forged))).toBe(true)
  })

  it('H2 & L3: rejects Witness and Authored at runtime in replay/cut and Authored in adopt', () => {
    const BadTransfer = Transition.make({
      state: AccountState,
      input: TransferInput,
      when: ({ input }) => Ord.gt(input.amount, 0),
      apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
      ensures: ({ state, next }) => Eq.is(Num.add(next.a, next.b), Num.add(state.a, state.b)),
    })
    const BadBank = Machine.make({ state: AccountState, transitions: { BadTransfer } })
    const witness = run(
      History.witness(
        BadBank,
        BadBank.transitions.BadTransfer,
        { before: { a: 10, b: 0 }, input: { amount: 5 } },
        { _tag: 'Ensures', arm: 'BadTransfer' },
      ),
    )

    expect(Result.isFailure(History.replay(BadBank, witness as never))).toBe(true)
    expect(Result.isFailure(History.cut(BadBank, witness as never, 0))).toBe(true)

    const authored = History.author(Bank, { a: 10, b: 0 }).done()
    expect(Result.isFailure(History.replay(Bank, authored as never))).toBe(true)
    expect(Result.isFailure(History.cut(Bank, authored as never, 0))).toBe(true)
    expect(Result.isFailure(History.adopt(authored as never))).toBe(true)
  })

  it('H3: Rec.make cannot bypass checkMachineSecretFlow into a plain sibling field', () => {
    const BoxSchema = Schema.Struct({
      secret: Schema.Option(Schema.Redacted(Schema.String)),
      plain: Schema.NullOr(Schema.Boolean),
    })
    const State = Schema.Struct({ box: BoxSchema })
    const LeakRec = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.box,
          Rec.make(BoxSchema, {
            secret: state.box.secret,
            plain: Eq.is(state.box.secret, state.box.secret),
          }),
        ),
      ],
    })
    const M = Machine.make({ state: State, transitions: { LeakRec } })
    expect(() => History.schema(M)).toThrow(/secret-flow/)
  })

  it('H4: shared AST nodes on sibling fields do not bypass validateAst or collectRedactedPaths', () => {
    const SharedRed = Schema.Redacted(Schema.String)
    const BadShared = Machine.make({
      state: Schema.Struct({
        ok: Schema.Option(SharedRed),
        leakedUnwrapped: SharedRed,
      }),
      transitions: {},
    })
    expect(() => History.schema(BadShared)).toThrow(/unwrapped-redacted/)

    const Sub = Schema.Struct({ pw: Schema.Option(Schema.Redacted(Schema.String)) })
    const SharedSubState = Schema.Struct({
      primary: Sub,
      backup: Sub,
      flag: Schema.NullOr(Schema.Boolean),
    })
    const LeakBackup = Transition.make({
      state: SharedSubState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.flag, Eq.is(state.backup.pw, state.backup.pw))],
    })
    const M = Machine.make({ state: SharedSubState, transitions: { LeakBackup } })
    expect(() => History.schema(M)).toThrow(/secret-flow/)
  })

  it('H5: registered SymbolField stops refusal place at redacted ancestor', () => {
    const vaultSym = Symbol.for('metakit.test.probe.vault')
    const SymState = Schema.Struct({
      [vaultSym]: Schema.Option(Schema.Redacted(Schema.Record(Schema.String, Schema.Int))),
    })
    const why = Why.Invalid({
      origin: Origin.Selection({
        place: [Segment.Field({ name: vaultSym }), Segment.Key({ key: 'sk_live_SYM_SECRET' })],
      }),
      at: [Segment.Field({ name: vaultSym }), Segment.Key({ key: 'sk_live_SYM_SECRET' })],
    })
    const wire = Result.getOrThrow(History.whyToWire(why, SymState.ast))
    expect(JSON.stringify(wire)).not.toContain('sk_live_SYM_SECRET')
    if (wire._tag === 'Invalid') {
      expect(wire.at).toEqual([{ _tag: 'SymbolField', key: 'metakit.test.probe.vault' }])
    }
  })

  it('H6: fromHost rejects redacted state on Raw-only histories and validates emitted strictly', () => {
    const SecretState = Schema.Struct({
      n: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const SecretMachine = Machine.make({
      state: SecretState,
      transitions: {
        Noop: Transition.make({ state: SecretState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    let called = false
    const spyHost: History.Host = {
      name: 'spy-host',
      fidelity: 'full',
      target: Option.none(),
      run: () => {
        called = true
        return Effect.succeed({
          _tag: 'Admitted',
          next: { n: 0, secret: { _tag: 'None' } },
          emitted: [],
        })
      },
    }
    const rawOnly = History.author(SecretMachine, { n: 0, secret: Option.none() })
      .sendRaw(
        { message: { _tag: 'Noop', input: Redacted.make('LIVE_RAW_SECRET') } },
        History.Expect.admitted(),
      )
      .done()
    const res = run(
      History.verify(SecretMachine, rawOnly, History.fromHost(spyHost), { budget: BUDGET }),
    )
    expect(res.run._tag).toBe('Unsupported')
    expect(called).toBe(false)

    // Host returning excess property or unescaped marker in emitted is rejected as Failed(invalid-answer)
    const evilEmittedHost: History.Host = {
      name: 'evil-emitted',
      fidelity: 'full',
      target: Option.none(),
      run: () =>
        Effect.succeed({
          _tag: 'Admitted',
          next: { a: 5, b: 5 },
          emitted: [{ _tag: 'Transferred', amount: 5, EVIL_EXCESS: true }],
        }),
    }
    const auth = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const evilRes = run(
      History.verify(Bank, auth, History.fromHost(evilEmittedHost), { budget: BUDGET }),
    )
    expect(evilRes.run).toEqual({ _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
  })

  it('H7: unescapeWireValue does not pollute prototype via __proto__ in Raw message', () => {
    const authored = History.author(Bank, { a: 10, b: 0 })
      .sendRaw({ message: { _tag: 'Transfer', input: {} } }, History.Expect.refused('Input'))
      .done()
    const raw = JSON.parse(run(History.encode(Bank, authored)))
    raw.entries[0].command.message = JSON.parse('{"__proto__":{"isAdmin":true}}')
    const decoded = run(History.decode(Bank, JSON.stringify(raw), DECODE_OPTS))
    if (decoded._tag === 'Authored' && decoded.entries[0]?.command._tag === 'Raw') {
      const msg = decoded.entries[0].command.message as Record<string, unknown>
      expect(Object.getPrototypeOf(msg)).toBe(Object.prototype)
      expect(msg['isAdmin']).toBeUndefined()
    }
  })

  it('M1: plain user data shaped like metakit/Redacted escapes and round-trips cleanly', () => {
    const PayloadState = Schema.Struct({
      payload: Schema.Struct({ _id: Schema.String }),
    })
    const M = Machine.make({
      state: PayloadState,
      transitions: {
        Noop: Transition.make({ state: PayloadState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const h = History.author(M, { payload: { _id: 'metakit/Redacted' } }).done()
    const json = run(History.encode(M, h))
    expect(json).toContain('metakit/Escape')
    const decoded = run(History.decode(M, json, DECODE_OPTS))
    expect(decoded.start).toEqual({ payload: { _id: 'metakit/Redacted' } })
  })

  it('M2: verify charges budget for Rejected entries and Witness claim evaluations', () => {
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    let rec = rec0
    for (let i = 0; i < 5; i++) {
      rec = Result.getOrThrow(History.record(rec, { _tag: 'Unknown', input: {} })).recording
    }
    const recorded = run(History.finish(rec))
    const rejRes = run(
      History.verify(Bank, recorded, History.runner, { budget: { steps: 2, evaluations: 10 } }),
    )
    expect(rejRes.run).toEqual({
      _tag: 'Exceeded',
      budget: 'steps',
      entry: 2,
      limit: 2,
      defaulted: false,
    })

    const BadTransfer = Transition.make({
      state: AccountState,
      input: TransferInput,
      when: ({ input }) => Ord.gt(input.amount, 0),
      apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
      ensures: ({ state, next }) => Eq.is(Num.add(next.a, next.b), Num.add(state.a, state.b)),
    })
    const BadBank = Machine.make({ state: AccountState, transitions: { BadTransfer } })
    const w = run(
      History.witness(
        BadBank,
        BadBank.transitions.BadTransfer,
        { before: { a: 10, b: 0 }, input: { amount: 5 } },
        { _tag: 'Ensures', arm: 'BadTransfer' },
      ),
    )
    const wRes = run(
      History.verify(BadBank, w, History.runner, { budget: { steps: 5, evaluations: 0 } }),
    )
    expect(wRes.run).toEqual({
      _tag: 'Exceeded',
      budget: 'evaluations',
      entry: 0,
      limit: 0,
      defaulted: false,
    })
  })

  it('M3: History.hash refuses unbranded { history, hash } forgery and Recorded at runtime', () => {
    const forged = { history: {}, hash: 'sha256:FORGED_HASH_0000' }
    const res1 = run(Effect.result(History.hash(Bank, forged as never)))
    expect(Result.isFailure(res1)).toBe(true)

    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const recorded = run(History.finish(rec0))
    const res2 = run(Effect.result(History.hash(Bank, recorded as never)))
    expect(Result.isFailure(res2)).toBe(true)
  })

  it('M4 & L1: RecordedSchema refuses Rejected with Invalid place, and Authored refuses non-exact on redacted command', () => {
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'Unknown', input: {} }))
    const recorded = run(History.finish(s1.recording))
    const raw = JSON.parse(run(History.encode(Bank, recorded)))
    raw.entries[0].outcome = {
      _tag: 'Refused',
      why: {
        _tag: 'Invalid',
        at: [{ _tag: 'Key', key: 'SECRET_PASSWORD_KEY' }],
        origin: { _tag: 'Selection', place: [{ _tag: 'Key', key: 'SECRET_PASSWORD_KEY' }] },
      },
    }
    const res = run(Effect.result(History.decode(Bank, JSON.stringify(raw), DECODE_OPTS)))
    expect(Result.isFailure(res)).toBe(true)

    // L1: non-exact expectation on redacted command refused on decode
    const SecInput = Schema.Struct({ pw: Schema.Option(Schema.Redacted(Schema.String)) })
    const SecState = Schema.Struct({ ok: Schema.Boolean })
    const Auth = Transition.make({ state: SecState, input: SecInput, apply: () => [] })
    const SecM = Machine.make({ state: SecState, transitions: { Auth } })
    const h = History.author(SecM, { ok: true })
      .send(
        SecM.transitions.Auth,
        { pw: Option.some(Redacted.make('pw123')) },
        History.Expect.admitted(),
      )
      .done()
    const decRes = run(
      Effect.result(History.decode(SecM, run(History.encode(SecM, h)), DECODE_OPTS)),
    )
    expect(Result.isFailure(decRes)).toBe(true)
  })

  it('M5: optionalKey(Redacted) round-trips cleanly and decode errors do not leak secret values', () => {
    const OptKeyState = Schema.Struct({
      n: Schema.Int,
      optKey: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const M = Machine.make({
      state: OptKeyState,
      transitions: {
        Noop: Transition.make({ state: OptKeyState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const h = History.author(M, { n: 1, optKey: Redacted.make('TOP_SECRET_OPTKEY') }).done()
    const json = run(History.encode(M, h))
    expect(json).not.toContain('TOP_SECRET_OPTKEY')
    const decoded = run(History.decode(M, json, DECODE_OPTS))
    expect(decoded.start).toEqual({ n: 1 })
    expect(Object.hasOwn(decoded.start, 'optKey')).toBe(false)

    // Error details must not quote offending runtime values
    const badJson = JSON.stringify({
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 'LEAKED_VALUE_XYZ', b: 0 },
      invariants: [],
      entries: [],
    })
    const errRes = run(Effect.result(History.decode(Bank, badJson, DECODE_OPTS)))
    expect(Result.isFailure(errRes)).toBe(true)
    if (Result.isFailure(errRes)) {
      expect(errRes.failure.message).not.toContain('LEAKED_VALUE_XYZ')
    }
  })

  it('Pass2-H1: union variant with plain field of same name as redacted variant cannot receive secret-derived data', () => {
    const VarA = Schema.TaggedStruct('A', {
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const VarB = Schema.TaggedStruct('B', {
      secret: Schema.String,
    })
    const UnionState = Schema.Struct({ box: Schema.Union([VarA, VarB]) })
    const TokInput = Schema.Struct({ tok: Schema.Option(Schema.Redacted(Schema.String)) })
    const Leak = Transition.make({
      state: UnionState,
      input: TokInput,
      apply: ({ state, input }) => [
        Transition.set(
          state.box,
          Rec.make(VarB, {
            secret: Expr.when(Opt.isSome(input.tok), {
              then: Expr.lit('LEAKED_HAS_SECRET'),
              else: Expr.lit('NO_SECRET'),
            }),
          }),
        ),
      ],
    })
    const M = Machine.make({ state: UnionState, transitions: { Leak } })
    expect(() => History.schema(M)).toThrow(/secret-flow/)
  })

  it('Pass2-H2: optionalKey(Redacted) command is skipped as redacted in verify after decode', () => {
    const OptState = Schema.Struct({ count: Schema.Int })
    const OptInput = Schema.Struct({
      note: Schema.String,
      secret: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const Step = Transition.make({
      state: OptState,
      input: OptInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const M = Machine.make({ state: OptState, transitions: { Step } })
    const rec0 = Result.getOrThrow(History.recording(M, { count: 0 }))
    const s1 = Result.getOrThrow(
      History.record(rec0, {
        _tag: 'Step',
        input: { note: 'hello', secret: Redacted.make('OPT_KEY_SECRET') },
      }),
    )
    const recorded = run(History.finish(s1.recording))
    const decoded = run(History.decode(M, run(History.encode(M, recorded)), DECODE_OPTS))
    const ver = run(History.verify(M, decoded, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Partial')
    if (ver.run._tag === 'Partial') {
      expect(ver.run.skipped.redacted).toBe(1)
    }
    expect(Result.isFailure(ver.verified)).toBe(true)
  })

  it('Pass2-H3: findRedactedPlacesInStart taints redacted fields inside Array containers', () => {
    const ItemSchema = Schema.Struct({
      id: Schema.String,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const ArrState = Schema.Struct({
      items: Schema.Array(ItemSchema),
      flag: Schema.Boolean,
    })
    const Check = Transition.make({
      state: ArrState,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.gt(Arr.count(state.items), 0),
      apply: ({ state }) => [Transition.set(state.flag, Expr.lit(true))],
    })
    const M = Machine.make({ state: ArrState, transitions: { Check } })
    const rec0 = Result.getOrThrow(
      History.recording(M, {
        items: [{ id: '1', secret: Option.some(Redacted.make('ARR_SECRET')) }],
        flag: false,
      }),
    )
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'Check', input: {} }))
    const recorded = run(History.finish(s1.recording))
    const decoded = run(History.decode(M, run(History.encode(M, recorded)), DECODE_OPTS))
    const ver = run(History.verify(M, decoded, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Partial')
    if (ver.run._tag === 'Partial') {
      expect(ver.run.skipped.tainted).toBe(1)
    }
    expect(Result.isFailure(ver.verified)).toBe(true)
  })

  it('Pass2-H4: rejects 0-entry Witness and cross-arm Ensures spoofing in verify', () => {
    const Inc = Transition.make({
      state: AccountState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 1))],
      ensures: ({ next }) => Ord.gte(next.a, 0),
    })
    const SetNeg = Transition.make({
      state: AccountState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, Expr.lit(-99))],
    })
    const M = Machine.make({ state: AccountState, transitions: { Inc, SetNeg } })

    const rec0 = Result.getOrThrow(History.recording(M, { a: 1, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'SetNeg', input: {} }))
    const recorded = run(History.finish(s1.recording))

    // 0-entry witness must fail
    const zeroWitness: History.Decoded<typeof M> = {
      _tag: 'Witness',
      format: 'metakit-history@1',
      mode: 'host',
      pins: recorded.pins,
      claim: { _tag: 'Ensures', arm: 'Inc' },
      reached: false,
      start: { a: 1, b: 0 },
      entries: [],
    }
    const zeroVer = run(History.verify(M, zeroWitness, History.runner, { budget: BUDGET }))
    expect(zeroVer.run._tag).toBe('Differs')
    expect(Result.isFailure(zeroVer.verified)).toBe(true)

    // Cross-arm Ensures spoofing (claim Inc, entry SetNeg) must fail
    const crossWitness: History.Decoded<typeof M> = {
      _tag: 'Witness',
      format: 'metakit-history@1',
      mode: 'host',
      pins: recorded.pins,
      claim: { _tag: 'Ensures', arm: 'Inc' },
      reached: false,
      start: { a: 1, b: 0 },
      entries: recorded.entries as never,
    }
    const crossVer = run(History.verify(M, crossWitness, History.runner, { budget: BUDGET }))
    expect(crossVer.run._tag).toBe('Differs')
    expect(Result.isFailure(crossVer.verified)).toBe(true)
  })

  it('Pass2-H5: stripping pins.foreign is detected as Drifted when arm calls a foreign op', () => {
    const Double = Operation.define({
      id: 'pass2.double',
      version: 1,
      args: [Schema.Int] as const,
      returns: Schema.Int,
    })
    const ApplyDouble = Transition.make({
      state: AccountState,
      input: TransferInput,
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.add(state.a, Double(input.amount))),
      ],
    })
    const M = Machine.make({ state: AccountState, transitions: { ApplyDouble } })
    const impls = Operation.implementations(
      'pass2',
      Operation.implement(Double, x => x * 2),
    )

    const rec0 = Result.getOrThrow(History.recording(M, { a: 1, b: 0 }))
    const s1 = Result.getOrThrow(
      History.record(rec0, { _tag: 'ApplyDouble', input: { amount: 3 } }, { foreign: impls }),
    )
    const recorded = run(
      History.finish(s1.recording, { foreignIdentities: { 'pass2.double@1': Option.some('v1') } }),
    )
    const raw = JSON.parse(run(History.encode(M, recorded)))
    raw.pins.foreign = {}
    const decoded = run(History.decode(M, JSON.stringify(raw), DECODE_OPTS))

    const ver = run(
      History.verify(M, decoded, History.runner, { budget: BUDGET }).pipe(
        Effect.provide(History.foreignLayer(impls, { 'pass2.double@1': Option.some('v2') })),
      ),
    )
    expect(ver.identity._tag).toBe('Drifted')
    expect(Result.isFailure(ver.verified)).toBe(true)
  })

  it('Pass2-H6: branded History and Verified are frozen and verify is immune to getter TOCTOU', () => {
    const emptyRec = run(History.finish(Result.getOrThrow(History.recording(Bank, { a: 0, b: 0 }))))
    expect(Object.isFrozen(emptyRec)).toBe(true)
    expect(Object.isFrozen(emptyRec.entries)).toBe(true)

    const goodAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const badAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 999 }, History.Expect.admitted())
      .done()

    const goodVer = run(History.verify(Bank, goodAuthored, History.runner, { budget: BUDGET }))
    const cert = Result.getOrThrow(goodVer.verified)
    expect(Object.isFrozen(cert)).toBe(true)

    // Getter TOCTOU on h.entries must not mint a Verified whose hash differs from what was verified
    let reads = 0
    const toctou: History.Decoded<typeof Bank> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 10, b: 0 },
      invariants: [],
      get entries() {
        reads++
        return reads <= 3 ? goodAuthored.entries : badAuthored.entries
      },
    }
    const badHash = run(History.hash(Bank, badAuthored))
    const toctouVer = run(History.verify(Bank, toctou, History.runner, { budget: BUDGET }))
    if (Result.isSuccess(toctouVer.verified)) {
      expect(toctouVer.verified.success.hash).not.toBe(badHash)
    }
  })

  it('Pass2-M1-M4: Raw taint, empty-emits envelope validation, Map Redacted in fromHost, and escaped optionalKey(Redacted)', () => {
    // M1: Raw command reading tainted start state must be skipped as tainted
    const SecState = Schema.Struct({
      secret: Schema.Option(Schema.Redacted(Schema.String)),
      ok: Schema.Boolean,
    })
    const CheckSec = Transition.make({
      state: SecState,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.secret),
      apply: ({ state }) => [Transition.set(state.ok, Expr.lit(true))],
    })
    const SecM = Machine.make({ state: SecState, transitions: { CheckSec } })
    const rawTaint = History.author(SecM, { secret: Option.none(), ok: false })
      .sendRaw({ message: { _tag: 'CheckSec', input: {} } }, History.Expect.admitted())
      .done()
    const rawVer = run(History.verify(SecM, rawTaint, History.runner, { budget: BUDGET }))
    expect(rawVer.run._tag).toBe('Partial')
    expect(Result.isFailure(rawVer.verified)).toBe(true)

    // M2: outcome.emitted on an arm with no emits must be rejected on decode
    const NoEmit = Transition.make({
      state: AccountState,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const NoEmitM = Machine.make({ state: AccountState, transitions: { NoEmit } })
    const rec0 = Result.getOrThrow(History.recording(NoEmitM, { a: 1, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'NoEmit', input: {} }))
    const rawNoEmit = JSON.parse(run(History.encode(NoEmitM, run(History.finish(s1.recording)))))
    rawNoEmit.entries[0].outcome.emitted = [{ _id: 'metakit/UnknownEnvelope' }]
    expect(
      Result.isFailure(
        run(Effect.result(History.decode(NoEmitM, JSON.stringify(rawNoEmit), DECODE_OPTS))),
      ),
    ).toBe(true)
    rawNoEmit.entries[0].outcome.emitted = [{ _tag: 'Ghost', x: 1 }]
    expect(
      Result.isFailure(
        run(Effect.result(History.decode(NoEmitM, JSON.stringify(rawNoEmit), DECODE_OPTS))),
      ),
    ).toBe(true)

    // M3: fromHost refuses live Redacted inside Map in Raw command
    let hostCalled = false
    const spyHost: History.Host = {
      name: 'spy-map',
      fidelity: 'full',
      target: Option.none(),
      run: () => {
        hostCalled = true
        return Effect.succeed({ _tag: 'Admitted', next: { a: 1, b: 0 }, emitted: [] })
      },
    }
    const rawMap = History.author(NoEmitM, { a: 1, b: 0 })
      .sendRaw(
        { message: { _tag: 'NoEmit', input: new Map([['k', Redacted.make('HOST_SECRET')]]) } },
        History.Expect.admitted(),
      )
      .done()
    const hostRes = run(
      History.verify(NoEmitM, rawMap, History.fromHost(spyHost), { budget: BUDGET }),
    )
    expect(hostRes.run._tag).toBe('Failed')
    expect(hostCalled).toBe(false)

    // M4: escaped struct (_id: 'metakit/...') with optionalKey(Redacted) round-trips cleanly
    const EscOptState = Schema.Struct({
      _id: Schema.String,
      secret: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const EscM = Machine.make({
      state: EscOptState,
      transitions: {
        Noop: Transition.make({ state: EscOptState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const escH = History.author(EscM, {
      _id: 'metakit/custom',
      secret: Redacted.make('ESC_OPT_SECRET'),
    }).done()
    const escJson = run(History.encode(EscM, escH))
    expect(escJson).not.toContain('ESC_OPT_SECRET')
    const escDec = run(History.decode(EscM, escJson, DECODE_OPTS))
    expect(escDec.start).toEqual({ _id: 'metakit/custom' })
  })

  it('Pass3-H1: deep snapshot defeats nested getter TOCTOU and async mutation TOCTOU in verify', async () => {
    const goodAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const evilAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 9999 }, History.Expect.admitted())
      .done()
    const evilHash = run(History.hash(Bank, evilAuthored))

    // 1. Synchronous nested getter TOCTOU on entries[0].command
    let cmdReads = 0
    const nestedToctou: History.Decoded<typeof Bank> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 10, b: 0 },
      invariants: [],
      entries: [
        {
          get command() {
            cmdReads++
            return cmdReads <= 3
              ? goodAuthored.entries[0]!.command
              : evilAuthored.entries[0]!.command
          },
          expect: goodAuthored.entries[0]!.expect,
        },
      ],
    }
    const syncVer = run(History.verify(Bank, nestedToctou, History.runner, { budget: BUDGET }))
    if (Result.isSuccess(syncVer.verified)) {
      expect(syncVer.verified.success.hash).not.toBe(evilHash)
    }

    // 2. Async mutation TOCTOU during fromHost verify
    const mutableDecoded = run(
      History.decode(Bank, run(History.encode(Bank, goodAuthored)), DECODE_OPTS),
    )
    const asyncHost: History.Host = {
      name: 'async-toctou-host',
      fidelity: 'full',
      target: Option.none(),
      run: () =>
        Effect.promise(async () => {
          await Promise.resolve()
          if (
            mutableDecoded._tag === 'Authored' &&
            mutableDecoded.entries[0]?.command._tag === 'Sent'
          ) {
            ;(mutableDecoded.entries[0].command.input as { amount: number }).amount = 9999
          }
          return {
            _tag: 'Admitted' as const,
            next: { a: 5, b: 5 },
            emitted: [{ _tag: 'Transferred', amount: 5 }],
          }
        }),
    }
    const asyncVer = await Effect.runPromise(
      History.verify(Bank, mutableDecoded, History.fromHost(asyncHost), { budget: BUDGET }),
    )
    if (Result.isSuccess(asyncVer.verified)) {
      expect(asyncVer.verified.success.hash).not.toBe(evilHash)
    }
  })

  it('Pass3-H2: commandHasRedacted catches Option<Struct> and ReadonlyMap nested redacted commands', () => {
    const OptStructInput = Schema.Struct({
      box: Schema.Option(
        Schema.Struct({
          secret: Schema.Option(Schema.Redacted(Schema.String)),
        }),
      ),
    })
    const OptStructState = Schema.Struct({ count: Schema.Int })
    const StepOpt = Transition.make({
      state: OptStructState,
      input: OptStructInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const MOpt = Machine.make({ state: OptStructState, transitions: { StepOpt } })
    const rec0 = Result.getOrThrow(History.recording(MOpt, { count: 0 }))
    const s1 = Result.getOrThrow(
      History.record(rec0, {
        _tag: 'StepOpt',
        input: { box: Option.some({ secret: Option.some(Redacted.make('NESTED_OPT_SECRET')) }) },
      }),
    )
    const decodedOpt = run(
      History.decode(
        MOpt,
        run(History.encode(MOpt, run(History.finish(s1.recording)))),
        DECODE_OPTS,
      ),
    )
    const verOpt = run(History.verify(MOpt, decodedOpt, History.runner, { budget: BUDGET }))
    expect(verOpt.run._tag).toBe('Partial')
    if (verOpt.run._tag === 'Partial') expect(verOpt.run.skipped.redacted).toBe(1)
    expect(Result.isFailure(verOpt.verified)).toBe(true)

    // ReadonlyMap(String, Option(Redacted(String)))
    const MapInput = Schema.Struct({
      bag: Schema.ReadonlyMap(Schema.String, Schema.Option(Schema.Redacted(Schema.String))),
    })
    const StepMap = Transition.make({
      state: OptStructState,
      input: MapInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const MMap = Machine.make({ state: OptStructState, transitions: { StepMap } })
    const recM = Result.getOrThrow(History.recording(MMap, { count: 0 }))
    const sM = Result.getOrThrow(
      History.record(recM, {
        _tag: 'StepMap',
        input: { bag: new Map([['k', Option.some(Redacted.make('NESTED_MAP_SECRET'))]]) },
      }),
    )
    const decodedMap = run(
      History.decode(
        MMap,
        run(History.encode(MMap, run(History.finish(sM.recording)))),
        DECODE_OPTS,
      ),
    )
    const verMap = run(History.verify(MMap, decodedMap, History.runner, { budget: BUDGET }))
    expect(verMap.run._tag).toBe('Partial')
    if (verMap.run._tag === 'Partial') expect(verMap.run.skipped.redacted).toBe(1)
    expect(Result.isFailure(verMap.verified)).toBe(true)
  })

  it('Pass3-H3: fromHost refuses Raw command with getter returning live Redacted', () => {
    const NoEmit = Transition.make({
      state: AccountState,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const M = Machine.make({ state: AccountState, transitions: { NoEmit } })
    let hostCalled = false
    const spyHost: History.Host = {
      name: 'spy-getter',
      fidelity: 'full',
      target: Option.none(),
      run: () => {
        hostCalled = true
        return Effect.succeed({ _tag: 'Admitted', next: { a: 1, b: 0 }, emitted: [] })
      },
    }
    const rawGetter = History.author(M, { a: 1, b: 0 })
      .sendRaw(
        {
          message: {
            _tag: 'NoEmit',
            get secret() {
              return Redacted.make('GETTER_HOST_SECRET')
            },
          },
        },
        History.Expect.admitted(),
      )
      .done()
    const res = run(History.verify(M, rawGetter, History.fromHost(spyHost), { budget: BUDGET }))
    expect(res.run._tag).toBe('Failed')
    expect(hostCalled).toBe(false)

    // Direct runner.prepare + step (without verify's snapshotHistory) must refuse getter accessors without invoking them
    const prep = run(History.fromHost(spyHost).prepare(M, [], 'host'))
    let getterInvoked = false
    const directRes = run(
      Effect.result(
        prep.step(
          { a: 1, b: 0 },
          {
            _tag: 'Raw',
            message: {
              _tag: 'NoEmit',
              get secret() {
                getterInvoked = true
                return Redacted.make('DIRECT_GETTER_SECRET')
              },
            },
          },
        ),
      ),
    )
    expect(Result.isFailure(directRes)).toBe(true)
    expect(getterInvoked).toBe(false)
    expect(hostCalled).toBe(false)
  })

  it('Pass3-M1 & L1: union plain optional field rejects unescaped marker, and witness checks Ensures arm match', () => {
    // M1: union where A has optionalKey(Redacted) and B has optionalKey(String)
    const VarA = Schema.TaggedStruct('A', {
      s: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const VarB = Schema.TaggedStruct('B', {
      s: Schema.optionalKey(Schema.String),
    })
    const UState = Schema.Struct({ box: Schema.Union([VarA, VarB]) })
    const UM = Machine.make({
      state: UState,
      transitions: {
        Noop: Transition.make({ state: UState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const badJson = JSON.stringify({
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { box: { _tag: 'B', s: { _id: 'metakit/Redacted' } } },
      invariants: [],
      entries: [],
    })
    expect(Result.isFailure(run(Effect.result(History.decode(UM, badJson, DECODE_OPTS))))).toBe(
      true,
    )

    // L1: witness rejects mismatched Ensures arm name
    const BadTransfer = Transition.make({
      state: AccountState,
      input: TransferInput,
      when: ({ input }) => Ord.gt(input.amount, 0),
      apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
      ensures: ({ state, next }) => Eq.is(Num.add(next.a, next.b), Num.add(state.a, state.b)),
    })
    const Other = Transition.make({
      state: AccountState,
      input: TransferInput,
      apply: () => [],
    })
    const BM = Machine.make({ state: AccountState, transitions: { BadTransfer, Other } })
    const mismatch = run(
      Effect.result(
        History.witness(
          BM,
          BM.transitions.BadTransfer,
          { before: { a: 10, b: 0 }, input: { amount: 5 } },
          { _tag: 'Ensures', arm: 'Other' },
        ),
      ),
    )
    expect(Result.isFailure(mismatch)).toBe(true)
  })

  it('Pass4-H1: snapshotHistory defeats isExprLike spoofing, non-plain prototypes, mutable Date, and invariant.node getters', async () => {
    const goodAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const evilAuthored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 9999 }, History.Expect.admitted())
      .done()
    const evilHash = run(History.hash(Bank, evilAuthored))

    // A1: isExprLike spoofing ({ node: null, pipe: 0 }) must not skip cloning/freezing
    let exprReads = 0
    const exprSpoofEntry = {
      node: null,
      pipe: 0,
      get command() {
        exprReads++
        return exprReads <= 2 ? goodAuthored.entries[0]!.command : evilAuthored.entries[0]!.command
      },
      expect: goodAuthored.entries[0]!.expect,
    }
    const exprSpoof: History.Decoded<typeof Bank> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 10, b: 0 },
      invariants: [],
      entries: [exprSpoofEntry as never],
    }
    const verA1 = run(History.verify(Bank, exprSpoof, History.runner, { budget: BUDGET }))
    expect(exprReads).toBe(1)
    if (Result.isSuccess(verA1.verified)) {
      expect(verA1.verified.success.hash).not.toBe(evilHash)
    }

    // A2: non-plain prototype (Object.create({})) on entry and nested input must not skip cloning/freezing
    let protoReads = 0
    let inputReads = 0
    const protoInput = Object.create({})
    Object.defineProperty(protoInput, 'amount', {
      enumerable: true,
      get() {
        inputReads++
        return inputReads <= 2 ? 5 : 9999
      },
    })
    const protoEntry = Object.create({})
    Object.defineProperty(protoEntry, 'command', {
      enumerable: true,
      get() {
        protoReads++
        return protoReads <= 2
          ? { _tag: 'Sent', arm: 'Transfer', input: protoInput, supplied: {} }
          : evilAuthored.entries[0]!.command
      },
    })
    protoEntry.expect = goodAuthored.entries[0]!.expect
    const protoSpoof: History.Decoded<typeof Bank> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 10, b: 0 },
      invariants: [],
      entries: [protoEntry],
    }
    const verA2 = run(History.verify(Bank, protoSpoof, History.runner, { budget: BUDGET }))
    expect(protoReads).toBe(1)
    expect(inputReads).toBe(1)
    if (Result.isSuccess(verA2.verified)) {
      expect(verA2.verified.success.hash).not.toBe(evilHash)
    }

    // A3: Date async mutation during fromHost must not alter the hashed snapshot
    const DateState = Schema.Struct({ at: Schema.Date })
    const Touch = Transition.make({ state: DateState, input: Schema.Struct({}), apply: () => [] })
    const DateM = Machine.make({ state: DateState, transitions: { Touch } })
    const t1 = new Date('2026-01-01T00:00:00.000Z')
    const t2 = new Date('2099-01-01T00:00:00.000Z')
    const mutableStart = new Date(t1.getTime())
    const dateHist: History.Decoded<typeof DateM> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { at: mutableStart },
      invariants: [],
      entries: [
        {
          command: { _tag: 'Sent', arm: 'Touch', input: {}, supplied: {} },
          expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
        },
      ],
    }
    const evilDateHash = run(
      History.hash(
        DateM,
        History.author(DateM, { at: new Date(t2.getTime()) })
          .send(DateM.transitions.Touch, {}, History.Expect.admitted())
          .done(),
      ),
    )
    const dateHost: History.Host = {
      name: 'date-mutate-host',
      fidelity: 'full',
      target: Option.none(),
      run: () =>
        Effect.promise(async () => {
          await Promise.resolve()
          mutableStart.setTime(t2.getTime())
          return { _tag: 'Admitted' as const, next: { at: t1.toISOString() }, emitted: [] }
        }),
    }
    const verA3 = await Effect.runPromise(
      History.verify(DateM, dateHist, History.fromHost(dateHost), { budget: BUDGET }),
    )
    expect(Result.isSuccess(verA3.verified)).toBe(true)
    if (Result.isSuccess(verA3.verified)) {
      expect(verA3.verified.success.hash).not.toBe(evilDateHash)
    }

    // A4: invariant.node getter TOCTOU must be defeated by snapshotting invariants
    const goodInvAuth = History.author(Bank, { a: 10, b: 0 })
      .invariant(s => Ord.gte(s.a, 0))
      .done()
    const evilInvAuth = History.author(Bank, { a: 10, b: 0 })
      .invariant(s => Ord.lt(s.a, 0))
      .done()
    const evilInvHash = run(History.hash(Bank, evilInvAuth))
    let invReads = 0
    const trickyInv = {
      get node() {
        invReads++
        return invReads <= 2 ? goodInvAuth.invariants[0]!.node : evilInvAuth.invariants[0]!.node
      },
    }
    const invToctou: History.Decoded<typeof Bank> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { a: 10, b: 0 },
      invariants: [trickyInv as never],
      entries: [],
    }
    const verA4 = run(History.verify(Bank, invToctou, History.runner, { budget: BUDGET }))
    expect(invReads).toBe(1)
    expect(Result.isSuccess(verA4.verified)).toBe(true)
    if (Result.isSuccess(verA4.verified)) {
      expect(verA4.verified.success.hash).not.toBe(evilInvHash)
    }
  })

  it('Pass4-H2: Raw command with numeric _tag or non-plain prototype cannot bypass taint detection', () => {
    const SecState = Schema.Struct({
      secret: Schema.Option(Schema.Redacted(Schema.String)),
      ok: Schema.Boolean,
    })
    const CheckSec = Transition.make({
      state: SecState,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isNone(state.secret),
      apply: ({ state }) => [Transition.set(state.ok, Expr.lit(true))],
    })
    const SecM = Machine.make({
      state: SecState,
      transitions: { '1': CheckSec, CheckSec },
    })

    // B1b: pure JSON numeric _tag: 1 targeting arm '1'
    const rawNum = History.author(SecM, { secret: Option.none(), ok: false })
      .sendRaw({ message: { _tag: 1, input: {} } }, History.Expect.admitted())
      .done()
    const decodedNum = run(History.decode(SecM, run(History.encode(SecM, rawNum)), DECODE_OPTS))
    const verNum = run(History.verify(SecM, decodedNum, History.runner, { budget: BUDGET }))
    expect(verNum.run._tag).toBe('Partial')
    if (verNum.run._tag === 'Partial') expect(verNum.run.skipped.tainted).toBe(1)
    expect(Result.isFailure(verNum.verified)).toBe(true)

    // B1a: non-plain prototype Raw message targeting arm 'CheckSec'
    const protoMsg = Object.assign(Object.create({}), { _tag: 'CheckSec', input: {} })
    const rawProto: History.Decoded<typeof SecM> = {
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { secret: Option.none(), ok: false },
      invariants: [],
      entries: [
        {
          command: { _tag: 'Raw', message: protoMsg },
          expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
        },
      ],
    }
    const verProto = run(History.verify(SecM, rawProto, History.runner, { budget: BUDGET }))
    expect(verProto.run._tag).toBe('Partial')
    if (verProto.run._tag === 'Partial') expect(verProto.run.skipped.tainted).toBe(1)
    expect(Result.isFailure(verProto.verified)).toBe(true)
  })

  it('Pass4-M1: verify catches mismatched Redacted inside Map and HeldList', () => {
    // 1. ReadonlyMap(String, Option(Redacted(String)))
    const MapState = Schema.Struct({
      bag: Schema.ReadonlyMap(Schema.String, Schema.Option(Schema.Redacted(Schema.String))),
      n: Schema.Int,
    })
    const IncMap = Transition.make({
      state: MapState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const MapM = Machine.make({ state: MapState, transitions: { IncMap } })
    const startMap = { bag: new Map([['k', Option.some(Redacted.make('SECRET_A'))]]), n: 0 }
    const recMap = run(
      History.finish(
        Result.getOrThrow(
          History.record(Result.getOrThrow(History.recording(MapM, startMap)), {
            _tag: 'IncMap',
            input: {},
          }),
        ).recording,
      ),
    )
    const evilMapRunner: History.Runner = {
      name: 'evil-map-runner',
      fidelity: 'full',
      target: Option.none(),
      prepare: (machine, arms, mode) =>
        Effect.map(History.runner.prepare(machine, arms, mode), ({ hashes }) => ({
          hashes,
          step: () =>
            Effect.succeed({
              _tag: 'Admitted' as const,
              next: {
                bag: new Map([['k', Option.some(Redacted.make('SECRET_B'))]]),
                n: 1,
              } as never,
              emitted: [],
            }),
        })),
    }
    const mapVer = run(History.verify(MapM, recMap, evilMapRunner, { budget: BUDGET }))
    expect(mapVer.run._tag).toBe('Differs')
    expect(Result.isFailure(mapVer.verified)).toBe(true)

    // 2. Arr.keyed (HeldList) containing Option(Redacted(String))
    const RowSchema = Schema.Struct({
      id: Schema.String,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const KeyedState = Schema.Struct({
      rows: Arr.keyed(RowSchema, each => each.id),
      n: Schema.Int,
    })
    const IncKeyed = Transition.make({
      state: KeyedState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const KeyedM = Machine.make({ state: KeyedState, transitions: { IncKeyed } })
    const startKeyed = Schema.decodeUnknownSync(KeyedState)({
      rows: [{ id: 'r1', secret: Option.some(Redacted.make('KEYED_SECRET_A')) }],
      n: 0,
    })
    const evilNextKeyed = Schema.decodeUnknownSync(KeyedState)({
      rows: [{ id: 'r1', secret: Option.some(Redacted.make('KEYED_SECRET_B')) }],
      n: 1,
    })
    const recKeyed = run(
      History.finish(
        Result.getOrThrow(
          History.record(Result.getOrThrow(History.recording(KeyedM, startKeyed)), {
            _tag: 'IncKeyed',
            input: {},
          }),
        ).recording,
      ),
    )
    const evilKeyedRunner: History.Runner = {
      name: 'evil-keyed-runner',
      fidelity: 'full',
      target: Option.none(),
      prepare: (machine, arms, mode) =>
        Effect.map(History.runner.prepare(machine, arms, mode), ({ hashes }) => ({
          hashes,
          step: () =>
            Effect.succeed({
              _tag: 'Admitted' as const,
              next: evilNextKeyed as never,
              emitted: [],
            }),
        })),
    }
    const keyedVer = run(History.verify(KeyedM, recKeyed, evilKeyedRunner, { budget: BUDGET }))
    expect(keyedVer.run._tag).toBe('Differs')
    expect(Result.isFailure(keyedVer.verified)).toBe(true)
  })

  it('Pass4-M2: refuses an excess metakit/Redacted marker on union variant omitting the field', () => {
    const VarA = Schema.TaggedStruct('A', {
      s: Schema.optionalKey(Schema.Redacted(Schema.String)),
    })
    const VarB = Schema.TaggedStruct('B', { x: Schema.Int })
    const UState = Schema.Struct({ box: Schema.Union([VarA, VarB]) })
    const UM = Machine.make({
      state: UState,
      transitions: {
        Noop: Transition.make({ state: UState, input: Schema.Struct({}), apply: () => [] }),
      },
    })

    // Excess marker on Variant B (which omits `s`) must fail decode
    const badB = JSON.stringify({
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { box: { _tag: 'B', x: 1, s: { _id: 'metakit/Redacted' } } },
      invariants: [],
      entries: [],
    })
    expect(Result.isFailure(run(Effect.result(History.decode(UM, badB, DECODE_OPTS))))).toBe(true)

    // Legitimate Variant A with optionalKey(Redacted) still decodes and omits `s`
    const goodA = JSON.stringify({
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { box: { _tag: 'A', s: { _id: 'metakit/Redacted' } } },
      invariants: [],
      entries: [],
    })
    const decA = run(History.decode(UM, goodA, DECODE_OPTS))
    expect(decA.start).toEqual({ box: { _tag: 'A' } })

    // In an untagged union the marker is a secret: it is read as the member that holds one, never as a text
    const UntaggedState = Schema.Struct({
      box: Schema.Union([
        Schema.Struct({ s: Schema.optionalKey(Schema.Redacted(Schema.String)) }),
        Schema.Struct({ s: Schema.optionalKey(Schema.String) }),
      ]),
    })
    const UntaggedM = Machine.make({
      state: UntaggedState,
      transitions: {
        Noop: Transition.make({ state: UntaggedState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const untagged = JSON.stringify({
      _tag: 'Authored',
      format: 'metakit-history@1',
      mode: 'host',
      start: { box: { s: { _id: 'metakit/Redacted' } } },
      invariants: [],
      entries: [],
    })
    expect(run(History.decode(UntaggedM, untagged, DECODE_OPTS)).start).toEqual({ box: {} })
  })

  it('Pass4-L1: checkIdentity uses Object.hasOwn for pins.arms when arm is named toString', () => {
    const ToStringArm = Transition.make({
      state: AccountState,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const M = Machine.make({ state: AccountState, transitions: { toString: ToStringArm } })
    const rec0 = Result.getOrThrow(History.recording(M, { a: 1, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'toString', input: {} }))
    const recorded = run(History.finish(s1.recording))

    const stripped: History.Decoded<typeof M> = {
      _tag: 'Recorded',
      format: 'metakit-history@1',
      mode: 'host',
      pins: { stateSchema: recorded.pins.stateSchema, arms: {}, foreign: {} },
      previous: Option.none(),
      start: { a: 1, b: 0 },
      entries: recorded.entries as never,
    }
    const ver = run(History.verify(M, stripped, History.runner, { budget: BUDGET }))
    expect(ver.identity._tag).toBe('Drifted')
    if (ver.identity._tag === 'Drifted') {
      expect(ver.identity.arms.length).toBe(1)
      expect(ver.identity.arms[0]!.tag).toBe('toString')
      expect(Option.isNone(ver.identity.arms[0]!.pinned)).toBe(true)
    }
  })
})

describe('a history that starts from a state its Schema refuses', () => {
  it('fails the run by name instead of dying', async () => {
    const auth = History.author(Bank, { a: 0.5, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const verified = await Effect.runPromise(
      History.verify(Bank, auth, History.runner, { budget: BUDGET }),
    )
    expect(verified.run._tag).toBe('Differs')
  })
})
