import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Str from '../src/ops/str.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import { refusal } from '../src/passes/error.js'
import * as Transition from '../src/transition.js'
import { Segment } from '../src/storedPath.js'
import { Origin, Why } from '../src/transitionStep.js'
import * as History from '../src/history.js'

const AccountState = Schema.Struct({
  a: Schema.Int,
  b: Schema.Int,
})

const TransferInput = Schema.Struct({
  amount: Schema.Int,
})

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

const Bank = Machine.make({
  state: AccountState,
  transitions: { Transfer },
})

const BUDGET: History.VerifyBudget = { steps: 100, evaluations: 100 }
const DECODE_OPTS: History.DecodeOptions = { maxBytes: 100_000, maxDepth: 32 }

const run = <A, E>(eff: Effect.Effect<A, E>): A => Effect.runSync(eff)

describe('History: transfer between two accounts', () => {
  const transfer = History.author(Bank, { a: 10, b: 0 })
    .send(
      Bank.transitions.Transfer,
      { amount: 5 },
      History.Expect.admitted(({ next }) => Eq.is(next.a, 5)),
    )
    .done()

  it('uses one runner answer for the expectation and the next state', () => {
    let reads = 0
    const runner: History.Runner = {
      ...History.runner,
      prepare: (machine, arms, mode) =>
        Effect.map(History.runner.prepare(machine, arms, mode), prepared => ({
          ...prepared,
          step: (state, command) =>
            Effect.map(prepared.step(state, command), answer => {
              if (answer._tag === 'Refused') return answer
              return {
                ...answer,
                get next() {
                  if (++reads > 1) throw new Error('read twice')
                  return answer.next
                },
              }
            }),
        })),
    }
    expect(History.passed(run(History.verify(Bank, transfer, runner)))).toBe(true)
    expect(reads).toBe(1)
  })

  it.each([
    ['missing answer', Effect.succeed(undefined)],
    ['missing failure', Effect.fail(null)],
    ['unknown answer', Effect.succeed({ _tag: 'Unexpected' })],
  ] as const)('reports a runner’s %s without verifying', (_, result) => {
    const runner: History.Runner = {
      ...History.runner,
      prepare: (machine, arms, mode) =>
        // @ts-expect-error a JavaScript runner can break its contract
        Effect.map(History.runner.prepare(machine, arms, mode), ({ hashes }) => ({
          hashes,
          step: () => result,
        })),
    }
    const report = run(History.verify(Bank, transfer, runner))
    expect(report.run).toEqual({ _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
    expect(Result.isFailure(report.verified)).toBe(true)
  })

  it('verifies an authored history on the reference and on a state-only runner', () => {
    const transfers = History.author(Bank, { a: 10, b: 0 })
      .invariant(s => Ord.gte(s.a, 0))
      .send(
        Bank.transitions.Transfer,
        { amount: 5 },
        History.Expect.admitted(({ next }) => Bool.and(Eq.is(next.a, 5), Eq.is(next.b, 5))),
      )
      .send(
        Bank.transitions.Transfer,
        { amount: 20 },
        History.Expect.refused(History.WhyWire.cases.Guard),
      )
      .done()

    const refRes = run(History.verify(Bank, transfers, History.runner, { budget: BUDGET }))
    expect(refRes.identity._tag).toBe('Unpinned')
    expect(refRes.run._tag).toBe('Agreed')
    if (refRes.run._tag === 'Agreed') {
      expect(refRes.run.compared).toBe(2)
      expect(refRes.run.reached.admitted).toBe(1)
      expect(refRes.run.reached.refused['Guard']).toBe(1)
    }
    expect(History.passed(refRes)).toBe(true)
    expect(Result.isSuccess(refRes.verified)).toBe(true)

    const stateOnlyRunner: History.Runner = {
      ...History.runner,
      name: 'state-only-sim',
      fidelity: 'state-only',
    }
    const soRes = run(History.verify(Bank, transfers, stateOnlyRunner, { budget: BUDGET }))
    expect(soRes.run._tag).toBe('Agreed')
    expect(History.passed(soRes)).toBe(false)
    expect(Result.isFailure(soRes.verified)).toBe(true)
  })

  it('records, replays, cuts, adopts, and detects drift when a guard changes', () => {
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const step1 = Result.getOrThrow(
      History.record(rec0, { _tag: 'Transfer', input: { amount: 5 } }),
    )
    expect(Result.isSuccess(step1.result)).toBe(true)
    const step2 = Result.getOrThrow(
      History.record(step1.recording, { _tag: 'Transfer', input: { amount: 20 } }),
    )
    expect(Result.isFailure(step2.result)).toBe(true)

    const recorded = run(History.finish(step2.recording))

    const verified = run(History.verify(Bank, recorded, History.runner, { budget: BUDGET }))
    expect(verified.identity._tag).toBe('Pinned')
    expect(verified.run._tag).toBe('Agreed')
    expect(History.passed(verified)).toBe(true)

    const replayed = Result.getOrThrow(History.replay(Bank, recorded))
    expect(replayed).toEqual({ a: 5, b: 5 })

    const cut1 = Result.getOrThrow(History.cut(Bank, recorded, 1))
    expect(cut1.start).toEqual({ a: 5, b: 5 })
    expect(cut1.entries.length).toBe(1)
    expect(Result.isFailure(History.cut(Bank, recorded, -1))).toBe(true)
    expect(Result.isFailure(History.cut(Bank, recorded, 5))).toBe(true)

    const recChained = Result.getOrThrow(
      History.recording(
        Bank,
        { a: 5, b: 5 },
        {
          previous: Option.some(run(History.hash(Bank, Result.getOrThrow(verified.verified)))),
        },
      ),
    )
    const chained = run(History.finish(recChained))
    const chainedReplay = History.replay(Bank, chained)
    expect(Result.isFailure(chainedReplay)).toBe(true)
    if (Result.isFailure(chainedReplay)) {
      expect(chainedReplay.failure.reason).toBe('has-previous')
    }

    const adopted = Result.getOrThrow(History.adopt(recorded))
    expect(adopted._tag).toBe('Authored')
    const adoptedVer = run(History.verify(Bank, adopted, History.runner, { budget: BUDGET }))
    expect(adoptedVer.identity._tag).toBe('Unpinned')
    expect(adoptedVer.run._tag).toBe('Agreed')
    expect(History.passed(adoptedVer)).toBe(true)

    const TransferEdited = Transition.make({
      state: AccountState,
      input: TransferInput,
      when: ({ state, input }) => Bool.and(Ord.gt(input.amount, 1), Ord.gte(state.a, input.amount)),
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.sub(state.a, input.amount)),
        Transition.set(state.b, Num.add(state.b, input.amount)),
      ],
      emits: ({ input }) => [Transition.emit('Transferred', { amount: input.amount })],
    })
    const BankEdited = Machine.make({
      state: AccountState,
      transitions: { Transfer: TransferEdited },
    })
    const drifted = run(History.verify(BankEdited, recorded, History.runner, { budget: BUDGET }))
    expect(drifted.identity._tag).toBe('Drifted')
    if (drifted.identity._tag === 'Drifted') {
      expect(drifted.identity.arms.map(a => a.tag)).toContain('Transfer')
    }
    expect(History.passed(drifted)).toBe(false)

    const EmptyBank = Machine.make({ state: AccountState, transitions: {} })
    const missing = run(History.verify(EmptyBank, recorded, History.runner, { budget: BUDGET }))
    expect(missing.run._tag).toBe('Missing')
    if (missing.run._tag === 'Missing') {
      expect(missing.run.arm).toBe('Transfer')
    }
  })

  it('stops at the first differing entry and compares emitted records and refusal fields', () => {
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'Transfer', input: { amount: 5 } }))
    const s2 = Result.getOrThrow(
      History.record(s1.recording, { _tag: 'Transfer', input: { amount: 2 } }),
    )
    const recorded = run(History.finish(s2.recording))

    const json = run(History.encode(Bank, recorded))
    const raw = JSON.parse(json)
    raw.entries[0].outcome.emitted[0].amount = 999
    const decoded = run(History.decode(Bank, JSON.stringify(raw), DECODE_OPTS))
    const res = run(History.verify(Bank, decoded, History.runner, { budget: BUDGET }))
    expect(res.run._tag).toBe('Differs')
    if (res.run._tag === 'Differs') {
      expect(res.run.entry).toBe(0)
      expect(res.run.fields[0]?._tag).toBe('Emitted')
    }

    const wrongRefusal = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 20 }, History.Expect.refused('Input'))
      .done()
    const wrRes = run(History.verify(Bank, wrongRefusal, History.runner, { budget: BUDGET }))
    expect(wrRes.run._tag).toBe('Differs')
    if (wrRes.run._tag === 'Differs') {
      expect(wrRes.run.entry).toBe(0)
      expect(wrRes.run.fields[0]?._tag).toBe('Refusal')
    }

    const badStart = History.author(Bank, { a: -5, b: 0 })
      .invariant(s => Ord.gte(s.a, 0))
      .done()
    const bsRes = run(History.verify(Bank, badStart, History.runner, { budget: BUDGET }))
    expect(bsRes.run._tag).toBe('Differs')
    if (bsRes.run._tag === 'Differs') {
      expect(bsRes.run.entry).toBe('start')
      expect(bsRes.run.fields[0]?._tag).toBe('Invariant')
    }
  })

  it('round-trips JSON with a stable hash independent of whitespace formatting', () => {
    const authored = History.author(Bank, { a: 10, b: 0 })
      .send(
        Bank.transitions.Transfer,
        { amount: 3 },
        History.Expect.admitted(({ next }) => Eq.is(next.a, 7)),
      )
      .sendRaw(
        { message: { _tag: 'Transfer', input: { amount: 'bad' } } },
        History.Expect.refused('Input'),
      )
      .done()

    const compact = run(History.encode(Bank, authored))
    const pretty = run(History.encode(Bank, authored, { space: 2 }))
    const decCompact = run(History.decode(Bank, compact, DECODE_OPTS))
    const decPretty = run(History.decode(Bank, pretty, DECODE_OPTS))

    const hOrig = run(History.hash(Bank, authored))
    const hCompact = run(History.hash(Bank, decCompact))
    const hPretty = run(History.hash(Bank, decPretty))
    expect(hCompact).toBe(hOrig)
    expect(hPretty).toBe(hOrig)

    const ver = run(History.verify(Bank, decPretty, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Agreed')
    expect(History.passed(ver)).toBe(true)
  })
})

describe('History: Rejected entries, budgets, decode limits, and unsupported runners', () => {
  it('records step-1 refusals as Rejected with no place, skips them on verify, and refuses adopt', () => {
    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const s1 = Result.getOrThrow(
      History.record(rec0, { _tag: 'Transfer', input: { amount: 'not-a-number' } }),
    )
    expect(Result.isFailure(s1.result)).toBe(true)
    const s2 = Result.getOrThrow(
      History.record(s1.recording, { _tag: 'Transfer', input: { amount: 4 } }),
    )
    const recorded = run(History.finish(s2.recording))

    expect(recorded.entries[0]?.command._tag).toBe('Rejected')
    expect(Result.isFailure(History.adopt(recorded))).toBe(true)

    const ver = run(History.verify(Bank, recorded, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Partial')
    if (ver.run._tag === 'Partial') {
      expect(ver.run.skipped.rejected).toBe(1)
      expect(ver.run.compared).toBe(1)
    }
    expect(History.passed(ver)).toBe(false)
  })

  it('enforces byte-length, nesting-depth, format, and write-place limits on decode', () => {
    const authored = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const json = run(History.encode(Bank, authored))

    const tooLong = run(Effect.result(History.decode(Bank, json, { maxBytes: 10, maxDepth: 32 })))
    expect(Result.isFailure(tooLong)).toBe(true)
    if (Result.isFailure(tooLong)) {
      expect(tooLong.failure._tag === 'HistoryDecodeError' && tooLong.failure.phase).toBe('bytes')
    }

    // Three bytes a character: as many characters as the limit, and more bytes.
    const wide = `"${'€'.repeat(10)}"`
    const tooWide = run(Effect.result(History.decode(Bank, wide, { maxBytes: 12, maxDepth: 32 })))
    expect(tooWide).toMatchObject({ failure: { phase: 'bytes' } })

    const tooDeep = run(
      Effect.result(History.decode(Bank, json, { maxBytes: 100_000, maxDepth: 2 })),
    )
    expect(Result.isFailure(tooDeep)).toBe(true)
    if (Result.isFailure(tooDeep)) {
      expect(tooDeep.failure._tag === 'HistoryDecodeError' && tooDeep.failure.phase).toBe('depth')
    }

    // Counted before it is parsed: this text is no JSON at all.
    const neverClosed = '['.repeat(33)
    expect(run(Effect.result(History.decode(Bank, neverClosed, DECODE_OPTS)))).toMatchObject({
      failure: { phase: 'depth' },
    })

    const badFormat = run(
      Effect.result(
        History.decode(
          Bank,
          JSON.stringify({ ...JSON.parse(json), format: 'metakit-history@99' }),
          DECODE_OPTS,
        ),
      ),
    )
    expect(Result.isFailure(badFormat)).toBe(true)
    if (Result.isFailure(badFormat)) {
      expect(badFormat.failure._tag === 'HistoryDecodeError' && badFormat.failure.phase).toBe(
        'format',
      )
    }

    const rec0 = Result.getOrThrow(History.recording(Bank, { a: 10, b: 0 }))
    const s1 = Result.getOrThrow(History.record(rec0, { _tag: 'Transfer', input: { amount: 2 } }))
    const recJson = JSON.parse(run(History.encode(Bank, run(History.finish(s1.recording)))))
    recJson.entries[0].outcome.writes[0].path = ['__proto__', 'polluted']
    const protoRes = run(Effect.result(History.decode(Bank, JSON.stringify(recJson), DECODE_OPTS)))
    expect(Result.isFailure(protoRes)).toBe(true)
    if (Result.isFailure(protoRes)) {
      expect(protoRes.failure._tag === 'HistoryDecodeError' && protoRes.failure.phase).toBe(
        'write-place',
      )
    }

    // Even on a Schema.Record(String, Int) with an index signature, __proto__ must be refused.
    const BagState = Schema.Record(Schema.String, Schema.Int)
    const BagMachine = Machine.make({
      state: BagState,
      transitions: {
        Noop: Transition.make({ state: BagState, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const bagRec = Result.getOrThrow(History.recording(BagMachine, { ok: 1 }))
    const bagStep = Result.getOrThrow(History.record(bagRec, { _tag: 'Noop', input: {} }))
    const bagJson = JSON.parse(
      run(History.encode(BagMachine, run(History.finish(bagStep.recording)))),
    )
    bagJson.entries[0].outcome.writes = [{ kind: 'path', path: ['__proto__'], value: 1 }]
    const bagProtoRes = run(
      Effect.result(History.decode(BagMachine, JSON.stringify(bagJson), DECODE_OPTS)),
    )
    expect(Result.isFailure(bagProtoRes)).toBe(true)
    if (Result.isFailure(bagProtoRes)) {
      expect(bagProtoRes.failure._tag === 'HistoryDecodeError' && bagProtoRes.failure.phase).toBe(
        'write-place',
      )
    }
  })

  it('enforces finite step and evaluation budgets in verify', () => {
    const h = History.author(Bank, { a: 10, b: 0 })
      .send(
        Bank.transitions.Transfer,
        { amount: 1 },
        History.Expect.admitted(({ next }) => Eq.is(next.a, 9)),
      )
      .send(
        Bank.transitions.Transfer,
        { amount: 1 },
        History.Expect.admitted(({ next }) => Eq.is(next.a, 8)),
      )
      .done()

    const stepLimit = run(
      History.verify(Bank, h, History.runner, { budget: { steps: 1, evaluations: 10 } }),
    )
    expect(stepLimit.run).toEqual({
      _tag: 'Exceeded',
      budget: 'steps',
      entry: 1,
      limit: 1,
      defaulted: false,
    })

    const evalLimit = run(
      History.verify(Bank, h, History.runner, { budget: { steps: 10, evaluations: 0 } }),
    )
    expect(evalLimit.run).toEqual({
      _tag: 'Exceeded',
      budget: 'evaluations',
      entry: 0,
      limit: 0,
      defaulted: false,
    })

    const infLimit = run(
      History.verify(Bank, h, History.runner, { budget: { steps: Infinity, evaluations: 10 } }),
    )
    expect(infLimit.run._tag).toBe('Exceeded')
  })

  it('uses DEFAULT_BUDGET when given no budget, says so when it runs out, and an explicit budget wins', () => {
    const Ticks = Machine.make({
      state: Schema.Struct({ n: Schema.Number }),
      transitions: {
        Tick: Transition.make({
          state: Schema.Struct({ n: Schema.Number }),
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })
    let author = History.author(Ticks, { n: 0 })
    for (let i = 0; i <= History.DEFAULT_BUDGET.steps; i++) {
      author = author.send(Ticks.transitions.Tick, {}, History.Expect.admitted())
    }
    const long = author.done()

    expect(run(History.verify(Ticks, long, History.runner)).run).toEqual({
      _tag: 'Exceeded',
      budget: 'steps',
      entry: History.DEFAULT_BUDGET.steps,
      limit: History.DEFAULT_BUDGET.steps,
      defaulted: true,
    })
    expect(
      run(
        History.verify(Ticks, long, History.runner, {
          budget: { steps: 20_000, evaluations: 10 },
        }),
      ).run._tag,
    ).toBe('Agreed')
    // It runs some 20,000 steps.
  }, 60_000)

  it('reports Unsupported for a runner that cannot lower an arm, and Failed for a foreign operation History.Foreign does not have', () => {
    const unsupportedRunner: History.Runner = {
      name: 'stub-unsupported',
      fidelity: 'full',
      target: Option.none(),
      prepare: () =>
        Effect.fail(
          refusal('stub-unsupported', { id: 'lower-step', version: 1 }, 'sensitive literal 42', {
            at: ['Transfer'],
          }),
        ),
    }
    const h = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 1 }, History.Expect.admitted())
      .done()
    const res = run(History.verify(Bank, h, unsupportedRunner, { budget: BUDGET }))
    expect(res.run).toEqual({
      _tag: 'Unsupported',
      refusal: { kind: 'lower-step', id: 'Transfer' },
    })
    expect(JSON.stringify(res)).not.toContain('sensitive literal 42')

    const Double = Operation.define({
      id: 'test.double',
      version: 1,
      args: [Schema.Int] as const,
      returns: Schema.Int,
    })
    const ApplyDouble = Transition.make({
      state: AccountState,
      input: TransferInput,
      when: ({ input }) => Ord.gt(input.amount, 0),
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.add(state.a, Double(input.amount))),
      ],
    })
    const ForeignMachine = Machine.make({ state: AccountState, transitions: { ApplyDouble } })
    const fh = History.author(ForeignMachine, { a: 1, b: 0 })
      .send(
        ForeignMachine.transitions.ApplyDouble,
        { amount: 3 },
        History.Expect.admitted(({ next }) => Eq.is(next.a, 7)),
      )
      .done()

    const noSvc = run(History.verify(ForeignMachine, fh, History.runner, { budget: BUDGET }))
    expect(noSvc.run).toEqual({
      _tag: 'Failed',
      entry: 0,
      reason: 'implementation',
      faults: [{ operation: 'test.double@1', fault: 'missing' }],
    })

    const impls = Operation.implementations(
      'test',
      Operation.implement(Double, x => x * 2),
    )
    const withSvc = run(
      History.verify(ForeignMachine, fh, History.runner, { budget: BUDGET }).pipe(
        Effect.provide(History.foreignLayer(impls, { 'test.double@1': Option.some('double-v1') })),
      ),
    )
    expect(withSvc.run._tag).toBe('Agreed')
    expect(History.passed(withSvc)).toBe(true)
    expect(Result.isSuccess(withSvc.verified)).toBe(true)

    const badPred = History.author(Bank, { a: 10, b: 0 })
      .send(
        Bank.transitions.Transfer,
        { amount: 1 },
        History.Expect.admitted(({ next }) => Eq.is(Double(next.a), 18)),
      )
      .done()
    const encBad = run(Effect.result(History.encode(Bank, badPred)))
    expect(Result.isFailure(encBad)).toBe(true)
  })
})

describe('History: redaction, secret-flow checks, escaping, and taint tracking', () => {
  it('writes markers for redacted fields, never leaks secrets, decodes Some(marker) to None, and taints', () => {
    const SecretState = Schema.Struct({
      count: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const SecretInput = Schema.Struct({
      token: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const PlainInput = Schema.Struct({ delta: Schema.Int })

    const SetSecret = Transition.make({
      state: SecretState,
      input: SecretInput,
      apply: ({ state, input }) => [
        Transition.set(state.secret, input.token),
        Transition.set(state.count, Num.add(state.count, 1)),
      ],
    })
    const Bump = Transition.make({
      state: SecretState,
      input: PlainInput,
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })
    const SecretMachine = Machine.make({
      state: SecretState,
      transitions: { SetSecret, Bump },
    })

    const secretText = 's3cr3t-passphrase-999'
    const rec0 = Result.getOrThrow(
      History.recording(SecretMachine, {
        count: 0,
        secret: Option.some(Redacted.make('init-secret-111')),
      }),
    )
    const s1 = Result.getOrThrow(
      History.record(rec0, {
        _tag: 'SetSecret',
        input: { token: Option.some(Redacted.make(secretText)) },
      }),
    )
    const s2 = Result.getOrThrow(
      History.record(s1.recording, { _tag: 'Bump', input: { delta: 5 } }),
    )
    const recorded = run(History.finish(s2.recording))

    const json = run(History.encode(SecretMachine, recorded))
    expect(json).not.toContain(secretText)
    expect(json).not.toContain('init-secret-111')
    expect(json).toContain('metakit/Redacted')

    const decoded = run(History.decode(SecretMachine, json, DECODE_OPTS))
    expect(Option.isNone(decoded.start.secret)).toBe(true)

    const ver = run(History.verify(SecretMachine, decoded, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Partial')
    if (ver.run._tag === 'Partial') {
      expect(ver.run.skipped.redacted).toBe(1)
      expect(ver.run.skipped.tainted).toBe(1)
    }
    expect(JSON.stringify(ver)).not.toContain(secretText)
  })

  it('refuses unwrapped Redacted, redacted map keys, Unknown, and secret flow into plain places or emit when', () => {
    const Unwrapped = Machine.make({
      state: Schema.Struct({ token: Schema.Redacted(Schema.String) }),
      transitions: {},
    })
    expect(() => History.schema(Unwrapped)).toThrow(/unwrapped-redacted/)

    const RedMapKey = Machine.make({
      state: Schema.Struct({
        m: Schema.ReadonlyMap(Schema.Redacted(Schema.String), Schema.Int),
      }),
      transitions: {},
    })
    expect(() => History.schema(RedMapKey)).toThrow(/redacted-key/)

    const DynUnknown = Machine.make({
      state: Schema.Struct({ x: Schema.Unknown }),
      transitions: {},
    })
    expect(() => History.schema(DynUnknown)).toThrow(/unguarded-dynamic/)

    const LeakState = Schema.Struct({
      last: Schema.NullOr(Schema.String),
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const LeakInput = Schema.Struct({ pw: Schema.Option(Schema.Redacted(Schema.String)) })
    const Stringify = Operation.define({
      id: 'test.stringify',
      version: 1,
      args: [Schema.Option(Schema.Redacted(Schema.String))] as const,
      returns: Schema.String,
    })
    const LeakWrite = Transition.make({
      state: LeakState,
      input: LeakInput,
      apply: ({ state, input }) => [Transition.set(state.last, Stringify(input.pw))],
    })
    const LeakMachine = Machine.make({ state: LeakState, transitions: { LeakWrite } })
    expect(() => History.schema(LeakMachine)).toThrow(/secret-flow/)

    const LeakEmit = Transition.make({
      state: LeakState,
      input: LeakInput,
      apply: () => [],
      emits: ({ input }) => [
        Transition.emit('Leaked', { ok: true }, { when: Str.startsWith(Stringify(input.pw), 'a') }),
      ],
    })
    const LeakEmitMachine = Machine.make({ state: LeakState, transitions: { LeakEmit } })
    expect(() => History.schema(LeakEmitMachine)).toThrow(/secret-flow/)
  })

  it('stops refusal places at the first redacted ancestor and escapes real metakit/ objects', () => {
    const VaultState = Schema.Struct({
      vault: Schema.Option(Schema.Redacted(Schema.Record(Schema.String, Schema.Int))),
    })
    const why = Why.Invalid({
      origin: Origin.Selection({
        place: [Segment.Field({ name: 'vault' }), Segment.Key({ key: 'sk_live_SECRET' })],
      }),
      at: [Segment.Field({ name: 'vault' }), Segment.Key({ key: 'sk_live_SECRET' })],
    })
    const wire = Result.getOrThrow(History.whyToWire(why, VaultState.ast))
    expect(JSON.stringify(wire)).not.toContain('sk_live_SECRET')
    if (wire._tag === 'Invalid') {
      expect(wire.at).toEqual([{ _tag: 'Field', name: 'vault' }])
    }

    const CustomIdState = Schema.Struct({
      tag: Schema.Struct({ _id: Schema.String, label: Schema.String }),
    })
    const Noop = Transition.make({
      state: CustomIdState,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const CustomMachine = Machine.make({ state: CustomIdState, transitions: { Noop } })
    const h = History.author(CustomMachine, { tag: { _id: 'metakit/Custom', label: 'ok' } }).done()
    const json = run(History.encode(CustomMachine, h))
    expect(json).toContain('metakit/Escape')
    const decoded = run(History.decode(CustomMachine, json, DECODE_OPTS))
    expect(decoded.start).toEqual({ tag: { _id: 'metakit/Custom', label: 'ok' } })
  })
})

describe('History: witness, fromHost, and projectBundleOutcome', () => {
  it('constructs a Witness when the claim stands and refuses when it does not', () => {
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
    expect(w._tag).toBe('Witness')
    const ver = run(History.verify(BadBank, w, History.runner, { budget: BUDGET }))
    expect(ver.run._tag).toBe('Agreed')
    expect(History.passed(ver)).toBe(true)

    const badW = run(
      Effect.result(
        History.witness(
          Bank,
          Bank.transitions.Transfer,
          { before: { a: 10, b: 0 }, input: { amount: 5 } },
          { _tag: 'Ensures', arm: 'Transfer' },
        ),
      ),
    )
    expect(Result.isFailure(badW)).toBe(true)
  })

  it('lifts a trusted host and maps Crashed to Failed without leaking text', () => {
    const crashingHost: History.Host = {
      name: 'crash-host',
      fidelity: 'full',
      target: Option.none(),
      run: () => Effect.succeed({ _tag: 'Crashed' }),
    }
    const h = History.author(Bank, { a: 10, b: 0 })
      .send(Bank.transitions.Transfer, { amount: 5 }, History.Expect.admitted())
      .done()
    const res = run(History.verify(Bank, h, History.fromHost(crashingHost), { budget: BUDGET }))
    expect(res.run).toEqual({ _tag: 'Failed', entry: 0, reason: 'crashed' })

    const projected = History.projectBundleOutcome({
      _tag: 'Refused',
      why: { _tag: 'Guard', answer: false },
    })
    expect(projected).toEqual({ _tag: 'Refused', why: { _tag: 'Guard', answer: false } })
  })
})
