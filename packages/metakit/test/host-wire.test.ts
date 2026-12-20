import { BigDecimal, DateTime, Duration, Effect, Exit, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Transition from '@doeixd/metakit/transition'
import { Absent } from '../src/absent.js'
import {
  answersAgree,
  BATCH_PROTOCOL_VERSION,
  BatchRequestSchema,
  decodeBatchRequest,
  decodeBatchResponse,
  encodeBatchRequest,
  encodeBatchResponse,
  inProcessHost,
  type Answer,
  type BatchRequest,
  type BatchResponse,
} from '../src/hostBatch.js'
import {
  decodeWireValue,
  encodeWireValue,
  WIRE_ABSENT_ID,
  WIRE_BIG_DECIMAL_ID,
  WIRE_DATE_ID,
  WIRE_DATE_TIME_ID,
  WIRE_DURATION_ID,
  WIRE_ESCAPE_ID,
  WIRE_NON_FINITE_ID,
  WIRE_OPTION_ID,
  WIRE_SET_ID,
  WIRE_UNDEFINED_ID,
  WireValue,
  wireValueSchema,
} from '../src/hostWire.js'
import { wireIdentical } from './support/wireIdentical.js'

const roundTripWire = (value: unknown, codec = WireValue): unknown => {
  const encoded = Schema.encodeSync(codec)(value)
  const json = JSON.parse(JSON.stringify(encoded))
  return Schema.decodeUnknownSync(codec)(json)
}

describe('hostWire: bounded bidirectional WireValue codec', () => {
  it('round-trips JSON primitives, arrays, and plain records', () => {
    const cases: ReadonlyArray<unknown> = [
      null,
      true,
      false,
      0,
      42,
      -123.5,
      '',
      'hello',
      [1, 'two', null, true],
      { a: 1, b: [true, { c: 'nested' }] },
    ]
    for (const value of cases) {
      expect(wireIdentical(value, roundTripWire(value))).toBe(true)
    }
  })

  it('round-trips undefined, Absent, -0, NaN, and ±Infinity losslessly', () => {
    expect(roundTripWire(undefined)).toBe(undefined)
    expect(roundTripWire(Absent)).toBe(Absent)

    const negZero = roundTripWire(-0)
    expect(Object.is(negZero, -0)).toBe(true)
    expect(Object.is(roundTripWire(0), 0)).toBe(true)
    expect(wireIdentical(-0, 0)).toBe(false)

    const nan = roundTripWire(Number.NaN)
    expect(Number.isNaN(nan)).toBe(true)
    expect(wireIdentical(Number.NaN, nan)).toBe(true)

    expect(roundTripWire(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY)
    expect(roundTripWire(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY)
  })

  it('round-trips Option, Set, BigDecimal, DateTime.Utc, Date, and Duration', () => {
    const optNone = roundTripWire(Option.none())
    expect(Option.isOption(optNone) && Option.isNone(optNone)).toBe(true)

    const optNested = Option.some(Option.some({ n: -0, u: undefined }))
    const optNestedOut = roundTripWire(optNested)
    expect(wireIdentical(optNested, optNestedOut)).toBe(true)

    const setIn = new Set<unknown>([1, 'two', Option.some(true), Number.NaN, Absent])
    const setOut = roundTripWire(setIn)
    expect(setOut instanceof Set).toBe(true)
    expect(Array.isArray(setOut)).toBe(false)
    expect(wireIdentical(setIn, setOut)).toBe(true)
    expect(wireIdentical(setIn, Array.from(setIn))).toBe(false)

    const decimals = [
      BigDecimal.make(12345n, 2),
      BigDecimal.make(-99999999999999999999n, 6),
      BigDecimal.make(0n, 3),
    ]
    for (const bd of decimals) {
      const out = roundTripWire(bd)
      expect(BigDecimal.isBigDecimal(out)).toBe(true)
      expect(wireIdentical(bd, out)).toBe(true)
    }
    expect(wireIdentical(BigDecimal.make(100n, 2), BigDecimal.make(1n, 0))).toBe(false)

    const utc = DateTime.makeUnsafe(1_700_000_000_000)
    const utcOut = roundTripWire(utc)
    expect(DateTime.isDateTime(utcOut) && DateTime.isUtc(utcOut)).toBe(true)
    expect(wireIdentical(utc, utcOut)).toBe(true)

    const jsDate = new Date(-86_400_000)
    const jsDateOut = roundTripWire(jsDate)
    expect(jsDateOut instanceof Date).toBe(true)
    expect(wireIdentical(jsDate, jsDateOut)).toBe(true)

    const durations = [
      Duration.millis(250),
      Duration.nanos(12_345_678_901_234_567_890n),
      Duration.infinity,
      Duration.negativeInfinity,
    ]
    for (const d of durations) {
      const out = roundTripWire(d)
      expect(Duration.isDuration(out) && wireIdentical(d, out)).toBe(true)
    }
  })

  it('escapes user records colliding with metakit/ sentinel _ids without corrupting them', () => {
    const colliding: ReadonlyArray<Record<string, unknown>> = [
      { _id: WIRE_UNDEFINED_ID },
      { _id: WIRE_ABSENT_ID },
      { _id: WIRE_NON_FINITE_ID, value: 'NaN' },
      { _id: WIRE_OPTION_ID, _tag: 'Some', value: 1 },
      { _id: WIRE_SET_ID, values: [1, 2] },
      { _id: WIRE_ESCAPE_ID, value: { a: 1 } },
      { _id: 'metakit/Custom', nested: Option.some(-0) },
    ]
    for (const record of colliding) {
      const encoded = Schema.encodeSync(WireValue)(record)
      expect(encoded).toMatchObject({ _id: WIRE_ESCAPE_ID })
      const decoded = Schema.decodeUnknownSync(WireValue)(JSON.parse(JSON.stringify(encoded)))
      expect(wireIdentical(record, decoded)).toBe(true)
    }

    const ordinary = { _id: 'user/42', name: 'Ada' }
    const encodedOrdinary = Schema.encodeSync(WireValue)(ordinary)
    expect(encodedOrdinary).toEqual(ordinary)
  })

  it('enforces maxDepth, maxNodes, and maxStringLength on both encode and decode', () => {
    const tight = wireValueSchema({ maxDepth: 2, maxNodes: 6, maxStringLength: 5 })

    // Depth boundary: root(0) -> [1] -> [2] succeeds; depth 3 fails
    expect(roundTripWire([[1]], tight)).toEqual([[1]])
    expect(() => Schema.encodeSync(tight)([[[1]]])).toThrow(/maxDepth/)
    expect(() => Schema.decodeUnknownSync(tight)([[[1]]])).toThrow(/maxDepth/)

    // Node count boundary: 7 nodes exceeds maxNodes 6
    const tooMany = [1, 2, 3, 4, 5, 6]
    expect(() => Schema.encodeSync(tight)(tooMany)).toThrow(/maxNodes/)
    expect(() => Schema.decodeUnknownSync(tight)(tooMany)).toThrow(/maxNodes/)

    // String length boundary: value and key
    expect(roundTripWire('12345', tight)).toBe('12345')
    expect(() => Schema.encodeSync(tight)('123456')).toThrow(/maxStringLength/)
    expect(() => Schema.decodeUnknownSync(tight)('123456')).toThrow(/maxStringLength/)
    expect(() => Schema.encodeSync(tight)({ toolong: 1 })).toThrow(/maxStringLength/)
    expect(() => Schema.decodeUnknownSync(tight)({ toolong: 1 })).toThrow(/maxStringLength/)

    // Cycles fail on encode; DAG sharing within maxNodes succeeds
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => Schema.encodeSync(WireValue)(cyclic)).toThrow(/cyclic/)

    const leaf = { x: 1 }
    expect(roundTripWire([leaf, leaf])).toEqual([{ x: 1 }, { x: 1 }])
  })

  it('rejects malformed sentinels, excess properties, raw non-JSON values, and __proto__', () => {
    const malformedWire: ReadonlyArray<unknown> = [
      { _id: WIRE_UNDEFINED_ID, extra: 1 },
      { _id: WIRE_ABSENT_ID, extra: 1 },
      { _id: WIRE_NON_FINITE_ID, value: 'bogus' },
      { _id: WIRE_NON_FINITE_ID, value: 'NaN', extra: 1 },
      { _id: WIRE_OPTION_ID, _tag: 'None', extra: 1 },
      { _id: WIRE_OPTION_ID, _tag: 'Some' },
      { _id: WIRE_OPTION_ID, _tag: 'Other' },
      { _id: WIRE_SET_ID, values: 'not-array' },
      { _id: WIRE_SET_ID, values: [], extra: 1 },
      { _id: WIRE_BIG_DECIMAL_ID, value: '01', scale: 0 },
      { _id: WIRE_BIG_DECIMAL_ID, value: '10', scale: 1.5 },
      { _id: WIRE_BIG_DECIMAL_ID, value: '10', scale: 0, extra: true },
      { _id: WIRE_DATE_TIME_ID, epochMillis: 1.5 },
      { _id: WIRE_DATE_TIME_ID, epochMillis: 9e15 },
      { _id: WIRE_DATE_ID, epochMillis: -0 },
      { _id: WIRE_DURATION_ID, kind: 'infinity', extra: 1 },
      { _id: WIRE_DURATION_ID, kind: 'millis', value: Number.POSITIVE_INFINITY },
      { _id: WIRE_DURATION_ID, kind: 'nanos', value: '007' },
      { _id: WIRE_DURATION_ID, kind: 'unknown' },
      { _id: WIRE_ESCAPE_ID, value: 'not-a-record' },
      { _id: WIRE_ESCAPE_ID, value: { a: 1 }, extra: 1 },
      { _id: 'metakit/UnknownSentinel' },
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -0,
      undefined,
      1n,
      Symbol('s'),
      new Map(),
    ]
    for (const bad of malformedWire) {
      expect(decodeWireValue(bad)._tag).toBe('Failure')
      expect(() => Schema.decodeUnknownSync(WireValue)(bad)).toThrow()
    }

    // __proto__ rejected on decode and encode
    const hostile: unknown = JSON.parse('{"__proto__": {"polluted": true}}')
    expect(decodeWireValue(hostile)._tag).toBe('Failure')
    expect(encodeWireValue(hostile)._tag).toBe('Failure')
    expect(Reflect.get({}, 'polluted')).toBe(undefined)

    // Unsupported runtime values on encode
    const unsupportedEncode: ReadonlyArray<unknown> = [
      new Date(Number.NaN),
      DateTime.makeZonedUnsafe(0, { timeZone: 'UTC' }),
      new Map(),
      () => 1,
      Symbol('other'),
    ]
    for (const bad of unsupportedEncode) {
      expect(encodeWireValue(bad)._tag).toBe('Failure')
    }
  })
})

describe('hostBatch: parameterized BatchRequest / BatchResponse & inProcessHost', () => {
  it('validates parameterized BatchRequest without double-encoding and rejects excess keys', () => {
    const ProgramSchema = Schema.Struct({
      format: Schema.Literal('bundle-v3'),
      nodes: Schema.Array(Schema.String),
    })
    const req: BatchRequest<Schema.Schema.Type<typeof ProgramSchema>> = {
      version: BATCH_PROTOCOL_VERSION,
      identity: 'id-1',
      program: { format: 'bundle-v3', nodes: ['lit:1'] },
      calls: [
        {
          id: 'c1',
          call: { _tag: 'Expr', env: { n: -0, opt: Option.some(BigDecimal.make(5n, 1)) } },
        },
        { id: 'c2', call: { _tag: 'Step', state: { count: 0 }, input: { delta: 1 } } },
        {
          id: 'c3',
          call: {
            _tag: 'Machine',
            state: { count: 0 },
            input: { _tag: 'Inc', input: {} },
            clientOnly: true,
          },
        },
      ],
    }

    const encoded = Effect.runSync(encodeBatchRequest(ProgramSchema, req))
    const decoded = Effect.runSync(
      decodeBatchRequest(ProgramSchema, JSON.parse(JSON.stringify(encoded))),
    )
    expect(decoded.program).toEqual(req.program)
    expect(decoded.calls.length).toBe(3)
    expect(wireIdentical(decoded.calls[0]?.call, req.calls[0]?.call)).toBe(true)

    // Excess property rejected
    const withExtra = Object.assign({}, encoded, { rogue: true })
    expect(Exit.isFailure(Effect.runSyncExit(decodeBatchRequest(ProgramSchema, withExtra)))).toBe(
      true,
    )

    // Wrong version rejected
    const wrongVersion = Object.assign({}, encoded, { version: 2 })
    expect(
      Exit.isFailure(Effect.runSyncExit(decodeBatchRequest(ProgramSchema, wrongVersion))),
    ).toBe(true)

    // Direct Schema constructor check
    const ReqSchema = BatchRequestSchema(ProgramSchema)
    expect(Schema.decodeUnknownSync(ReqSchema)(JSON.parse(JSON.stringify(encoded))).identity).toBe(
      'id-1',
    )
  })

  it('enforces strict top-level Loaded vs Unloadable BatchResponse and rejects mixed payloads', () => {
    const loaded: BatchResponse = {
      _tag: 'Loaded',
      version: 1,
      answers: [
        { id: 'a', answer: { _tag: 'Value', value: Option.some(-0) } },
        {
          id: 'b',
          answer: {
            _tag: 'Refused',
            reason: 'invalid',
            stage: Option.some('Written'),
            place: ['count'],
            origin: Option.some({ _tag: 'Write', target: ['count'] }),
            detail: 'count must be >= 0',
          },
        },
        { id: 'c', answer: { _tag: 'Crashed', detail: 'boom' } },
      ],
    }
    const encodedLoaded = Effect.runSync(encodeBatchResponse(loaded))
    const decodedLoaded = Effect.runSync(
      decodeBatchResponse(JSON.parse(JSON.stringify(encodedLoaded))),
    )
    expect(decodedLoaded._tag).toBe('Loaded')
    if (decodedLoaded._tag === 'Loaded') {
      expect(answersAgree(loaded.answers[0]!.answer, decodedLoaded.answers[0]!.answer)).toBe(true)
      expect(answersAgree(loaded.answers[1]!.answer, decodedLoaded.answers[1]!.answer)).toBe(true)
    }

    const unloadable: BatchResponse = {
      _tag: 'Unloadable',
      version: 1,
      reasons: [{ code: 'identity-mismatch', detail: 'mismatch' }],
    }
    const encodedUnloadable = Effect.runSync(encodeBatchResponse(unloadable))
    expect(
      Effect.runSync(decodeBatchResponse(JSON.parse(JSON.stringify(encodedUnloadable)))),
    ).toEqual(unloadable)

    // Mixed Loaded + reasons rejected
    const mixedLoaded = Object.assign({}, encodedLoaded, {
      reasons: [{ code: 'malformed-request', detail: 'mixed' }],
    })
    expect(Exit.isFailure(Effect.runSyncExit(decodeBatchResponse(mixedLoaded)))).toBe(true)

    // Mixed Unloadable + answers rejected
    const mixedUnloadable = Object.assign({}, encodedUnloadable, {
      answers: [],
    })
    expect(Exit.isFailure(Effect.runSyncExit(decodeBatchResponse(mixedUnloadable)))).toBe(true)

    // Empty reasons on Unloadable rejected
    expect(
      Exit.isFailure(
        Effect.runSyncExit(decodeBatchResponse({ _tag: 'Unloadable', version: 1, reasons: [] })),
      ),
    ).toBe(true)
  })

  it('runs Expr, Step, and Machine batches through inProcessHost and reports Refused/Unloadable', () => {
    const host = inProcessHost({ expectedIdentity: 'prog-1' })

    // 1. Expr batch (Value + Refused)
    const Env = Schema.Struct({ a: Schema.Number, b: Schema.Number })
    const $ = Path.from(Env)
    const divExpr = Num.div($.a, $.b, { rounding: 'toward-zero' })
    const exprRes = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'prog-1',
        program: { _tag: 'Expr', expr: divExpr },
        calls: [
          { id: 'ok', call: { _tag: 'Expr', env: { a: 10, b: 2 } } },
          { id: 'zero', call: { _tag: 'Expr', env: { a: 10, b: 0 } } },
        ],
      }),
    )
    expect(exprRes._tag).toBe('Loaded')
    if (exprRes._tag === 'Loaded') {
      expect(exprRes.answers[0]?.answer).toEqual({ _tag: 'Value', value: 5 })
      const refused = exprRes.answers[1]?.answer
      expect(refused?._tag).toBe('Refused')
      if (refused?._tag === 'Refused') {
        expect(refused.reason).toBe('ill-typed')
        expect(Option.isNone(refused.stage)).toBe(true)
        expect(refused.place).toEqual(['num.div'])
      }
    }

    // 2. Step batch (Stepped with ObservedWrite + Guard/Input/Written Refused)
    const State = Schema.Struct({
      count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const Input = Schema.Struct({ delta: Schema.Int })
    const addStep = Transition.make({
      state: State,
      input: Input,
      when: ({ input }) => Ord.gt(input.delta, -10),
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
      emits: ({ input }) => [Transition.emit('Added', { by: input.delta })],
    })

    const stepRes = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'prog-1',
        program: { _tag: 'Transition', transition: addStep },
        calls: [
          { id: 'ok', call: { _tag: 'Step', state: { count: 2 }, input: { delta: 3 } } },
          { id: 'guard', call: { _tag: 'Step', state: { count: 2 }, input: { delta: -10 } } },
          { id: 'bad-in', call: { _tag: 'Step', state: { count: 2 }, input: { delta: 'no' } } },
          { id: 'invalid', call: { _tag: 'Step', state: { count: 2 }, input: { delta: -5 } } },
        ],
      }),
    )
    expect(stepRes._tag).toBe('Loaded')
    if (stepRes._tag === 'Loaded') {
      const ok = stepRes.answers[0]?.answer
      expect(ok?._tag).toBe('Stepped')
      if (ok?._tag === 'Stepped') {
        expect(ok.state).toEqual({ count: 5 })
        expect(ok.emitted).toEqual([{ _tag: 'Added', by: 3 }])
        expect(ok.writes).toEqual([{ kind: 'path', path: ['count'], value: 5 }])
      }
      const guardRef = stepRes.answers[1]?.answer
      expect(guardRef?._tag).toBe('Refused')
      if (guardRef?._tag === 'Refused') {
        expect(guardRef.reason).toBe('guard')
        expect(guardRef.stage).toEqual(Option.some('Guard'))
      }
      const inputRef = stepRes.answers[2]?.answer
      expect(inputRef?._tag).toBe('Refused')
      if (inputRef?._tag === 'Refused') {
        expect(inputRef.reason).toBe('input')
        expect(inputRef.stage).toEqual(Option.some('Input'))
      }
      const invalidRef = stepRes.answers[3]?.answer
      expect(invalidRef?._tag).toBe('Refused')
      if (invalidRef?._tag === 'Refused') {
        expect(invalidRef.reason).toBe('invalid')
        expect(invalidRef.stage).toEqual(Option.some('Written'))
        expect(invalidRef.place).toEqual(['count'])
        expect(invalidRef.origin).toEqual(Option.some({ _tag: 'Write', target: ['count'] }))
      }
    }

    // 3. Machine batch (Stepped + UnknownMessage + clientOnly)
    const machine = Machine.make({
      state: State,
      transitions: {
        Add: addStep,
      },
    })
    const machRes = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'prog-1',
        program: { _tag: 'Machine', machine },
        calls: [
          {
            id: 'ok',
            call: {
              _tag: 'Machine',
              state: { count: 1 },
              input: { _tag: 'Add', input: { delta: 4 } },
            },
          },
          {
            id: 'unknown',
            call: {
              _tag: 'Machine',
              state: { count: 1 },
              input: { _tag: 'Missing', input: {} },
            },
          },
          {
            id: 'supplied-smuggle',
            call: {
              _tag: 'Machine',
              state: { count: 1 },
              input: { _tag: 'Add', input: { delta: 1 }, supplied: {} },
            },
          },
        ],
      }),
    )
    expect(machRes._tag).toBe('Loaded')
    if (machRes._tag === 'Loaded') {
      expect(machRes.answers[0]?.answer._tag).toBe('Stepped')
      const unk = machRes.answers[1]?.answer
      expect(unk?._tag === 'Refused' && unk.reason === 'unknown-message').toBe(true)
      const smug = machRes.answers[2]?.answer
      expect(smug?._tag === 'Refused' && smug.reason === 'supplied').toBe(true)
    }

    // 4. Unloadable cases: identity mismatch, duplicate call id, mismatched call/program kind
    const badId = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'wrong-id',
        program: { _tag: 'Expr', expr: Expr.lit(1) },
        calls: [],
      }),
    )
    expect(badId._tag === 'Unloadable' && badId.reasons[0]?.code === 'identity-mismatch').toBe(true)

    const dupIds = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'prog-1',
        program: { _tag: 'Expr', expr: Expr.lit(1) },
        calls: [
          { id: 'same', call: { _tag: 'Expr', env: {} } },
          { id: 'same', call: { _tag: 'Expr', env: {} } },
        ],
      }),
    )
    expect(dupIds._tag === 'Unloadable' && dupIds.reasons[0]?.code === 'malformed-request').toBe(
      true,
    )

    const wrongKind = Effect.runSync(
      host.runBatch({
        version: 1,
        identity: 'prog-1',
        program: { _tag: 'Expr', expr: Expr.lit(1) },
        calls: [{ id: 'c1', call: { _tag: 'Step', state: {}, input: {} } }],
      }),
    )
    expect(
      wrongKind._tag === 'Unloadable' && wrongKind.reasons[0]?.code === 'unsupported-program',
    ).toBe(true)
  })

  it('answersAgree treats Refused.detail as diagnostic while comparing reason/stage/place/origin strictly', () => {
    const a: Answer = {
      _tag: 'Refused',
      reason: 'invalid',
      stage: Option.some('Written'),
      place: ['count'],
      origin: Option.some({ _tag: 'Write', target: ['count'] }),
      detail: 'host A message',
    }
    const b: Answer = { ...a, detail: 'host B different prose' }
    const diffStage: Answer = { ...a, stage: Option.some('State') }
    const diffPlace: Answer = { ...a, place: ['other'] }
    expect(answersAgree(a, b)).toBe(true)
    expect(answersAgree(a, diffStage)).toBe(false)
    expect(answersAgree(a, diffPlace)).toBe(false)
  })
})
