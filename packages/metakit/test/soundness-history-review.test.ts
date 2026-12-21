/**
 * Regression & security suite covering every finding from the outside reader
 * and security review of `History.encode`, `History.decode`, and
 * `History.schema` (H1–H10, M1–M7, L4).
 */
import { BigDecimal, Cause, Effect, Exit, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Opt, Ord, Sets, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { collectRedactedPaths, isRedactedTarget } from '../src/redactedFlow.js'

const DECODE: History.DecodeOptions = { maxBytes: 1_000_000, maxDepth: 64 }
const BUDGET: History.VerifyBudget = { steps: 1_000, evaluations: 10_000 }

describe('History outside reader + security review fixes', () => {
  describe('H1: History.schema(M) unified with History.encode and History.decode', () => {
    const SecState = Schema.Struct({
      n: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const SecM = Machine.make({
      state: SecState,
      transitions: {
        Public: Transition.make({
          state: SecState,
          input: Schema.Struct({
            pw: Schema.Option(Schema.Redacted(Schema.String)),
            by: Schema.Int,
          }),
          supplied: {
            apiKey: Schema.Option(Schema.Redacted(Schema.String)),
          },
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
        }),
        Bump: Transition.make({
          state: SecState,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
        }),
        HostOnly: Machine.internal(
          Transition.make({
            state: SecState,
            input: Schema.Struct({ by: Schema.Int }),
            apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
          }),
        ),
      },
    })

    it('redacts live Redacted in Sent.input and Sent.supplied via History.schema and toCodecJson', async () => {
      const start = { n: 1, secret: Option.some(Redacted.make('STATE_SECRET_123')) }
      const rec0 = Result.getOrThrow(History.recording(SecM, start))
      const step1 = Result.getOrThrow(
        History.record(
          rec0,
          {
            _tag: 'Public',
            input: { pw: Option.some(Redacted.make('INPUT_SECRET_456')), by: 2 },
          },
          { supplied: { apiKey: Option.some(Redacted.make('SUPPLIED_SECRET_789')) } },
        ),
      )
      const recorded = await Effect.runPromise(History.finish(step1.recording))

      const direct = Schema.encodeUnknownSync(History.schema(SecM))(recorded)
      const viaJson = Schema.encodeUnknownSync(Schema.toCodecJson(History.schema(SecM)))(recorded)
      for (const wire of [direct, viaJson]) {
        const text = JSON.stringify(wire)
        expect(text).not.toContain('STATE_SECRET_123')
        expect(text).not.toContain('INPUT_SECRET_456')
        expect(text).not.toContain('SUPPLIED_SECRET_789')
        expect(text).toContain(History.WIRE_REDACTED_ID)
      }
    })

    it('encodes and decodes Authored invariants and predicates as real Exprs that verify and re-encode', async () => {
      const start = { n: 5, secret: Option.none<Redacted.Redacted<string>>() }
      const authored = History.author(SecM, start)
        .invariant(st => Ord.gte(st.n, 0))
        .send(
          SecM.transitions.Bump,
          { by: 3 },
          History.Expect.admitted(({ next }) => Eq.is(next.n, 8)),
        )
        .done()

      const codec = Schema.toCodecJson(History.schema(SecM))
      const wire = Schema.encodeUnknownSync(codec)(authored)
      const decoded = Schema.decodeUnknownSync(codec)(wire)
      expect(decoded._tag).toBe('Authored')
      if (decoded._tag === 'Authored') {
        expect('node' in decoded.invariants[0]!).toBe(true)
      }

      const ver = await Effect.runPromise(
        History.verify(SecM, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
      expect(Option.isSome(ver.verified)).toBe(true)

      const reencoded = await Effect.runPromise(History.encode(SecM, decoded))
      expect(JSON.parse(reencoded)).toEqual(wire)
    })

    it('enforces all History.decode security guards through History.schema(M)', () => {
      const codec = History.schema(SecM)
      // 0-entry Witness refused
      const zeroWitness = {
        _tag: 'Witness',
        format: History.FORMAT,
        mode: 'host',
        pins: { stateSchema: 'x', arms: {}, foreign: {} },
        claim: { _tag: 'Ensures', arm: 'Public' },
        reached: false,
        start: { n: 0, secret: { _tag: 'None' } },
        entries: [],
      }
      expect(Exit.isFailure(Schema.decodeUnknownExit(codec)(zeroWitness))).toBe(true)

      // Host-only arm in client mode refused
      const clientHostArm = {
        _tag: 'Recorded',
        format: History.FORMAT,
        mode: 'client',
        pins: { stateSchema: 'x', arms: {}, foreign: {} },
        previous: { _tag: 'None' },
        start: { n: 0, secret: { _tag: 'None' } },
        entries: [
          {
            command: { _tag: 'Sent', arm: 'HostOnly', input: { by: 1 }, supplied: {} },
            outcome: { _tag: 'Admitted', writes: [], emitted: [] },
          },
        ],
      }
      expect(Exit.isFailure(Schema.decodeUnknownExit(codec)(clientHostArm))).toBe(true)

      // __proto__ write-place refused
      const protoWrite = {
        _tag: 'Recorded',
        format: History.FORMAT,
        mode: 'host',
        pins: { stateSchema: 'x', arms: {}, foreign: {} },
        previous: { _tag: 'None' },
        start: { n: 0, secret: { _tag: 'None' } },
        entries: [
          {
            command: {
              _tag: 'Sent',
              arm: 'Public',
              input: { pw: { _tag: 'None' }, by: 1 },
              supplied: { apiKey: { _tag: 'None' } },
            },
            outcome: {
              _tag: 'Admitted',
              writes: [{ kind: 'path', path: ['__proto__'], value: 1 }],
              emitted: [],
            },
          },
        ],
      }
      expect(Exit.isFailure(Schema.decodeUnknownExit(codec)(protoWrite))).toBe(true)
    })
  })

  describe('H2: Arr.keyed round-trips cleanly into Keyed tables and rejects duplicate keys', () => {
    const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const Rows = Arr.keyed(Row, r => r.id)
    const S = Schema.Struct({ rows: Rows })
    const M = Machine.make({
      state: S,
      transitions: {
        Bump: Transition.make({
          state: S,
          input: Schema.Struct({ id: Schema.String }),
          apply: ({ state, input }) => [
            Transition.patch(state.rows, input.id, r => ({ n: Num.add(r.n, 1) })),
          ],
        }),
      },
    })

    it('encodes, decodes into a real Keyed instance, and verifies Agreed', async () => {
      const start = { rows: Keyed.make(Rows, [{ id: 'a', n: 1 }]) }
      const r0 = Result.getOrThrow(History.recording(M, start))
      const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Bump', input: { id: 'a' } }))
      const recorded = await Effect.runPromise(History.finish(r1.recording))

      const json = await Effect.runPromise(History.encode(M, recorded))
      const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
      expect(Keyed.isKeyed(decoded.start.rows)).toBe(true)
      expect(Keyed.toArray(decoded.start.rows)).toEqual([{ id: 'a', n: 1 }])

      const ver = await Effect.runPromise(
        History.verify(M, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
    })

    it('rejects duplicate keys on decode', async () => {
      const start = { rows: Keyed.make(Rows, [{ id: 'a', n: 1 }]) }
      const authored = History.author(M, start).done()
      const wire = JSON.parse(await Effect.runPromise(History.encode(M, authored)))
      wire.start.rows = [
        { id: 'dup', n: 1 },
        { id: 'dup', n: 2 },
      ]
      const res = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
      )
      expect(Result.isFailure(res)).toBe(true)
    })
  })

  describe('H3: Allowlisted built-ins in ObservedWrite and plain vs custom Schema.Class', () => {
    class Point extends Schema.Class<Point>('ReviewPoint')({
      x: Schema.Int,
      y: Schema.Int,
    }) {}

    const S = Schema.Struct({
      d: Schema.Date,
      m: Schema.ReadonlyMap(Schema.String, Schema.Int),
      u: Schema.URL,
      bd: Schema.BigDecimal,
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Update: Transition.make({
          state: S,
          input: S,
          apply: ({ state, input }) => [
            Transition.set(state.d, input.d),
            Transition.set(state.m, input.m),
            Transition.set(state.u, input.u),
            Transition.set(state.bd, input.bd),
          ],
        }),
      },
    })

    it('round-trips Date, ReadonlyMap, URL, BigDecimal (no stack overflow), and plain Schema.Class through record/encode/decode/verify', async () => {
      const start = {
        d: new Date('2026-01-01T00:00:00.000Z'),
        m: new Map([['a', 1]]),
        u: new URL('https://example.com/1'),
        bd: BigDecimal.normalize(BigDecimal.fromNumberUnsafe(2.5)),
      }
      const nextInput = {
        d: new Date('2026-06-01T00:00:00.000Z'),
        m: new Map([['b', 99]]),
        u: new URL('https://example.com/2'),
        bd: BigDecimal.normalize(BigDecimal.fromNumberUnsafe(12.25)),
      }
      const r0 = Result.getOrThrow(History.recording(M, start))
      const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Update', input: nextInput }))
      const recorded = await Effect.runPromise(History.finish(r1.recording))

      const json = await Effect.runPromise(History.encode(M, recorded))
      expect(json).not.toContain('"value":{}')
      const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
      expect(decoded.start.d).toBeInstanceOf(Date)
      expect(decoded.start.m).toBeInstanceOf(Map)
      expect(decoded.start.u).toBeInstanceOf(URL)
      expect(BigDecimal.isBigDecimal(decoded.start.bd)).toBe(true)

      const ver = await Effect.runPromise(
        History.verify(M, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
      expect(Option.isSome(ver.verified)).toBe(true)

      // Plain Schema.Class accepted by History.schema and round-trips cleanly
      const ClassState = Schema.Struct({ pt: Point })
      const ClassM = Machine.make({
        state: ClassState,
        transitions: {
          Move: Transition.make({
            state: ClassState,
            input: Schema.Struct({ pt: Point }),
            apply: ({ state, input }) => [Transition.set(state.pt, input.pt)],
          }),
        },
      })
      const authored = History.author(ClassM, { pt: new Point({ x: 1, y: 2 }) })
        .send(ClassM.transitions.Move, { pt: new Point({ x: 3, y: 4 }) }, History.Expect.admitted())
        .done()
      const cJson = await Effect.runPromise(History.encode(ClassM, authored))
      const cDec = await Effect.runPromise(History.decode(ClassM, cJson, DECODE))
      expect(cDec.start.pt).toBeInstanceOf(Point)
      const cVer = await Effect.runPromise(
        History.verify(ClassM, cDec, History.runner, { budget: BUDGET }),
      )
      expect(cVer.run._tag).toBe('Agreed')
    })

    it('still refuses Schema.Class carrying a custom toCodecJson or toCodec annotation', () => {
      class CustomJson extends Schema.Class<CustomJson>('CustomJson')({ x: Schema.Int }) {}
      const CustomJsonAnnotated = CustomJson.annotate({
        toCodecJson: () => Schema.link<CustomJson>()(Schema.String, {} as any),
      })
      const BadM1 = Machine.make({
        state: Schema.Struct({ p: CustomJsonAnnotated }),
        transitions: {},
      })
      expect(() => History.schema(BadM1)).toThrow(/custom-codec/)

      const CustomCodecAnnotated = CustomJson.annotate({
        toCodec: () => Schema.link<CustomJson>()(Schema.String, {} as any),
      })
      const BadM2 = Machine.make({
        state: Schema.Struct({ p: CustomCodecAnnotated }),
        transitions: {},
      })
      expect(() => History.schema(BadM2)).toThrow(/custom-codec/)
    })
  })

  describe('H4: Authored Expect.admitted({ emitted }) uses ac.emitted and enforces zero-emit', () => {
    const Box = Schema.Struct({ note: Schema.Option(Schema.String) })
    const S = Schema.Struct({ n: Schema.Int })
    const M = Machine.make({
      state: S,
      transitions: {
        EmitOpt: Transition.make({
          state: S,
          input: Schema.Struct({
            box: Box,
            at: Schema.Date,
          }),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
          emits: ({ input }) => [Transition.emit('Noted', { box: input.box, at: input.at })],
        }),
        Silent: Transition.make({
          state: S,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })

    it('round-trips Expect.admitted({ emitted }) carrying Option and Date and hashes cleanly', async () => {
      const at = new Date('2026-03-01T00:00:00.000Z')
      const authored = History.author(M, { n: 0 })
        .send(
          M.transitions.EmitOpt,
          { box: { note: Option.some('hi') }, at },
          History.Expect.admitted({
            emitted: [{ _tag: 'Noted', box: { note: Option.some('hi') }, at }],
          }),
        )
        .done()

      const json = await Effect.runPromise(History.encode(M, authored))
      const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
      const digest = await Effect.runPromise(History.hash(M, authored))
      expect(typeof digest).toBe('string')
      const ver = await Effect.runPromise(
        History.verify(M, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
    })

    it('rejects forged Expect.admitted({ emitted }) on a zero-emit arm', async () => {
      const authored = History.author(M, { n: 0 })
        .send(M.transitions.Silent, {}, History.Expect.admitted())
        .done()
      const wire = JSON.parse(await Effect.runPromise(History.encode(M, authored)))
      wire.entries[0].expect.emitted = {
        _tag: 'Some',
        value: [{ _tag: 'Noted', box: { note: { _tag: 'None' } }, at: '2026-03-01T00:00:00.000Z' }],
      }
      const dec = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
      )
      expect(Result.isFailure(dec)).toBe(true)

      const forgedEncode = {
        ...authored,
        entries: [
          {
            command: { _tag: 'Sent', arm: 'Silent', input: {}, supplied: {} },
            expect: {
              _tag: 'Admitted',
              predicates: [],
              emitted: Option.some([{ _tag: 'Noted' }]),
            },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      expect(
        Result.isFailure(await Effect.runPromise(Effect.result(History.encode(M, forgedEncode)))),
      ).toBe(true)
    })
  })

  describe('H5: Union([Number, String]) preserves "NaN"/"Infinity"/"-Infinity" strings and metakit/NonFinite round-trips', () => {
    const S = Schema.Struct({
      v: Schema.Union([Schema.Number, Schema.String]),
      u: Schema.Union([Schema.Number, Schema.Struct({ _id: Schema.String, value: Schema.String })]),
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Set: Transition.make({
          state: S,
          input: S,
          apply: ({ state, input }) => [
            Transition.set(state.v, input.v),
            Transition.set(state.u, input.u),
          ],
        }),
      },
    })

    it('preserves string "NaN", "Infinity", "-Infinity" without numeric coercion, and round-trips real NaN/-0 and colliding user structs', async () => {
      for (const text of ['NaN', 'Infinity', '-Infinity']) {
        const authored = History.author(M, {
          v: text,
          u: { _id: 'metakit/NonFinite', value: 'NaN' },
        }).done()
        const json = await Effect.runPromise(History.encode(M, authored))
        const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
        expect(typeof decoded.start.v).toBe('string')
        expect(decoded.start.v).toBe(text)
        expect(decoded.start.u).toEqual({ _id: 'metakit/NonFinite', value: 'NaN' })
      }

      for (const num of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0]) {
        const authored = History.author(M, { v: num, u: num }).done()
        const json = await Effect.runPromise(History.encode(M, authored))
        expect(json).toContain('metakit/NonFinite')
        const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
        expect(typeof decoded.start.v).toBe('number')
        expect(Object.is(decoded.start.v, num)).toBe(true)
        expect(Object.is(decoded.start.u, num)).toBe(true)
      }
    })

    it('refuses metakit/NonFinite NaN at Schema.Int and Schema.String positions', async () => {
      const IntM = Machine.make({
        state: Schema.Struct({ n: Schema.Int, s: Schema.String }),
        transitions: {},
      })
      const base = JSON.parse(
        await Effect.runPromise(
          History.encode(IntM, History.author(IntM, { n: 1, s: 'a' }).done()),
        ),
      )
      const badInt = { ...base, start: { n: { _id: 'metakit/NonFinite', value: 'NaN' }, s: 'a' } }
      const badStr = { ...base, start: { n: 1, s: { _id: 'metakit/NonFinite', value: 'NaN' } } }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(IntM, JSON.stringify(badInt), DECODE)),
          ),
        ),
      ).toBe(true)
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(IntM, JSON.stringify(badStr), DECODE)),
          ),
        ),
      ).toBe(true)
    })
  })

  describe('H6: Forged ObservedWrite validation (no undefined/NaN injection, value-Schema, delete-on-required, keyed-field-on-plain-array)', () => {
    const S = Schema.Struct({
      n: Schema.Int,
      opt: Schema.optionalKey(Schema.Int),
      items: Schema.Array(Schema.Struct({ id: Schema.String, n: Schema.Int })),
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Noop: Transition.make({
          state: S,
          input: Schema.Struct({}),
          apply: () => [],
        }),
      },
    })

    it('rejects every forged write variant', async () => {
      const r0 = Result.getOrThrow(History.recording(M, { n: 1, items: [{ id: 'a', n: 1 }] }))
      const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Noop', input: {} }))
      const base = JSON.parse(
        await Effect.runPromise(
          History.encode(M, await Effect.runPromise(History.finish(r1.recording))),
        ),
      )

      const forgedWrites = [
        { kind: 'path', path: ['n'], value: { _id: 'metakit/Undefined' } },
        { kind: 'path', path: ['n'], value: { _id: 'metakit/NonFinite', value: 'NaN' } },
        { kind: 'path', path: ['n'], value: 'NOT_AN_INT' },
        { kind: 'delete', path: ['n'] },
        {
          kind: 'keyed-field',
          path: ['items'],
          key: { field: 'BOGUS', value: 'a' },
          field: 'n',
          value: 2,
        },
        { kind: 'path', path: [], value: { bogus: true } },
      ]

      for (const write of forgedWrites) {
        const wire = structuredClone(base)
        wire.entries[0].outcome.writes = [write]
        const res = await Effect.runPromise(
          Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
        )
        expect(Result.isFailure(res), `expected refusal for ${JSON.stringify(write)}`).toBe(true)
      }

      // Honest delete on optionalKey is still accepted
      const okDelete = structuredClone(base)
      okDelete.entries[0].outcome.writes = [{ kind: 'delete', path: ['opt'] }]
      const okRes = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(okDelete), DECODE)),
      )
      expect(Result.isSuccess(okRes)).toBe(true)
    })
  })

  describe('H7 & M7: Generated refuses non-finite and -0 everywhere, and unknown arms return HistoryEncodeError', () => {
    const S = Schema.Struct({ n: Schema.Int })
    const M = Machine.make({
      state: S,
      transitions: {
        Inc: Transition.make({
          state: S,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })

    it('rejects -0 in History.generated and rejects "NaN"/"Infinity"/-0 on decode and encode', async () => {
      const negZeroSeed = await Effect.runPromise(
        Effect.result(
          History.generated(M, { n: 0 }, [], { seed: -0, bounds: {}, assumptions: {} }),
        ),
      )
      expect(Result.isFailure(negZeroSeed)).toBe(true)

      const negZeroBound = await Effect.runPromise(
        Effect.result(
          History.generated(M, { n: 0 }, [], { seed: 1, bounds: { max: -0 }, assumptions: {} }),
        ),
      )
      expect(Result.isFailure(negZeroBound)).toBe(true)

      const negZeroAssumption = await Effect.runPromise(
        Effect.result(
          History.generated(M, { n: 0 }, [], { seed: 1, bounds: {}, assumptions: { b: -0 } }),
        ),
      )
      expect(Result.isFailure(negZeroAssumption)).toBe(true)

      const valid = await Effect.runPromise(
        History.generated(M, { n: 0 }, [], { seed: 1, bounds: { max: 5 }, assumptions: { b: 2 } }),
      )
      const wire = JSON.parse(await Effect.runPromise(History.encode(M, valid)))

      for (const mutateWire of [
        (w: any) => {
          w.seed = 'NaN'
        },
        (w: any) => {
          w.bounds.max = 'Infinity'
        },
        (w: any) => {
          w.seed = -0
        },
      ]) {
        const bad = structuredClone(wire)
        mutateWire(bad)
        const dec = await Effect.runPromise(
          Effect.result(History.decode(M, JSON.stringify(bad), DECODE)),
        )
        // JSON.stringify(-0) becomes 0, so test -0 via History.schema directly and strings via decode
        if (bad.seed !== 0) expect(Result.isFailure(dec)).toBe(true)
      }

      // Direct -0 in wire refused by History.schema
      const negZeroWire = { ...wire, seed: -0 }
      expect(Exit.isFailure(Schema.decodeUnknownExit(History.schema(M))(negZeroWire))).toBe(true)

      // M7: non-finite Generated metadata and unknown arm on Decoded<M> return HistoryEncodeError
      const forgedGen = { ...valid, seed: Number.NaN } as unknown as History.Decoded<typeof M>
      const encBadSeed = await Effect.runPromise(Effect.result(History.encode(M, forgedGen)))
      expect(Result.isFailure(encBadSeed)).toBe(true)
      if (Result.isFailure(encBadSeed)) expect(encBadSeed.failure._tag).toBe('HistoryEncodeError')

      const forgedArm = {
        ...valid,
        entries: [
          {
            command: { _tag: 'Sent', arm: 'GHOST', input: {}, supplied: {} },
            outcome: { _tag: 'Admitted', writes: [], emitted: [] },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      const encGhost = await Effect.runPromise(Effect.result(History.encode(M, forgedArm)))
      expect(Result.isFailure(encGhost)).toBe(true)
      if (Result.isFailure(encGhost)) expect(encGhost.failure._tag).toBe('HistoryEncodeError')
    })
  })

  describe('H8: NullOr(Array)/NullOr(Arr.keyed) element traversal and Option internal value key', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      n: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const KeyedRows = Arr.keyed(Row, r => r.id)
    const S = Schema.Struct({
      items: Schema.NullOr(Schema.Array(Row)),
      keyed: Schema.NullOr(KeyedRows),
      box: Schema.Option(Schema.Struct({ a: Schema.Int })),
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Noop: Transition.make({ state: S, input: Schema.Struct({}), apply: () => [] }),
      },
    })

    it('accepts honest writes into NullOr(Array) and NullOr(Arr.keyed), avoids double-escaping Redacted, and rejects forged box.value.a', async () => {
      const start = {
        items: [{ id: '1', n: 2, secret: Option.some(Redacted.make('S')) }],
        keyed: Keyed.make(KeyedRows, [{ id: '1', n: 2, secret: Option.none() }]),
        box: Option.some({ a: 1 }),
      }
      const r0 = Result.getOrThrow(History.recording(M, start))
      const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Noop', input: {} }))
      const recorded = await Effect.runPromise(History.finish(r1.recording))
      const json = await Effect.runPromise(History.encode(M, recorded))
      expect(json).not.toContain('metakit/Escape')

      // Round-trip decodes cleanly
      const dec0 = await Effect.runPromise(Effect.result(History.decode(M, json, DECODE)))
      expect(Result.isSuccess(dec0)).toBe(true)

      // Honest write into NullOr(Array) and NullOr(Arr.keyed) accepted
      const wire = JSON.parse(json)
      wire.entries[0].outcome.writes = [
        { kind: 'path', path: ['items', '0', 'n'], value: 9 },
        {
          kind: 'keyed-field',
          path: ['keyed'],
          key: { field: 'id', value: '1' },
          field: 'n',
          value: 7,
        },
      ]
      expect(
        Result.isSuccess(
          await Effect.runPromise(Effect.result(History.decode(M, JSON.stringify(wire), DECODE))),
        ),
      ).toBe(true)

      // Forged Option internal ['box', 'value', 'a'] rejected
      const badBox = JSON.parse(json)
      badBox.entries[0].outcome.writes = [{ kind: 'path', path: ['box', 'value', 'a'], value: 5 }]
      expect(
        Result.isFailure(
          await Effect.runPromise(Effect.result(History.decode(M, JSON.stringify(badBox), DECODE))),
        ),
      ).toBe(true)
    })
  })

  describe('H9: Rule 35 / DoS hardening — no untracked Defects on throwing getters, cycles, or BigInt', () => {
    const S = Schema.Struct({ n: Schema.Int })
    const M = Machine.make({ state: S, transitions: {} })

    it('turns throwing getters, cycles, and BigInt into typed failures, never Defects', async () => {
      const throwingRaw: Record<string, unknown> = {}
      Object.defineProperty(throwingRaw, 'boom', {
        enumerable: true,
        get() {
          throw new Error('getter exploded')
        },
      })
      const cyclicRaw: Record<string, unknown> = {}
      cyclicRaw.self = cyclicRaw

      for (const [label, payload] of [
        ['throwing', throwingRaw],
        ['cyclic', cyclicRaw],
        ['bigint', { big: 10n }],
      ] as const) {
        const h = {
          _tag: 'Authored',
          format: History.FORMAT,
          mode: 'host',
          start: { n: 1 },
          invariants: [],
          entries: [
            {
              command: { _tag: 'Raw', message: payload },
              expect: { _tag: 'Refused', pattern: { _tag: 'UnknownMessage' } },
            },
          ],
        } as unknown as History.Decoded<typeof M>
        const exit = await Effect.runPromiseExit(History.encode(M, h))
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          expect(Cause.hasDies(exit.cause)).toBe(false)
          const err = Cause.findErrorOption(exit.cause)
          expect(Option.isSome(err)).toBe(true)
          if (label === 'cyclic' && Option.isSome(err)) {
            expect(err.value.detail).toContain('cyclic')
          }
        }
      }

      // History.schema decode on cyclic JS object and throwing getter never dies
      const cyclicWire: Record<string, unknown> = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        invariants: [],
        entries: [],
      }
      cyclicWire.start = cyclicWire
      const exCyc = Schema.decodeUnknownExit(History.schema(M))(cyclicWire)
      expect(Exit.isFailure(exCyc)).toBe(true)
      if (Exit.isFailure(exCyc)) expect(Cause.hasDies(exCyc.cause)).toBe(false)

      const getterStart: Record<string, unknown> = {}
      Object.defineProperty(getterStart, 'n', {
        enumerable: true,
        get() {
          throw new Error('start getter exploded')
        },
      })
      const exGet = Schema.decodeUnknownExit(History.schema(M))({
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: getterStart,
        invariants: [],
        entries: [],
      })
      expect(Exit.isFailure(exGet)).toBe(true)
      if (Exit.isFailure(exGet)) expect(Cause.hasDies(exGet.cause)).toBe(false)
    })
  })

  describe('H10: Authored invariants/predicates reading Schema.Redacted cannot mint false Verified', () => {
    const S = Schema.Struct({
      n: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.String)),
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Inc: Transition.make({
          state: S,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })

    it('refuses decoded invariants and post-predicates that read redacted fields, and verify taints them instead of minting Verified', async () => {
      const authored = History.author(M, { n: 1, secret: Option.some(Redacted.make('TOP_SECRET')) })
        .invariant(st => Opt.isNone(st.secret))
        .done()

      const json = await Effect.runPromise(History.encode(M, authored))
      const dec = await Effect.runPromise(Effect.result(History.decode(M, json, DECODE)))
      expect(Result.isFailure(dec)).toBe(true)
      if (Result.isFailure(dec)) {
        expect(dec.failure._tag).toBe('HistoryDecodeError')
        if (dec.failure._tag === 'HistoryDecodeError') {
          expect(dec.failure.phase).toBe('expr')
        }
      }

      // Even if passed directly to History.verify with decoded absent Option.none(), never mints Verified!
      const absentDecoded = {
        ...authored,
        start: { n: 1, secret: Option.none<Redacted.Redacted<string>>() },
      } as unknown as History.Decoded<typeof M>
      const ver = await Effect.runPromise(
        History.verify(M, absentDecoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Partial')
      expect(Option.isNone(ver.verified)).toBe(true)

      // Post-predicate reading redacted state.secret is also refused on decode
      const authoredPost = History.author(M, { n: 1, secret: Option.none() })
        .send(
          M.transitions.Inc,
          {},
          History.Expect.admitted(({ state }) => Opt.isNone(state.secret)),
        )
        .done()
      const postJson = await Effect.runPromise(History.encode(M, authoredPost))
      const postDec = await Effect.runPromise(Effect.result(History.decode(M, postJson, DECODE)))
      expect(Result.isFailure(postDec)).toBe(true)
    })
  })

  describe('M1 & M2: encode rejects excess keys & undeclared Option, and encodes live Redacted in Raw as REDACTED_MARKER', () => {
    const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
    const S = Schema.Struct({ n: Schema.Int, p: PlainSome })
    const M = Machine.make({ state: S, transitions: {} })

    it('M1: refuses excess properties and undeclared Option.some at non-Option struct places', async () => {
      const withExcess = History.author(M, {
        n: 1,
        p: { _tag: 'Some', value: 1 },
        extra: 99,
      } as unknown as Schema.Schema.Type<typeof S>).done()
      expect(
        Result.isFailure(await Effect.runPromise(Effect.result(History.encode(M, withExcess)))),
      ).toBe(true)

      const withOption = History.author(M, {
        n: 1,
        p: Option.some(1) as unknown as { readonly _tag: 'Some'; readonly value: number },
      }).done()
      expect(
        Result.isFailure(await Effect.runPromise(Effect.result(History.encode(M, withOption)))),
      ).toBe(true)
    })

    it('M2: encodes live Redacted in Raw.message and Raw.supplied as REDACTED_MARKER (never "<redacted>")', async () => {
      const h = History.author(M, { n: 1, p: { _tag: 'Some', value: 1 } })
        .sendRaw(
          {
            message: { pw: Redacted.make('SECRET_RAW') },
            supplied: { tok: Redacted.make('SECRET_SUP') },
          },
          History.Expect.refused('UnknownMessage'),
        )
        .done()

      const json = await Effect.runPromise(History.encode(M, h))
      expect(json).not.toContain('SECRET_RAW')
      expect(json).not.toContain('SECRET_SUP')
      expect(json).not.toContain('<redacted>')
      expect(json).toContain(History.WIRE_REDACTED_ID)

      const digest = await Effect.runPromise(History.hash(M, h))
      expect(typeof digest).toBe('string')
    })
  })

  describe('M3 & M4: Rejected arms, step-1 refusals on Sent, Witness.Ensures arm, and unstopped refusal places', () => {
    const S = Schema.Struct({
      n: Schema.Int,
      secret: Schema.Option(Schema.Redacted(Schema.Struct({ inner: Schema.String }))),
    })
    const M = Machine.make({
      state: S,
      transitions: {
        Public: Transition.make({
          state: S,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
        HostOnly: Machine.internal(
          Transition.make({
            state: S,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
          }),
        ),
      },
    })

    it('rejects unknown/host-only Rejected arms, step-1 refusals on Sent, unknown Witness Ensures arm, and unstopped places', async () => {
      // M3: History.record in client mode hides host-only arm tag on Rejected
      const clientRec0 = Result.getOrThrow(
        History.recording(M, { n: 0, secret: Option.none() }, { mode: 'client' }),
      )
      const clientStep = Result.getOrThrow(
        History.record(clientRec0, { _tag: 'HostOnly', input: {} }),
      )
      const clientEntry = clientStep.recording.entries[0]!
      expect(clientEntry.command._tag).toBe('Rejected')
      if (clientEntry.command._tag === 'Rejected') {
        expect(Option.isNone(clientEntry.command.arm)).toBe(true)
      }

      const baseRec = JSON.parse(
        await Effect.runPromise(
          History.encode(M, await Effect.runPromise(History.finish(clientStep.recording))),
        ),
      )

      // M3: forged unknown Rejected arm
      const ghostRej = structuredClone(baseRec)
      ghostRej.entries[0].command.arm = { _tag: 'Some', value: 'GHOST' }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(ghostRej), DECODE)),
          ),
        ),
      ).toBe(true)

      // M3: forged host-only Rejected arm in client mode
      const hostRej = structuredClone(baseRec)
      hostRej.entries[0].command.arm = { _tag: 'Some', value: 'HostOnly' }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(hostRej), DECODE)),
          ),
        ),
      ).toBe(true)

      // M3: step-1 refusal on Recorded Sent entry
      const stepOneSent = structuredClone(baseRec)
      stepOneSent.entries[0] = {
        command: { _tag: 'Sent', arm: 'Public', input: {}, supplied: {} },
        outcome: { _tag: 'Refused', why: { _tag: 'Input' } },
      }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(stepOneSent), DECODE)),
          ),
        ),
      ).toBe(true)

      // M4: unstopped Refused why past redacted ancestor
      const unstoppedWhy = structuredClone(baseRec)
      unstoppedWhy.entries[0] = {
        command: { _tag: 'Sent', arm: 'Public', input: {}, supplied: {} },
        outcome: {
          _tag: 'Refused',
          why: {
            _tag: 'State',
            at: [
              { _tag: 'Field', name: 'secret' },
              { _tag: 'Field', name: 'inner' },
            ],
          },
        },
      }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(unstoppedWhy), DECODE)),
          ),
        ),
      ).toBe(true)

      // M4: Witness Ensures naming unknown arm
      const badWitnessEnsures = {
        _tag: 'Witness',
        format: History.FORMAT,
        mode: 'host',
        pins: baseRec.pins,
        claim: { _tag: 'Ensures', arm: 'GHOST' },
        reached: false,
        start: baseRec.start,
        entries: [
          {
            command: { _tag: 'Sent', arm: 'Public', input: {}, supplied: {} },
            outcome: { _tag: 'Admitted', writes: [], emitted: [] },
          },
        ],
      }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(badWitnessEnsures), DECODE)),
          ),
        ),
      ).toBe(true)

      // M4: Witness StateInvariant with unstopped place past redacted ancestor
      const badWitnessAt = {
        ...badWitnessEnsures,
        claim: {
          _tag: 'StateInvariant',
          origin: 'Write',
          at: [
            { _tag: 'Field', name: 'secret' },
            { _tag: 'Field', name: 'inner' },
          ],
        },
      }
      expect(
        Result.isFailure(
          await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(badWitnessAt), DECODE)),
          ),
        ),
      ).toBe(true)
    })
  })

  describe('M5, M6, L4: Sets.of/cycle redactedFlow, armCodec fail-closed, canonical SegmentWire.Key equality', () => {
    it('M5: collectRedactedPaths traverses Sets.of and isRedactedTarget terminates on recursive Schema.suspend', () => {
      interface RecNode {
        readonly next: RecNode | null
      }
      const Rec: Schema.Codec<RecNode> = Schema.Struct({
        next: Schema.NullOr(Schema.suspend((): Schema.Codec<RecNode> => Rec)),
      })
      expect(isRedactedTarget(Rec.ast, ['next', 'next'])).toBe(false)

      const SetSchema = Schema.Struct({ s: Sets.of(Schema.String) })
      expect(collectRedactedPaths(SetSchema.ast, ['state'])).toEqual([])
    })

    it('M6: armCodec fails closed with HistorySchemaError if recordsSchemaOf throws', async () => {
      const S = Schema.Struct({ n: Schema.Int })
      const BadEmit = Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: () => [],
        emits: ({ state }) => [Transition.emit('Done', { n: state.n })],
      })
      // Corrupt arm's emit field to a broken node so recordsSchemaOf throws instead of silently disabling emit validation
      const brokenArm = {
        ...BadEmit,
        emits: [{ tag: 'Done', fields: [['bad', { _tag: 'BrokenNode' }]], when: Option.none() }],
      }
      const BadM = {
        stateSchema: S,
        start: Option.none(),
        transitions: { BadEmit: brokenArm },
      } as unknown as History.AnyMachine

      const wire = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 1 },
        invariants: [],
        entries: [
          {
            command: { _tag: 'Sent', arm: 'BadEmit', input: {}, supplied: {} },
            expect: {
              _tag: 'Admitted',
              predicates: [],
              emitted: { _tag: 'Some', value: [{ bogus: 1 }] },
            },
          },
        ],
      }
      const dec = await Effect.runPromise(
        Effect.result(History.decode(BadM, JSON.stringify(wire), DECODE)),
      )
      expect(Result.isFailure(dec)).toBe(true)
      if (Result.isFailure(dec)) {
        expect(dec.failure._tag).toBe('HistorySchemaError')
      }
    })

    it('L4: equalWhyWire compares structured SegmentWire.Key independently of key insertion order', () => {
      const a: History.WhyWire = {
        _tag: 'Invalid',
        origin: { _tag: 'Selection', place: [{ _tag: 'Key', key: { a: 1, b: 2 } }] },
        at: [{ _tag: 'Key', key: { x: 1, y: 2 } }],
      }
      const b: History.WhyWire = {
        _tag: 'Invalid',
        origin: { _tag: 'Selection', place: [{ _tag: 'Key', key: { b: 2, a: 1 } }] },
        at: [{ _tag: 'Key', key: { y: 2, x: 1 } }],
      }
      expect(History.equalWhyWire(a, b)).toBe(true)

      const u1: History.WhyWire = {
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ _tag: 'Key', key: { a: 1, b: 2 } }],
      }
      const u2: History.WhyWire = {
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ _tag: 'Key', key: { b: 2, a: 1 } }],
      }
      expect(History.equalWhyWire(u1, u2)).toBe(true)
    })
  })
})
