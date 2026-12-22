import { Effect, Exit, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path } from '@doeixd/metakit'
import {
  answersAgree,
  BATCH_PROTOCOL_VERSION,
  BatchRequestSchema,
  BatchResponseSchema,
  decodeBatchRequest,
  decodeBatchResponse,
  encodeBatchResponse,
  type Answer,
  type BatchResponse,
  type Host,
  type InProcessProgram,
} from '../src/hostBatch.js'
import { hostedLaw } from '../src/hostLaw.js'
import {
  decodeWireValue,
  encodeWireValue,
  WIRE_BIG_INT_ID,
  WIRE_NON_FINITE_ID,
  WireValue,
} from '../src/hostWire.js'
import { Row, Table } from '../src/targetTable.js'
import { wireIdentical } from './support/wireIdentical.js'

const agreeOn = (expected: unknown, actual: unknown): boolean =>
  answersAgree({ _tag: 'Value', value: expected }, { _tag: 'Value', value: actual })

const runExit = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSyncExit(effect)

describe('hostBatch security: whole-message bounds and ObservedWrite decoding', () => {
  it('enforces whole-message node budget across answers so many answers cannot multiply maxNodes', () => {
    // 2 answers each carry a 30-element array: individually <= maxNodes (40),
    // but 12 such answers (~400 JSON values) exceed the whole-message budget (maxNodes * 16 = 320 for maxNodes: 20).
    const payload = Array.from({ length: 18 }, (_, i) => i)
    const manyNodes = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: Array.from({ length: 16 }, (_, i) => ({
        id: `a${i}`,
        answer: { _tag: 'Value', value: payload },
      })),
    }
    const exit = runExit(decodeBatchResponse(manyNodes, { maxNodes: 20 }))
    expect(Exit.isFailure(exit)).toBe(true)

    // Exceeding answer array length > maxNodes is rejected even with tiny values.
    const tooManyAnswers = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: Array.from({ length: 6 }, (_, i) => ({
        id: `c${i}`,
        answer: { _tag: 'Value', value: 1 },
      })),
    }
    expect(Exit.isFailure(runExit(decodeBatchResponse(tooManyAnswers, { maxNodes: 5 })))).toBe(true)
  })

  it('bounds Stepped.writes depth without stack overflow and decodes WireValue inside writes', () => {
    let deep: unknown = 1
    for (let i = 0; i < 40; i++) deep = { next: deep }

    const deepWriteResponse = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: [
        {
          id: 'w1',
          answer: {
            _tag: 'Stepped',
            state: { count: 1 },
            emitted: [],
            writes: [{ kind: 'path', path: ['count'], value: deep }],
          },
        },
      ],
    }
    const deepExit = runExit(decodeBatchResponse(deepWriteResponse, { maxDepth: 8 }))
    expect(Exit.isFailure(deepExit)).toBe(true)

    const nonFiniteWrite = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: [
        {
          id: 'w2',
          answer: {
            _tag: 'Stepped',
            state: { count: { _id: WIRE_NON_FINITE_ID, value: '-0' } },
            emitted: [],
            writes: [
              {
                kind: 'path',
                path: ['count'],
                value: { _id: WIRE_NON_FINITE_ID, value: 'NaN' },
              },
            ],
          },
        },
      ],
    }
    const decoded = Effect.runSync(decodeBatchResponse(nonFiniteWrite))
    expect(decoded._tag).toBe('Loaded')
    if (decoded._tag === 'Loaded') {
      const ans = decoded.answers[0]?.answer
      expect(ans?._tag).toBe('Stepped')
      if (ans?._tag === 'Stepped') {
        expect(ans.writes[0]?.kind).toBe('path')
        if (ans.writes[0]?.kind === 'path') {
          expect(Number.isNaN(ans.writes[0].value)).toBe(true)
        }
      }
    }
  })

  it('bounds metadata strings and arrays on BatchRequest and BatchResponse', () => {
    const longId = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: [{ id: 'x'.repeat(20), answer: { _tag: 'Value', value: 1 } }],
    }
    expect(Exit.isFailure(runExit(decodeBatchResponse(longId, { maxStringLength: 10 })))).toBe(true)

    const longDetail = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: [{ id: 'c1', answer: { _tag: 'Crashed', detail: 'd'.repeat(300) } }],
    }
    expect(Exit.isFailure(runExit(decodeBatchResponse(longDetail, { maxStringLength: 10 })))).toBe(
      true,
    )

    const deepPlace = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: [
        {
          id: 'c1',
          answer: {
            _tag: 'Refused',
            reason: 'invalid',
            stage: null,
            place: ['a', 'b', 'c', 'd', 'e'],
            origin: null,
            detail: 'bad',
          },
        },
      ],
    }
    expect(Exit.isFailure(runExit(decodeBatchResponse(deepPlace, { maxDepth: 3 })))).toBe(true)

    const tooManyCalls = {
      version: BATCH_PROTOCOL_VERSION,
      identity: 'id-1',
      program: 'p',
      calls: Array.from({ length: 5 }, (_, i) => ({
        id: `c${i}`,
        call: { _tag: 'Expr', env: {} },
      })),
    }
    expect(
      Exit.isFailure(runExit(decodeBatchRequest(Schema.String, tooManyCalls, { maxNodes: 3 }))),
    ).toBe(true)
  })

  it('direct BatchResponseSchema and BatchRequestSchema decode enforce whole-message bounds', () => {
    const oversizedResponse = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: Array.from({ length: 1_000 }, (_, i) => ({
        id: `c${i}`,
        answer: { _tag: 'Value', value: Array.from({ length: 100 }, (_, j) => j) },
      })),
    }
    const startRes = performance.now()
    expect(
      Exit.isFailure(runExit(Schema.decodeUnknownEffect(BatchResponseSchema)(oversizedResponse))),
    ).toBe(true)
    expect(performance.now() - startRes).toBeLessThan(100)

    const oversizedRequest = {
      version: BATCH_PROTOCOL_VERSION,
      identity: 'id-1',
      program: 'p',
      calls: Array.from({ length: 1_000 }, (_, i) => ({
        id: `c${i}`,
        call: { _tag: 'Expr', env: Array.from({ length: 100 }, (_, j) => j) },
      })),
    }
    const startReq = performance.now()
    expect(
      Exit.isFailure(
        runExit(Schema.decodeUnknownEffect(BatchRequestSchema(Schema.String))(oversizedRequest)),
      ),
    ).toBe(true)
    expect(performance.now() - startReq).toBeLessThan(100)
  })

  it('hostedLaw and encodeBatchResponse bound raw responses before encoding all answers', async () => {
    const Env = Schema.Struct({ a: Schema.Number })
    const $ = Path.from(Env)
    const exprProgram: InProcessProgram = { _tag: 'Expr', expr: $.a }

    let tailRead = false
    const emitted = Array.from({ length: 200 }, (_, j) => j)
    const answers = Array.from({ length: 500 }, (_, i) => ({
      id: `s${i}`,
      answer: { _tag: 'Stepped' as const, state: { a: i }, emitted, writes: [] },
    }))
    Object.defineProperty(answers, 499, {
      enumerable: true,
      get() {
        tailRead = true
        return {
          id: 's499',
          answer: { _tag: 'Stepped' as const, state: { a: 499 }, emitted, writes: [] },
        }
      },
    })
    const hostileResponse: BatchResponse = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers,
    }

    const startEnc = performance.now()
    expect(Exit.isFailure(runExit(encodeBatchResponse(hostileResponse)))).toBe(true)
    expect(performance.now() - startEnc).toBeLessThan(100)
    expect(tailRead).toBe(false)

    const hostileHost: Host<string> = {
      id: 'target/hostile-stepped',
      runBatch: () => Effect.succeed(hostileResponse),
    }
    const startLaw = performance.now()
    const err = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: hostileHost,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [{ id: 's0', call: { _tag: 'Expr', env: { a: 1 } } }],
        }),
      ),
    )
    expect(err._tag).toBe('HostTransportError')
    expect(performance.now() - startLaw).toBeLessThan(100)
    expect(tailRead).toBe(false)
  })
})

describe('hostBatch & hostLaw correctness and boundary validation', () => {
  const Env = Schema.Struct({ a: Schema.Number, b: Schema.Number })
  const $ = Path.from(Env)
  const exprProgram: InProcessProgram = { _tag: 'Expr', expr: Num.add($.a, $.b) }

  it('answersAgree never agrees when either or both sides are Crashed', () => {
    const c1: Answer = { _tag: 'Crashed', detail: 'boom' }
    const c2: Answer = { _tag: 'Crashed', detail: 'boom' }
    const v1: Answer = { _tag: 'Value', value: 1 }
    expect(answersAgree(c1, c2)).toBe(false)
    expect(answersAgree(c1, v1)).toBe(false)
    expect(answersAgree(v1, c1)).toBe(false)
  })

  it('hostedLaw fails when both reference and target return Crashed', async () => {
    const crashingRef: Host<InProcessProgram> = {
      id: 'ref/crash',
      runBatch: req =>
        Effect.succeed({
          _tag: 'Loaded',
          version: BATCH_PROTOCOL_VERSION,
          answers: req.calls.map(c => ({ id: c.id, answer: { _tag: 'Crashed', detail: 'ref' } })),
        }),
    }
    const crashingTarget: Host<string> = {
      id: 'target/crash',
      runBatch: req =>
        Effect.succeed({
          _tag: 'Loaded',
          version: BATCH_PROTOCOL_VERSION,
          answers: req.calls.map(c => ({ id: c.id, answer: { _tag: 'Crashed', detail: 'ref' } })),
        }),
    }

    const report = await Effect.runPromise(
      hostedLaw({
        host: crashingTarget,
        referenceHost: crashingRef,
        program: 'src',
        referenceProgram: exprProgram,
        identity: 'id-1',
        calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
      }),
    )
    expect(report._tag).toBe('Loaded')
    if (report._tag === 'Loaded') {
      expect(report.ok).toBe(false)
      expect(report.diverged).toHaveLength(1)
    }
  })

  it('hostedLaw rejects empty calls and duplicate call IDs up front', async () => {
    let refCalled = false
    let targetCalled = false
    const spyRef: Host<InProcessProgram> = {
      id: 'ref/spy',
      runBatch: () => {
        refCalled = true
        return Effect.succeed({ _tag: 'Loaded', version: BATCH_PROTOCOL_VERSION, answers: [] })
      },
    }
    const spyHost: Host<string> = {
      id: 'target/spy',
      runBatch: () => {
        targetCalled = true
        return Effect.succeed({ _tag: 'Loaded', version: BATCH_PROTOCOL_VERSION, answers: [] })
      },
    }

    const emptyErr = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: spyHost,
          referenceHost: spyRef,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [],
        }),
      ),
    )
    expect(emptyErr._tag).toBe('HostTransportError')
    expect(emptyErr.detail).toContain('at least one call')
    expect(refCalled).toBe(false)
    expect(targetCalled).toBe(false)

    const dupErr = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: spyHost,
          referenceHost: spyRef,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [
            { id: 'dup', call: { _tag: 'Expr', env: { a: 1, b: 2 } } },
            { id: 'dup', call: { _tag: 'Expr', env: { a: 3, b: 4 } } },
          ],
        }),
      ),
    )
    expect(dupErr._tag).toBe('HostTransportError')
    expect(dupErr.detail).toContain('duplicate call id')
    expect(refCalled).toBe(false)
    expect(targetCalled).toBe(false)
  })

  it('hostedLaw validates target responses through BatchResponse schema (version, shape, limits)', async () => {
    const wrongVersionHost: Host<string> = {
      id: 'target/wrong-version',
      runBatch: () =>
        Effect.succeed({
          _tag: 'Loaded',
          version: 2,
          answers: [{ id: 'c1', answer: { _tag: 'Value', value: 3 } }],
        } as unknown as BatchResponse),
    }
    const verErr = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: wrongVersionHost,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
        }),
      ),
    )
    expect(verErr._tag).toBe('HostTransportError')

    const mixedPayloadHost: Host<string> = {
      id: 'target/mixed',
      runBatch: () =>
        Effect.succeed({
          _tag: 'Loaded',
          version: BATCH_PROTOCOL_VERSION,
          answers: [{ id: 'c1', answer: { _tag: 'Value', value: 3 } }],
          reasons: [{ code: 'malformed-request', detail: 'smuggled' }],
        } as unknown as BatchResponse),
    }
    const mixedErr = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: mixedPayloadHost,
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
        }),
      ),
    )
    expect(mixedErr._tag).toBe('HostTransportError')

    // The reference's answers are what the target's are compared with.
    const forgetful = <P>(): Host<P> => ({
      id: 'reference/forgetful',
      runBatch: () =>
        Effect.succeed({ _tag: 'Loaded', version: BATCH_PROTOCOL_VERSION, answers: [] }),
    })
    const forgotten = await Effect.runPromise(
      Effect.flip(
        hostedLaw({
          host: forgetful<string>(),
          referenceHost: forgetful(),
          program: 'src',
          referenceProgram: exprProgram,
          identity: 'id-1',
          calls: [{ id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } }],
        }),
      ),
    )
    expect(forgotten).toMatchObject({
      detail: 'reference host "reference/forgetful" gave no answer to call "c1"',
    })
  })
})

describe('hostWire fidelity: order-independent Set equality and BigInt codec', () => {
  it('answersAgree compares Set elements order-independently', () => {
    const s1 = new Set<unknown>([1, 'two', Option.some(-0), { a: 1 }])
    const s2 = new Set<unknown>([{ a: 1 }, Option.some(-0), 'two', 1])
    expect(agreeOn(s1, s2)).toBe(true)

    const dupLeft = new Set<unknown>([{ a: 1 }, { a: 1 }])
    const dupRight = new Set<unknown>([{ a: 1 }, { a: 2 }])
    expect(agreeOn(dupLeft, dupRight)).toBe(false)
  })

  it('round-trips BigInt via metakit/BigInt and rejects malformed sentinels', () => {
    for (const n of [0n, 42n, -9_007_199_254_740_993n, 123_456_789_012_345_678_901_234_567_890n]) {
      const encoded = Schema.encodeSync(WireValue)(n)
      expect(encoded).toEqual({ _id: WIRE_BIG_INT_ID, value: n.toString() })
      const decoded = Schema.decodeUnknownSync(WireValue)(JSON.parse(JSON.stringify(encoded)))
      expect(decoded).toBe(n)
      expect(wireIdentical(n, decoded)).toBe(true)
    }
    expect(wireIdentical(1n, 1)).toBe(false)
    expect(wireIdentical(1n, 2n)).toBe(false)

    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: '01' })._tag).toBe('Failure')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: '1', extra: true })._tag).toBe('Failure')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: 1 })._tag).toBe('Failure')
    expect(encodeWireValue(1n, { maxStringLength: 0 })._tag).toBe('Failure')
  })

  it('caps BigInt digit length on encode and decode and rejects 65k-digit batches fast', () => {
    const maxDigits = '9'.repeat(1_024)
    const maxBig = BigInt(maxDigits)
    expect(encodeWireValue(maxBig)._tag).toBe('Success')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: maxDigits })._tag).toBe('Success')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: `-${maxDigits}` })._tag).toBe('Success')

    const overDigits = '9'.repeat(1_025)
    expect(encodeWireValue(BigInt(overDigits))._tag).toBe('Failure')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: overDigits })._tag).toBe('Failure')
    expect(decodeWireValue({ _id: WIRE_BIG_INT_ID, value: `-${overDigits}` })._tag).toBe('Failure')

    const digits65k = '9'.repeat(65_536)
    const batch = {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: Array.from({ length: 1_000 }, (_, i) => ({
        id: `b${i}`,
        answer: { _tag: 'Value', value: { _id: WIRE_BIG_INT_ID, value: digits65k } },
      })),
    }
    const start = performance.now()
    expect(Exit.isFailure(runExit(decodeBatchResponse(batch)))).toBe(true)
    expect(performance.now() - start).toBeLessThan(100)
  })

  it('compares large reversed object Sets without O(N^2) blowup', () => {
    const a = new Set(Array.from({ length: 1_020 }, (_, i) => ({ id: i })))
    const b = new Set(Array.from({ length: 1_020 }, (_, i) => ({ id: 1_019 - i })))
    const c = new Set(Array.from({ length: 1_020 }, (_, i) => ({ id: i === 0 ? -1 : 1_019 - i })))

    const start = performance.now()
    for (let k = 0; k < 10; k++) {
      expect(agreeOn(a, b)).toBe(true)
    }
    expect(performance.now() - start).toBeLessThan(200)
    expect(agreeOn(a, c)).toBe(false)
  })
})

describe('targetTableBuilder: required allowed keys enforce runtime exhaustiveness', () => {
  it('refuses unknown keys in add() and missing keys in seal() for Table.for and Table.uniform', () => {
    type Op = 'a' | 'b'
    type Map = { readonly a: () => number; readonly b: () => string }

    const addUnknown = () =>
      Table.for<Op, Map>(['a', 'b']).add({
        a: Row.lower(() => 1),
        // @ts-expect-error intentional unknown key to exercise runtime guard
        c: Row.lower(() => 2),
      })
    expect(addUnknown).toThrow(/unknown key "c"/)

    const sealMissing = () =>
      Table.for<Op, Map>(['a', 'b'])
        .add({ a: Row.lower(() => 1) })
        // @ts-expect-error intentional incomplete table to exercise runtime guard
        .seal()
    expect(sealMissing).toThrow(/missing keys: b/)

    const uniformUnknown = () =>
      Table.uniform<Op, () => number>(['a', 'b']).add({
        // @ts-expect-error intentional unknown key to exercise runtime guard
        z: Row.lower(() => 0),
      })
    expect(uniformUnknown).toThrow(/unknown key "z"/)

    const uniformMissing = () =>
      Table.uniform<Op, () => number>(['a', 'b'])
        .add({ b: Row.lower(() => 2) })
        // @ts-expect-error intentional incomplete table to exercise runtime guard
        .seal()
    expect(uniformMissing).toThrow(/missing keys: a/)
  })
})
