/**
 * Regression & security suite for W12 item 80(d) audit findings A2 (High) and
 * B5 (Medium) across `historyRecord.ts`, `historyEncode.ts`, and `historyMigrate.ts`.
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { encodeValue } from '../src/historyEncode.js'
import { computePins, resolveRequiredForeign } from '../src/historyRecord.js'
import { normalizeRedactedMarkers } from '../src/historyRedactedMarkers.js'
import { brandHistory } from '../src/historyTypes.js'
import { SECRET_STAND_IN } from '../src/redactedStandIn.js'

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

describe('W12 item 80(d) audit — A2 (High) & B5 (Medium)', () => {
  describe('A2: prototype-independent pins and independent executed-arm coverage in migration', () => {
    const S1 = Schema.Struct({ n: Schema.Int })
    const S2 = Schema.Struct({ n: Schema.Int, v: Schema.Literal('v2') })
    const In = Schema.Struct({ amount: Schema.Int })

    const M1 = Machine.make({
      state: S1,
      transitions: {
        ['__proto__']: Transition.make({
          state: S1,
          input: In,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
        Inc: Transition.make({
          state: S1,
          input: In,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
      },
    })

    const M1Changed = Machine.make({
      state: S1,
      transitions: {
        ['__proto__']: Transition.make({
          state: S1,
          input: In,
          apply: ({ state, input }) => [
            Transition.set(state.n, Num.add(state.n, Num.mul(input.amount, 2))),
          ],
        }),
        Inc: Transition.make({
          state: S1,
          input: In,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
      },
    })

    const M2 = Machine.make({
      state: S2,
      transitions: {
        ProtoV2: Transition.make({
          state: S2,
          input: In,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
        IncV2: Transition.make({
          state: S2,
          input: In,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
      },
    })

    const makeMigration = (from: typeof M1) =>
      Migration.machine({
        from,
        to: M2,
        state: Migration.make({
          from: S1,
          to: S2,
          transform: ({ from: st }) => Migration.carry(st, S2, { v: 'v2' }),
        }),
        commands: ({ from: f, to: t }) => [
          Migration.keep(f['__proto__'], t.ProtoV2),
          Migration.keep(f.Inc, t.IncV2),
        ],
      })

    it('preserves computed ["__proto__"] transition pin through record, finish, encode, and detects drift in crossSegment', async () => {
      const r0 = Result.getOrThrow(History.recording(M1, { n: 0 }))
      const s1 = Result.getOrThrow(History.record(r0, { _tag: '__proto__', input: { amount: 5 } }))
      const seg = await run(History.finish(s1.recording))

      // Own pin is preserved without polluting prototype
      expect(Object.hasOwn(seg.pins.arms, '__proto__')).toBe(true)
      expect(Object.keys(seg.pins.arms)).toEqual(['__proto__'])
      expect(Object.getPrototypeOf(seg.pins.arms)).toBe(Object.prototype)

      // Wire encoding preserves own __proto__ pin key without mutating prototype
      const wire = (await run(encodeValue(M1, seg))) as {
        readonly pins: { readonly arms: Record<string, unknown> }
      }
      expect(Object.hasOwn(wire.pins.arms, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(wire.pins.arms)).toBe(Object.prototype)

      // Crossing with unchanged M1 succeeds
      const mmSame = makeMigration(M1)
      const crossedOk = await run(History.crossSegment(mmSame, seg))
      expect(crossedOk.finalStateV1).toEqual({ n: 5 })
      expect(crossedOk.segment.start).toEqual({ n: 5, v: 'v2' })

      // Crossing with changed __proto__ implementation MUST detect pin drift
      const mmChanged = makeMigration(M1Changed)
      const crossedDrifted = await run(Effect.result(History.crossSegment(mmChanged, seg)))
      expect(Result.isFailure(crossedDrifted)).toBe(true)
      if (Result.isFailure(crossedDrifted)) {
        expect(crossedDrifted.failure._tag).toBe('CrossSegmentError')
        if (crossedDrifted.failure._tag === 'CrossSegmentError') {
          expect(crossedDrifted.failure.reason).toBe('drifted-pins')
        }
      }
    })

    it('refuses crossSegment when an executed arm pin is omitted from segment.pins.arms', async () => {
      const r0 = Result.getOrThrow(History.recording(M1, { n: 1 }))
      const s1 = Result.getOrThrow(History.record(r0, { _tag: 'Inc', input: { amount: 4 } }))
      const seg = await run(History.finish(s1.recording))

      const stripped = brandHistory({
        ...seg,
        pins: { ...seg.pins, arms: {} },
      }) as History.Recorded<typeof M1>

      const mm = makeMigration(M1)
      const res = await run(Effect.result(History.crossSegment(mm, stripped)))
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('CrossSegmentError')
        if (res.failure._tag === 'CrossSegmentError') {
          expect(res.failure.reason).toBe('drifted-pins')
        }
      }
    })

    it('guards computePins, resolveRequiredForeign, encodePins, and pinsMatch against inherited keys and missing foreign pins', async () => {
      // Inherited Object.prototype names like constructor/toString are never treated as machine transitions
      const pins = await run(computePins(M1, ['constructor', 'toString', 'Inc']))
      expect(Object.keys(pins.arms)).toEqual(['Inc'])

      const ForeignAdd = Operation.define({
        id: 'audit.add',
        version: 1,
        args: [Schema.Int, Schema.Int] as const,
        returns: Schema.Int,
      })
      const MF = Machine.make({
        state: S1,
        transitions: {
          Step: Transition.make({
            state: S1,
            input: In,
            apply: ({ state, input }) => [
              Transition.set(state.n, ForeignAdd(state.n, input.amount)),
            ],
          }),
        },
      })
      const M2F = Machine.make({
        state: S2,
        transitions: {
          StepV2: Transition.make({
            state: S2,
            input: In,
            apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
          }),
        },
      })
      const mmF = Migration.machine({
        from: MF,
        to: M2F,
        state: Migration.make({
          from: S1,
          to: S2,
          transform: ({ from: st }) => Migration.carry(st, S2, { v: 'v2' }),
        }),
        commands: ({ from: f, to: t }) => [Migration.keep(f.Step, t.StepV2)],
      })

      const foreignImpls = Operation.implementations(
        'audit',
        Operation.implement(ForeignAdd, (a, b) => a + b),
      )
      const foreignIds = { 'audit.add@1': Option.some('impl-v1') }
      expect(Result.isSuccess(resolveRequiredForeign(MF, ['Step', 'toString'], foreignIds))).toBe(
        true,
      )

      const r0 = Result.getOrThrow(History.recording(MF, { n: 2 }))
      const s1 = Result.getOrThrow(
        History.record(r0, { _tag: 'Step', input: { amount: 3 } }, { foreign: foreignImpls }),
      )
      const segF = await run(History.finish(s1.recording, { foreignIdentities: foreignIds }))

      // Segment missing required foreign pin is rejected as drifted-pins
      const strippedForeign = brandHistory({
        ...segF,
        pins: { ...segF.pins, foreign: {} },
      }) as History.Recorded<typeof MF>
      const resMissingForeign = await run(
        Effect.result(
          History.crossSegment(mmF, strippedForeign, { foreignIdentities: foreignIds }),
        ),
      )
      expect(Result.isFailure(resMissingForeign)).toBe(true)
      if (Result.isFailure(resMissingForeign)) {
        expect(resMissingForeign.failure._tag).toBe('CrossSegmentError')
        if (resMissingForeign.failure._tag === 'CrossSegmentError') {
          expect(resMissingForeign.failure.reason).toBe('drifted-pins')
        }
      }

      // Own __proto__ key in pins.foreign survives encodeValue without polluting prototype
      const protoForeignPins = {
        ...segF.pins,
        foreign: {} as Record<string, Option.Option<string>>,
      }
      Object.defineProperty(protoForeignPins.foreign, '__proto__', {
        value: Option.some('proto-impl'),
        enumerable: true,
        writable: true,
        configurable: true,
      })
      const protoForeignSeg = brandHistory({
        ...segF,
        pins: protoForeignPins,
      }) as History.Recorded<typeof MF>
      const wireF = (await run(encodeValue(MF, protoForeignSeg))) as {
        readonly pins: { readonly foreign: Record<string, unknown> }
      }
      expect(Object.hasOwn(wireF.pins.foreign, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(wireF.pins.foreign)).toBe(Object.prototype)
    })
  })

  describe('A2: every table of a history or a migration keeps a name "__proto__"', () => {
    it('keeps an assumption and a bound of a generated history', async () => {
      const S = Schema.Struct({ n: Schema.Int })
      const M = Machine.make({
        state: S,
        transitions: {
          Stay: Transition.make({ state: S, input: Schema.Struct({}), apply: () => [] }),
        },
      })
      const history = await run(
        History.generated(M, { n: 0 }, [], {
          seed: 1,
          bounds: { ['__proto__']: 3 },
          assumptions: { ['__proto__']: 'narrowed' },
        }),
      )
      expect(Object.entries(history.bounds)).toEqual([['__proto__', 3]])
      expect(Object.entries(history.assumptions)).toEqual([['__proto__', 'narrowed']])
    })

    it('keeps an undeclared field beside a secret with no content, so its refusal is not lost', () => {
      const schema = Schema.Struct({ secret: Schema.optionalKey(Schema.Redacted(Schema.String)) })
      const value = { secret: SECRET_STAND_IN, ['__proto__']: 1 }
      const kept = normalizeRedactedMarkers(value, schema.ast, [], [])
      expect(Object.entries(Object(kept))).toEqual([['__proto__', 1]])
    })

    it('carries a field across a migration', () => {
      const From = Schema.Struct({ ['__proto__']: Schema.Int })
      const To = Schema.Struct({ ['__proto__']: Schema.Int, v: Schema.Int })
      const migration = Migration.make({
        from: From,
        to: To,
        transform: ({ from }) => Migration.carry(from, To, { v: 2 }),
      })
      const carried = Result.getOrThrow(Migration.run(migration, { ['__proto__']: 7 }))
      expect(Object.entries(carried)).toEqual([
        ['__proto__', 7],
        ['v', 2],
      ])
    })
  })

  describe('B2: a recording names, holds and starts from what the step ran', () => {
    const S = Schema.Struct({ n: Schema.Int, by: Schema.String })
    const In = Schema.Struct({ amount: Schema.Int })
    const arm = (by: string, sign: 1 | -1) =>
      Transition.make({
        state: S,
        input: In,
        apply: ({ state, input }) => [
          Transition.set(state.n, Num.add(state.n, Num.mul(input.amount, sign))),
          Transition.set(state.by, by),
        ],
      })
    const M = Machine.make({
      state: S,
      transitions: { A: arm('A', 1), B: arm('B', -1), 1: arm('1', 1) },
    })
    const start = { n: 0, by: '' }
    const begin = () => Result.getOrThrow(History.recording(M, start))

    /** Dispatch reads `_tag` by its descriptor and finds `A`; an ordinary read finds `B`. */
    const twoTagged = (fields: object) =>
      new Proxy(Object.assign({ _tag: 'A' }, fields), {
        get: (target, key, receiver) => (key === '_tag' ? 'B' : Reflect.get(target, key, receiver)),
      })

    it('names the arm that ran where the message answers its tag two ways', () => {
      const { recording, result } = Result.getOrThrow(
        History.record(begin(), twoTagged({ input: { amount: 5 } })),
      )
      expect(Result.getOrThrow(result).state).toEqual({ n: 5, by: 'A' })
      expect(recording.entries[0]?.command).toEqual({
        _tag: 'Sent',
        arm: 'A',
        input: { amount: 5 },
        supplied: {},
      })
    })

    it('names the arm a numeric tag ran', () => {
      const { recording, result } = Result.getOrThrow(
        History.record(begin(), { _tag: 1, input: { amount: 5 } }),
      )
      expect(Result.getOrThrow(result).state).toEqual({ n: 5, by: '1' })
      expect(recording.entries[0]?.command).toMatchObject({ _tag: 'Sent', arm: '1' })
    })

    it.each([
      [
        'an accessor input',
        {
          get input() {
            return { amount: 1 }
          },
        },
        Option.some('A'),
      ],
      ['an input of another type', { input: { amount: 'x' } }, Option.some('A')],
      // Dispatch refuses this message before it looks at the tag.
      ['a supplied property', { input: { amount: 1 }, supplied: {} }, Option.none()],
    ])('names a rejected command as dispatch read it: %s', (_name, fields, named) => {
      const message = twoTagged({})
      Object.defineProperties(message, Object.getOwnPropertyDescriptors(fields))
      const { recording, result } = Result.getOrThrow(History.record(begin(), message))
      expect(Result.isFailure(result)).toBe(true)
      expect(recording.entries[0]?.command).toEqual({ _tag: 'Rejected', arm: named })
    })

    it('holds the input that ran, whatever the message gives later', () => {
      let reads = 0
      const input = new Proxy(
        { amount: 5 },
        {
          getOwnPropertyDescriptor: (target, key) => {
            const own = Reflect.getOwnPropertyDescriptor(target, key)
            return own === undefined ? own : { ...own, value: ++reads }
          },
          get: () => 99,
        },
      )
      const { recording, result } = Result.getOrThrow(History.record(begin(), { _tag: 'A', input }))
      const { command } = recording.entries[0]!
      if (command._tag !== 'Sent') throw new Error('expected a sent command')
      expect(command.input.amount).toBe(Result.getOrThrow(result).state.n)
    })

    it('keeps its start and its input when the caller changes the objects it gave', () => {
      const own = { n: 1, by: '' }
      const input = { amount: 5 }
      const { recording } = Result.getOrThrow(
        History.record(Result.getOrThrow(History.recording(M, own)), { _tag: 'A', input }),
      )
      own.n = 100
      input.amount = 100
      expect(recording.start).toEqual({ n: 1, by: '' })
      expect(recording.entries[0]?.command).toMatchObject({ input: { amount: 5 } })
    })

    it('records nothing for an input that cannot be read once and then can', () => {
      let reads = 0
      const input = new Proxy(
        { amount: 5 },
        {
          ownKeys: target => {
            if (++reads === 1) throw new Error('not yet')
            return Reflect.ownKeys(target)
          },
        },
      )
      const recorded = History.record(begin(), { _tag: 'A', input })
      expect(Result.isFailure(recorded)).toBe(true)
    })
  })

  describe('B5: single-read ingress in upcastCommand and crossSegment', () => {
    const S1 = Schema.Struct({ n: Schema.Int })
    const S2 = Schema.Struct({ n: Schema.Int, bonus: Schema.Int })
    const In1 = Schema.Struct({ amount: Schema.Int })
    const In2 = Schema.Struct({ scaled: Schema.Int })
    const Sup = { actor: Schema.String }
    const MigForeign = Operation.define({
      id: 'audit.bonus',
      version: 1,
      args: [Schema.Int, Schema.Int] as const,
      returns: Schema.Int,
    })

    const M1 = Machine.make({
      state: S1,
      transitions: {
        Change: Transition.make({
          state: S1,
          input: In1,
          supplied: Sup,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.amount))],
        }),
      },
    })
    const M2 = Machine.make({
      state: S2,
      transitions: {
        ChangeV2: Transition.make({
          state: S2,
          input: In2,
          supplied: Sup,
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.scaled))],
        }),
      },
    })

    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: Migration.make({
        from: S1,
        to: S2,
        supplied: { extra: Schema.Int },
        transform: ({ from: st, supplied }) =>
          Migration.carry(st, S2, {
            bonus: MigForeign(st.n, supplied.extra),
          }),
      }),
      commands: ({ from: f, to: t }) => [
        Migration.upcast(f.Change, t.ChangeV2, {
          input: ({ input }) => Migration.carry(input, In2, { scaled: Num.mul(input.amount, 2) }),
        }),
      ],
    })

    it('upcastCommand reads command.input and command.supplied once and translates throwing getters into UpcastRefused', () => {
      // Codex exact reproduction: returns valid value on read 1, throws on read 2
      let inputReads = 0
      let suppliedReads = 0
      const onceCmd = {
        _tag: 'Sent' as const,
        arm: 'Change' as const,
        get input() {
          if (++inputReads > 1) throw new Error('second input read')
          return { amount: 3 }
        },
        get supplied() {
          if (++suppliedReads > 1) throw new Error('second supplied read')
          return { actor: 'alice' }
        },
      }
      const ok = History.upcastCommand(mm, { n: 10 }, onceCmd)
      expect(Result.isSuccess(ok)).toBe(true)
      expect(inputReads).toBe(1)
      expect(suppliedReads).toBe(1)
      if (Result.isSuccess(ok)) {
        expect(ok.success).toEqual({
          _tag: 'Sent',
          arm: 'ChangeV2',
          input: { scaled: 6 },
          supplied: { actor: 'alice' },
        })
      }

      // First-read throwing getters translate cleanly into UpcastRefused (never uncaught throw)
      const throwInput = {
        _tag: 'Sent' as const,
        arm: 'Change' as const,
        get input(): { readonly amount: number } {
          throw new Error('input boom')
        },
        supplied: { actor: 'alice' },
      }
      const rIn = History.upcastCommand(mm, { n: 10 }, throwInput)
      expect(Result.isFailure(rIn)).toBe(true)
      if (Result.isFailure(rIn)) expect(rIn.failure.why).toBe('Input')

      const throwSupplied = {
        _tag: 'Sent' as const,
        arm: 'Change' as const,
        input: { amount: 3 },
        get supplied(): { readonly actor: string } {
          throw new Error('supplied boom')
        },
      }
      const rSup = History.upcastCommand(mm, { n: 10 }, throwSupplied)
      expect(Result.isFailure(rSup)).toBe(true)
      if (Result.isFailure(rSup)) expect(rSup.failure.why).toBe('Supplied')

      const throwArm = {
        _tag: 'Sent' as const,
        get arm(): 'Change' {
          throw new Error('arm boom')
        },
        input: { amount: 3 },
        supplied: { actor: 'alice' },
      }
      const rArm = History.upcastCommand(mm, { n: 10 }, throwArm)
      expect(Result.isFailure(rArm)).toBe(true)
      if (Result.isFailure(rArm)) expect(rArm.failure.why).toBe('Invalid')
    })

    it('crossSegment reads options.foreign once through readForeignOnce and translates accessor/throwing options into MigrationRefused', async () => {
      const r0 = Result.getOrThrow(History.recording(M1, { n: 4 }))
      const s1 = Result.getOrThrow(
        History.record(
          r0,
          { _tag: 'Change', input: { amount: 2 } },
          { supplied: { actor: 'bob' } },
        ),
      )
      const seg = await run(History.finish(s1.recording))

      const foreignImpls = Operation.implementations(
        'audit',
        Operation.implement(MigForeign, (a, b) => a + b),
      )

      // Accessor on options.foreign is refused cleanly (matching Migration.run and upcastCommand)
      const accessorOpts: {
        readonly supplied: { readonly extra: number }
        readonly foreign?: typeof foreignImpls
      } = {
        supplied: { extra: 1 },
        get foreign() {
          return foreignImpls
        },
      }
      const accExit = await Effect.runPromiseExit(History.crossSegment(mm, seg, accessorOpts))
      expect(Exit.isFailure(accExit)).toBe(true)
      if (Exit.isFailure(accExit)) {
        expect(Cause.hasDies(accExit.cause)).toBe(false)
        const err = Cause.findErrorOption(accExit.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('MigrationRefused')
      }

      // Throwing options.foreign descriptor trap translates into typed MigrationRefused (no Defect)
      const throwingForeignProxy = new Proxy(
        { supplied: { extra: 1 }, foreign: foreignImpls },
        {
          getOwnPropertyDescriptor(target, prop) {
            if (prop === 'foreign') throw new Error('foreign trap boom')
            return Reflect.getOwnPropertyDescriptor(target, prop)
          },
        },
      )
      const thrExit = await Effect.runPromiseExit(
        History.crossSegment(mm, seg, throwingForeignProxy),
      )
      expect(Exit.isFailure(thrExit)).toBe(true)
      if (Exit.isFailure(thrExit)) {
        expect(Cause.hasDies(thrExit.cause)).toBe(false)
        const err = Cause.findErrorOption(thrExit.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('MigrationRefused')
      }

      // Plain own-data Proxy counts descriptor reads of 'foreign': read ONCE, succeeds
      let foreignDescReads = 0
      const countedOpts = new Proxy(
        { supplied: { extra: 5 }, foreign: foreignImpls },
        {
          getOwnPropertyDescriptor(target, prop) {
            if (prop === 'foreign') foreignDescReads++
            return Reflect.getOwnPropertyDescriptor(target, prop)
          },
        },
      )
      const crossed = await run(History.crossSegment(mm, seg, countedOpts))
      expect(foreignDescReads).toBe(1)
      expect(crossed.segment.start).toEqual({ n: 6, bonus: 11 })

      // Throwing options.supplied translates cleanly into MigrationRefused (no Defect)
      const badSuppliedOpts = {
        get supplied(): { readonly extra: number } {
          throw new Error('supplied boom')
        },
        foreign: foreignImpls,
      }
      const supExit = await Effect.runPromiseExit(History.crossSegment(mm, seg, badSuppliedOpts))
      expect(Exit.isFailure(supExit)).toBe(true)
      if (Exit.isFailure(supExit)) {
        expect(Cause.hasDies(supExit.cause)).toBe(false)
        const err = Cause.findErrorOption(supExit.cause)
        expect(Option.isSome(err)).toBe(true)
        if (Option.isSome(err)) expect(err.value._tag).toBe('MigrationRefused')
      }
    })
  })
})
