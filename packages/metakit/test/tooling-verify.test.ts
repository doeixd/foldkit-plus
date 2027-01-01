import { Effect, Layer, Option, Redacted, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { describe, expect, test } from 'vitest'
import * as EvidenceStore from '../src/evidenceStore.js'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import * as History from '../src/history.js'
import * as Kept from '../src/kept.js'
import * as Kit from '../src/kit.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Operation from '../src/operation.js'
import * as Policy from '../src/policy.js'
import * as Prove from '../src/prove.js'
import * as Relation from '../src/relation.js'
import * as Tooling from '../src/tooling.js'
import { verify, verifyById } from '../src/toolingVerify.js'
import { scrubFlatWitness, scrubWitnessReport } from '../src/valueScrub.js'
import * as Transition from '../src/transition.js'

const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Pos = Schema.Int.check(Schema.isGreaterThan(0))
const SmallNonNeg = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 }))
const SmallPos = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 }))

const Account = Schema.Struct({
  id: Schema.String,
  balance: NonNeg,
})

const AmountInput = Schema.Struct({
  amount: Pos,
})

const withdrawContractBase = Transition.contract({
  state: Account,
  input: AmountInput,
})
  .requires(({ state, input }) => Ord.gte(state.balance, input.amount))
  .ensures(({ state, input, next }) => Eq.is(next.balance, Num.sub(state.balance, input.amount)))

const withdrawContract = withdrawContractBase.withHistory(
  History.authorContract(withdrawContractBase, { id: 'acc-1', balance: 100 })
    .send({ amount: 40 }, History.Expect.admitted())
    .done(),
)

const withdrawImpl = withdrawContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
})

const depositArm = Transition.make({
  state: Account,
  input: AmountInput,
  when: ({ state, input }) =>
    Bool.and(Ord.lte(state.balance, 1_000_000), Ord.lte(input.amount, 1_000_000)),
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
})

const accountMachine = Machine.make({
  state: Account,
  start: { id: 'acc-1', balance: 100 },
  transitions: {
    Deposit: depositArm,
    Withdraw: withdrawImpl,
  },
})

const addOneFn = Fn.params({ x: SmallNonNeg })
  .returns(Pos)
  .body(({ x }) => Num.add(x, 1))

const brokenFn = Fn.params({ x: SmallNonNeg })
  .returns(Pos)
  .body(({ x }) => x)

const V1 = Schema.Struct({ n: SmallNonNeg })
const V2 = Schema.Struct({ n: NonNeg, doubled: NonNeg })
const v1ToV2 = Migration.make({
  from: V1,
  to: V2,
  transform: ({ from }) =>
    Rec.make(V2, {
      n: from.n,
      doubled: Num.mul(from.n, 2),
    }),
})

const RowSchema = Schema.Struct({ ownerId: Schema.Int, active: Schema.Boolean })
const PrincipalSchema = Schema.Struct({ userId: Schema.Int, isAdmin: Schema.Boolean })

const docPolicy = Policy.make({
  row: RowSchema,
  principal: PrincipalSchema,
  rules: ({ row, principal }) => ({
    Read: Bool.or(principal.isAdmin, Eq.is(row.ownerId, principal.userId)),
    Dead: Bool.and(row.active, Bool.not(row.active)),
  }),
})

const memoryEvidenceLayer = Layer.effect(
  EvidenceStore.EvidenceStore,
  KeyValueStore.KeyValueStore,
).pipe(Layer.provide(KeyValueStore.layerMemory))

describe('toolingVerify: verify and verifyById', () => {
  test('verifies TransitionContract (unimplemented vs implemented + History.verifyContract)', async () => {
    const refs = Kit.refs('Bank', { withdrawContract, withdrawImpl })

    const unimplIndex = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.transitionContract(refs.withdrawContract)]),
    )
    const unimplStrict = await Effect.runPromise(verify(unimplIndex))
    expect(unimplStrict.ok).toBe(false)
    expect(unimplStrict.exitCode).toBe(1)
    expect(unimplStrict.counts.Unimplemented).toBe(1)

    const unimplLoose = await Effect.runPromise(verify(unimplIndex, { strict: false }))
    expect(unimplLoose.ok).toBe(true)
    expect(unimplLoose.exitCode).toBe(0)

    const implIndex = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.transitionContract(refs.withdrawContract),
        Tooling.Definition.transition(refs.withdrawImpl, { implements: refs.withdrawContract }),
      ]),
    )
    const implReport = await Effect.runPromise(verifyById(implIndex, refs.withdrawContract.address))
    expect(implReport.ok).toBe(true)
    expect(implReport.exitCode).toBe(0)
    expect(implReport.counts.Unimplemented).toBe(0)
    expect(implReport.counts.Proven).toBe(1)
    expect(implReport.counts.Tested).toBe(1)
  })

  test('verifies Transition, Fn, Migration, and Policy claims', async () => {
    const refs = Kit.refs('Core', {
      withdrawImpl,
      addOneFn,
      brokenFn,
      v1ToV2,
      docPolicy,
    })
    const index = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.transition(refs.withdrawImpl),
        Tooling.Definition.fn(refs.addOneFn),
        Tooling.Definition.migration(refs.v1ToV2),
      ]),
    )
    const okReport = await Effect.runPromise(verify(index))
    expect(okReport.ok).toBe(true)
    expect(okReport.exitCode).toBe(0)
    expect(okReport.counts.Proven).toBe(3)

    const brokenIndex = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.fn(refs.brokenFn),
        Tooling.Definition.policy(refs.docPolicy),
      ]),
    )
    const brokenReport = await Effect.runPromise(verify(brokenIndex))
    expect(brokenReport.ok).toBe(false)
    expect(brokenReport.exitCode).toBe(1)
    expect(brokenReport.counts.Refuted).toBeGreaterThanOrEqual(2)
    expect(brokenReport.counts.Proven).toBeGreaterThanOrEqual(1)
  })

  test('Machine Temporal.obligations: strictWalks false vs true and discharge via verified history', async () => {
    const refs = Kit.refs('Acct', { accountMachine })
    const noHistoryIndex = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.machine(refs.accountMachine)]),
    )

    const defaultReport = await Effect.runPromise(verify(noHistoryIndex))
    expect(defaultReport.ok).toBe(true)
    expect(defaultReport.exitCode).toBe(0)
    expect(defaultReport.counts.Proven).toBe(2)
    expect(defaultReport.counts.Unknown).toBeGreaterThan(0)
    const walkClaims = defaultReport.claims.filter(c => c.claim.startsWith('walk:'))
    expect(walkClaims.length).toBeGreaterThan(0)
    for (const wc of walkClaims) {
      expect(wc.status._tag).toBe('Unknown')
      if (wc.status._tag === 'Unknown') {
        expect(Option.getOrNull(wc.status.allowedReason)).toBe('walk-obligation')
      }
    }

    const strictWalksReport = await Effect.runPromise(verify(noHistoryIndex, { strictWalks: true }))
    expect(strictWalksReport.ok).toBe(false)
    expect(strictWalksReport.exitCode).toBe(1)

    const authored = History.author(accountMachine, { id: 'acc-1', balance: 100 })
      .send(accountMachine.transitions.Deposit, { amount: 20 }, History.Expect.admitted())
      .send(accountMachine.transitions.Withdraw, { amount: 10 }, History.Expect.admitted())
      .send(accountMachine.transitions.Deposit, { amount: 5 }, History.Expect.admitted())
      .send(accountMachine.transitions.Withdraw, { amount: 5 }, History.Expect.admitted())
      .done()

    const withHistoryIndex = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.machine(refs.accountMachine, {
          histories: [authored as unknown as Tooling.IndexedHistory],
        }),
      ]),
    )
    const dischargedReport = await Effect.runPromise(
      verify(withHistoryIndex, { strictWalks: true }),
    )
    expect(dischargedReport.ok).toBe(true)
    expect(dischargedReport.exitCode).toBe(0)
    expect(dischargedReport.counts.Unknown).toBe(0)
    expect(dischargedReport.counts.Tested).toBeGreaterThanOrEqual(2)
  })

  test('H1: scrubs Schema.Redacted witnesses and rebuilds reproducer without leaking secrets', async () => {
    const SecretAccount = Schema.Struct({
      balance: NonNeg,
      apiKey: Schema.Redacted(Schema.String),
    })
    const SecretInput = Schema.Struct({
      amount: Pos,
      token: Schema.Redacted(Schema.String),
    })
    const buggyDebit = Transition.make({
      state: Account,
      input: AmountInput,
      when: () => Expr.lit(true),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })
    const buggyMachine = Machine.make({
      state: Account,
      transitions: { Debit: buggyDebit },
    })
    const refs = Kit.refs('Vault', { buggyMachine })
    const index = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.machine(refs.buggyMachine)]),
    )
    const report = await Effect.runPromise(verify(index))
    expect(report.ok).toBe(false)
    expect(report.exitCode).toBe(1)

    const refuted = report.claims.find(c => c.claim === 'arm:Debit')
    expect(refuted).toBeDefined()
    expect(refuted!.status._tag).toBe('Refuted')
    if (refuted!.status._tag === 'Refuted') {
      expect(Option.isSome(refuted!.status.witness)).toBe(true)
      expect(Option.isSome(refuted!.status.reproducer)).toBe(true)
      expect(Option.getOrThrow(refuted!.status.reproducer)).toContain('Transition.run(Debit,')
    }

    // Direct unit check: even if a raw WitnessReport holds real Redacted values
    // and leaks a secret in `reproducer`, `scrubWitnessReport` scrubs via
    // `redactedJson(schema)` and rebuilds `reproducer` without forwarding raw `report.reproducer`.
    const secretText = 'SUPER_SECRET_TOKEN_999'
    const scrubbed = scrubWitnessReport(
      'Debit',
      {
        before: { balance: 1, apiKey: Redacted.make(secretText) },
        input: { amount: 5, token: Redacted.make(secretText) },
        after: { balance: -4, apiKey: Redacted.make(secretText) },
        violated: ['balance >= 0'],
        reproducer: `Transition.run(Debit, {"apiKey":"${secretText}"}, {"token":"${secretText}"})`,
      },
      SecretAccount,
      Option.some(SecretInput),
    )
    expect(scrubbed.reproducer).not.toContain(secretText)
    expect(scrubbed.reproducer).toContain('metakit/Redacted')
    expect(JSON.stringify(scrubbed.witness)).not.toContain(secretText)
    expect((scrubbed.witness['before'] as Record<string, unknown>)['apiKey']).toEqual(
      Tooling.REDACTED_MARKER,
    )
    expect((scrubbed.witness['after'] as Record<string, unknown>)['apiKey']).toEqual(
      Tooling.REDACTED_MARKER,
    )
    expect((scrubbed.witness['input'] as Record<string, unknown>)['token']).toEqual(
      Tooling.REDACTED_MARKER,
    )

    // Flat witness slice scrubbing also masks paths beneath Schema.Redacted.
    const flatScrubbed = scrubFlatWitness(
      {
        'state.balance': -4,
        'state.apiKey': secretText,
        'input.token': Redacted.make(secretText),
      },
      { state: SecretAccount, input: SecretInput },
    )
    expect(flatScrubbed['state.apiKey']).toEqual(Tooling.REDACTED_MARKER)
    expect(flatScrubbed['input.token']).toEqual(Tooling.REDACTED_MARKER)
    expect(flatScrubbed['state.balance']).toBe(-4)
  })

  test('a wildcard witness can name a secret even when a literal star field is public', () => {
    const label = Schema.Struct({ label: Schema.String })
    const state = Schema.Struct({ '*': label, public: label, private: Schema.Redacted(label) })
    const flat = scrubFlatWitness(
      { 'state.*.label': 'hidden', 'state.public.label': 'visible' },
      { state },
    )
    expect(flat).toEqual({
      'state.*.label': Tooling.REDACTED_MARKER,
      'state.public.label': 'visible',
    })
  })

  test('enforces bounded totalTimeoutMs and reuses EvidenceStore proofs', async () => {
    const refs = Kit.refs('Acct', { accountMachine })
    const index = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.machine(refs.accountMachine)]),
    )

    const timedOutReport = await Effect.runPromise(verify(index, { totalTimeoutMs: 0 }))
    expect(timedOutReport.timedOut).toBe(true)
    expect(timedOutReport.ok).toBe(false)
    expect(timedOutReport.exitCode).toBe(1)
    expect(
      timedOutReport.claims.some(
        c => c.status._tag === 'Unknown' && c.status.reason === 'verify total timeout exhausted',
      ),
    ).toBe(true)

    const runTwice = Effect.gen(function* () {
      const first = yield* verify(index)
      const second = yield* verify(index)
      return { first, second }
    }).pipe(Effect.provide(memoryEvidenceLayer))

    const { first, second } = await Effect.runPromise(runTwice)
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    const secondProven = second.claims.filter(c => c.status._tag === 'Proven')
    expect(secondProven.length).toBe(2)
    for (const c of secondProven) {
      if (c.status._tag === 'Proven') {
        expect(c.status.reused).toBe(true)
      }
    }
  })
})

describe('Prove.diffDirection extended kinds and totalTimeoutMs', () => {
  test('classifies TransitionContract, Policy, Relation, Kept, Language, and totalTimeoutMs', async () => {
    const contractBefore = Transition.contract({ state: Account, input: AmountInput }).requires(
      ({ state, input }) => Ord.gte(state.balance, input.amount),
    )
    const contractAfter = Transition.contract({ state: Account, input: AmountInput }).requires(
      ({ state, input }) => Ord.gt(state.balance, input.amount),
    )

    const policyBefore = Policy.make({
      row: RowSchema,
      principal: PrincipalSchema,
      rules: ({ principal }) => ({
        Read: principal.isAdmin,
      }),
    })
    const policyAfter = Policy.make({
      row: RowSchema,
      principal: PrincipalSchema,
      rules: ({ row, principal }) => ({
        Read: Bool.or(principal.isAdmin, Eq.is(row.ownerId, principal.userId)),
      }),
    })

    const FromBefore = Schema.Struct({ id: Schema.String, count: NonNeg })
    const FromAfter = Schema.Struct({ id: Schema.String, count: Pos })
    const ToSchema = Schema.Struct({ id: Schema.String })
    const relBefore = Relation.define({
      name: 'items',
      from: FromBefore,
      by: item => item.id,
      to: ToSchema,
      key: parent => parent.id,
    })
    const relAfter = Relation.define({
      name: 'items',
      from: FromAfter,
      by: item => item.id,
      to: ToSchema,
      key: parent => parent.id,
    })

    const keptBefore = Kept.pipe(
      Schema.Array(Account),
      Kept.filter(Account, r => Ord.gt(r.balance, 0)),
    )
    const keptAfter = Kept.pipe(
      Schema.Array(Account),
      Kept.filter(Account, r => Ord.gt(r.balance, 10)),
    )

    const opA = Operation.define({
      id: 'diff/a',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
    })
    const opB = Operation.define({
      id: 'diff/b',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
    })
    const langBefore = Language.make({ math: { a: opA } })
    const langAfter = Language.make({ math: { a: opA, b: opB } })

    const beforeRefs = Kit.refs('Diff', {
      contract: contractBefore,
      policy: policyBefore,
      rel: relBefore,
      kept: keptBefore,
      lang: langBefore,
    })
    const afterRefs = Kit.refs('Diff', {
      contract: contractAfter,
      policy: policyAfter,
      rel: relAfter,
      kept: keptAfter,
      lang: langAfter,
    })

    const beforeEntries = [
      Tooling.Definition.transitionContract(beforeRefs.contract),
      Tooling.Definition.policy(beforeRefs.policy),
      Tooling.Definition.relation(beforeRefs.rel),
      Tooling.Definition.kept(beforeRefs.kept),
      Tooling.Definition.language(beforeRefs.lang),
    ]
    const afterEntries = [
      Tooling.Definition.transitionContract(afterRefs.contract),
      Tooling.Definition.policy(afterRefs.policy),
      Tooling.Definition.relation(afterRefs.rel),
      Tooling.Definition.kept(afterRefs.kept),
      Tooling.Definition.language(afterRefs.lang),
    ]

    const report = await Effect.runPromise(Prove.diffDirection(beforeEntries, afterEntries))
    const byId = new Map(report.directions.map(d => [d.id, d]))

    expect(byId.get(beforeRefs.contract.address)?.direction._tag).toBe('Stronger')
    expect(byId.get(beforeRefs.policy.address)?.direction._tag).toBe('Weaker')
    expect(byId.get(beforeRefs.policy.address)?.details['rule:Read']?._tag).toBe('Weaker')
    expect(byId.get(beforeRefs.rel.address)?.direction._tag).toBe('Stronger')
    expect(byId.get(beforeRefs.kept.address)?.direction._tag).toBe('Unknown')
    expect(byId.get(beforeRefs.lang.address)?.direction._tag).toBe('Unknown')

    const timedOut = await Effect.runPromise(
      Prove.diffDirection(beforeEntries, afterEntries, { totalTimeoutMs: 0 }),
    )
    const timedContract = timedOut.directions.find(d => d.id === beforeRefs.contract.address)
    expect(timedContract?.direction._tag).toBe('Unknown')
    if (timedContract?.direction._tag === 'Unknown') {
      expect(timedContract.direction.reason).toBe('diff total timeout exhausted')
    }
  })
})
