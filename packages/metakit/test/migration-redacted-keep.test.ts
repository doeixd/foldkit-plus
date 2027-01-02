import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Transition, Verdict } from '../src/index.js'
import { Text } from '../src/domain.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Prove from '../src/prove.js'

const StateV1 = Schema.Struct({
  balance: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  auditToken: Schema.Option(Schema.Redacted(Text.schema)),
})

const StateV2 = Schema.Struct({
  balance: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  auditToken: Schema.Option(Schema.Redacted(Text.schema)),
  tier: Schema.Literals(['standard', 'high']),
})

const v1ToV2 = Migration.make({
  from: StateV1,
  to: StateV2,
  transform: ({ from }) =>
    Migration.carry(from, StateV2, {
      tier: Expr.when(Num.gte(from.balance, 50_000), { then: 'high', else: 'standard' }),
    }),
})

const PositiveAmount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
const WideAmount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))

describe('Migration.keep redacted-flow preservation', () => {
  it('allows Migration.keep when from and to share identical Schema.Redacted and Option(Redacted) inputs and proves', async () => {
    const DepositV1 = Transition.make({
      state: StateV1,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Schema.Option(Schema.Redacted(Text.schema)),
        apiKey: Schema.Redacted(Text.schema),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [
        Transition.add(state.balance, input.amountCents),
        Transition.set(state.auditToken, input.secretMemo),
      ],
    })

    const DepositV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Schema.Option(Schema.Redacted(Text.schema)),
        apiKey: Schema.Redacted(Text.schema),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [
        Transition.add(state.balance, input.amountCents),
        Transition.set(state.auditToken, input.secretMemo),
      ],
    })

    const m1 = Machine.make({ state: StateV1, transitions: { Deposit: DepositV1 } })
    const m2 = Machine.make({ state: StateV2, transitions: { Deposit: DepositV2 } })

    const mig = Migration.machine({
      from: m1,
      to: m2,
      state: v1ToV2,
      commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
    })

    expect(mig.dispositions.get('Deposit')?._tag).toBe('Keep')
    const proof = await Effect.runPromise(Prove.machineMigration(mig))
    expect(Verdict.isFalse(proof.state)).toBe(false)
  })

  it('allows Migration.keep when plain sibling fields widen while redacted fields stay redacted', () => {
    const DepositV1 = Transition.make({
      state: StateV1,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Schema.Option(Schema.Redacted(Text.schema)),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [
        Transition.add(state.balance, input.amountCents),
        Transition.set(state.auditToken, input.secretMemo),
      ],
    })

    const DepositV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: WideAmount,
        secretMemo: Schema.Option(Schema.Redacted(Text.schema)),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [
        Transition.add(state.balance, input.amountCents),
        Transition.set(state.auditToken, input.secretMemo),
      ],
    })

    const m1 = Machine.make({ state: StateV1, transitions: { Deposit: DepositV1 } })
    const m2 = Machine.make({ state: StateV2, transitions: { Deposit: DepositV2 } })

    const mig = Migration.machine({
      from: m1,
      to: m2,
      state: v1ToV2,
      commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
    })

    expect(mig.dispositions.get('Deposit')?._tag).toBe('Keep')
  })

  it('refuses Migration.keep when a redacted input field flows into a plain target field', () => {
    const SecretV1 = Transition.make({
      state: StateV1,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Schema.Redacted(Text.schema),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const PlainUnknownV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Schema.Unknown,
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const PlainStringV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        secretMemo: Text.schema,
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const m1 = Machine.make({ state: StateV1, transitions: { Deposit: SecretV1 } })
    const m2Unknown = Machine.make({ state: StateV2, transitions: { Deposit: PlainUnknownV2 } })
    const m2String = Machine.make({ state: StateV2, transitions: { Deposit: PlainStringV2 } })

    expect(() =>
      Migration.machine({
        from: m1,
        to: m2Unknown,
        state: v1ToV2,
        commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
      }),
    ).toThrow(/cannot flow redacted place "input\.secretMemo" into plain target "secretMemo"/)

    expect(() =>
      Migration.machine({
        from: m1,
        to: m2String,
        state: v1ToV2,
        commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit as never)],
      }),
    ).toThrow(/cannot flow redacted place "input\.secretMemo" into plain target "secretMemo"/)
  })

  it('handles nested redacted fields inside structs (allows preserved, refuses plain)', () => {
    const NestedV1 = Transition.make({
      state: StateV1,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        meta: Schema.Struct({
          note: Text.schema,
          token: Schema.Redacted(Text.schema),
        }),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const NestedPreservedV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: WideAmount,
        meta: Schema.Struct({
          note: Text.schema,
          token: Schema.Redacted(Text.schema),
        }),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const NestedLeakedV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({
        amountCents: PositiveAmount,
        meta: Schema.Struct({
          note: Text.schema,
          token: Schema.Unknown,
        }),
      }),
      when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amountCents), 1_000_000),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amountCents)],
    })

    const m1 = Machine.make({ state: StateV1, transitions: { Deposit: NestedV1 } })
    const m2Ok = Machine.make({ state: StateV2, transitions: { Deposit: NestedPreservedV2 } })
    const m2Bad = Machine.make({ state: StateV2, transitions: { Deposit: NestedLeakedV2 } })

    const okMig = Migration.machine({
      from: m1,
      to: m2Ok,
      state: v1ToV2,
      commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
    })
    expect(okMig.dispositions.get('Deposit')?._tag).toBe('Keep')

    expect(() =>
      Migration.machine({
        from: m1,
        to: m2Bad,
        state: v1ToV2,
        commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
      }),
    ).toThrow(/cannot flow redacted place "input\.meta\.token" into plain target "meta\.token"/)
  })

  it('handles root-redacted inputs, identical wildcard-redacted inputs, and redacted supplied fields', () => {
    const RootRedactedV1 = Transition.make({
      state: StateV1,
      input: Schema.Redacted(Text.schema),
      when: ({ state }) => Eq.is(state.balance, 0),
      apply: ({ state }) => [Transition.add(state.balance, 1)],
    })

    const RootRedactedV2 = Transition.make({
      state: StateV2,
      input: Schema.NullOr(Schema.Redacted(Text.schema)),
      when: ({ state }) => Eq.is(state.balance, 0),
      apply: ({ state }) => [Transition.add(state.balance, 1)],
    })

    const RootPlainV2 = Transition.make({
      state: StateV2,
      input: Schema.Unknown,
      when: ({ state }) => Eq.is(state.balance, 0),
      apply: ({ state }) => [Transition.add(state.balance, 1)],
    })

    const mRoot1 = Machine.make({ state: StateV1, transitions: { Seal: RootRedactedV1 } })
    const mRoot2Bad = Machine.make({ state: StateV2, transitions: { Seal: RootPlainV2 } })
    const mRoot2Ok = Machine.make({ state: StateV2, transitions: { Seal: RootRedactedV2 } })

    expect(() =>
      Migration.machine({
        from: mRoot1,
        to: mRoot2Bad,
        state: v1ToV2,
        commands: ({ from, to }) => [Migration.keep(from.Seal, to.Seal)],
      }),
    ).toThrow(/cannot flow redacted place "input" into plain target "<root>"/)

    expect(
      Migration.machine({
        from: mRoot1,
        to: mRoot2Ok,
        state: v1ToV2,
        commands: ({ from, to }) => [Migration.keep(from.Seal, to.Seal)],
      }).dispositions.get('Seal')?._tag,
    ).toBe('Keep')

    // Identical array-of-redacted input (wildcard path) and redacted supplied
    const BatchV1 = Transition.make({
      state: StateV1,
      input: Schema.Struct({ secrets: Schema.Array(Schema.Redacted(Text.schema)) }),
      supplied: { authToken: Schema.Redacted(Text.schema) },
      when: ({ state }) => Num.lt(state.balance, 1_000_000),
      apply: ({ state }) => [Transition.add(state.balance, 1)],
    })

    const BatchV2 = Transition.make({
      state: StateV2,
      input: Schema.Struct({ secrets: Schema.Array(Schema.Redacted(Text.schema)) }),
      supplied: { authToken: Schema.Redacted(Text.schema) },
      when: ({ state }) => Num.lt(state.balance, 1_000_000),
      apply: ({ state }) => [Transition.add(state.balance, 1)],
    })

    const mBatch1 = Machine.make({ state: StateV1, transitions: { Batch: BatchV1 } })
    const mBatch2 = Machine.make({ state: StateV2, transitions: { Batch: BatchV2 } })

    const batchKeep = Migration.machine({
      from: mBatch1,
      to: mBatch2,
      state: v1ToV2,
      commands: ({ from, to }) => [Migration.keep(from.Batch, to.Batch)],
    })
    expect(batchKeep.dispositions.get('Batch')?._tag).toBe('Keep')
  })
})
