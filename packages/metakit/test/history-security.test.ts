import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Machine from '../src/machine.js'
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

    const forged = Object.assign(Object.create(anyBranded), decoded)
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
    expect(rejRes.run).toEqual({ _tag: 'Exceeded', budget: 'steps', entry: 2 })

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
    expect(wRes.run).toEqual({ _tag: 'Exceeded', budget: 'evaluations', entry: 0 })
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
})
