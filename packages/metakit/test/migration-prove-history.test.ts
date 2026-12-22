import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path, Str, Transition, Verdict } from '../src/index.js'
import { Text } from '../src/domain.js'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Prove from '../src/prove.js'

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

/** `answer` is Unknown, and for the cause the test names: another guard's Unknown is not evidence of this one. */
const expectUnknown = (answer: { readonly _tag: string }, cause: string): void => {
  expect(answer).toMatchObject({ _tag: 'Unknown', reason: expect.stringContaining(cause) })
}

describe('Prove.implies and Prove.direction', () => {
  const IntBox = Schema.Struct({ x: Schema.Int })
  const p = Path.forSchema(IntBox)

  it('proves Equal, Weaker, Stronger, Incomparable, and Unknown with replayed witnesses', async () => {
    const eqDir = await run(
      Prove.direction(IntBox, Ord.gte(p.x, 10), Bool.and(Ord.gte(p.x, 10), Ord.gt(p.x, 5))),
    )
    expect(eqDir._tag).toBe('Equal')
    expect(Verdict.isTrue(eqDir.forward)).toBe(true)
    expect(Verdict.isTrue(eqDir.backward)).toBe(true)

    const weakDir = await run(Prove.direction(IntBox, Ord.gte(p.x, 10), Ord.gte(p.x, 0)))
    expect(weakDir._tag).toBe('Weaker')
    if (weakDir._tag === 'Weaker') {
      if (Verdict.isTrue(weakDir.forward) && Option.isSome(weakDir.forward.evidence)) {
        expect(weakDir.forward.evidence.value.tier).toBe('zone')
      }
      const env = { x: weakDir.witness['x'] as number }
      expect(Expr.evaluate(Ord.gte(p.x, 0), env)).toBe(true)
      expect(Expr.evaluate(Ord.gte(p.x, 10), env)).toBe(false)
    }

    const strongDir = await run(Prove.direction(IntBox, Ord.gte(p.x, 0), Ord.gte(p.x, 10)))
    expect(strongDir._tag).toBe('Stronger')
    if (strongDir._tag === 'Stronger') {
      const env = { x: strongDir.witness['x'] as number }
      expect(Expr.evaluate(Ord.gte(p.x, 0), env)).toBe(true)
      expect(Expr.evaluate(Ord.gte(p.x, 10), env)).toBe(false)
    }

    const incompDir = await run(
      Prove.direction(
        IntBox,
        Bool.and(Ord.gte(p.x, 0), Ord.lte(p.x, 10)),
        Bool.and(Ord.gte(p.x, 5), Ord.lte(p.x, 15)),
      ),
    )
    expect(incompDir._tag).toBe('Incomparable')
    if (incompDir._tag === 'Incomparable') {
      const beforeEnv = { x: incompDir.onlyBefore['x'] as number }
      const afterEnv = { x: incompDir.onlyAfter['x'] as number }
      expect(Expr.evaluate(Bool.and(Ord.gte(p.x, 0), Ord.lte(p.x, 10)), beforeEnv)).toBe(true)
      expect(Expr.evaluate(Bool.and(Ord.gte(p.x, 5), Ord.lte(p.x, 15)), beforeEnv)).toBe(false)
      expect(Expr.evaluate(Bool.and(Ord.gte(p.x, 5), Ord.lte(p.x, 15)), afterEnv)).toBe(true)
      expect(Expr.evaluate(Bool.and(Ord.gte(p.x, 0), Ord.lte(p.x, 10)), afterEnv)).toBe(false)
    }

    const opaquePred = Expr.opaque<typeof IntBox.Type, boolean>(
      { name: 'secret-oracle' },
      () => true,
    )
    const unkDir = await run(Prove.direction(IntBox, Ord.gte(p.x, 0), opaquePred))
    expectUnknown(unkDir, 'opaque term')
  })

  it('is Kleene-sound when antecedent may be null or refused', async () => {
    const OptBox = Schema.Struct({ opt: Schema.NullOr(Schema.Int) })
    const o = Path.forSchema(OptBox)

    const impNull = await run(Prove.implies(OptBox, Ord.gt(o.opt, 5), Ord.gt(o.opt, 0)))
    expect(Verdict.isTrue(impNull)).toBe(true)

    const impRefused = await run(
      Prove.implies(
        IntBox,
        Bool.and(Eq.is(p.x, Number.MAX_SAFE_INTEGER), Ord.gt(Num.add(p.x, 1), 0)),
        Eq.is(p.x, 42),
      ),
    )
    expect(Verdict.isTrue(impRefused)).toBe(true)

    const sliceImp = await run(
      Prove.implies(
        { a: Schema.Int, b: Schema.Int },
        Ord.gt(
          Path.accessor<{ readonly a: number; readonly b: number }, number>(['a'], Option.none()),
          10,
        ),
        Ord.gt(
          Path.accessor<{ readonly a: number; readonly b: number }, number>(['a'], Option.none()),
          0,
        ),
      ),
    )
    expect(Verdict.isTrue(sliceImp)).toBe(true)
  })
})

describe('Prove.schemaDirection', () => {
  it('classifies Int, Finite, Text.schema, and between refinements accurately', async () => {
    const intWeaker = await run(
      Prove.schemaDirection(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(10)),
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    )
    expect(intWeaker._tag).toBe('Weaker')

    const intIncomp = await run(
      Prove.schemaDirection(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 15 })),
      ),
    )
    expect(intIncomp._tag).toBe('Incomparable')

    const finiteStronger = await run(
      Prove.schemaDirection(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(10)),
      ),
    )
    expect(finiteStronger._tag).toBe('Stronger')

    const textWeaker = await run(
      Prove.schemaDirection(
        Text.schema.pipe(Expr.refine(t => Ord.gte(Str.len(t), 5))),
        Text.schema.pipe(Expr.refine(t => Ord.gte(Str.len(t), 2))),
      ),
    )
    expect(textWeaker._tag).toBe('Weaker')
  })

  it('returns Unknown (never false Equal) on Redacted, Array elements, kind/struct mismatches, and unread checks', async () => {
    const redactedDiff = await run(
      Prove.schemaDirection(
        Schema.Redacted(Schema.String),
        Schema.Redacted(Schema.String.check(Schema.isMinLength(3))),
      ),
    )
    expectUnknown(redactedDiff, 'unmodelled declaration at "<root>"')

    const arrayElemDiff = await run(
      Prove.schemaDirection(
        Schema.Array(Schema.Int),
        Schema.Array(Schema.Int.check(Schema.isGreaterThan(0))),
      ),
    )
    expectUnknown(arrayElemDiff, 'array element differs at "*"')

    const kindMismatch = await run(Prove.schemaDirection(Schema.Int, Schema.Finite))
    expectUnknown(kindMismatch, 'scalar kind checks differ')

    const textKindMismatch = await run(Prove.schemaDirection(Text.schema, Schema.String))
    expectUnknown(textKindMismatch, 'scalar kind checks differ')

    const structMismatch = await run(
      Prove.schemaDirection(
        Schema.Struct({ a: Schema.Int }),
        Schema.Struct({ a: Schema.Int, b: Schema.Int }),
      ),
    )
    expectUnknown(structMismatch, 'struct keys differ')

    const customFilter = Schema.makeFilter<number>(n => (n % 2 === 0 ? undefined : 'must be even'))
    const unreadDiff = await run(Prove.schemaDirection(Schema.Int, Schema.Int.check(customFilter)))
    expectUnknown(unreadDiff, 'after schema has unread check')
  })
})

describe('Prove.migration and Prove.roundTrip', () => {
  const AccountV1 = Schema.Struct({
    id: Text.schema,
    balanceDollars: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  })

  const AccountV2Base = Schema.Struct({
    id: Text.schema,
    balanceCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    limitCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  })
  const AccountV2 = AccountV2Base.pipe(
    Expr.refine(p => Ord.lte(p.balanceCents, p.limitCents), { message: 'balance-within-limit' }),
  )

  it('proves Migration.carry with struct-level Expr.refine on toSchema', async () => {
    const validMig = Migration.make({
      from: AccountV1,
      to: AccountV2,
      transform: ({ from }) =>
        Migration.carry(from, AccountV2, {
          balanceCents: Num.mul(from.balanceDollars, 100),
          limitCents: Num.mul(from.balanceDollars, 100),
        }),
      ensures: ({ from, to }) => Eq.is(to.balanceCents, Num.mul(from.balanceDollars, 100)),
    })

    const verdict = await run(Prove.migration(validMig))
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('refutes an out-of-range or invariant-breaking migration with a replaying witness', async () => {
    const brokenMig = Migration.make({
      from: AccountV1,
      to: AccountV2,
      transform: ({ from }) =>
        Migration.carry(from, AccountV2, {
          balanceCents: Num.mul(from.balanceDollars, 100),
          limitCents: 500,
        }),
    })

    const verdict = await run(Prove.migration(brokenMig))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict) && Option.isSome(verdict.witness)) {
      const fromWitness = {
        id: verdict.witness.value['from.id'] as string,
        balanceDollars: verdict.witness.value['from.balanceDollars'] as number,
      }
      const ran = Migration.run(brokenMig, fromWitness)
      expect(Result.isFailure(ran)).toBe(true)
    }

    const brokenEnsures = Migration.make({
      from: AccountV1,
      to: AccountV2,
      transform: ({ from }) =>
        Migration.carry(from, AccountV2, {
          balanceCents: Num.mul(from.balanceDollars, 100),
          limitCents: Num.mul(from.balanceDollars, 100),
        }),
      ensures: ({ from, to }) =>
        Eq.is(to.balanceCents, Num.add(Num.mul(from.balanceDollars, 100), 1)),
    })
    const ensuresVerdict = await run(Prove.migration(brokenEnsures))
    expect(Verdict.isFalse(ensuresVerdict)).toBe(true)
  })

  it('proves reversible round-trip, refutes broken rollback, and declines Redacted without equivalence', async () => {
    const V1 = Schema.Struct({
      x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    })
    const V2 = Schema.Struct({
      y: Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 110 })),
    })

    const up = Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Migration.carry(from, V2, { y: Num.add(from.x, 10) }),
    })
    const down = Migration.make({
      from: V2,
      to: V1,
      transform: ({ from }) => Migration.carry(from, V1, { x: Num.sub(from.y, 10) }),
    })
    const rev = Migration.reversible({ up, down })
    const report = await run(Prove.roundTrip(rev, { bidirectional: true }))
    expect(report.ok).toBe(true)
    expect(Verdict.isTrue(report.roundTrip)).toBe(true)
    expect(Option.isSome(report.reverseRoundTrip)).toBe(true)
    if (Option.isSome(report.reverseRoundTrip)) {
      expect(Verdict.isTrue(report.reverseRoundTrip.value)).toBe(true)
    }

    const badDown = Migration.make({
      from: V2,
      to: V1,
      transform: ({ from }) => Migration.carry(from, V1, { x: 0 }),
    })
    const badRev = Migration.reversible({ up, down: badDown })
    const badReport = await run(Prove.roundTrip(badRev))
    expect(badReport.ok).toBe(false)
    expect(Verdict.isFalse(badReport.roundTrip)).toBe(true)

    const SecretSchema = Schema.Struct({
      x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    })
    const idSecret = Migration.make({
      from: SecretSchema,
      to: SecretSchema,
      transform: ({ from }) => Migration.carry(from, SecretSchema, {}),
    })
    const secretRev = Migration.reversible({ up: idSecret, down: idSecret })
    const secretReport = await run(Prove.roundTrip(secretRev))
    expect(secretReport.ok).toBe(false)
    expectUnknown(secretReport.roundTrip, 'declines "secret" (Redacted')

    const MultiAbsent = Schema.Struct({
      x: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    })
    const idMulti = Migration.make({
      from: MultiAbsent,
      to: MultiAbsent,
      transform: ({ from }) => from,
    })
    const multiRev = Migration.reversible({ up: idMulti, down: idMulti })
    const multiReport = await run(Prove.roundTrip(multiRev))
    expect(multiReport.ok).toBe(false)
    expectUnknown(multiReport.roundTrip, 'declines "x" because it declares multiple absent forms')
  })
})

describe('History.replaySegment, History.crossSegment, History.upcastCommand, and Prove.machineMigration', () => {
  const TokenField = Schema.NullOr(Schema.Redacted(Schema.String))
  const S1 = Schema.Struct({
    count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
    token: TokenField,
  })
  const S2 = Schema.Struct({
    count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 })),
    token: TokenField,
    tag: Schema.Literals(['v2']),
  })
  const S3 = Schema.Struct({
    total: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 })),
    token: TokenField,
  })

  const TokenInput = Schema.Struct({ token: TokenField })
  const PingInput = Schema.Struct({ note: Text.schema })

  const M1 = Machine.make({
    state: S1,
    transitions: {
      Add: Transition.make({
        state: S1,
        input: Schema.Struct({
          n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
        }),
        when: ({ state }) => Ord.lte(state.count, 900),
        apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.n))],
      }),
      SetToken: Transition.make({
        state: S1,
        input: TokenInput,
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.token, input.token)],
      }),
      Ping: Transition.make({
        state: S1,
        input: PingInput,
        when: () => true,
        apply: () => [],
      }),
      Legacy: Transition.make({
        state: S1,
        input: Schema.Struct({ x: Schema.Int }),
        when: () => true,
        apply: () => [],
      }),
    },
  })

  const M2 = Machine.make({
    state: S2,
    transitions: {
      AddScaled: Transition.make({
        state: S2,
        input: Schema.Struct({
          amount: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 100 })),
        }),
        when: ({ state }) => Ord.lte(state.count, 1800),
        apply: ({ state, input }) => [
          Transition.set(state.count, Num.add(state.count, input.amount)),
        ],
      }),
      SetTokenV2: Transition.make({
        state: S2,
        input: TokenInput,
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.token, input.token)],
      }),
      PingV2: Transition.make({
        state: S2,
        input: PingInput,
        when: () => true,
        apply: () => [],
      }),
    },
  })

  const M3 = Machine.make({
    state: S3,
    transitions: {
      Bump: Transition.make({
        state: S3,
        input: Schema.Struct({
          amount: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 100 })),
        }),
        when: ({ state }) => Ord.lte(state.total, 1800),
        apply: ({ state, input }) => [
          Transition.set(state.total, Num.add(state.total, input.amount)),
        ],
      }),
      SetTokenV3: Transition.make({
        state: S3,
        input: TokenInput,
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.token, input.token)],
      }),
      PingV3: Transition.make({
        state: S3,
        input: PingInput,
        when: () => true,
        apply: () => [],
      }),
    },
  })

  const mm12 = Migration.machine({
    from: M1,
    to: M2,
    state: Migration.make({
      from: S1,
      to: S2,
      transform: ({ from }) =>
        Migration.carry(from, S2, {
          count: Num.mul(from.count, 2),
          tag: 'v2',
        }),
    }),
    commands: ({ from, to }) => [
      Migration.upcast(from.Add, to.AddScaled, {
        input: ({ input }) =>
          Migration.carry(input, Schema.Struct({ amount: Schema.Int }), {
            amount: Num.mul(input.n, 2),
          }),
      }),
      Migration.upcast(from.SetToken, to.SetTokenV2, {
        input: ({ input }) => Migration.carry(input, TokenInput, {}),
      }),
      Migration.keep(from.Ping, to.PingV2),
      Migration.retire(from.Legacy, 'Legacy arm removed in V2'),
    ],
  })

  const mm23 = Migration.machine({
    from: M2,
    to: M3,
    state: Migration.make({
      from: S2,
      to: S3,
      transform: ({ from }) =>
        Migration.carry(from, S3, {
          total: from.count,
        }),
    }),
    commands: ({ from, to }) => [
      Migration.keep(from.AddScaled, to.Bump),
      Migration.upcast(from.SetTokenV2, to.SetTokenV3, {
        input: ({ input }) => Migration.carry(input, TokenInput, {}),
      }),
      Migration.keep(from.PingV2, to.PingV3),
    ],
  })

  it('proves MachineMigration state, arm input fits, and guard directions', async () => {
    const report = await run(Prove.machineMigration(mm12))
    expect(report.ok).toBe(true)
    expect(Verdict.isTrue(report.state)).toBe(true)
    const addEntry = report.arms.find(a => a.fromTag === 'Add')
    expect(addEntry?.disposition).toBe('Upcast')
    expect(addEntry?.ok).toBe(true)
    expect(Option.isSome(addEntry?.guardDirection ?? Option.none())).toBe(true)
    if (addEntry && Option.isSome(addEntry.guardDirection)) {
      expect(addEntry.guardDirection.value._tag).toBe('Equal')
    }
    const legacyEntry = report.arms.find(a => a.fromTag === 'Legacy')
    expect(legacyEntry?.disposition).toBe('Retire')
    expect(legacyEntry?.ok).toBe(true)
  })

  it('supports chained M1 -> M2 -> M3 segment crossing, replaySegment, and redacted marker normalization', async () => {
    const rec1 = Result.getOrThrow(History.recording(M1, { count: 10, token: null }))
    const step1 = Result.getOrThrow(History.record(rec1, { _tag: 'Add', input: { n: 5 } }))
    const step2 = Result.getOrThrow(
      History.record(step1.recording, {
        _tag: 'SetToken',
        input: { token: Redacted.make('top-secret') },
      }),
    )
    const seg1 = await run(History.finish(step2.recording))

    const crossed12 = await run(History.crossSegment(mm12, seg1))
    expect(crossed12.finalStateV1).toEqual({ count: 15, token: null })
    expect(crossed12.segment.start).toEqual({ count: 30, token: null, tag: 'v2' })
    expect(Option.isSome(crossed12.segment.previous)).toBe(true)

    // History.replay still refuses a segment with `previous`; replaySegment succeeds.
    const replayWhole = History.replay(M2, crossed12.segment)
    expect(Result.isFailure(replayWhole)).toBe(true)
    if (Result.isFailure(replayWhole)) {
      expect(replayWhole.failure.reason).toBe('has-previous')
    }
    const replaySeg = History.replaySegment(M2, crossed12.segment)
    expect(Result.isSuccess(replaySeg)).toBe(true)

    // Record more steps on M2 keeping `previous`, then cross M2 -> M3.
    const rec2 = Result.getOrThrow(
      History.recording(M2, crossed12.segment.start, { previous: crossed12.segment.previous }),
    )
    const step2a = Result.getOrThrow(
      History.record(rec2, { _tag: 'AddScaled', input: { amount: 4 } }),
    )
    const seg2 = await run(History.finish(step2a.recording))

    const crossed23 = await run(History.crossSegment(mm23, seg2))
    expect(crossed23.finalStateV1).toEqual({ count: 34, token: null, tag: 'v2' })
    expect(crossed23.segment.start).toEqual({ total: 34, token: null })
    expect(Option.isSome(crossed23.segment.previous)).toBe(true)
  })

  it('refuses unbranded segments and drifted pins in crossSegment', async () => {
    const rec1 = Result.getOrThrow(History.recording(M1, { count: 1, token: null }))
    const seg1 = await run(History.finish(rec1))

    const unbranded = { ...seg1 } as unknown as History.Recorded<typeof M1>
    const errUnbranded = await run(Effect.flip(History.crossSegment(mm12, unbranded)))
    expect(errUnbranded._tag).toBe('CrossSegmentError')
    if (errUnbranded._tag === 'CrossSegmentError') {
      expect(errUnbranded.reason).toBe('unbranded')
    }

    const M1Other = Machine.make({
      state: Schema.Struct({
        count: Schema.Int,
        token: Schema.NullOr(Schema.Redacted(Schema.String)),
      }),
      transitions: {},
    })
    const recOther = Result.getOrThrow(History.recording(M1Other, { count: 1, token: null }))
    const segOther = (await run(History.finish(recOther))) as unknown as History.Recorded<typeof M1>
    const errDrifted = await run(Effect.flip(History.crossSegment(mm12, segOther)))
    expect(errDrifted._tag).toBe('CrossSegmentError')
    if (errDrifted._tag === 'CrossSegmentError') {
      expect(errDrifted.reason).toBe('drifted-pins')
    }

    // Non-identity read of a redacted field overwritten with REDACTED_MARKER -> redacted-read
    const recSecret = Result.getOrThrow(History.recording(M1, { count: 1, token: null }))
    const stepSecret = Result.getOrThrow(
      History.record(recSecret, {
        _tag: 'SetToken',
        input: { token: Redacted.make('secret-xyz') },
      }),
    )
    const segSecret = await run(History.finish(stepSecret.recording))
    const mmNonIdentityRedacted = Migration.machine({
      from: M1,
      to: M2,
      state: Migration.make({
        from: S1,
        to: S2,
        transform: ({ from }) =>
          Migration.carry(from, S2, {
            count: Num.mul(from.count, 2),
            tag: 'v2',
            token: Expr.when(Ord.gte(from.count, 0), { then: from.token, else: null }),
          }),
      }),
      commands: ({ from, to }) => [
        Migration.upcast(from.Add, to.AddScaled, {
          input: ({ input }) =>
            Migration.carry(input, Schema.Struct({ amount: Schema.Int }), {
              amount: Num.mul(input.n, 2),
            }),
        }),
        Migration.upcast(from.SetToken, to.SetTokenV2, {
          input: ({ input }) => Migration.carry(input, TokenInput, {}),
        }),
        Migration.keep(from.Ping, to.PingV2),
        Migration.retire(from.Legacy, 'Legacy arm removed in V2'),
      ],
    })
    const errRedactedRead = await run(
      Effect.flip(History.crossSegment(mmNonIdentityRedacted, segSecret)),
    )
    expect(errRedactedRead._tag).toBe('CrossSegmentError')
    if (errRedactedRead._tag === 'CrossSegmentError') {
      expect(errRedactedRead.reason).toBe('redacted-read')
    }
  })

  it('upcasts Keep and Upcast commands and refuses Retired and unknown/prototype arms', () => {
    const stateV1 = { count: 10, token: null }

    const upAdd = History.upcastCommand(mm12, stateV1, {
      _tag: 'Sent',
      arm: 'Add',
      input: { n: 7 },
      supplied: {},
    })
    expect(Result.isSuccess(upAdd)).toBe(true)
    if (Result.isSuccess(upAdd)) {
      expect(upAdd.success.arm).toBe('AddScaled')
      expect(upAdd.success.input).toEqual({ amount: 14 })
    }

    const upKeep = History.upcastCommand(mm12, stateV1, {
      _tag: 'Sent',
      arm: 'Ping',
      input: { note: 'hello' },
      supplied: {},
    })
    expect(Result.isSuccess(upKeep)).toBe(true)
    if (Result.isSuccess(upKeep)) {
      expect(upKeep.success.arm).toBe('PingV2')
      expect(upKeep.success.input).toEqual({ note: 'hello' })
    }

    const fakeDigest =
      'sha256:0000000000000000000000000000000000000000000000000000000000000000' as any
    const upRetire = History.upcastCommand(
      mm12,
      stateV1,
      { _tag: 'Sent', arm: 'Legacy', input: { x: 1 }, supplied: {} },
      { migrationDigest: fakeDigest },
    )
    expect(Result.isFailure(upRetire)).toBe(true)
    if (Result.isFailure(upRetire)) {
      expect(upRetire.failure.why).toBe('Retired')
      expect(upRetire.failure.reason).toBe('Legacy arm removed in V2')
      expect(Option.getOrUndefined(upRetire.failure.migration)).toBe(fakeDigest)
    }

    const upProto = History.upcastCommand(mm12, stateV1, {
      _tag: 'Sent',
      arm: 'constructor' as 'Add',
      input: { n: 1 },
      supplied: {},
    })
    expect(Result.isFailure(upProto)).toBe(true)
    if (Result.isFailure(upProto)) {
      expect(upProto.failure.why).toBe('UnknownArm')
    }
  })
})
