/**
 * Regression & security suite covering every finding from the outside reader
 * and security review of `History.encode`, `History.decode`, and
 * `History.schema` (H1–H10, M1–M7, L4).
 */
import { BigDecimal, Cause, Effect, Exit, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Text } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { digest } from '../src/hash.js'
import { hashAny } from '../src/historyEncode.js'
import { escapeWireValue } from '../src/historyEscape.js'
import { isValidWritePlace } from '../src/historyFlow.js'
import { snapshotHistory } from '../src/historyReplay.js'
import { encodeExprCore } from '../src/historySchema.js'
import { HISTORY_DOMAIN } from '../src/historyTypes.js'
import { HeldListId } from '../src/pathStore.js'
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
      if (decoded._tag !== 'Authored') throw new Error('expected an authored history')
      expect(Expr.isExpr(decoded.invariants[0])).toBe(true)
      const outcome = decoded.entries[0]!.expect
      if (outcome._tag !== 'Admitted') throw new Error('expected an admitted step')
      expect(Expr.isExpr(outcome.predicates[0])).toBe(true)

      const ver = await Effect.runPromise(
        History.verify(SecM, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
      expect(Result.isSuccess(ver.verified)).toBe(true)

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
      expect(Result.isSuccess(ver.verified)).toBe(true)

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
            emitted: [{ _tag: 'Noted', box: { note: 'hi' }, at }],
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

      // Direct isValidWritePlace guard check: keyed-field on plain Array is refused
      expect(
        isValidWritePlace(S.ast, {
          kind: 'keyed-field',
          path: ['items'],
          key: { field: 'id', value: 'a' },
          field: 'n',
          value: 2,
        }),
      ).toBe(false)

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
      expect(() => escapeWireValue(cyclicRaw)).toThrow(/cyclic/)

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

    it('refuses encoded and decoded invariants and post-predicates that read redacted fields, and verify taints them instead of minting Verified', async () => {
      const authored = History.author(M, { n: 1, secret: Option.some(Redacted.make('TOP_SECRET')) })
        .invariant(st => Opt.isNone(st.secret))
        .done()

      // Encode refuses invariant reading redacted field
      const encInv = await Effect.runPromise(Effect.result(History.encode(M, authored)))
      expect(Result.isFailure(encInv)).toBe(true)
      if (Result.isFailure(encInv)) {
        expect(encInv.failure._tag).toBe('HistoryEncodeError')
        if (encInv.failure._tag === 'HistoryEncodeError') expect(encInv.failure.phase).toBe('expr')
      }

      // Decode independently refuses wire-crafted invariant reading redacted field
      const baseJson = JSON.parse(
        await Effect.runPromise(
          History.encode(M, History.author(M, { n: 1, secret: Option.none() }).done()),
        ),
      )
      const invArtifact = await Effect.runPromise(Artifact.encodeExpr(authored.invariants[0]!))
      const wireWithInv = { ...baseJson, invariants: [invArtifact] }
      const dec = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(wireWithInv), DECODE)),
      )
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
      expect(Result.isFailure(ver.verified)).toBe(true)

      // Post-predicate reading redacted state.secret is refused on encode, decode, AND tainted in verify
      const authoredPost = History.author(M, { n: 1, secret: Option.none() })
        .send(
          M.transitions.Inc,
          {},
          History.Expect.admitted(({ state }) => Opt.isNone(state.secret)),
        )
        .done()
      const encPost = await Effect.runPromise(Effect.result(History.encode(M, authoredPost)))
      expect(Result.isFailure(encPost)).toBe(true)
      if (Result.isFailure(encPost)) {
        expect(encPost.failure._tag).toBe('HistoryEncodeError')
      }

      const predNode =
        authoredPost.entries[0]!.expect._tag === 'Admitted'
          ? authoredPost.entries[0]!.expect.predicates[0]!
          : undefined
      const postArtifact = await Effect.runPromise(Artifact.encodeExpr(predNode!))
      const cleanPostWire = JSON.parse(
        await Effect.runPromise(
          History.encode(
            M,
            History.author(M, { n: 1, secret: Option.none() })
              .send(M.transitions.Inc, {}, History.Expect.admitted())
              .done(),
          ),
        ),
      )
      cleanPostWire.entries[0].expect.predicates = [postArtifact]
      const postDec = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(cleanPostWire), DECODE)),
      )
      expect(Result.isFailure(postDec)).toBe(true)

      // Direct verify of authoredPost with absent secret MUST taint the post-predicate (Partial, never Verified)
      const verPost = await Effect.runPromise(
        History.verify(M, authoredPost, History.runner, { budget: BUDGET }),
      )
      expect(verPost.run._tag).toBe('Partial')
      expect(Result.isFailure(verPost.verified)).toBe(true)
    })
  })

  describe('M1 & M2: encode rejects excess keys & undeclared Option, and refuses a live Redacted in Raw', () => {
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

    it.each([
      { message: { pw: Redacted.make('SECRET_RAW') } },
      { message: {}, supplied: { tok: Redacted.make('SECRET_RAW') } },
    ])(
      'M2: refuses a live Redacted in a Raw command, whose marker could not be read back',
      async raw => {
        const h = History.author(M, { n: 1, p: { _tag: 'Some', value: 1 } })
          .sendRaw(raw, History.Expect.refused('UnknownMessage'))
          .done()

        const refused = await Effect.runPromise(Effect.flip(History.encode(M, h)))
        expect(refused).toMatchObject({ _tag: 'HistoryEncodeError', entry: 0 })
        expect(String(refused)).not.toContain('SECRET_RAW')
      },
    )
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

  describe('Confirming review fixes (H1–H5, M1–M3, L1–L2)', () => {
    it('Confirm-H1: encodeValue snapshots history once inside typed error boundary (no defects or mode/arm TOCTOU)', async () => {
      const S = Schema.Struct({ n: Schema.Int })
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

      // Throwing entries getter returns typed HistoryEncodeError (never Effect defect)
      const throwingEntries = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 0 },
        invariants: [],
        get entries() {
          throw new Error('entries getter boom')
        },
      } as unknown as History.Decoded<typeof M>
      const exEntries = await Effect.runPromiseExit(History.encode(M, throwingEntries))
      expect(Exit.isFailure(exEntries)).toBe(true)
      if (Exit.isFailure(exEntries)) {
        expect(Cause.hasDies(exEntries.cause)).toBe(false)
        expect(Option.isSome(Cause.findErrorOption(exEntries.cause))).toBe(true)
      }

      // Throwing expr.node getter returns typed HistoryEncodeError
      const throwingInv = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 0 },
        invariants: [
          {
            get node() {
              throw new Error('expr.node boom')
            },
          },
        ],
        entries: [],
      } as unknown as History.Decoded<typeof M>
      const exInv = await Effect.runPromiseExit(History.encode(M, throwingInv))
      expect(Exit.isFailure(exInv)).toBe(true)
      if (Exit.isFailure(exInv)) {
        expect(Cause.hasDies(exInv.cause)).toBe(false)
      }

      // Flipping mode getter is read once: authorization and output agree
      let modeReads = 0
      const flipMode = {
        _tag: 'Authored',
        format: History.FORMAT,
        get mode() {
          modeReads++
          return modeReads === 1 ? 'host' : 'client'
        },
        start: { n: 0 },
        invariants: [],
        entries: [
          {
            command: { _tag: 'Sent', arm: 'HostOnly', input: {}, supplied: {} },
            expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      const wireMode = JSON.parse(await Effect.runPromise(History.encode(M, flipMode)))
      expect(modeReads).toBe(1)
      expect(wireMode.mode).toBe('host')

      // Flipping cmd.arm getter is read once: authorization and output agree
      let armReads = 0
      const flipArm = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'client',
        start: { n: 0 },
        invariants: [],
        entries: [
          {
            command: {
              _tag: 'Sent',
              get arm() {
                armReads++
                return armReads === 1 ? 'Public' : 'HostOnly'
              },
              input: {},
              supplied: {},
            },
            expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      const wireArm = JSON.parse(await Effect.runPromise(History.encode(M, flipArm)))
      expect(armReads).toBe(1)
      expect(wireArm.entries[0].command.arm).toBe('Public')
    })

    it('Confirm-H2, M3, L2: Verified history is deeply frozen, restores emitted Schema.Class/BigDecimal, and fails loudly on Class restoration error', async () => {
      class Coord extends Schema.Class<Coord>('ConfirmCoord')({
        x: Schema.Int,
        y: Schema.Int,
      }) {}
      const S = Schema.Struct({
        pt: Coord,
        bd: Schema.BigDecimal,
      })
      const M = Machine.make({
        state: S,
        transitions: {
          Move: Transition.make({
            state: S,
            input: Schema.Struct({ pt: Coord, bd: Schema.BigDecimal }),
            apply: ({ state, input }) => [
              Transition.set(state.pt, input.pt),
              Transition.set(state.bd, input.bd),
            ],
            emits: ({ input }) => [Transition.emit('Moved', { pt: input.pt, bd: input.bd })],
          }),
        },
      })

      const start = {
        pt: new Coord({ x: 1, y: 2 }),
        bd: BigDecimal.normalize(BigDecimal.fromNumberUnsafe(1.5)),
      }
      const next = {
        pt: new Coord({ x: 5, y: 6 }),
        bd: BigDecimal.normalize(BigDecimal.fromNumberUnsafe(3.25)),
      }

      // A Coord also fits the logical record's struct. Only the write keeps its class.
      const moved = { _tag: 'Moved', pt: next.pt, bd: next.bd } as const
      expect(Schema.is(Machine.records(M.transitions.Move))(moved)).toBe(true)
      const exactWith = (pt: { x: number; y: number }) =>
        History.author(M, start)
          .send(
            M.transitions.Move,
            next,
            History.Expect.exact({
              _tag: 'Admitted',
              writes: [
                { kind: 'path', path: ['pt'], value: next.pt },
                { kind: 'path', path: ['bd'], value: next.bd },
              ],
              emitted: [{ ...moved, pt }],
            }),
          )
          .done()
      const direct = await Effect.runPromise(
        History.verify(M, exactWith(next.pt), History.runner, { budget: BUDGET }),
      )
      const snapshot = Result.getOrThrow(direct.verified).history
      if (snapshot._tag !== 'Authored') throw new Error('expected an authored snapshot')
      const expected = snapshot.entries[0]!.expect
      if (expected._tag !== 'Exact' || expected.outcome._tag !== 'Admitted')
        throw new Error('expected an exact admitted outcome')
      const point = expected.outcome.emitted[0]!.pt
      expect(point).toStrictEqual({ x: 5, y: 6 })
      expect(Object.isFrozen(point)).toBe(true)
      const exactAuthored = exactWith({ x: 5, y: 6 })
      const exactDec = await Effect.runPromise(
        History.decode(M, await Effect.runPromise(History.encode(M, exactAuthored)), DECODE),
      )
      const exactVer = await Effect.runPromise(
        History.verify(M, exactDec, History.runner, { budget: BUDGET }),
      )
      expect(exactVer.run._tag).toBe('Agreed')
      expect(Result.isSuccess(exactVer.verified)).toBe(true)
      if (Result.isSuccess(exactVer.verified)) {
        const vh = exactVer.verified.success.history
        expect(Object.isFrozen(vh)).toBe(true)
        expect(Object.isFrozen(vh.start)).toBe(true)
        expect(vh.start.pt).toBeInstanceOf(Coord)
        expect(Object.isFrozen(vh.start.pt)).toBe(true)
        expect(BigDecimal.isBigDecimal(vh.start.bd)).toBe(true)
        expect(Object.isFrozen(vh.start.bd)).toBe(true)
        expect(Object.isFrozen(vh.entries)).toBe(true)
        expect(Object.isFrozen(vh.entries[0])).toBe(true)
        expect(Object.isFrozen(vh.entries[0]!.command)).toBe(true)
        if (
          vh._tag === 'Authored' &&
          vh.entries[0]!.expect._tag === 'Exact' &&
          vh.entries[0]!.expect.outcome._tag === 'Admitted'
        ) {
          const out = vh.entries[0]!.expect.outcome
          expect(Object.isFrozen(out)).toBe(true)
          expect(Object.isFrozen(out.writes)).toBe(true)
          expect(Object.isFrozen(out.writes[0])).toBe(true)
          expect(Object.isFrozen(out.emitted)).toBe(true)
          const em0 = out.emitted[0]!
          expect(em0.pt).toStrictEqual({ x: 5, y: 6 })
          expect(Object.isFrozen(em0.pt)).toBe(true)
          expect(BigDecimal.isBigDecimal(em0.bd)).toBe(true)
          expect(Object.isFrozen(em0.bd)).toBe(true)
        }
        expect(() => {
          ;(vh.entries as unknown as Array<unknown>).push({})
        }).toThrow(TypeError)
        expect(() => {
          ;(vh.start.pt as unknown as { x: number }).x = 999
        }).toThrow(TypeError)
      }

      // M3: Authored Expect.admitted({ emitted }) restores Class & BigDecimal and freezes them
      const authored = History.author(M, start)
        .send(
          M.transitions.Move,
          next,
          History.Expect.admitted({
            emitted: [{ _tag: 'Moved', pt: { x: 5, y: 6 }, bd: next.bd }],
          }),
        )
        .done()
      const authDec = await Effect.runPromise(
        History.decode(M, await Effect.runPromise(History.encode(M, authored)), DECODE),
      )
      const authVer = await Effect.runPromise(
        History.verify(M, authDec, History.runner, { budget: BUDGET }),
      )
      expect(authVer.run._tag).toBe('Agreed')
      expect(Result.isSuccess(authVer.verified)).toBe(true)
      if (Result.isSuccess(authVer.verified)) {
        const vh = authVer.verified.success.history
        if (
          vh._tag === 'Authored' &&
          vh.entries[0]!.expect._tag === 'Admitted' &&
          Option.isSome(vh.entries[0]!.expect.emitted)
        ) {
          const em0 = vh.entries[0]!.expect.emitted.value[0]!
          expect(em0.pt).toStrictEqual({ x: 5, y: 6 })
          expect(Object.isFrozen(em0.pt)).toBe(true)
          expect(BigDecimal.isBigDecimal(em0.bd)).toBe(true)
          expect(Object.isFrozen(em0.bd)).toBe(true)
        }
      }

      // L2: Class restoration failure fails verify loudly (never silently downgrades to plain object)
      class CheckedCoord extends Schema.Class<CheckedCoord>('ConfirmCheckedCoord')({
        x: Schema.Int,
      }) {
        constructor(props: { readonly x: number }, options?: Schema.MakeOptions) {
          super(props, options)
          if (props.x < 0) throw new Error('negative x forbidden')
        }
      }
      const CheckedState = Schema.Struct({ pt: CheckedCoord })
      const CheckedM = Machine.make({ state: CheckedState, transitions: {} })
      const badStart = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { pt: { x: -5 } },
        invariants: [],
        entries: [],
      } as unknown as History.Decoded<typeof CheckedM>
      const badVer = await Effect.runPromise(
        History.verify(CheckedM, badStart, History.runner, { budget: BUDGET }),
      )
      expect(badVer.run._tag).toBe('Failed')
      expect(Result.isFailure(badVer.verified)).toBe(true)
      // The state Schema refuses that start too, so the snapshot is asked by itself.
      expect(() => snapshotHistory(badStart, CheckedM)).toThrow()
    })

    it('Confirm-H3: keyed writes validate key domain, keyed-insert row key identity, and forbid key-field mutation', async () => {
      const IntRow = Schema.Struct({
        id: Schema.Int,
        qty: Schema.Int,
        note: Schema.optionalKey(Schema.String),
      })
      const IntRows = Arr.keyed(IntRow, r => r.id)
      const CompRow = Schema.Struct({
        org: Text.wellFormed,
        seq: Schema.Int,
        val: Schema.Int,
      })
      const CompRows = Arr.keyed(
        CompRow,
        Key.by(r => [r.org, r.seq]),
      )
      const S = Schema.Struct({ ints: IntRows, comps: CompRows })
      const M = Machine.make({
        state: S,
        transitions: {
          Noop: Transition.make({ state: S, input: Schema.Struct({}), apply: () => [] }),
        },
      })
      const start = {
        ints: Keyed.make(IntRows, [{ id: 1, qty: 10, note: 'a' }]),
        comps: Keyed.make(CompRows, [{ org: 'acme', seq: 1, val: 5 }]),
      }
      const r0 = Result.getOrThrow(History.recording(M, start))
      const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Noop', input: {} }))
      const base = JSON.parse(
        await Effect.runPromise(
          History.encode(M, await Effect.runPromise(History.finish(r1.recording))),
        ),
      )
      const compKeyField = Key.by<Schema.Schema.Type<typeof CompRow>, any>(r => [r.org, r.seq])[
        'Key.by'
      ](CompRow.ast).id

      const badWrites = [
        // Wrong key domain on scalar int key
        { kind: 'keyed-remove', path: ['ints'], key: { field: 'id', value: 'not-an-int' } },
        { kind: 'keyed-remove', path: ['ints'], key: { field: 'id', value: 1.5 } },
        // Wrong key domain on structured key
        {
          kind: 'keyed-remove',
          path: ['comps'],
          key: { field: compKeyField, value: ['acme', 'bad-seq'] },
        },
        // keyed-insert row key differs from observed key (scalar)
        {
          kind: 'keyed-insert',
          path: ['ints'],
          key: { field: 'id', value: 1 },
          index: 0,
          value: { id: 2, qty: 5 },
        },
        // keyed-insert row key differs from observed key (structured)
        {
          kind: 'keyed-insert',
          path: ['comps'],
          key: { field: compKeyField, value: ['acme', 1] },
          index: 0,
          value: { org: 'other', seq: 1, val: 5 },
        },
        // keyed-field attempting to mutate scalar key field
        {
          kind: 'keyed-field',
          path: ['ints'],
          key: { field: 'id', value: 1 },
          field: 'id',
          value: 2,
        },
        // keyed-field attempting to mutate structured key component
        {
          kind: 'keyed-field',
          path: ['comps'],
          key: { field: compKeyField, value: ['acme', 1] },
          field: 'org',
          value: 'evil',
        },
      ]
      for (const write of badWrites) {
        const wire = structuredClone(base)
        wire.entries[0].outcome.writes = [write]
        const dec = await Effect.runPromise(
          Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
        )
        expect(Result.isFailure(dec), `expected refusal for ${JSON.stringify(write)}`).toBe(true)
      }

      const goodWrites = [
        { kind: 'keyed-remove', path: ['ints'], key: { field: 'id', value: 1 } },
        {
          kind: 'keyed-insert',
          path: ['ints'],
          key: { field: 'id', value: 2 },
          index: 0,
          value: { id: 2, qty: 20 },
        },
        {
          kind: 'keyed-field',
          path: ['ints'],
          key: { field: 'id', value: 2 },
          field: 'qty',
          value: 25,
        },
        {
          kind: 'keyed-field-delete',
          path: ['ints'],
          key: { field: 'id', value: 2 },
          field: 'note',
        },
        {
          kind: 'keyed-insert',
          path: ['comps'],
          key: { field: compKeyField, value: ['acme', 2] },
          index: 1,
          value: { org: 'acme', seq: 2, val: 9 },
        },
        {
          kind: 'keyed-field',
          path: ['comps'],
          key: { field: compKeyField, value: ['acme', 2] },
          field: 'val',
          value: 11,
        },
      ]
      const okWire = structuredClone(base)
      okWire.entries[0].outcome.writes = goodWrites
      const okDec = await Effect.runPromise(
        Effect.result(History.decode(M, JSON.stringify(okWire), DECODE)),
      )
      expect(Result.isSuccess(okDec)).toBe(true)
    })

    it('Confirm-H4: union write path resolution preserves all branches in both orders (including nested, optional, keyed, redacted)', async () => {
      const VarA = Schema.Struct({
        kind: Schema.Literal('A'),
        value: Schema.String,
        nested: Schema.Struct({ x: Schema.String }),
        opt: Schema.optionalKey(Schema.String),
        secretOrInt: Schema.Option(Schema.Redacted(Schema.String)),
      })
      const VarB = Schema.Struct({
        kind: Schema.Literal('B'),
        value: Schema.Int,
        nested: Schema.Struct({ x: Schema.Int }),
        opt: Schema.Int,
        secretOrInt: Schema.Int,
      })
      const RowA = Schema.Struct({ id: Schema.String, v: Schema.String })
      const RowB = Schema.Struct({ id: Schema.String, v: Schema.Int })

      for (const [label, uSchema, kSchema] of [
        [
          'A-then-B',
          Schema.Union([VarA, VarB]),
          Schema.Union([Arr.keyed(RowA, r => r.id), Arr.keyed(RowB, r => r.id)]),
        ],
        [
          'B-then-A',
          Schema.Union([VarB, VarA]),
          Schema.Union([Arr.keyed(RowB, r => r.id), Arr.keyed(RowA, r => r.id)]),
        ],
      ] as const) {
        const S = Schema.Struct({ u: uSchema, k: kSchema })
        const M = Machine.make({
          state: S,
          transitions: {
            Noop: Transition.make({ state: S, input: Schema.Struct({}), apply: () => [] }),
          },
        })
        const r0 = Result.getOrThrow(
          History.recording(M, {
            u: { kind: 'B', value: 1, nested: { x: 2 }, opt: 3, secretOrInt: 4 },
            k: Keyed.make(
              Arr.keyed(RowB, r => r.id),
              [{ id: '1', v: 1 }],
            ),
          }),
        )
        const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Noop', input: {} }))
        const base = JSON.parse(
          await Effect.runPromise(
            History.encode(M, await Effect.runPromise(History.finish(r1.recording))),
          ),
        )

        // Both string (VarA) and int (VarB) writes succeed regardless of union order
        const wire = structuredClone(base)
        wire.entries[0].outcome.writes = [
          { kind: 'path', path: ['u', 'value'], value: 'text' },
          { kind: 'path', path: ['u', 'value'], value: 42 },
          { kind: 'path', path: ['u', 'nested', 'x'], value: 'hi' },
          { kind: 'path', path: ['u', 'nested', 'x'], value: 7 },
          { kind: 'path', path: ['u', 'opt'], value: 'opt-str' },
          { kind: 'path', path: ['u', 'opt'], value: 9 },
          {
            kind: 'path',
            path: ['u', 'secretOrInt'],
            value: { _tag: 'Some', value: History.REDACTED_MARKER },
          },
          { kind: 'path', path: ['u', 'secretOrInt'], value: 55 },
          {
            kind: 'keyed-field',
            path: ['k'],
            key: { field: 'id', value: '1' },
            field: 'v',
            value: 'str-row',
          },
          {
            kind: 'keyed-field',
            path: ['k'],
            key: { field: 'id', value: '1' },
            field: 'v',
            value: 99,
          },
        ]
        const ok = await Effect.runPromise(
          Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
        )
        expect(Result.isSuccess(ok), `order ${label} should accept both branches`).toBe(true)

        // Boolean fits neither branch -> refused
        const bad = structuredClone(base)
        bad.entries[0].outcome.writes = [{ kind: 'path', path: ['u', 'value'], value: true }]
        const refused = await Effect.runPromise(
          Effect.result(History.decode(M, JSON.stringify(bad), DECODE)),
        )
        expect(Result.isFailure(refused), `order ${label} should refuse boolean`).toBe(true)
      }
    })

    it('Confirm-H5: pure Schema.Number accepts legacy v1 NaN/Infinity/-Infinity strings while Union([Number, String]) keeps them strings', async () => {
      const S = Schema.Struct({
        n: Schema.Number,
        pos: Schema.Number,
        neg: Schema.Number,
        mix: Schema.Union([Schema.Number, Schema.String]),
        i: Schema.Int,
      })
      const M = Machine.make({ state: S, transitions: {} })

      // Frozen v1 fixture as produced by pre-8c4b4b48d Effect Schema.toCodecJson(Schema.Number)
      const legacyV1Fixture = JSON.stringify({
        _tag: 'Authored',
        format: 'metakit-history@1',
        mode: 'host',
        start: { n: 'NaN', pos: 'Infinity', neg: '-Infinity', mix: 'NaN', i: 7 },
        invariants: [],
        entries: [],
      })
      const dec = await Effect.runPromise(History.decode(M, legacyV1Fixture, DECODE))
      expect(Object.is(dec.start.n, Number.NaN)).toBe(true)
      expect(Object.is(dec.start.pos, Number.POSITIVE_INFINITY)).toBe(true)
      expect(Object.is(dec.start.neg, Number.NEGATIVE_INFINITY)).toBe(true)
      expect(typeof dec.start.mix).toBe('string')
      expect(dec.start.mix).toBe('NaN')

      // Re-encoding emits canonical metakit/NonFinite tokens for numbers and plain string for mix
      const reencoded = JSON.parse(await Effect.runPromise(History.encode(M, dec)))
      expect(reencoded.start.n).toEqual({ _id: 'metakit/NonFinite', value: 'NaN' })
      expect(reencoded.start.mix).toBe('NaN')

      // Schema.Int still refuses legacy "NaN"
      const badIntFixture = JSON.stringify({
        _tag: 'Authored',
        format: 'metakit-history@1',
        mode: 'host',
        start: { n: 1, pos: 2, neg: 3, mix: 'ok', i: 'NaN' },
        invariants: [],
        entries: [],
      })
      expect(
        Result.isFailure(
          await Effect.runPromise(Effect.result(History.decode(M, badIntFixture, DECODE))),
        ),
      ).toBe(true)
    })

    it('Confirm-M1: raw ReadonlySet scopes adaptation to Set leaves, keeping excess/Option checks on siblings and write codecs', async () => {
      const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
      const S = Schema.Struct({
        tags: Schema.ReadonlySet(Schema.String),
        count: Schema.Int,
        box: PlainSome,
      })
      const M = Machine.make({ state: S, transitions: {} })
      const WriteS = Schema.Struct({ count: Schema.Int, box: PlainSome })
      const WriteM = Machine.make({
        state: WriteS,
        transitions: {
          Noop: Transition.make({ state: WriteS, input: Schema.Struct({}), apply: () => [] }),
        },
      })

      // Honest value with ReadonlySet round-trips cleanly
      const honest = History.author(M, {
        tags: new Set(['a']),
        count: 1,
        box: { _tag: 'Some', value: 2 },
      }).done()
      const json = await Effect.runPromise(History.encode(M, honest))
      const dec = await Effect.runPromise(History.decode(M, json, DECODE))
      expect(dec.start.tags).toEqual(new Set(['a']))

      // Sibling excess property refused even when ReadonlySet is in the same struct
      const withExcess = History.author(M, {
        tags: new Set(['a']),
        count: 1,
        box: { _tag: 'Some', value: 2 },
        extra: 99,
      } as unknown as Schema.Schema.Type<typeof S>).done()
      expect(
        Result.isFailure(await Effect.runPromise(Effect.result(History.encode(M, withExcess)))),
      ).toBe(true)

      // Sibling undeclared Option.some refused even when ReadonlySet is in the same struct
      const withOption = History.author(M, {
        tags: new Set(['a']),
        count: 1,
        box: Option.some(2) as unknown as { readonly _tag: 'Some'; readonly value: number },
      }).done()
      expect(
        Result.isFailure(await Effect.runPromise(Effect.result(History.encode(M, withOption)))),
      ).toBe(true)

      // Write codec also rejects excess property on observed write value
      const forgedWrite = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { count: 1, box: { _tag: 'Some', value: 2 } },
        invariants: [],
        entries: [
          {
            command: { _tag: 'Sent', arm: 'Noop', input: {}, supplied: {} },
            expect: {
              _tag: 'Exact',
              outcome: {
                _tag: 'Admitted',
                writes: [
                  {
                    kind: 'path',
                    path: ['box'],
                    value: { _tag: 'Some', value: 3, excess: 123 },
                  },
                ],
                emitted: [],
              },
            },
          },
        ],
      } as unknown as History.Decoded<typeof WriteM>
      expect(
        Result.isFailure(
          await Effect.runPromise(Effect.result(History.encode(WriteM, forgedWrite))),
        ),
      ).toBe(true)
    })

    it('Confirm-M2: Raw payloads reject non-plain executable objects with inherited toJSON and strip non-enumerable toJSON', async () => {
      const S = Schema.Struct({ n: Schema.Int })
      const M = Machine.make({ state: S, transitions: {} })

      const inheritedToJson = Object.create({
        toJSON() {
          return { leaked: 'inherited' }
        },
      })
      class EvilPayload {
        toJSON() {
          return { leaked: 'class' }
        }
      }

      for (const evil of [inheritedToJson, new EvilPayload()]) {
        const h = History.author(M, { n: 1 })
          .sendRaw({ message: evil }, History.Expect.refused('UnknownMessage'))
          .done()
        const enc = await Effect.runPromise(Effect.result(History.encode(M, h)))
        expect(Result.isFailure(enc)).toBe(true)
        if (Result.isFailure(enc)) expect(enc.failure._tag).toBe('HistoryEncodeError')
      }

      // Plain object with non-enumerable toJSON has toJSON stripped (never executed)
      const nonEnum: Record<string, unknown> = { ok: 1 }
      Object.defineProperty(nonEnum, 'toJSON', {
        enumerable: false,
        value: () => ({ leaked: 'non-enum' }),
      })
      const hNonEnum = History.author(M, { n: 1 })
        .sendRaw({ message: nonEnum }, History.Expect.refused('UnknownMessage'))
        .done()
      const encoded = await Effect.runPromise(History.encode(M, hNonEnum))
      expect(encoded).not.toContain('leaked')
      expect(JSON.parse(encoded).entries[0].command.message).toEqual({ ok: 1 })
    })
  })

  describe('Round 2 confirming review fixes (H1–H4, M1–M2, L1–L2)', () => {
    it('Round2-H1: snapshots expression trees and schema-directed payloads once at ingress so nested throwing/flipping getters produce typed HistoryEncodeError', async () => {
      const S = Schema.Struct({ n: Schema.Int })
      const M = Machine.make({
        state: S,
        transitions: {
          Add: Transition.make({
            state: S,
            input: Schema.Struct({ by: Schema.Int }),
            supplied: { tok: Schema.String },
            apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
          }),
        },
      })

      // Codex exact counterexample: throwing getter on expr.node._tag
      const throwingTagNode: Record<string, unknown> = {}
      Object.defineProperty(throwingTagNode, '_tag', {
        enumerable: true,
        get() {
          throw new Error('unreadable node')
        },
      })
      const badInvHistory = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 1 },
        invariants: [{ node: throwingTagNode }],
        entries: [],
      } as unknown as History.Decoded<typeof M>

      const exTag = await Effect.runPromiseExit(History.encode(M, badInvHistory))
      expect(Exit.isFailure(exTag)).toBe(true)
      if (Exit.isFailure(exTag)) {
        expect(Cause.hasDies(exTag.cause)).toBe(false)
        const err = Cause.findErrorOption(exTag.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) {
          expect(err.value._tag).toBe('HistoryEncodeError')
          if (err.value._tag === 'HistoryEncodeError') expect(err.value.phase).toBe('expr')
        }
      }

      // Direct encodeExprCore call on throwing node also produces typed HistoryEncodeError (no Defect)
      const exDirect = await Effect.runPromiseExit(
        encodeExprCore(
          { node: throwingTagNode } as unknown as History.StatePredicate<typeof M>,
          [],
        ),
      )
      expect(Exit.isFailure(exDirect)).toBe(true)
      if (Exit.isFailure(exDirect)) {
        expect(Cause.hasDies(exDirect.cause)).toBe(false)
        const err = Cause.findErrorOption(exDirect.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('HistoryEncodeError')
      }

      // Nested throwing getter inside If.cond
      const badNestedExpr = {
        node: {
          _tag: 'If',
          cond: throwingTagNode,
          then: { _tag: 'Lit', value: true },
          otherwise: { _tag: 'Lit', value: false },
        },
      }
      const badNestedHistory = {
        ...badInvHistory,
        invariants: [badNestedExpr],
      } as unknown as History.Decoded<typeof M>
      const exNested = await Effect.runPromiseExit(History.encode(M, badNestedHistory))
      expect(Exit.isFailure(exNested)).toBe(true)
      if (Exit.isFailure(exNested)) {
        expect(Cause.hasDies(exNested.cause)).toBe(false)
        const err = Cause.findErrorOption(exNested.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('HistoryEncodeError')
      }

      // Flipping getter on Path.segments inside invariant is read once
      let segReads = 0
      const flippingPathNode: Record<string, unknown> = {
        _tag: 'Path',
        ast: Option.none(),
      }
      Object.defineProperty(flippingPathNode, 'segments', {
        enumerable: true,
        get() {
          segReads++
          return segReads === 1 ? ['n'] : ['secret']
        },
      })
      const flipExprHistory = {
        ...badInvHistory,
        invariants: [
          {
            node: {
              _tag: 'Call',
              op: { _tag: 'Core', id: 'eq' },
              args: [flippingPathNode, { _tag: 'Lit', value: 1 }],
            },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      await Effect.runPromiseExit(History.encode(M, flipExprHistory))
      expect(segReads).toBe(1)

      // Throwing getter inside Sent.input, Sent.supplied, and start produces typed HistoryEncodeError
      const throwingInput: Record<string, unknown> = {}
      Object.defineProperty(throwingInput, 'by', {
        enumerable: true,
        get() {
          throw new Error('input getter exploded')
        },
      })
      const badInputHistory = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 1 },
        invariants: [],
        entries: [
          {
            command: { _tag: 'Sent', arm: 'Add', input: throwingInput, supplied: { tok: 'ok' } },
            expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      const exInput = await Effect.runPromiseExit(History.encode(M, badInputHistory))
      expect(Exit.isFailure(exInput)).toBe(true)
      if (Exit.isFailure(exInput)) {
        expect(Cause.hasDies(exInput.cause)).toBe(false)
        const err = Cause.findErrorOption(exInput.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('HistoryEncodeError')
      }

      // Flipping Proxy inside Sent.input is read once at ingress before Schema.encodeSync
      let proxyReads = 0
      const flippingProxyInput = new Proxy(
        { by: 2 },
        {
          get(target, prop, receiver) {
            if (prop === 'by') {
              proxyReads++
              return proxyReads === 1 ? 2 : 999
            }
            return Reflect.get(target, prop, receiver)
          },
        },
      )
      const proxyHistory = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { n: 1 },
        invariants: [],
        entries: [
          {
            command: {
              _tag: 'Sent',
              arm: 'Add',
              input: flippingProxyInput,
              supplied: { tok: 'ok' },
            },
            expect: { _tag: 'Admitted', predicates: [], emitted: Option.none() },
          },
        ],
      } as unknown as History.Decoded<typeof M>
      const encProxy = await Effect.runPromise(History.encode(M, proxyHistory))
      expect(proxyReads).toBe(1)
      expect(JSON.parse(encProxy).entries[0].command.input).toEqual({ by: 2 })
    })

    it('Round2-H2: Verified certificates isolate mutable Date/URL/Map/Set in start, Class fields, writes, and emitted values', async () => {
      class Stamp extends Schema.Class<Stamp>('Round2Stamp')({
        when: Schema.Date,
        note: Schema.String,
      }) {}
      const S = Schema.Struct({
        at: Schema.Date,
        link: Schema.URL,
        tags: Sets.of(Schema.String),
        counts: Schema.ReadonlyMap(Schema.String, Schema.Int),
        stamp: Stamp,
      })
      const M = Machine.make({
        state: S,
        transitions: {
          Touch: Transition.make({
            state: S,
            input: Schema.Struct({ nextAt: Schema.Date }),
            apply: ({ state, input }) => [Transition.set(state.at, input.nextAt)],
            emits: ({ input }) => [Transition.emit('Logged', { ts: input.nextAt })],
          }),
        },
      })

      const t0 = new Date('2026-01-01T00:00:00.000Z')
      const t1 = new Date('2026-02-02T12:30:00.000Z')
      const t2 = new Date('2026-03-03T15:45:00.000Z')
      const start = {
        at: t0,
        link: new URL('https://metakit.example/start'),
        tags: new Set(['alpha', 'beta']),
        counts: new Map([['k', 7]]),
        stamp: new Stamp({ when: new Date('2026-01-15T00:00:00.000Z'), note: 'ok' }),
      }

      const authored = History.author(M, start)
        .send(
          M.transitions.Touch,
          { nextAt: t1 },
          History.Expect.exact({
            _tag: 'Admitted',
            writes: [{ kind: 'path', path: ['at'], value: t1 }],
            emitted: [{ _tag: 'Logged', ts: t1 }],
          }),
        )
        .send(
          M.transitions.Touch,
          { nextAt: t2 },
          History.Expect.admitted({ emitted: [{ _tag: 'Logged', ts: t2 }] }),
        )
        .done()
      const json = await Effect.runPromise(History.encode(M, authored))
      const decoded = await Effect.runPromise(History.decode(M, json, DECODE))
      const ver = await Effect.runPromise(
        History.verify(M, decoded, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
      expect(Result.isSuccess(ver.verified)).toBe(true)
      if (Result.isFailure(ver.verified)) return

      const cert = ver.verified.success
      const beforeHash = cert.hash
      const snap1 = cert.history
      expect(snap1.start.stamp instanceof Stamp).toBe(true)

      // Attempt every built-in mutation on the returned certificate history (direct & prototype .call)
      snap1.start.at.setTime(0)
      Date.prototype.setTime.call(snap1.start.at, 12345)
      snap1.start.link.href = 'https://evil.example/pwned'
      ;(snap1.start.tags as Set<string>).clear()
      ;(snap1.start.counts as Map<string, number>).clear()
      snap1.start.stamp.when.setTime(0)
      if (snap1._tag === 'Authored') {
        const exp0 = snap1.entries[0]!.expect
        if (exp0._tag === 'Exact' && exp0.outcome._tag === 'Admitted') {
          const w0 = exp0.outcome.writes[0]
          if (w0 && 'value' in w0 && w0.value instanceof Date) w0.value.setTime(0)
          exp0.outcome.emitted[0]!.ts.setTime(0)
        }
        const exp1 = snap1.entries[1]!.expect
        if (exp1._tag === 'Admitted' && Option.isSome(exp1.emitted)) {
          exp1.emitted.value[0]!.ts.setTime(0)
        }
      }

      // Subsequent reads still return the exact original verified values
      const snap2 = cert.history
      expect(snap2.start.at.toISOString()).toBe('2026-01-01T00:00:00.000Z')
      expect(snap2.start.link.href).toBe('https://metakit.example/start')
      expect([...snap2.start.tags]).toEqual(['alpha', 'beta'])
      expect([...snap2.start.counts.entries()]).toEqual([['k', 7]])
      expect(snap2.start.stamp instanceof Stamp).toBe(true)
      expect(snap2.start.stamp.when.toISOString()).toBe('2026-01-15T00:00:00.000Z')
      if (snap2._tag === 'Authored') {
        const exp0 = snap2.entries[0]!.expect
        if (exp0._tag === 'Exact' && exp0.outcome._tag === 'Admitted') {
          const w0 = exp0.outcome.writes[0]
          if (w0 && 'value' in w0) {
            expect((w0.value as Date).toISOString()).toBe('2026-02-02T12:30:00.000Z')
          }
          expect(exp0.outcome.emitted[0]!.ts.toISOString()).toBe('2026-02-02T12:30:00.000Z')
        }
        const exp1 = snap2.entries[1]!.expect
        if (exp1._tag === 'Admitted' && Option.isSome(exp1.emitted)) {
          expect(exp1.emitted.value[0]!.ts.toISOString()).toBe('2026-03-03T15:45:00.000Z')
        }
      }

      // Certificate hash and canonical re-encode remain intact and valid
      expect(await Effect.runPromise(History.hash(M, cert))).toBe(beforeHash)
      expect(await Effect.runPromise(History.hash(M, cert.history))).toBe(beforeHash)
      expect(
        Result.isSuccess(await Effect.runPromise(Effect.result(History.encode(M, cert.history)))),
      ).toBe(true)
    })

    it('Round2-H3: keyed-field and keyed-field-delete correlate key domain, mutability, and value schema on the same union branch', async () => {
      const RowA = Schema.Struct({
        id: Schema.Int,
        v: Schema.String,
        opt: Schema.optionalKey(Schema.String),
      })
      const RowB = Schema.Struct({
        id: Schema.String,
        v: Schema.Int,
        opt: Schema.Int,
      })

      for (const [label, rowsSchema] of [
        ['A-then-B', Schema.Union([Arr.keyed(RowA, r => r.id), Arr.keyed(RowB, r => r.id)])],
        ['B-then-A', Schema.Union([Arr.keyed(RowB, r => r.id), Arr.keyed(RowA, r => r.id)])],
      ] as const) {
        const S = Schema.Struct({ rows: rowsSchema })
        const M = Machine.make({
          state: S,
          transitions: {
            Noop: Transition.make({ state: S, input: Schema.Struct({}), apply: () => [] }),
          },
        })
        const r0 = Result.getOrThrow(
          History.recording(M, {
            rows: Keyed.make(
              Arr.keyed(RowA, r => r.id),
              [{ id: 1, v: 'init' }],
            ),
          }),
        )
        const r1 = Result.getOrThrow(History.record(r0, { _tag: 'Noop', input: {} }))
        const base = JSON.parse(
          await Effect.runPromise(
            History.encode(M, await Effect.runPromise(History.finish(r1.recording))),
          ),
        )

        // Codex exact cross-branch attacks: key from A + value from B, key from B + value from A,
        // and keyed-field-delete on B's required `opt` field using B's string key
        const crossBranchBad = [
          {
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: 'id', value: 1 },
            field: 'v',
            value: 42,
          },
          {
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: 'id', value: 'a' },
            field: 'v',
            value: 'bad',
          },
          {
            kind: 'keyed-field-delete',
            path: ['rows'],
            key: { field: 'id', value: 'a' },
            field: 'opt',
          },
        ]
        for (const w of crossBranchBad) {
          const wire = structuredClone(base)
          wire.entries[0].outcome.writes = [w]
          const res = await Effect.runPromise(
            Effect.result(History.decode(M, JSON.stringify(wire), DECODE)),
          )
          expect(
            Result.isFailure(res),
            `[${label}] cross-branch write should be refused: ${JSON.stringify(w)}`,
          ).toBe(true)
        }

        // Same-branch writes succeed in both union orders
        const sameBranchGood = [
          {
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: 'id', value: 1 },
            field: 'v',
            value: 'ok',
          },
          {
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: 'id', value: 'a' },
            field: 'v',
            value: 42,
          },
          {
            kind: 'keyed-field-delete',
            path: ['rows'],
            key: { field: 'id', value: 1 },
            field: 'opt',
          },
        ]
        const okWire = structuredClone(base)
        okWire.entries[0].outcome.writes = sameBranchGood
        expect(
          Result.isSuccess(
            await Effect.runPromise(
              Effect.result(History.decode(M, JSON.stringify(okWire), DECODE)),
            ),
          ),
          `[${label}] same-branch writes should succeed`,
        ).toBe(true)
      }
    })

    it('Round2-H4: verify rejects malformed non-array containers instead of silently normalizing to []', async () => {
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

      const validEmpty = History.author(M, { n: 1 }).done()
      const okVer = await Effect.runPromise(
        History.verify(M, validEmpty, History.runner, { budget: BUDGET }),
      )
      expect(okVer.run._tag).toBe('Agreed')
      expect(Result.isSuccess(okVer.verified)).toBe(true)

      const malformedCases: ReadonlyArray<readonly [string, unknown]> = [
        ['authored invariants: {}', { ...validEmpty, invariants: {} }],
        ['authored entries: {}', { ...validEmpty, entries: {} }],
        [
          'expect.predicates: {}',
          {
            ...validEmpty,
            entries: [
              {
                command: { _tag: 'Sent', arm: 'Inc', input: {}, supplied: {} },
                expect: { _tag: 'Admitted', predicates: {}, emitted: Option.none() },
              },
            ],
          },
        ],
        [
          'expect.emitted: Some({})',
          {
            ...validEmpty,
            entries: [
              {
                command: { _tag: 'Sent', arm: 'Inc', input: {}, supplied: {} },
                expect: { _tag: 'Admitted', predicates: [], emitted: Option.some({}) },
              },
            ],
          },
        ],
        [
          'outcome.writes: {}',
          {
            ...validEmpty,
            entries: [
              {
                command: { _tag: 'Sent', arm: 'Inc', input: {}, supplied: {} },
                expect: {
                  _tag: 'Exact',
                  outcome: { _tag: 'Admitted', writes: {}, emitted: [] },
                },
              },
            ],
          },
        ],
        [
          'outcome.emitted: {}',
          {
            ...validEmpty,
            entries: [
              {
                command: { _tag: 'Sent', arm: 'Inc', input: {}, supplied: {} },
                expect: {
                  _tag: 'Exact',
                  outcome: { _tag: 'Admitted', writes: [], emitted: {} },
                },
              },
            ],
          },
        ],
        [
          'write.path: {}',
          {
            ...validEmpty,
            entries: [
              {
                command: { _tag: 'Sent', arm: 'Inc', input: {}, supplied: {} },
                expect: {
                  _tag: 'Exact',
                  outcome: {
                    _tag: 'Admitted',
                    writes: [{ kind: 'path', path: {}, value: 2 }],
                    emitted: [],
                  },
                },
              },
            ],
          },
        ],
      ]

      for (const [label, forged] of malformedCases) {
        const ver = await Effect.runPromise(
          History.verify(M, forged as History.Decoded<typeof M>, History.runner, {
            budget: BUDGET,
          }),
        )
        expect(ver.run._tag, `${label} must fail verification`).toBe('Failed')
        expect(Result.isFailure(ver.verified), `${label} must never mint Verified`).toBe(true)
      }
    })

    it('Round2-M1: refuses Array subclasses with inherited toJSON and copies plain arrays by index without calling .map()', async () => {
      const S = Schema.Struct({ n: Schema.Int })
      const M = Machine.make({ state: S, transitions: {} })

      class Payload extends Array<unknown> {
        toJSON() {
          return 'inherited'
        }
      }

      const evilTop = new Payload(1, 2)
      const evilNested = { items: new Payload(3, 4) }

      // escapeWireValue directly refuses Array subclass
      expect(() => escapeWireValue(evilTop)).toThrow(/non-plain array/)

      // History.encode refuses Array subclass in Raw.message, nested in Raw.message, and Raw.supplied
      for (const rawCmd of [
        { message: evilTop },
        { message: evilNested },
        { message: { ok: 1 }, supplied: evilTop },
      ]) {
        const h = History.author(M, { n: 1 })
          .sendRaw(rawCmd, History.Expect.refused('UnknownMessage'))
          .done()
        const enc = await Effect.runPromise(Effect.result(History.encode(M, h)))
        expect(Result.isFailure(enc)).toBe(true)
        if (Result.isFailure(enc)) expect(enc.failure._tag).toBe('HistoryEncodeError')
      }

      // Genuine plain array with shadowed .map and non-enumerable .toJSON is copied by index safely
      const tamperedArr = [1, 2]
      let mapCalled = false
      Object.defineProperty(tamperedArr, 'map', {
        enumerable: false,
        value: () => {
          mapCalled = true
          return 'hijacked'
        },
      })
      Object.defineProperty(tamperedArr, 'toJSON', {
        enumerable: false,
        value: () => 'hijacked-json',
      })
      const hTampered = History.author(M, { n: 1 })
        .sendRaw({ message: tamperedArr }, History.Expect.refused('UnknownMessage'))
        .done()
      const encTampered = await Effect.runPromise(History.encode(M, hTampered))
      expect(mapCalled).toBe(false)
      expect(encTampered).not.toContain('hijacked')
      expect(JSON.parse(encTampered).entries[0].command.message).toEqual([1, 2])
    })

    it('Round2-M2: keyed snapshot restoration fails loudly on mismatched keyField or rebuild refusal, and handles keyed unions in both orders', async () => {
      class ItemA extends Schema.Class<ItemA>('Round2ItemA')({
        n: Schema.Int,
      }) {}
      class ItemB extends Schema.Class<ItemB>('Round2ItemB')({
        label: Schema.String,
      }) {}
      const RowA = Schema.Struct({ aId: Schema.String, item: ItemA })
      const RowB = Schema.Struct({ bId: Schema.String, item: ItemB })
      const KeyedA = Arr.keyed(RowA, r => r.aId)
      const KeyedB = Arr.keyed(RowB, r => r.bId)
      const WrongKeyed = Arr.keyed(Schema.Struct({ zId: Schema.String }), r => r.zId)

      // 1. Mismatched keyField HeldList fails verification instead of silently keeping original value
      const SingleS = Schema.Struct({ rows: KeyedA })
      const SingleM = Machine.make({ state: SingleS, transitions: {} })
      const mismatched = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { rows: Keyed.make(WrongKeyed, [{ zId: 'z1' }]) },
        invariants: [],
        entries: [],
      } as unknown as History.Decoded<typeof SingleM>
      const verMismatch = await Effect.runPromise(
        History.verify(SingleM, mismatched, History.runner, { budget: BUDGET }),
      )
      expect(verMismatch.run._tag).toBe('Failed')
      expect(Result.isFailure(verMismatch.verified)).toBe(true)
      // The state Schema refuses these starts too, so the snapshot is asked by itself.
      expect(() => snapshotHistory(mismatched, SingleM)).toThrow(
        'keyed list does not match declared schema',
      )

      // 2. HeldList whose rebuild returns a real Refusal fails verification instead of keeping original value
      const rowA1 = { aId: 'a1', item: new ItemA({ n: 1 }) }
      const honestList = Keyed.make(KeyedA, [rowA1])
      const realRefusal = honestList.rebuild([rowA1, rowA1])
      const refusingList = {
        [HeldListId]: true,
        keyField: 'aId',
        size: honestList.size,
        whole: honestList.whole,
        toArray: () => honestList.toArray(),
        at: (i: number) => honestList.at(i),
        keyOf: (v: unknown) => honestList.keyOf(v),
        get: (k: unknown) => honestList.get(k),
        indexOf: (k: unknown) => honestList.indexOf(k),
        replace: (k: unknown, r: unknown) => honestList.replace(k, r),
        remove: (k: unknown) => honestList.remove(k),
        append: (r: unknown) => honestList.append(r),
        setAt: (i: number, r: unknown) => honestList.setAt(i, r),
        move: (k: unknown, i: number) => honestList.move(k, i),
        pinOf: honestList.pinOf,
        rebuild: () => realRefusal,
      }
      const badRebuildHistory = {
        _tag: 'Authored',
        format: History.FORMAT,
        mode: 'host',
        start: { rows: refusingList },
        invariants: [],
        entries: [],
      } as unknown as History.Decoded<typeof SingleM>
      const verRefused = await Effect.runPromise(
        History.verify(SingleM, badRebuildHistory, History.runner, { budget: BUDGET }),
      )
      expect(verRefused.run._tag).toBe('Failed')
      expect(Result.isFailure(verRefused.verified)).toBe(true)
      // A list keeps the rows it was made of, so a caller can still give two of them one key.
      const renamed = { aId: 'a2', item: new ItemA({ n: 2 }) }
      const changed = {
        ...badRebuildHistory,
        start: { rows: Keyed.make(KeyedA, [rowA1, renamed]) },
      } as unknown as History.Decoded<typeof SingleM>
      renamed.aId = 'a1'
      expect(() => snapshotHistory(changed, SingleM)).toThrow('keyed list restoration refused')

      // 3. Union of two keyed collections with different key fields restores second branch in both orders
      for (const [label, rowsUnion] of [
        ['A-then-B', Schema.Union([KeyedA, KeyedB])],
        ['B-then-A', Schema.Union([KeyedB, KeyedA])],
      ] as const) {
        const UnionS = Schema.Struct({ rows: rowsUnion })
        const UnionM = Machine.make({ state: UnionS, transitions: {} })
        const h = History.author(UnionM, {
          rows: Keyed.make(KeyedB, [{ bId: 'b1', item: new ItemB({ label: 'ok' }) }]),
        }).done()
        const dec = await Effect.runPromise(
          History.decode(UnionM, await Effect.runPromise(History.encode(UnionM, h)), DECODE),
        )
        const ver = await Effect.runPromise(
          History.verify(UnionM, dec, History.runner, { budget: BUDGET }),
        )
        expect(ver.run._tag, `[${label}] should agree`).toBe('Agreed')
        expect(Result.isSuccess(ver.verified), `[${label}] should mint Verified`).toBe(true)
        if (Result.isSuccess(ver.verified)) {
          const rows = (
            ver.verified.success.history.start.rows as Keyed.Keyed<
              Schema.Schema.Type<typeof RowB>,
              'bId'
            >
          ).toArray()
          expect(rows[0]!.item instanceof ItemB, `[${label}] row item must be restored ItemB`).toBe(
            true,
          )
          expect(Object.isFrozen(rows[0]!.item)).toBe(true)
        }
      }
    })

    it('Round2-L1: finite v1 histories retain their bytes, digests and previous link', async () => {
      const S = Schema.Struct({ n: Schema.Int, label: Schema.String })
      const M = Machine.make({
        state: S,
        transitions: {
          Add: Transition.make({
            state: S,
            input: Schema.Struct({ by: Schema.Int }),
            apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
          }),
        },
      })

      // Frozen pre-change finite Authored wire JSON (byte-identical to pre-8c4b4b48d format)
      const frozenAuthoredJson =
        '{"_tag":"Authored","format":"metakit-history@1","mode":"host","start":{"n":10,"label":"init"},"invariants":[],"entries":[{"command":{"_tag":"Sent","arm":"Add","input":{"by":5},"supplied":{}},"expect":{"_tag":"Admitted","predicates":[],"emitted":{"_tag":"None"}}}]}'
      // Captured from this case at 4957fb6a8, before the writer moved on from v1.
      const expectedAuthDigest =
        'sha256:9a3a241416929cad302682d133f76d739d43fa44e1f74bf1e64ca30260b5b373'
      const decAuth = await Effect.runPromise(History.decode(M, frozenAuthoredJson, DECODE))
      expect(await Effect.runPromise(History.encode(M, decAuth))).toBe(frozenAuthoredJson)
      expect(await Effect.runPromise(History.hash(M, decAuth))).toBe(expectedAuthDigest)

      const firstHash = 'sha256:de71874fbcd7a0c4af0e857628a9c17466696185930728f4a9255fd87727f046'
      const segments = [
        {
          text: '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:e44be78e154227ee28bcc283d18265a69ec2d740daa86e092d857307c1016107","arms":{"Add":{"_tag":"Some","value":"sha256:d3b341b942ff0231adc8b39302ff4459fa65e697dd53f78e10c433d66a30b22f"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"n":0,"label":"seg"},"entries":[{"command":{"_tag":"Sent","arm":"Add","input":{"by":3},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["n"],"value":3}],"emitted":[]}}]}',
          hash: firstHash,
          previous: Option.none(),
        },
        {
          text: '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:e44be78e154227ee28bcc283d18265a69ec2d740daa86e092d857307c1016107","arms":{"Add":{"_tag":"Some","value":"sha256:d3b341b942ff0231adc8b39302ff4459fa65e697dd53f78e10c433d66a30b22f"}},"foreign":{}},"previous":{"_tag":"Some","value":"sha256:de71874fbcd7a0c4af0e857628a9c17466696185930728f4a9255fd87727f046"},"start":{"n":3,"label":"seg"},"entries":[{"command":{"_tag":"Sent","arm":"Add","input":{"by":4},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["n"],"value":7}],"emitted":[]}}]}',
          hash: 'sha256:d30a69eedb13956c250b78497d8b23607aa9d0aa1f2a2cf52050002cccfc22da',
          previous: Option.some(firstHash),
        },
      ]
      for (const { text, hash, previous } of segments) {
        const history = await Effect.runPromise(History.decode(M, text, DECODE))
        if (history._tag !== 'Recorded') throw new Error(history._tag)
        expect(history.previous).toEqual(previous)
        expect(await Effect.runPromise(History.encode(M, history))).toBe(text)
        expect(await Effect.runPromise(hashAny(M, history))).toBe(hash)
      }

      // A new recording must still carry the previous link in the current format.
      const r0 = Result.getOrThrow(History.recording(M, { n: 0, label: 'seg' }))
      const s1 = Result.getOrThrow(History.record(r0, { _tag: 'Add', input: { by: 3 } }))
      const seg0 = await Effect.runPromise(History.finish(s1.recording))
      const seg0Json = await Effect.runPromise(History.encode(M, seg0))
      const seg0ExpectedDigest = await Effect.runPromise(
        digest(HISTORY_DOMAIN, JSON.parse(seg0Json)),
      )
      const seg0Hash = await Effect.runPromise(hashAny(M, seg0))
      expect(seg0Hash).toBe(seg0ExpectedDigest)

      const r1 = Result.getOrThrow(
        History.recording(M, s1.recording.state, { previous: Option.some(seg0Hash) }),
      )
      const s2 = Result.getOrThrow(History.record(r1, { _tag: 'Add', input: { by: 4 } }))
      const seg1 = await Effect.runPromise(History.finish(s2.recording))
      const seg1Json = await Effect.runPromise(History.encode(M, seg1))

      // Round-trip both segments through decode and confirm chain link and digest stability
      const decSeg0 = await Effect.runPromise(History.decode(M, seg0Json, DECODE))
      const decSeg1 = await Effect.runPromise(History.decode(M, seg1Json, DECODE))
      expect(await Effect.runPromise(hashAny(M, decSeg0))).toBe(seg0ExpectedDigest)
      expect(decSeg1._tag).toBe('Recorded')
      if (decSeg1._tag === 'Recorded') {
        expect(decSeg1.previous).toEqual(Option.some(seg0ExpectedDigest))
      }

      // Policy for historical non-finite values: legacy v1 "NaN" decodes to NaN,
      // re-hashes via canonical metakit/NonFinite (distinct from ambiguous string "NaN").
      const NumOrStrS = Schema.Struct({ v: Schema.Union([Schema.Number, Schema.String]) })
      const NumOnlyS = Schema.Struct({ v: Schema.Number })
      const NumOrStrM = Machine.make({ state: NumOrStrS, transitions: {} })
      const NumOnlyM = Machine.make({ state: NumOnlyS, transitions: {} })
      const legacyNanJson =
        '{"_tag":"Authored","format":"metakit-history@1","mode":"host","start":{"v":"NaN"},"invariants":[],"entries":[]}'
      const decNum = await Effect.runPromise(History.decode(NumOnlyM, legacyNanJson, DECODE))
      const decStr = await Effect.runPromise(History.decode(NumOrStrM, legacyNanJson, DECODE))
      const hashNum = await Effect.runPromise(History.hash(NumOnlyM, decNum))
      const hashStr = await Effect.runPromise(History.hash(NumOrStrM, decStr))
      expect(Object.is(decNum.start.v, Number.NaN)).toBe(true)
      expect(decStr.start.v).toBe('NaN')
      expect(hashNum).not.toBe(hashStr)
    })
  })
})
