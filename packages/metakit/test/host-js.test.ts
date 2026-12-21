import { Effect, Exit, Layer, Match, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Transition from '@doeixd/metakit/transition'
import { coreOps } from '../src/build.js'
import {
  BATCH_PROTOCOL_VERSION,
  encodeBatchRequest,
  inProcessHost,
  type Answer,
  type BatchResponse,
  type CallEntry,
  type Host,
  type InProcessProgram,
} from '../src/hostBatch.js'
import {
  buildJsHostTable,
  jsHost,
  jsHostLayer,
  JsHostService,
  jsHostSupportReport,
  verifyJsHost,
  verifyJsHostWith,
} from '../src/hostJs.js'
import { hostedLaw, hostedLawWith, matchReport } from '../src/hostLaw.js'
import { WIRE_NON_FINITE_ID } from '../src/hostWire.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'
import { Check } from '../src/valueCheck.js'
import { decodeCase, envOfSlots, profile as corpusProfile, readCorpus } from './corpus/replay.js'
import { Bump, Empty, State, UpdateCounter } from './corpus/rules.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const Env = Schema.Struct({
  a: Schema.NullOr(Schema.Int),
  b: Schema.NullOr(Schema.Int),
  tag: Schema.Literals(['plus', 'minus', 'zero']),
})
const $ = Path.from(Env)
const taggedArith = Expr.match($.tag, {
  plus: Num.add($.a, $.b),
  minus: Num.sub($.a, $.b),
  zero: Expr.lit(0),
})

const CounterState = Schema.Struct({
  count: Schema.Int,
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
})
const StrictCounterState = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
})
const AddInput = Schema.Struct({ delta: Schema.Int })
const CounterAdd = Transition.make({
  state: CounterState,
  input: AddInput,
  when: ({ state, input }) =>
    Bool.and(Eq.is(state.status, 'open'), Ord.lte(Num.add(state.count, input.delta), state.limit)),
  apply: ({ state, input }) => [Transition.add(state.count, input.delta)],
  emits: ({ state, input }) => [
    Transition.emit('Added', { from: state.count, to: Num.add(state.count, input.delta) }),
  ],
})
const StrictCounterAdd = Transition.make({
  state: StrictCounterState,
  input: AddInput,
  when: ({ state, input }) =>
    Bool.and(Eq.is(state.status, 'open'), Ord.lte(Num.add(state.count, input.delta), state.limit)),
  apply: ({ state, input }) => [Transition.add(state.count, input.delta)],
  emits: ({ state, input }) => [
    Transition.emit('Added', { from: state.count, to: Num.add(state.count, input.delta) }),
  ],
})

const answerToCorpusOutcome = (bundle: Artifact.PortableBundle, answer: Answer): unknown =>
  Match.valueTags(bundle, {
    Expr: () =>
      Match.valueTags(answer, {
        Value: ({ value }) => ({ value: value as Conformance.Scalar | null }),
        Refused: ({ reason }) => ({ refused: reason }),
        Stepped: () => {
          throw new Error('unexpected Stepped for Expr bundle')
        },
        Crashed: ({ detail }) => {
          throw new Error(`unexpected Crashed: ${detail}`)
        },
      }),
    Transition: ({ writes, emits }) =>
      Match.valueTags(answer, {
        Stepped: ({ state, emitted }) => ({
          step: 'ok' as const,
          writes: writes.map(w => {
            let cur: unknown = state
            for (const seg of w.target) {
              cur = (cur as Readonly<Record<string, unknown>>)[seg]
            }
            return cur as Conformance.Scalar | null
          }),
          emitted: emitted.map(record => {
            const rec = record as Readonly<Record<string, unknown>>
            const tag = rec._tag as string
            const spec = emits.find(e => e.tag === tag)!
            return {
              tag,
              fields: spec.fields.map(([field]) => rec[field] as Conformance.Scalar | null),
            }
          }),
        }),
        Refused: ({ reason, stage }) => {
          if (Option.isSome(stage) && stage.value === 'Guard') {
            return reason === 'guard'
              ? { step: 'guard' as const }
              : { step: 'guard' as const, refused: reason }
          }
          return { step: 'refused' as const, reason }
        },
        Value: () => {
          throw new Error('unexpected Value for Transition bundle')
        },
        Crashed: ({ detail }) => {
          throw new Error(`unexpected Crashed: ${detail}`)
        },
      }),
  })

describe('hostJs: support report and targetTable integration', () => {
  it('derives supportMatrix, tableIdentity, and readiness from profile', () => {
    const host = jsHost({ id: 'test/js-host' })
    const report = host.supportReport
    const standalone = jsHostSupportReport({ id: 'test/js-host' })

    expect(report.hostId).toBe('test/js-host')
    expect(report.profile.id).toBe(Language.safeIntK3.id)
    expect(report.matrix.supported).toEqual([...Language.safeIntK3.operators].sort())
    expect(report.matrix.byKey['num.add']).toBe('supported')
    expect(report.matrix.byKey['num.div']).toBe('refused')
    expect(report.matrix.refused.some(entry => entry.key === 'num.div')).toBe(true)
    expect(report.tableIdentity.complete).toBe(true)
    expect(report.tableIdentity.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(report.tableIdentity.digest).toBe(standalone.tableIdentity.digest)
    expect(report.writes).toEqual(['set', 'add'])
    expect(report.nodes).toEqual(Language.safeIntK3.nodes)

    const narrowProfile: Language.ReadinessProfile = {
      ...Language.safeIntK3,
      id: 'test/narrow@1',
      operators: ['num.add'],
    }
    const narrowReport = jsHostSupportReport({ profile: narrowProfile })
    expect(narrowReport.matrix.supported).toEqual(['num.add'])
    expect(narrowReport.matrix.byKey['num.sub']).toBe('refused')
    expect(narrowReport.tableIdentity.digest).not.toBe(report.tableIdentity.digest)

    const table = buildJsHostTable(narrowProfile)
    expect(table.keys.length).toBe(Object.keys(coreOps).length)

    // Language.readiness integration via checkExpr
    expect(host.checkExpr(taggedArith).supported).toBe(true)
    const divExpr = Num.div($.a, $.b, { rounding: 'toward-zero' })
    const divReadiness = host.checkExpr(divExpr)
    expect(divReadiness.supported).toBe(false)
    expect(divReadiness.unsupportedNodes.some(u => u.detail.includes('num.div'))).toBe(true)
  })
})

describe('hostJs: portable expression and transition bundle execution', () => {
  it('executes batched Expr calls with values, null, refusals, and NaN/-0/safe-int edges', async () => {
    const bundle = await run(
      Artifact.encodeExprBundle(taggedArith, {
        env: {
          a: Schema.NullOr(Schema.Int),
          b: Schema.NullOr(Schema.Int),
          tag: Schema.Literals(['plus', 'minus', 'zero']),
        },
        profile: Language.safeIntK3,
      }),
    )
    const host = jsHost()
    const MAX = Number.MAX_SAFE_INTEGER
    const MIN = Number.MIN_SAFE_INTEGER

    const calls: ReadonlyArray<CallEntry> = [
      { id: 'add', call: { _tag: 'Expr', env: { a: 7, b: 5, tag: 'plus' } } },
      { id: 'sub', call: { _tag: 'Expr', env: { a: 7, b: 5, tag: 'minus' } } },
      { id: 'zero', call: { _tag: 'Expr', env: { a: 7, b: 5, tag: 'zero' } } },
      { id: 'null-prop', call: { _tag: 'Expr', env: { a: null, b: 5, tag: 'plus' } } },
      { id: 'overflow', call: { _tag: 'Expr', env: { a: MAX, b: 1, tag: 'plus' } } },
      { id: 'underflow', call: { _tag: 'Expr', env: { a: MIN, b: 1, tag: 'minus' } } },
      { id: 'neg-zero', call: { _tag: 'Expr', env: { a: -0, b: 0, tag: 'plus' } } },
      { id: 'nan-refusal', call: { _tag: 'Expr', env: { a: Number.NaN, b: 1, tag: 'plus' } } },
      { id: 'unmatched', call: { _tag: 'Expr', env: { a: 1, b: 2, tag: 'other' } } },
    ]

    const response = await run(
      host.runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls,
      }),
    )

    expect(response._tag).toBe('Loaded')
    if (response._tag === 'Loaded') {
      expect(response.answers).toHaveLength(calls.length)
      for (const [index, entry] of calls.entries()) {
        const expected = Expr.evalResult(
          taggedArith,
          (entry.call as { readonly env: typeof Env.Type }).env,
        )
        const actual = response.answers[index]!.answer
        if (Result.isSuccess(expected)) {
          expect(actual._tag, entry.id).toBe('Value')
          if (actual._tag === 'Value') {
            expect(sameAnswer(actual.value, expected.success), entry.id).toBe(true)
          }
        } else {
          expect(actual._tag, entry.id).toBe('Refused')
          if (actual._tag === 'Refused') {
            expect(actual.reason, entry.id).toBe(expected.failure.reason)
            expect(actual.place, entry.id).toEqual([expected.failure.at])
            expect(Option.isNone(actual.stage), entry.id).toBe(true)
          }
        }
      }
    }

    // Hold jsHost to reference via verifyJsHost / hostedLaw
    const report = await run(
      verifyJsHost({
        program: bundle,
        referenceProgram: { _tag: 'Expr', expr: taggedArith },
        identity: bundle.fingerprint,
        calls,
      }),
    )
    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(true)
      expect(report.checked).toBe(calls.length)
      expect(report.diverged).toEqual([])
      expect(report.protocolIssues).toEqual([])
    }
  })

  it('executes Transition bundles with full schema checks and matches Transition.step 100%', async () => {
    const bundle = await run(
      Artifact.encodeTransitionBundle(CounterAdd, { profile: Language.safeIntK3 }),
    )
    const schemas = { state: StrictCounterState, input: AddInput, supplied: Empty }
    const calls: ReadonlyArray<CallEntry> = [
      {
        id: 'ok',
        call: { _tag: 'Step', state: { count: 2, limit: 10, status: 'open' }, input: { delta: 3 } },
      },
      {
        id: 'guard-limit',
        call: { _tag: 'Step', state: { count: 8, limit: 10, status: 'open' }, input: { delta: 5 } },
      },
      {
        id: 'guard-frozen',
        call: {
          _tag: 'Step',
          state: { count: 2, limit: 10, status: 'frozen' },
          input: { delta: 1 },
        },
      },
      {
        id: 'guard-overflow',
        call: {
          _tag: 'Step',
          state: { count: Number.MAX_SAFE_INTEGER, limit: Number.MAX_SAFE_INTEGER, status: 'open' },
          input: { delta: 1 },
        },
      },
      {
        id: 'bad-input',
        call: {
          _tag: 'Step',
          state: { count: 2, limit: 10, status: 'open' },
          input: { delta: 'bad' },
        },
      },
      {
        id: 'written-invalid',
        call: {
          _tag: 'Step',
          state: { count: 2, limit: 10, status: 'open' },
          input: { delta: -5 },
        },
      },
    ]

    const report = await run(
      verifyJsHostWith({
        program: bundle,
        referenceProgram: { _tag: 'Transition', transition: StrictCounterAdd },
        identity: bundle.fingerprint,
        calls,
      }).pipe(Effect.provide(jsHostLayer({ id: 'test/schema-js-host', schemas }))),
    )

    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(true)
      expect(report.hostId).toBe('test/schema-js-host')
      expect(report.checked).toBe(calls.length)
      expect(report.diverged).toEqual([])
      expect(report.protocolIssues).toEqual([])
    }

    // Also verify UpdateCounter and Bump directly via hostedLawWith
    const updateBundle = await run(
      Artifact.encodeTransitionBundle(UpdateCounter, { profile: Language.safeIntK3 }),
    )
    const bumpBundle = await run(
      Artifact.encodeTransitionBundle(Bump, { profile: Language.safeIntK3 }),
    )
    const bumpReport = await run(
      hostedLawWith({
        host: Effect.service(JsHostService),
        program: bumpBundle,
        referenceProgram: { _tag: 'Transition', transition: Bump },
        identity: bumpBundle.fingerprint,
        calls: [
          {
            id: 'bump-ok',
            call: {
              _tag: 'Step',
              state: { count: 1, limit: 10, status: 'open', note: null },
              input: { by: 4 },
            },
          },
          {
            id: 'bump-overflow',
            call: {
              _tag: 'Step',
              state: { count: Number.MAX_SAFE_INTEGER, limit: 10, status: 'open', note: null },
              input: { by: 1 },
            },
          },
        ],
      }).pipe(
        Effect.provide(
          jsHostLayer({
            schemas: { state: State, input: Schema.Struct({ by: Schema.Int }), supplied: Empty },
          }),
        ),
      ),
    )
    expect(bumpReport._tag === 'Loaded' && bumpReport.ok).toBe(true)
    expect(updateBundle._tag).toBe('Transition')
  })

  it('enforces bounded WireValue decoding on runWireBatch and rejects oversized/invalid requests', async () => {
    const simpleExpr = Num.add($.a, $.b)
    const bundle = await run(
      Artifact.encodeExprBundle(simpleExpr, {
        env: {
          a: Schema.NullOr(Schema.Int),
          b: Schema.NullOr(Schema.Int),
          tag: Schema.Literals(['plus', 'minus', 'zero']),
        },
        profile: Language.safeIntK3,
      }),
    )

    const tightHost = jsHost({ limits: { maxDepth: 4, maxNodes: 20, maxStringLength: 24 } })

    // Valid raw wire JSON with metakit/NonFinite (-0 and NaN)
    const rawValid = {
      version: 1,
      identity: bundle.fingerprint,
      program: bundle,
      calls: [
        {
          id: 'neg0',
          call: { _tag: 'Expr', env: { a: { _id: WIRE_NON_FINITE_ID, value: '-0' }, b: 3 } },
        },
        {
          id: 'nan',
          call: { _tag: 'Expr', env: { a: { _id: WIRE_NON_FINITE_ID, value: 'NaN' }, b: 1 } },
        },
      ],
    }
    const validRes = await run(tightHost.runWireBatch(rawValid))
    expect(validRes._tag).toBe('Loaded')
    if (validRes._tag === 'Loaded') {
      expect(validRes.answers[0]?.answer).toEqual({ _tag: 'Value', value: 3 })
      expect(validRes.answers[1]?.answer._tag).toBe('Refused')
    }

    // Oversized string in call env rejected by WireValue codec
    const tooLongStr = {
      ...rawValid,
      calls: [{ id: 's', call: { _tag: 'Expr', env: { a: 'x'.repeat(25), b: 1 } } }],
    }
    const longErr = await run(Effect.flip(tightHost.runWireBatch(tooLongStr)))
    expect(longErr._tag).toBe('HostTransportError')
    expect(longErr.detail).toContain('maxStringLength')

    // Oversized depth rejected by WireValue codec
    const tooDeep = {
      ...rawValid,
      calls: [{ id: 'd', call: { _tag: 'Expr', env: { a: [[[[[1]]]]], b: 1 } } }],
    }
    const deepErr = await run(Effect.flip(tightHost.runWireBatch(tooDeep)))
    expect(deepErr._tag).toBe('HostTransportError')
    expect(deepErr.detail).toContain('maxDepth')

    // Raw NaN (unencoded) and excess request property rejected
    const rawNan = {
      ...rawValid,
      calls: [{ id: 'n', call: { _tag: 'Expr', env: { a: Number.NaN, b: 1 } } }],
    }
    expect(Exit.isFailure(Effect.runSyncExit(tightHost.runWireBatch(rawNan)))).toBe(true)

    const withExcess = { ...rawValid, rogue: true }
    expect(Exit.isFailure(Effect.runSyncExit(tightHost.runWireBatch(withExcess)))).toBe(true)

    // Oversized wire request via runBatch also fails with HostTransportError when wireRoundTrip is enabled
    const batchTooLong = await run(
      Effect.flip(
        tightHost.runBatch({
          version: BATCH_PROTOCOL_VERSION,
          identity: bundle.fingerprint,
          program: bundle,
          calls: [{ id: 'big', call: { _tag: 'Expr', env: { a: 'y'.repeat(30), b: 1 } } }],
        }),
      ),
    )
    expect(batchTooLong._tag).toBe('HostTransportError')

    // Encode/decode helper round-trip with PortableBundle
    const encodedReq = await run(
      encodeBatchRequest(Artifact.PortableBundle, {
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
      }),
    )
    const fromEncoded = await run(jsHost().runWireBatch(JSON.parse(JSON.stringify(encodedReq))))
    expect(fromEncoded._tag).toBe('Loaded')
  })

  it('returns structured Unloadable responses on admission failures', async () => {
    const bundle = await run(
      Artifact.encodeExprBundle(Num.add($.a, $.b), {
        env: {
          a: Schema.NullOr(Schema.Int),
          b: Schema.NullOr(Schema.Int),
          tag: Schema.Literals(['plus', 'minus', 'zero']),
        },
        profile: Language.safeIntK3,
      }),
    )

    // 1. Version mismatch
    const badVersion = await run(
      jsHost().runBatch({
        version: 999 as 1,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [],
      }),
    )
    expect(
      badVersion._tag === 'Unloadable' && badVersion.reasons[0]?.code === 'version-mismatch',
    ).toBe(true)

    // 2. Expected identity mismatch
    const badExpectedId = await run(
      jsHost({ expectedIdentity: 'expected-id' }).runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: 'other-id',
        program: bundle,
        calls: [],
      }),
    )
    expect(
      badExpectedId._tag === 'Unloadable' && badExpectedId.reasons[0]?.code === 'identity-mismatch',
    ).toBe(true)

    // 3. Tampered bundle fingerprint
    const tampered = { ...bundle, fingerprint: `sha256:${'0'.repeat(64)}` }
    const badFp = await run(
      jsHost().runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: tampered.fingerprint,
        program: tampered,
        calls: [],
      }),
    )
    expect(badFp._tag === 'Unloadable' && badFp.reasons[0]?.code === 'identity-mismatch').toBe(true)

    // 4. requireIdentityMatch mismatch
    const badReqId = await run(
      jsHost({ requireIdentityMatch: true }).runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: 'not-the-fingerprint',
        program: bundle,
        calls: [],
      }),
    )
    expect(
      badReqId._tag === 'Unloadable' && badReqId.reasons[0]?.code === 'identity-mismatch',
    ).toBe(true)

    // 5. Profile mismatch
    const wrongProfile = { ...bundle, profile: 'other/profile@1' }
    const badProfile = await run(
      jsHost().runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: wrongProfile,
        calls: [],
      }),
    )
    expect(
      badProfile._tag === 'Unloadable' &&
        badProfile.reasons[0]?.code === 'runtime-contract-mismatch',
    ).toBe(true)

    // 6. Duplicate call id
    const dupIds = await run(
      jsHost().runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [
          { id: 'dup', call: { _tag: 'Expr', env: { a: 1, b: 2 } } },
          { id: 'dup', call: { _tag: 'Expr', env: { a: 3, b: 4 } } },
        ],
      }),
    )
    expect(dupIds._tag === 'Unloadable' && dupIds.reasons[0]?.code === 'malformed-request').toBe(
      true,
    )

    // 7. Call kind mismatches bundle kind
    const wrongCall = await run(
      jsHost().runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [{ id: 'c1', call: { _tag: 'Step', state: {}, input: {} } }],
      }),
    )
    expect(
      wrongCall._tag === 'Unloadable' && wrongCall.reasons[0]?.code === 'unsupported-program',
    ).toBe(true)

    // 8. Operator outside host's profile (host narrowed to only str.len, bundle uses num.add)
    const strOnlyProfile: Language.ReadinessProfile = {
      ...Language.safeIntK3,
      id: Language.safeIntK3.id,
      operators: ['str.len'],
    }
    const unsupportedOp = await run(
      jsHost({ profile: strOnlyProfile }).runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
      }),
    )
    expect(
      unsupportedOp._tag === 'Unloadable' &&
        unsupportedOp.reasons[0]?.code === 'unsupported-program',
    ).toBe(true)

    // 9. Bundle exceeds host node limit
    const tinyLimit = await run(
      jsHost({ limits: { maxNodes: 1 }, wireRoundTrip: false }).runBatch({
        version: BATCH_PROTOCOL_VERSION,
        identity: bundle.fingerprint,
        program: bundle,
        calls: [],
      }),
    )
    expect(tinyLimit._tag === 'Unloadable' && tinyLimit.reasons[0]?.code === 'limit-exceeded').toBe(
      true,
    )
  })

  it('fails hostedLaw on a deliberately broken JS host', async () => {
    const expr = Opt.getOrElse(
      Str.len(Str.trim(Path.from(Schema.Struct({ s: Schema.NullOr(Schema.String) })).s)),
      0,
    )
    const bundle = await run(
      Artifact.encodeExprBundle(expr, {
        env: { s: Schema.NullOr(Schema.String) },
        profile: Language.safeIntK3,
      }),
    )
    const realHost = jsHost()
    const brokenHost: Host<Artifact.PortableBundle> = {
      id: 'test/broken-js-host',
      runBatch: req =>
        realHost.runBatch(req).pipe(
          Effect.map((res): BatchResponse =>
            res._tag === 'Loaded'
              ? {
                  ...res,
                  answers: res.answers.map(entry =>
                    entry.id === 'corrupt'
                      ? { id: entry.id, answer: { _tag: 'Value', value: -999 } }
                      : entry,
                  ),
                }
              : res,
          ),
        ),
    }

    const report = await run(
      hostedLaw({
        host: brokenHost,
        program: bundle,
        referenceProgram: { _tag: 'Expr', expr },
        identity: bundle.fingerprint,
        calls: [
          { id: 'ok', call: { _tag: 'Expr', env: { s: '  hi  ' } } },
          { id: 'corrupt', call: { _tag: 'Expr', env: { s: 'hello' } } },
        ],
      }),
    )
    const verdict = matchReport(report, {
      Loaded: r => ({ ok: r.ok, divergedIds: r.diverged.map(d => d.id) }),
      Unloadable: () => ({ ok: false, divergedIds: [] }),
    })
    expect(verdict).toEqual({ ok: false, divergedIds: ['corrupt'] })
  })
})

describe('hostJs: portable safe-int-k3 corpus replay via hostBatch and hostedLaw', () => {
  it('replays the entire portable corpus through jsHost with 100% agreement against reference and corpus vectors', async () => {
    const corpus = readCorpus()
    // Disable redundant JSON stringify per 5000-vector batch only on bulk corpus? No — keep wireRoundTrip: true
    // for every case so the bounded WireValue codec is verified across the entire corpus!
    const host = jsHost({ profile: corpusProfile, wireRoundTrip: true })
    const refHost = inProcessHost({ id: 'test/corpus-ref' })
    const allOps = Object.values(coreOps)

    let totalCases = 0
    let totalValidCalls = 0
    let exprCases = 0
    let transitionCases = 0

    for (const each of corpus.cases) {
      const decoded = await run(decodeCase(each))
      const bundle = decoded.bundle

      const validVectors = each.vectors
        .map((vector, idx) => ({ vector, idx }))
        .filter(({ vector }) =>
          Option.isNone(
            Option.firstSomeOf(
              bundle.slots.map((slot, i) => Conformance.slotProblem(slot, vector.slots[i])),
            ),
          ),
        )

      if (validVectors.length === 0) continue
      totalCases++

      const calls: ReadonlyArray<CallEntry> = validVectors.map(({ vector, idx }) => {
        const env = envOfSlots(bundle, vector.slots)
        return Match.valueTags(bundle, {
          Expr: (): CallEntry => ({ id: `v${idx}`, call: { _tag: 'Expr', env } }),
          Transition: ({ writes }): CallEntry => {
            const state = { ...((env.state as Record<string, unknown> | undefined) ?? {}) }
            // Reconstruct nullable parent records when a Present requirement's slot is null.
            const held = new Map(
              bundle.slots.map((slot, i) => [JSON.stringify(slot.path), vector.slots[i]]),
            )
            for (const write of writes) {
              for (const req of write.requires ?? []) {
                if (
                  req._tag === 'Present' &&
                  held.get(JSON.stringify(req.slot)) === null &&
                  req.slot.length >= 3
                ) {
                  state[req.slot[1]!] = null
                }
              }
            }
            return {
              id: `v${idx}`,
              call: {
                _tag: 'Step',
                state,
                input: env.input ?? {},
                supplied: env.supplied,
              },
            }
          },
        })
      })

      const referenceProgram: InProcessProgram = Match.valueTags(bundle, {
        Expr: ({ node }): InProcessProgram => {
          exprCases++
          return { _tag: 'Expr', expr: decoded.roots.get(node)! }
        },
        Transition: (t): InProcessProgram => {
          transitionCases++
          const loaded = Interpreter.load(
            {
              bundle: t,
              accepts: { input: Check.Anything(), supplied: Check.Anything() },
              keeps: [{ at: [], check: Check.Anything() }],
            },
            allOps,
          )
          if (Result.isFailure(loaded)) {
            throw new Error(`failed to load transition ${each.name}: ${loaded.failure.message}`)
          }
          return { _tag: 'Transition', transition: loaded.success }
        },
      })

      // 1. Hold jsHost to reference host via hostedLaw
      const lawReport = await run(
        hostedLaw({
          host,
          referenceHost: refHost,
          program: bundle,
          referenceProgram,
          identity: bundle.fingerprint,
          calls,
        }),
      )
      expect(lawReport._tag, each.name).toBe('Loaded')
      if (lawReport._tag === 'Loaded') {
        expect(
          lawReport.ok,
          `${each.name}: ${JSON.stringify(lawReport.diverged.slice(0, 2))}`,
        ).toBe(true)
        expect(lawReport.checked, each.name).toBe(calls.length)
      }

      // 2. Also verify every jsHost Loaded answer matches the corpus file's recorded expected outcome
      const batchRes = await run(
        host.runBatch({
          version: BATCH_PROTOCOL_VERSION,
          identity: bundle.fingerprint,
          program: bundle,
          calls,
        }),
      )
      expect(batchRes._tag, each.name).toBe('Loaded')
      if (batchRes._tag === 'Loaded') {
        for (const [i, { vector }] of validVectors.entries()) {
          const outcome = answerToCorpusOutcome(bundle, batchRes.answers[i]!.answer)
          expect(outcome, `${each.name}[${i}]`).toEqual(vector.expected)
        }
      }
      totalValidCalls += calls.length
    }

    expect(totalCases).toBeGreaterThan(100)
    expect(exprCases).toBeGreaterThan(100)
    expect(transitionCases).toBeGreaterThan(0)
    expect(totalValidCalls).toBeGreaterThan(4_000)
  }, 60_000)
})
