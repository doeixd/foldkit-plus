import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Sets from '../src/ops/set.js'
import * as Path from '../src/path.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as Migration from '../src/migration.js'
import { stopSegmentsAtRedacted, stopStringPathAtRedacted } from '../src/redactedFlow.js'
import { Segment } from '../src/storedPath.js'

const AccountV1 = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  balanceDollars: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  legacyNote: Schema.NullOr(Schema.String),
})

const AccountV2 = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  balanceCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  currency: Schema.Literals(['USD', 'EUR']),
})

const AccountV3 = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  balanceCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  currency: Schema.Literals(['USD', 'EUR']),
  tier: Schema.Literals(['standard', 'vip']),
})

describe('Migration.make, carry, and run', () => {
  it('runs a total struct migration using Migration.carry', () => {
    const v1ToV2 = Migration.make({
      from: AccountV1,
      to: AccountV2,
      supplied: { defaultCurrency: Schema.Literals(['USD', 'EUR']) },
      transform: ({ from, supplied }) =>
        Migration.carry(from, AccountV2, {
          balanceCents: Num.mul(from.balanceDollars, 100),
          currency: supplied.defaultCurrency,
        }),
      ensures: ({ from, to }) => Eq.is(to.balanceCents, Num.mul(from.balanceDollars, 100)),
    })

    expect(v1ToV2.isTotal).toBe(true)
    expect(Option.isSome(v1ToV2.ensures)).toBe(true)
    expect(
      Migration.can(
        v1ToV2,
        { id: 'a1', owner: 'Ada', balanceDollars: 12, legacyNote: null },
        { defaultCurrency: 'USD' },
      ),
    ).toBe(true)

    const result = Migration.run(
      v1ToV2,
      { id: 'a1', owner: 'Ada', balanceDollars: 12, legacyNote: 'old' },
      { defaultCurrency: 'EUR' },
    )
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isSuccess(result)) {
      expect(result.success).toEqual({
        id: 'a1',
        owner: 'Ada',
        balanceCents: 1200,
        currency: 'EUR',
      })
    }
  })

  it('refuses partial migrations when guard is false, null, or refused, and validates target Schema', () => {
    const partial = Migration.make({
      from: AccountV1,
      to: AccountV2,
      when: ({ from }) => Ord.lte(from.balanceDollars, 100),
      transform: ({ from }) =>
        Migration.carry(from, AccountV2, {
          balanceCents: Num.mul(from.balanceDollars, 100),
          currency: 'USD',
        }),
    })

    expect(partial.isTotal).toBe(false)
    expect(
      Migration.can(partial, { id: 'a1', owner: 'Ada', balanceDollars: 101, legacyNote: null }),
    ).toBe(false)

    const guardFail = Migration.run(partial, {
      id: 'a1',
      owner: 'Ada',
      balanceDollars: 101,
      legacyNote: null,
    })
    expect(Result.isFailure(guardFail)).toBe(true)
    if (Result.isFailure(guardFail)) {
      expect(guardFail.failure.why._tag).toBe('Guard')
    }

    const stateFail = Migration.run(partial, {
      id: 'a1',
      owner: 'Ada',
      balanceDollars: -5,
      legacyNote: null,
    })
    expect(Result.isFailure(stateFail)).toBe(true)
    if (Result.isFailure(stateFail)) {
      expect(stateFail.failure.why._tag).toBe('State')
    }

    const badTarget = Migration.make({
      from: Schema.Struct({ n: Schema.Int }),
      to: Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
      transform: ({ from }) =>
        Rec.make(Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }), {
          n: from.n,
        }),
    })
    const invalidOut = Migration.run(badTarget, { n: -1 })
    expect(Result.isFailure(invalidOut)).toBe(true)
    if (Result.isFailure(invalidOut)) {
      expect(invalidOut.failure.why._tag).toBe('Invalid')
    }

    const guardRefused = Migration.make({
      from: Schema.Struct({ n: Schema.Int }),
      to: Schema.Struct({ n: Schema.Int }),
      when: ({ from }) => Eq.is(Num.div(10, from.n, { rounding: 'toward-zero' }), 5),
      transform: ({ from }) => from,
    })
    const divZero = Migration.run(guardRefused, { n: 0 })
    expect(Result.isFailure(divZero)).toBe(true)
    if (Result.isFailure(divZero)) {
      expect(divZero.failure.why._tag).toBe('GuardRefused')
    }

    const evalRefused = Migration.make({
      from: Schema.Struct({ n: Schema.Int }),
      to: Schema.Struct({ n: Schema.Int }),
      transform: ({ from }) =>
        Rec.make(Schema.Struct({ n: Schema.Int }), {
          n: Num.div(10, from.n, { rounding: 'toward-zero' }),
        }),
    })
    const evalFail = Migration.run(evalRefused, { n: 0 })
    expect(Result.isFailure(evalFail)).toBe(true)
    if (Result.isFailure(evalFail)) {
      expect(evalFail.failure.why._tag).toBe('Evaluation')
    }
  })

  it('handles optionalKey omitNull in Migration.carry and refuses ambiguous optionalKey + NullOr auto-carry', () => {
    const V1 = Schema.Struct({
      id: Schema.String,
      nickname: Schema.optionalKey(Schema.String),
    })
    const V2 = Schema.Struct({
      id: Schema.String,
      nickname: Schema.optionalKey(Schema.String),
      tag: Schema.optionalKey(Schema.String),
    })

    const m = Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Migration.carry(from, V2, {}),
    })

    const omitted = Migration.run(m, { id: 'u1' })
    expect(Result.isSuccess(omitted)).toBe(true)
    if (Result.isSuccess(omitted)) {
      expect(omitted.success).toEqual({ id: 'u1' })
      expect('nickname' in omitted.success).toBe(false)
      expect('tag' in omitted.success).toBe(false)
    }

    const present = Migration.run(m, { id: 'u2', nickname: 'Ada' })
    expect(Result.isSuccess(present)).toBe(true)
    if (Result.isSuccess(present)) {
      expect(present.success).toEqual({ id: 'u2', nickname: 'Ada' })
    }

    const AmbiguousV1 = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.NullOr(Schema.String)),
    })
    const AmbiguousV2 = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.NullOr(Schema.String)),
    })

    expect(() =>
      Migration.make({
        from: AmbiguousV1,
        to: AmbiguousV2,
        transform: ({ from }) => Migration.carry(from, AmbiguousV2, {}),
      }),
    ).toThrow(/optionalKey and NullOr/)

    // Explicit override for optionalKey + NullOr is allowed.
    const explicit = Migration.make({
      from: AmbiguousV1,
      to: AmbiguousV2,
      transform: ({ from }) => Migration.carry(from, AmbiguousV2, { note: 'default' }),
    })
    const res = Migration.run(explicit, { id: 'u3' })
    expect(Result.isSuccess(res)).toBe(true)
    if (Result.isSuccess(res)) {
      expect(res.success).toEqual({ id: 'u3', note: 'default' })
    }
  })

  it('rejects unbound paths and unwalkable Schemas at definition time', () => {
    const foreignPath = Path.from(Schema.Struct({ x: Schema.Int }))
    expect(() =>
      Migration.make({
        from: Schema.Struct({ a: Schema.Int }),
        to: Schema.Struct({ a: Schema.Int }),
        // @ts-expect-error testing runtime closedness check with foreign root path
        when: () => Ord.gt(foreignPath.x, 0),
        transform: ({ from }) => from,
      }),
    ).toThrow(/unbound path/)

    const CustomDecl = Schema.declare((u): u is unknown => typeof u === 'object', {
      typeConstructor: { _tag: 'custom/Unwalkable' },
    })
    const UnwalkableStruct = Schema.Struct({
      box: Schema.make(
        Object.assign(Object.create(Object.getPrototypeOf(CustomDecl.ast)), CustomDecl.ast, {
          typeParameters: [Schema.String.ast],
        }),
      ),
    })
    expect(() =>
      Migration.make({
        from: UnwalkableStruct,
        to: Schema.Struct({ ok: Schema.Boolean }),
        transform: () => Rec.make(Schema.Struct({ ok: Schema.Boolean }), { ok: true }),
      }),
    ).toThrow(/cannot walk/)
  })
})

describe('Migration.compose, chain, and reversible', () => {
  const m1 = Migration.make({
    from: AccountV1,
    to: AccountV2,
    supplied: { defaultCurrency: Schema.Literals(['USD', 'EUR']) },
    when: ({ from }) => Ord.lte(from.balanceDollars, 1000),
    transform: ({ from, supplied }) =>
      Migration.carry(from, AccountV2, {
        balanceCents: Num.mul(from.balanceDollars, 100),
        currency: supplied.defaultCurrency,
      }),
  })

  const m2 = Migration.make({
    from: AccountV2,
    to: AccountV3,
    supplied: {
      defaultCurrency: Schema.Literals(['USD', 'EUR']),
      vipThreshold: Schema.Int,
    },
    when: ({ from }) => Ord.gte(from.balanceCents, 0),
    transform: ({ from, supplied }) =>
      Migration.carry(from, AccountV3, {
        tier: Ord.gte(from.balanceCents, supplied.vipThreshold) ? 'vip' : 'standard',
      }),
  })

  it('composes two migrations with overlapping structurally-equal supplied Schemas', () => {
    const m2Expr = Migration.make({
      from: AccountV2,
      to: AccountV3,
      supplied: {
        defaultCurrency: Schema.Literals(['USD', 'EUR']),
        vipThreshold: Schema.Int,
      },
      when: ({ from, supplied }) => Ord.gte(from.balanceCents, supplied.vipThreshold),
      transform: ({ from }) => Migration.carry(from, AccountV3, { tier: 'vip' }),
    })

    const composed = Migration.compose(m1, m2Expr)
    expect(composed.isTotal).toBe(false)

    const ok = Migration.run(
      composed,
      { id: 'a1', owner: 'Ada', balanceDollars: 50, legacyNote: null },
      { defaultCurrency: 'USD', vipThreshold: 1000 },
    )
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) {
      expect(ok.success).toEqual({
        id: 'a1',
        owner: 'Ada',
        balanceCents: 5000,
        currency: 'USD',
        tier: 'vip',
      })
    }

    // Second hop guard fails after substitution (500 < 1000).
    const refused = Migration.run(
      composed,
      { id: 'a1', owner: 'Ada', balanceDollars: 5, legacyNote: null },
      { defaultCurrency: 'USD', vipThreshold: 1000 },
    )
    expect(Result.isFailure(refused)).toBe(true)
    if (Result.isFailure(refused)) {
      expect(refused.failure.why._tag).toBe('Guard')
    }
  })

  it('rejects compose on Schema mismatch or incompatible overlapping supplied key', () => {
    expect(() => Migration.compose(m1, m1 as never)).toThrow(/must match/)

    const incompatibleSupplied = Migration.make({
      from: AccountV2,
      to: AccountV3,
      supplied: { defaultCurrency: Schema.Int },
      transform: ({ from }) => Migration.carry(from, AccountV3, { tier: 'standard' }),
    })
    expect(() => Migration.compose(m1, incompatibleSupplied)).toThrow(/incompatible Schemas/)
  })

  it('chains migrations hop-by-hop with per-hop supplied slicing', () => {
    const chained = Migration.chain(m1, m2)
    const ok = Migration.runChain(
      chained,
      { id: 'a2', owner: 'Grace', balanceDollars: 25, legacyNote: null },
      { defaultCurrency: 'EUR', vipThreshold: 100 },
    )
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) {
      expect(ok.success).toEqual({
        id: 'a2',
        owner: 'Grace',
        balanceCents: 2500,
        currency: 'EUR',
        tier: 'vip',
      })
    }

    // The types refuse both calls; a value that bypasses them still throws by name.
    // @ts-expect-error a chain has at least one hop
    expect(() => Migration.chain()).toThrow(/at least one/)
    expect(() =>
      Migration.chain(
        m1,
        // @ts-expect-error m1 starts where m1 began, not where it ends
        m1,
      ),
    ).toThrow(/step 0 toSchema does not match step 1 fromSchema/)
  })

  it('supports reversible migrations and rollback', () => {
    const Dollars = Schema.Struct({ id: Schema.String, dollars: Schema.Int })
    const Cents = Schema.Struct({ id: Schema.String, cents: Schema.Int })

    const up = Migration.make({
      from: Dollars,
      to: Cents,
      transform: ({ from }) => Migration.carry(from, Cents, { cents: Num.mul(from.dollars, 100) }),
    })
    const down = Migration.make({
      from: Cents,
      to: Dollars,
      transform: ({ from }) =>
        Migration.carry(from, Dollars, {
          dollars: Num.div(from.cents, 100, { rounding: 'toward-zero' }),
        }),
    })

    const rev = Migration.reversible({
      up,
      down,
      equivalence: ({ before, after }) => Eq.is(before.dollars, after.dollars),
    })

    const migrated = Migration.runReversible(rev, { id: 'a1', dollars: 42 })
    expect(Result.isSuccess(migrated)).toBe(true)
    if (Result.isSuccess(migrated)) {
      expect(migrated.success).toEqual({ id: 'a1', cents: 4200 })
      const rolled = Migration.rollback(rev, migrated.success)
      expect(Result.isSuccess(rolled)).toBe(true)
      if (Result.isSuccess(rolled)) {
        expect(rolled.success).toEqual({ id: 'a1', dollars: 42 })
      }
    }

    expect(() => Migration.reversible({ up, down: up as never })).toThrow(/must match/)
  })
})

describe('Migration.run hardening: TOCTOU isolation, HoldPlan, and Redacted', () => {
  it('enforces read-once getter isolation on from, supplied, and options.foreign', () => {
    const S = Schema.Struct({ n: Schema.Int })
    const m = Migration.make({
      from: S,
      to: S,
      supplied: { bonus: Schema.Int },
      when: ({ from, supplied }) => Ord.gte(Num.add(from.n, supplied.bonus), 0),
      transform: ({ from, supplied }) => Rec.make(S, { n: Num.add(from.n, supplied.bonus) }),
    })

    // Getter on `from` is refused as invalid/non-data field by WholeCheck.
    let reads = 0
    const getterFrom = {} as { n: number }
    Object.defineProperty(getterFrom, 'n', {
      enumerable: true,
      get() {
        reads += 1
        return reads === 1 ? 10 : -999
      },
    })
    const resFrom = Migration.run(m, getterFrom, { bonus: 1 })
    expect(Result.isFailure(resFrom)).toBe(true)
    expect(reads).toBeLessThanOrEqual(1)

    // Accessor on `options.foreign` is refused by name.
    const getterOptions = {} as Migration.MigrationRunOptions
    Object.defineProperty(getterOptions, 'foreign', {
      enumerable: true,
      get: () => ({}),
    })
    const resOpt = Migration.run(m, { n: 5 }, { bonus: 1 }, getterOptions)
    expect(Result.isFailure(resOpt)).toBe(true)
    if (Result.isFailure(resOpt)) {
      expect(resOpt.failure.why).toMatchObject({ refusal: { at: 'options.foreign' } })
    }

    // Proxy throwing on `options.foreign` descriptor lookup is refused by name.
    const throwingOptions = new Proxy({} as Migration.MigrationRunOptions, {
      getOwnPropertyDescriptor() {
        throw new Error('trap')
      },
    })
    const resThrow = Migration.run(m, { n: 5 }, { bonus: 1 }, throwingOptions)
    expect(Result.isFailure(resThrow)).toBe(true)
    if (Result.isFailure(resThrow)) {
      expect(resThrow.failure.why).toMatchObject({ refusal: { at: 'options.foreign' } })
    }
  })

  it('rebuilds Option, Arr.keyed, and Sets.of held forms via HoldPlan', () => {
    const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const From = Schema.Struct({
      note: Schema.NullOr(Schema.String),
      items: Schema.Array(Item),
      tags: Schema.Array(Schema.String),
    })
    const To = Schema.Struct({
      note: Schema.Option(Schema.String),
      items: Arr.keyed(Item, each => each.id),
      tags: Sets.of(Schema.String),
    })

    const m = Migration.make({
      from: From,
      to: To,
      transform: ({ from }) =>
        Rec.make(To, {
          note: from.note,
          items: from.items,
          tags: from.tags,
        }),
    })

    const ok = Migration.run(m, {
      note: 'hello',
      items: [
        { id: 'i1', qty: 2 },
        { id: 'i2', qty: 5 },
      ],
      tags: ['a', 'b'],
    })
    expect(Result.isSuccess(ok)).toBe(true)
    if (Result.isSuccess(ok)) {
      expect(Option.isSome(ok.success.note)).toBe(true)
      expect(Option.getOrNull(ok.success.note)).toBe('hello')
      expect(ok.success.tags instanceof Set).toBe(true)
      expect([...ok.success.tags]).toEqual(['a', 'b'])
      expect(ok.success.items.toArray()).toEqual([
        { id: 'i1', qty: 2 },
        { id: 'i2', qty: 5 },
      ])
    }

    const withNull = Migration.run(m, { note: null, items: [], tags: [] })
    expect(Result.isSuccess(withNull)).toBe(true)
    if (Result.isSuccess(withNull)) {
      expect(Option.isNone(withNull.success.note)).toBe(true)
    }

    // Root-level held-form target rebuilt directly by `keeps.toHoldPlan` (no Rec.make).
    const toOpt = Migration.make({
      from: Schema.NullOr(Schema.String),
      to: Schema.Option(Schema.String),
      transform: ({ from }) => from as never,
    })
    const optSome = Migration.run(toOpt, 'abc')
    expect(Result.isSuccess(optSome)).toBe(true)
    if (Result.isSuccess(optSome)) {
      expect(Option.isSome(optSome.success)).toBe(true)
      expect(Option.getOrNull(optSome.success)).toBe('abc')
    }
    const optNone = Migration.run(toOpt, null)
    expect(Result.isSuccess(optNone)).toBe(true)
    if (Result.isSuccess(optNone)) {
      expect(Option.isNone(optNone.success)).toBe(true)
    }
  })

  it('forbids redacted reads in when/ensures and redacted-to-plain flows, and scrubs MigrationWhy.at', () => {
    const SecretV1 = Schema.Struct({
      id: Schema.String,
      secret: Schema.Redacted(Schema.Struct({ token: Schema.String.check(Schema.isMinLength(4)) })),
    })
    const PlainV2 = Schema.Struct({
      id: Schema.String,
      leaked: Schema.Struct({ token: Schema.String }),
    })
    const SecretV2 = Schema.Struct({
      id: Schema.String,
      secret: Schema.Redacted(Schema.Struct({ token: Schema.String.check(Schema.isMinLength(4)) })),
      version: Schema.Int,
    })

    // Redacted read in `when` throws at definition time.
    expect(() =>
      Migration.make({
        from: SecretV1,
        to: SecretV2,
        when: ({ from }) => Eq.is(from.secret as never, null),
        transform: ({ from }) => Migration.carry(from, SecretV2, { version: 2 }),
      }),
    ).toThrow(/cannot read redacted place/)

    // Redacted-to-plain flow in `transform` throws at definition time.
    expect(() =>
      Migration.make({
        from: SecretV1,
        to: PlainV2,
        transform: ({ from }) =>
          Rec.make(PlainV2, {
            id: from.id,
            leaked: from.secret as never,
          }),
      }),
    ).toThrow(/cannot flow redacted place/)

    // Redacted read in `ensures` throws at definition time.
    expect(() =>
      Migration.make({
        from: SecretV1,
        to: SecretV2,
        transform: ({ from }) => Migration.carry(from, SecretV2, { version: 2 }),
        ensures: ({ to }) => Eq.is(to.secret as never, null),
      }),
    ).toThrow(/cannot read redacted place/)

    // Redacted -> Redacted carry is allowed!
    const safe = Migration.make({
      from: SecretV1,
      to: SecretV2,
      transform: ({ from }) => Migration.carry(from, SecretV2, { version: 2 }),
    })
    const ok = Migration.run(safe, {
      id: 's1',
      secret: Redacted.make({ token: 'abcd' }),
    })
    expect(Result.isSuccess(ok)).toBe(true)

    // Invalid inner field under `secret` has its failure path scrubbed at `secret` (never exposing `token`).
    const bad = Migration.run(safe, {
      id: 's1',
      secret: Redacted.make({ token: 'x' }),
    })
    expect(Result.isFailure(bad)).toBe(true)
    if (Result.isFailure(bad)) {
      expect(bad.failure.why._tag).toBe('State')
      if (bad.failure.why._tag === 'State') {
        expect(bad.failure.why.at).toEqual([{ _tag: 'Field', name: 'secret' }])
      }
    }

    expect(stopStringPathAtRedacted(SecretV1.ast, ['secret', 'token'])).toEqual(['secret'])
    expect(stopStringPathAtRedacted(SecretV1.ast, ['id'])).toEqual(['id'])
    expect(
      stopSegmentsAtRedacted(SecretV1.ast, [
        Segment.Field({ name: 'secret' }),
        Segment.Field({ name: 'token' }),
      ]),
    ).toEqual([Segment.Field({ name: 'secret' })])
  })
})

describe('Migration.machine', () => {
  const S1 = Schema.Struct({ count: Schema.Int })
  const S2 = Schema.Struct({ total: Schema.Int })

  const stateMig = Migration.make({
    from: S1,
    to: S2,
    transform: ({ from }) => Rec.make(S2, { total: from.count }),
  })

  const incV1 = Transition.make({
    state: S1,
    input: Schema.Struct({ delta: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
  })
  const legacyV1 = Transition.make({
    state: S1,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.count, 0)],
  })
  const internalV1 = Machine.internal(
    Transition.make({
      state: S1,
      input: Schema.Struct({}),
      supplied: { now: Schema.Int },
      apply: ({ state, supplied }) => [Transition.set(state.count, supplied.now)],
    }),
  )

  const M1 = Machine.make({
    state: S1,
    transitions: { Inc: incV1, Legacy: legacyV1, Sync: internalV1 },
  })

  const addV2 = Transition.make({
    state: S2,
    input: Schema.Struct({ amount: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.total, Num.add(state.total, input.amount))],
  })
  const internalV2 = Machine.internal(
    Transition.make({
      state: S2,
      input: Schema.Struct({}),
      supplied: { ts: Schema.Int },
      apply: ({ state, supplied }) => [Transition.set(state.total, supplied.ts)],
    }),
  )
  const clientV2 = Transition.make({
    state: S2,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.total, 0)],
  })

  const M2 = Machine.make({
    state: S2,
    transitions: { Add: addV2, SyncV2: internalV2, Reset: clientV2 },
  })

  it('builds a machine migration with keep, upcast (with supplied), and retire', () => {
    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: stateMig,
      commands: ({ from, to }) => [
        Migration.upcast(from.Inc, to.Add, {
          input: ({ input }) =>
            Rec.make(Schema.Struct({ amount: Schema.Int }), { amount: input.delta }),
          commutes: true,
        }),
        Migration.retire(from.Legacy, 'replaced by Reset'),
        Migration.upcast(from.Sync, to.SyncV2, {
          input: ({ input }) => input,
          supplied: ({ supplied }) =>
            Rec.make(Schema.Struct({ ts: Schema.Int }), { ts: supplied.now }),
        }),
      ],
    })

    expect(mm.dispositions.size).toBe(3)
    expect(mm.dispositions.get('Inc')?._tag).toBe('Upcast')
    expect(mm.dispositions.get('Legacy')?._tag).toBe('Retire')
    expect(mm.dispositions.get('Sync')?._tag).toBe('Upcast')
    expect(mm.dispositions.get('toString')).toBeUndefined()
  })

  it('enforces exact-origin preservation, exhaustiveness, non-empty retire reason, and prototype-safe arm names', () => {
    // Cross-origin: internal -> client must throw.
    expect(() =>
      Migration.machine({
        from: M1,
        to: M2,
        state: stateMig,
        commands: ({ from, to }) => [
          Migration.retire(from.Inc, 'retired'),
          Migration.retire(from.Legacy, 'retired'),
          Migration.upcast(from.Sync, to.Reset, { input: ({ input }) => input }),
        ],
      }),
    ).toThrow(/origin must be preserved/)

    // Cross-origin: client -> internal must throw.
    expect(() =>
      Migration.machine({
        from: M1,
        to: M2,
        state: stateMig,
        commands: ({ from, to }) => [
          Migration.retire(from.Inc, 'retired'),
          Migration.upcast(from.Legacy, to.SyncV2, {
            input: ({ input }) => input,
            supplied: () => Rec.make(Schema.Struct({ ts: Schema.Int }), { ts: 0 }),
          }),
          Migration.retire(from.Sync, 'retired'),
        ],
      }),
    ).toThrow(/origin must be preserved/)

    // Empty retire reason throws.
    expect(() => Migration.retire(M1.transitions.Legacy, '   ')).toThrow(/non-empty/)

    // Missing arm throws at runtime.
    expect(() =>
      // @ts-expect-error testing runtime missing-arm check
      Migration.machine({
        from: M1,
        to: M2,
        state: stateMig,
        commands: ({ from }) => [Migration.retire(from.Inc, 'r')],
      }),
    ).toThrow(/missing disposition/)

    // Prototype-key arm names (`toString`, `__proto__`) stay isolated in ReadonlyMap.
    const protoTransitions: Record<string, typeof legacyV1> = Object.create(null)
    protoTransitions['toString'] = legacyV1
    Object.defineProperty(protoTransitions, '__proto__', {
      value: legacyV1,
      enumerable: true,
      configurable: true,
    })
    const MProto1 = Machine.make({ state: S1, transitions: protoTransitions })
    const MProto2 = Machine.make({ state: S2, transitions: { Reset: clientV2 } })
    const mmProto = Migration.machine({
      from: MProto1,
      to: MProto2,
      state: stateMig,
      commands: ({ from, to }) => [
        Migration.keep(from['toString']!, to.Reset),
        Migration.retire(from['__proto__']!, 'dropped'),
      ],
    })
    expect(mmProto.dispositions.get('toString')?._tag).toBe('Keep')
    expect(mmProto.dispositions.get('__proto__')?._tag).toBe('Retire')
    expect(mmProto.dispositions.get('constructor')).toBeUndefined()

    // Duplicate arm throws.
    expect(() =>
      Migration.machine({
        from: M1,
        to: M2,
        state: stateMig,
        commands: ({ from }) => [
          Migration.retire(from.Inc, 'a'),
          Migration.retire(from.Inc, 'b'),
          Migration.retire(from.Legacy, 'c'),
          Migration.retire(from.Sync, 'd'),
        ],
      }),
    ).toThrow(/duplicate disposition/)

    // Secret-flow refusal in upcast input.
    const SecretS1 = Schema.Struct({ token: Schema.Redacted(Schema.String) })
    const PlainS2 = Schema.Struct({ ok: Schema.Boolean })
    const secretArm = Transition.make({
      state: SecretS1,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const plainArm = Transition.make({
      state: PlainS2,
      input: Schema.Struct({ leaked: Schema.String }),
      apply: () => [],
    })
    const MSec1 = Machine.make({ state: SecretS1, transitions: { Go: secretArm } })
    const MPlain2 = Machine.make({ state: PlainS2, transitions: { Go: plainArm } })
    const secToPlain = Migration.make({
      from: SecretS1,
      to: PlainS2,
      transform: () => Rec.make(PlainS2, { ok: true }),
    })
    expect(() =>
      Migration.machine({
        from: MSec1,
        to: MPlain2,
        state: secToPlain,
        commands: ({ from, to }) => [
          Migration.upcast(from.Go, to.Go, {
            input: ({ state }) =>
              Rec.make(Schema.Struct({ leaked: Schema.String }), {
                leaked: state.token as never,
              }),
          }),
        ],
      }),
    ).toThrow(/cannot flow redacted place/)
  })
})
