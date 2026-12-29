import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'

const Account = Schema.Struct({
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Amount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const FeeCharged = Schema.TaggedStruct('FeeCharged', {
  fee: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const TaggedWithOptional = Schema.TaggedStruct('Notified', {
  channel: Schema.String,
  note: Schema.optionalKey(Schema.String),
})

const budget = { steps: 20, evaluations: 200 } as const

describe('Transition.contract: value core & definition-time validation', () => {
  it('constructs a frozen TransitionContract distinct from Transition', () => {
    const c = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    expect(c._tag).toBe('TransitionContract')
    expect(Transition.isContract(c)).toBe(true)
    expect(Transition.isTransition(c)).toBe(false)
    expect(Transition.isContract(null)).toBe(false)
    expect(Transition.isContract({})).toBe(false)
    expect(Object.isFrozen(c)).toBe(true)
    expect(c.requiresClauses).toHaveLength(1)
    expect(c.ensuresClauses).toHaveLength(1)
    expect(Option.isSome(c.emitSchemas)).toBe(true)
    expect(c.toString()).toBe('TransitionContract(requires=1, ensures=1)')
    expect(JSON.parse(JSON.stringify(c))).toEqual({
      _id: 'metakit/TransitionContract',
      requires: 1,
      ensures: 1,
      emits: ['Withdrawn'],
    })
  })

  it('stacks multiple requires and ensures clauses immutably', () => {
    const base = Transition.contract({ state: Account, input: Amount })
    const withOne = base.requires(({ state, input }) => Ord.lte(input.amount, state.balance))
    const withTwo = withOne.requires(({ input }) => Ord.lte(input.amount, 500))
    const withEnsures = withTwo
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )
      .ensures(({ next }) => Ord.gte(next.balance, 0))

    expect(base.requiresClauses).toHaveLength(0)
    expect(withOne.requiresClauses).toHaveLength(1)
    expect(withTwo.requiresClauses).toHaveLength(2)
    expect(withEnsures.ensuresClauses).toHaveLength(2)

    const tr = withEnsures.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })
    expect(Transition.isTransition(tr)).toBe(true)
    expect(Transition.isContract(tr)).toBe(false)
    expect(Result.isSuccess(Transition.step(tr, { balance: 600 }, { amount: 500 }))).toBe(true)
    expect(Result.isFailure(Transition.step(tr, { balance: 600 }, { amount: 501 }))).toBe(true)
    expect(Result.isFailure(Transition.step(tr, { balance: 100 }, { amount: 200 }))).toBe(true)
  })

  it('supports explicit .emits() (forbidding emits) and Schema.suspend emit schemas', () => {
    const noEmit = Transition.contract({ state: Account, input: Amount }).emits()
    expect(Option.isSome(noEmit.emitSchemas)).toBe(true)
    expect(Option.getOrThrow(noEmit.emitSchemas)).toEqual([])
    expect(() =>
      noEmit.implement({
        apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
        // @ts-expect-error runtime guard also rejects undeclared emit
        emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
      }),
    ).toThrow(/undeclared emit tag "Withdrawn"/)

    const SuspendedWithdrawn = Schema.suspend(() => Withdrawn)
    const withSuspended = Transition.contract({ state: Account, input: Amount }).emits(
      SuspendedWithdrawn,
    )
    expect(Option.getOrThrow(withSuspended.emitSchemas).map(e => e.tag)).toEqual(['Withdrawn'])
  })

  it('rejects duplicate .emits(), .emits() after .withHistory(), and invalid emit schemas', () => {
    const c = Transition.contract({ state: Account, input: Amount })
    expect(() => c.emits(Withdrawn).emits(FeeCharged)).toThrow(/may only be declared once/)

    const h = History.authorContract(c, { balance: 10 })
      .send({ amount: 5 }, History.Expect.admitted())
      .done()
    expect(() => c.withHistory(h).emits(Withdrawn)).toThrow(/cannot be called after \.withHistory/)

    const DupWithdrawn = Schema.TaggedStruct('Withdrawn', { other: Schema.Int })
    expect(() => c.emits(Withdrawn, DupWithdrawn)).toThrow(/duplicate emit tag "Withdrawn"/)

    // Plain record / non-Schema values rejected clearly before SchemaAST traversal
    expect(() => c.emits({ ItemAdded: Schema.Struct({ amount: Schema.Int }) } as never)).toThrow(
      /\[metakit\/transition\] Transition\.contract\.emits\(\.\.\.\) expects an Effect Schema/,
    )
    expect(() => c.emits(null as never)).toThrow(
      /\[metakit\/transition\] Transition\.contract\.emits\(\.\.\.\) expects an Effect Schema/,
    )
    expect(() => c.emits(undefined as never)).toThrow(
      /\[metakit\/transition\] Transition\.contract\.emits\(\.\.\.\) expects an Effect Schema/,
    )

    // Non-struct, missing _tag, non-literal _tag, optional _tag
    expect(() => c.emits(Schema.String as never)).toThrow(/must be a struct/)
    expect(() => c.emits(Schema.Struct({ amount: Schema.Int }) as never)).toThrow(
      /required literal string "_tag"/,
    )
    expect(() => c.emits(Schema.Struct({ _tag: Schema.String }) as never)).toThrow(
      /required literal string "_tag"/,
    )
    expect(() =>
      c.emits(Schema.Struct({ _tag: Schema.optionalKey(Schema.Literal('Opt')) }) as never),
    ).toThrow(/required literal string "_tag"/)
  })

  it('rejects raw ReadonlySet and unwalkable Schemas at contract creation (Rule 11)', () => {
    const WithRawSet = Schema.Struct({
      tags: Schema.ReadonlySet(Schema.String),
    })
    expect(() => Transition.contract({ state: WithRawSet, input: Amount })).toThrow()

    const Unwalkable = Schema.Struct({ res: Schema.Result(Schema.String, Schema.String) })
    expect(() => Transition.contract({ state: Account, input: Unwalkable })).toThrow(/cannot walk/)
  })

  it('rejects stray paths in requires, ensures, and implement (closed)', () => {
    const c = Transition.contract({ state: Account, input: Amount })
    const stray = Path.accessor<{ readonly foreign: number }, number>(['foreign'], Option.none())

    expect(() => c.requires(() => Ord.gt(stray as never, 0))).toThrow(
      /outside "state", "input", "supplied"/,
    )
    expect(() => c.ensures(() => Ord.gt(stray as never, 0))).toThrow(
      /outside "state", "input", "supplied", "next"/,
    )
    expect(() =>
      c.implement({
        when: () => Ord.gt(stray as never, 0),
        apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
      }),
    ).toThrow(/outside "state", "input", "supplied"/)
  })

  it('validates emit fields against declared schemas at .implement() time', () => {
    const c = Transition.contract({ state: Account, input: Amount }).emits(
      Withdrawn,
      TaggedWithOptional,
    )

    // Optional field omitted is valid
    const okOptional = c.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
      emits: () => [Transition.emit('Notified', { channel: 'email' })],
    })
    expect(Transition.isTransition(okOptional)).toBe(true)

    // Missing required field throws
    expect(() =>
      c.implement({
        apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
        // @ts-expect-error missing required field
        emits: () => [Transition.emit('Withdrawn', {})],
      }),
    ).toThrow(/missing required field "amount"/)

    // Excess undeclared field throws
    expect(() =>
      c.implement({
        apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
        // @ts-expect-error extra is outside the declared record
        emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount, extra: 1 })],
      }),
    ).toThrow(/undeclared field "extra"/)

    // Undeclared tag throws
    expect(() =>
      c.implement({
        apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
        emits: () => [Transition.emit('Other', { x: 1 }) as never],
      }),
    ).toThrow(/undeclared emit tag "Other"/)
  })

  it('produces byte-identical transition@7 and transition-contract@2 hashes to Transition.make', async () => {
    const viaContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )
      .implement({
        apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      })

    const viaMake = Transition.make({
      state: Account,
      input: Amount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      ensures: ({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
    })

    const hContract = await Effect.runPromise(Artifact.transitionHashes(viaContract))
    const hMake = await Effect.runPromise(Artifact.transitionHashes(viaMake))

    expect(hContract.executable).toBe(hMake.executable)
    expect(hContract.contract).toBe(hMake.contract)
  })

  it('allows explicit weaker when in .implement() without conjoining requires', () => {
    const c = Transition.contract({ state: Account, input: Amount }).requires(({ state, input }) =>
      Bool.and(Ord.lte(input.amount, state.balance), Ord.lte(input.amount, 50)),
    )
    const tr = c.implement({
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })
    // Admitted at amount=80 because explicit when is weaker than contract.requires
    const stepped = Transition.step(tr, { balance: 100 }, { amount: 80 })
    expect(Result.isSuccess(stepped)).toBe(true)
  })
})

describe('Artifact.transitionSpecFingerprint: content identity & domain separation', () => {
  it('is deterministic, domain-separated, and invariant to implementations, emit order, histories, and labels', async () => {
    const base = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn, FeeCharged)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const reorderedEmits = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) =>
        Transition.label(Ord.lte(input.amount, state.balance), 'sufficient funds'),
      )
      .emits(FeeCharged, Withdrawn)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const h = History.authorContract(base, { balance: 100 })
      .send({ amount: 40 }, History.Expect.admitted())
      .done()
    const withHistory = base.withHistory(h)

    const fp1 = await Effect.runPromise(Artifact.transitionSpecFingerprint(base))
    const fp2 = await Effect.runPromise(Artifact.transitionSpecFingerprint(base))
    const fpReordered = await Effect.runPromise(Artifact.transitionSpecFingerprint(reorderedEmits))
    const fpWithHistory = await Effect.runPromise(Artifact.transitionSpecFingerprint(withHistory))

    expect(fp1).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(fp1).toBe(fp2)
    expect(fp1).toBe(fpReordered)
    expect(fp1).toBe(fpWithHistory)

    // Domain separation from transition@7 and transition-contract@2
    const impl = base.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
    })
    const implHashes = await Effect.runPromise(Artifact.transitionHashes(impl))
    expect(fp1 as string).not.toBe(implHashes.executable as string)
    expect(fp1 as string).not.toBe(implHashes.contract as string)
  })

  it('changes when Schemas, emits (including null vs []), requires, or ensures change', async () => {
    const unconstrained = Transition.contract({ state: Account, input: Amount })
    const noEmits = Transition.contract({ state: Account, input: Amount }).emits()
    const withEmit = Transition.contract({ state: Account, input: Amount }).emits(Withdrawn)
    const withReq = Transition.contract({ state: Account, input: Amount }).requires(
      ({ state, input }) => Ord.lte(input.amount, state.balance),
    )
    const withEns = Transition.contract({ state: Account, input: Amount }).ensures(
      ({ state, next }) => Ord.gte(next.balance, state.balance),
    )
    const withSupplied = Transition.contract({
      state: Account,
      input: Amount,
      supplied: { now: Schema.Int },
    })

    const hashes = await Effect.runPromise(
      Effect.all([
        Artifact.transitionSpecFingerprint(unconstrained),
        Artifact.transitionSpecFingerprint(noEmits),
        Artifact.transitionSpecFingerprint(withEmit),
        Artifact.transitionSpecFingerprint(withReq),
        Artifact.transitionSpecFingerprint(withEns),
        Artifact.transitionSpecFingerprint(withSupplied),
      ]),
    )
    expect(new Set(hashes).size).toBe(hashes.length)
  })

  it('fails with Unhashable on Opaque clauses and never leaks Redacted values', async () => {
    const withOpaque = Transition.contract({ state: Account, input: Amount }).requires(() =>
      Expr.opaque({ name: 'custom' }, () => true),
    )
    const err = await Effect.runPromise(Effect.flip(Artifact.transitionSpecFingerprint(withOpaque)))
    expect(err._tag).toBe('Unhashable')

    const SecretState = Schema.Struct({
      balance: Schema.Int,
      token: Schema.Redacted(Schema.String),
    })
    const secretContract = Transition.contract({ state: SecretState, input: Amount })
    const spec = await Effect.runPromise(Artifact.transitionSpec(secretContract))
    expect(spec.hash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(JSON.stringify(spec.payload)).not.toContain('super-secret')
  })
})

describe('History integration: contract & histories first, writes second (zero casts)', () => {
  it('authors W11-style Account histories before writes exist and verifies with zero casts', async () => {
    const DepositContract = Transition.contract({ state: Account, input: Amount }).ensures(
      ({ state, input, next }) => Eq.is(next.balance, Num.add(state.balance, input.amount)),
    )

    const WithdrawContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const withdrawUnit = History.authorContract(WithdrawContract, { balance: 100 })
      .invariant(s => Ord.gte(s.balance, 0))
      .send(
        { amount: 40 },
        History.Expect.admitted({
          predicates: [({ next }) => Eq.is(next.balance, 60)],
          emitted: [{ _tag: 'Withdrawn', amount: 40 }],
        }),
      )
      .send({ amount: 70 }, History.Expect.refused('Guard'))
      .done()

    const WithdrawSpec = WithdrawContract.withHistory(withdrawUnit)
    expect(WithdrawSpec.histories).toHaveLength(1)

    const AccountSpec = {
      stateSchema: Account,
      transitions: { Deposit: DepositContract, Withdraw: WithdrawSpec },
    } as const

    const accountScenario = History.author(AccountSpec, { balance: 50 })
      .invariant(s => Ord.gte(s.balance, 0))
      .send(
        AccountSpec.transitions.Deposit,
        { amount: 50 },
        History.Expect.admitted(({ next }) => Eq.is(next.balance, 100)),
      )
      .send(
        AccountSpec.transitions.Withdraw,
        { amount: 40 },
        History.Expect.admitted({
          predicates: [({ next }) => Eq.is(next.balance, 60)],
          emitted: [{ _tag: 'Withdrawn', amount: 40 }],
        }),
      )
      .send(AccountSpec.transitions.Withdraw, { amount: 70 }, History.Expect.refused('Guard'))
      .done()

    // Writes implemented second
    const Deposit = DepositContract.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
    })
    const Withdraw = WithdrawSpec.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
    })
    const AccountMachine = Machine.make({
      state: Account,
      transitions: { Deposit, Withdraw },
    })

    const verified = await Effect.runPromise(
      History.verify(AccountMachine, accountScenario, History.runner, { budget }),
    )
    expect(History.passed(verified)).toBe(true)
    expect(verified.run._tag).toBe('Agreed')

    const verifiedUnit = await Effect.runPromise(
      History.verifyContract(WithdrawSpec, Withdraw, withdrawUnit, { budget }),
    )
    expect(History.passed(verifiedUnit)).toBe(true)
    expect(verifiedUnit.run._tag).toBe('Agreed')
  })

  it('verifies contract-authored history against an independent Transition.make arm emitting a subset', async () => {
    const MultiEmitContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn, FeeCharged)

    const Spec = {
      stateSchema: Account,
      transitions: { Withdraw: MultiEmitContract },
    } as const

    const scenario = History.author(Spec, { balance: 100 })
      .send(
        Spec.transitions.Withdraw,
        { amount: 25 },
        History.Expect.admitted({
          predicates: [({ next }) => Eq.is(next.balance, 75)],
          emitted: [{ _tag: 'Withdrawn', amount: 25 }],
        }),
      )
      .done()

    const IndependentWithdraw = Transition.make({
      state: Account,
      input: Amount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
    })
    const machine = Machine.make({
      state: Account,
      transitions: { Withdraw: IndependentWithdraw },
    })

    const verified = await Effect.runPromise(
      History.verify(machine, scenario, History.runner, { budget }),
    )
    expect(History.passed(verified)).toBe(true)
    expect(verified.run._tag).toBe('Agreed')
  })

  it('supports supplied values, detects implementation mismatches, and preserves Redacted values', async () => {
    const Stamped = Schema.Struct({
      balance: Schema.Int,
      lastAt: Schema.Int,
      secret: Schema.Redacted(Schema.String),
    })
    const StampedContract = Transition.contract({
      state: Stamped,
      input: Amount,
      supplied: { now: Schema.Int },
    }).requires(({ state, input }) => Ord.lte(input.amount, state.balance))

    const scenario = History.authorContract(StampedContract, {
      balance: 100,
      lastAt: 0,
      secret: Redacted.make('top-secret'),
    })
      .send(
        { amount: 30 },
        History.Expect.admitted(({ next, supplied }) =>
          Bool.and(Eq.is(next.balance, 70), Eq.is(next.lastAt, supplied.now)),
        ),
        { supplied: { now: 1_700_000_000 } },
      )
      .done()

    const good = StampedContract.implement({
      apply: ({ state, input, supplied }) => [
        Transition.add(state.balance, Num.neg(input.amount)),
        Transition.set(state.lastAt, supplied.now),
      ],
    })
    const ok = await Effect.runPromise(
      History.verifyContract(StampedContract, good, scenario, { budget }),
    )
    expect(History.passed(ok)).toBe(true)
    expect(ok.run._tag).toBe('Agreed')

    // Buggy implementation writes wrong balance -> Fails verification
    const buggy = StampedContract.implement({
      apply: ({ state, supplied }) => [
        Transition.add(state.balance, -1),
        Transition.set(state.lastAt, supplied.now),
      ],
    })
    const failed = await Effect.runPromise(
      History.verifyContract(StampedContract, buggy, scenario, { budget }),
    )
    expect(History.passed(failed)).toBe(false)
    expect(failed.run._tag).toBe('Differs')
  })
})
