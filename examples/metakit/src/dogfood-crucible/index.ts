import { Option, Redacted, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import { Id, Money, Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import * as Relation from '@doeixd/metakit/relation'
import * as Tooling from '@doeixd/metakit/tooling'

// ---------------------------------------------------------------------------
// 1. Domain Schemas & Structured Keys
// ---------------------------------------------------------------------------

export const TenantId = Id.make('Tenant', { prefix: 'ten_' })
export const AccountId = Id.make('Account', { prefix: 'acc_' })
export const EscrowId = Id.make('Escrow', { prefix: 'esc_' })
export const HoldId = Id.make('Hold', { prefix: 'hld_' })

export const Usd = Money.make('USD')

export const BoundedCents = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 }),
)
export const PositiveCents = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 100_000_000 }),
)
export const SmallCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const RedactedSecret = Schema.Redacted(Text.schema)

export const EscrowPhase = Schema.Literals(['Open', 'Locked', 'Settled', 'Disputed'])

export const Role = Schema.Literals(['buyer', 'seller', 'arbiter', 'auditor'])

export const Principal = Schema.Struct({
  tenantId: Text.wellFormed,
  actorId: Text.wellFormed,
  role: Role,
  active: Schema.Boolean,
  scopes: Schema.Array(Text.wellFormed),
})

// ---------------------------------------------------------------------------
// 2. Account Child Machine & Composite-Keyed List (Machine.each)
// ---------------------------------------------------------------------------

export const AccountRow = Schema.Struct({
  tenantId: TenantId,
  accountId: AccountId,
  balanceCents: BoundedCents,
  heldCents: BoundedCents,
  frozen: Schema.Boolean,
}).pipe(Expr.refine($ => Num.lte($.heldCents, $.balanceCents)))

export const AccountsKeyed = Arr.keyed(
  AccountRow,
  Key.by(each => [each.tenantId, each.accountId]),
)

export const AccountsByIdKeyed = Arr.keyed(AccountRow, each => each.accountId)

export const DepositAccount = Transition.make({
  state: AccountRow,
  input: Schema.Struct({ amountCents: PositiveCents }),
  when: ({ state, input }) =>
    Expr.all(
      Bool.not(state.frozen),
      Num.lte(Num.add(state.balanceCents, input.amountCents), 1_000_000_000),
    ),
  apply: ({ state, input }) => [Transition.add(state.balanceCents, input.amountCents)],
})

export const HoldAccount = Transition.make({
  state: AccountRow,
  input: Schema.Struct({ amountCents: PositiveCents }),
  when: ({ state, input }) =>
    Expr.all(
      Bool.not(state.frozen),
      Num.lte(Num.add(state.heldCents, input.amountCents), state.balanceCents),
    ),
  apply: ({ state, input }) => [Transition.add(state.heldCents, input.amountCents)],
})

export const ReleaseHoldAccount = Transition.make({
  state: AccountRow,
  input: Schema.Struct({ amountCents: PositiveCents }),
  when: ({ state, input }) => Num.lte(input.amountCents, state.heldCents),
  apply: ({ state, input }) => [
    Transition.set(state.heldCents, Num.sub(state.heldCents, input.amountCents)),
  ],
})

export const AccountChildMachine = Machine.make({
  state: AccountRow,
  transitions: {
    DepositAccount,
    HoldAccount,
    ReleaseHoldAccount,
  },
})

// ---------------------------------------------------------------------------
// 3. Nested Machine.states + Machine.each + Option + Redacted + Answers/Internal
// ---------------------------------------------------------------------------

export const EscrowStates = Machine.states({
  Open: {
    tenantId: TenantId,
    escrowId: EscrowId,
    accounts: Machine.each(AccountsByIdKeyed, AccountChildMachine),
    lockedCents: BoundedCents,
    auditToken: Schema.Option(RedactedSecret),
  },
  Locked: {
    tenantId: TenantId,
    escrowId: EscrowId,
    lockedCents: BoundedCents,
    auditToken: Schema.Option(RedactedSecret),
  },
  Settled: {
    tenantId: TenantId,
    escrowId: EscrowId,
    settledCents: BoundedCents,
    receiptCode: Text.wellFormed,
  },
  Disputed: {
    tenantId: TenantId,
    escrowId: EscrowId,
    lockedCents: BoundedCents,
    disputeReason: Schema.Option(Text.schema),
    auditToken: Schema.Option(RedactedSecret),
  },
})

export const EscrowStatesMachine = Machine.make({
  states: EscrowStates,
  start: ({ state }) =>
    state.Open({
      tenantId: Id.value(TenantId, 'ten_alpha'),
      escrowId: Id.value(EscrowId, 'esc_001'),
      lockedCents: 0,
      auditToken: Option.none(),
    }),
  transitions: ({ state, on }) => ({
    UpdateAuditToken: on(
      Schema.Struct({
        secretNote: RedactedSecret,
      }),
    )
      .from(state.Open)
      .to(state.Open, ({ input }) => ({
        auditToken: input.secretNote,
      })),

    LockEscrow: on(
      Schema.Struct({
        lockAmountCents: PositiveCents,
        secretNote: RedactedSecret,
      }),
    )
      .from(state.Open)
      .when(({ input }) => Num.gt(input.lockAmountCents, 0))
      .to(state.Locked, ({ state: s, input }) => ({
        tenantId: s.tenantId,
        escrowId: s.escrowId,
        lockedCents: input.lockAmountCents,
        auditToken: input.secretNote,
      })),

    RaiseDispute: on(
      Schema.Struct({
        reason: Schema.Option(Text.schema),
      }),
    )
      .from(state.Locked)
      .to(state.Disputed, ({ state: s, input }) => ({
        tenantId: s.tenantId,
        escrowId: s.escrowId,
        lockedCents: s.lockedCents,
        disputeReason: input.reason,
        auditToken: s.auditToken,
      })),

    SettlementConfirmed: on(
      Schema.Struct({
        receiptCode: Text.wellFormed,
      }),
    )
      .from(state.Locked)
      .to(state.Settled, ({ state: s, input }) => ({
        tenantId: s.tenantId,
        escrowId: s.escrowId,
        settledCents: s.lockedCents,
        receiptCode: input.receiptCode,
      })),

    AuditOverride: on(
      Schema.Struct({
        receiptCode: Text.wellFormed,
      }),
    )
      .internal()
      .from(state.Disputed)
      .to(state.Settled, ({ state: s, input }) => ({
        tenantId: s.tenantId,
        escrowId: s.escrowId,
        settledCents: s.lockedCents,
        receiptCode: input.receiptCode,
      })),
  }),
  answers: ({ state, transitions }) => [state.Locked.answers(transitions.SettlementConfirmed)],
})

// ---------------------------------------------------------------------------
// 3b. Escrow Portfolio Machine (Machine.each over scalar-keyed Arr.keyed list)
//     + Composite-keyed AccountsKeyed (Key.by [tenantId, accountId]) transitions
// ---------------------------------------------------------------------------

export const EscrowPortfolioState = Schema.Struct({
  tenantId: TenantId,
  accounts: AccountsByIdKeyed,
})

const portfolioPath = Path.from(EscrowPortfolioState)

export const RegisterPortfolioAccount = Transition.make({
  state: EscrowPortfolioState,
  input: Schema.Struct({
    tenantId: TenantId,
    accountId: AccountId,
    initialBalanceCents: BoundedCents,
  }),
  when: ({ state, input }) => Eq.is(state.tenantId, input.tenantId),
  apply: ({ state, input }) => [
    Transition.insert(state.accounts, {
      tenantId: input.tenantId,
      accountId: input.accountId,
      balanceCents: input.initialBalanceCents,
      heldCents: 0,
      frozen: false,
    }),
  ],
})

export const RemovePortfolioAccount = Transition.make({
  state: EscrowPortfolioState,
  input: Schema.Struct({
    accountId: AccountId,
  }),
  apply: ({ state, input }) => [Transition.remove(state.accounts, input.accountId)],
})

export const EscrowPortfolioMachine = Machine.make({
  state: EscrowPortfolioState,
  start: {
    tenantId: Id.value(TenantId, 'ten_alpha'),
    accounts: Keyed.make(AccountsByIdKeyed, []),
  },
  transitions: {
    RegisterPortfolioAccount,
    RemovePortfolioAccount,
    ...Machine.each(portfolioPath.accounts, AccountChildMachine).transitions,
  },
})

export const CompositeKeySchema = Schema.Tuple([TenantId, AccountId])

export const CompositeVaultState = Schema.Struct({
  accounts: AccountsKeyed,
})

export const PatchCompositeBalance = Transition.make({
  state: CompositeVaultState,
  input: Schema.Struct({
    key: CompositeKeySchema,
    newBalanceCents: BoundedCents,
  }),
  apply: ({ state, input }) => [
    Transition.patch(state.accounts, input.key, () => ({
      balanceCents: input.newBalanceCents,
    })),
  ],
})

export const RemoveCompositeAccount = Transition.make({
  state: CompositeVaultState,
  input: Schema.Struct({
    key: CompositeKeySchema,
  }),
  apply: ({ state, input }) => [Transition.remove(state.accounts, input.key)],
})

// ---------------------------------------------------------------------------
// 4. Flat Escrow Ledger V1/V2 (Contracts, Histories, SQL, Compile, Journal, Migration)
// ---------------------------------------------------------------------------

export const EscrowLedgerV1Struct = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  phase: EscrowPhase,
  balanceCents: BoundedCents,
  heldCents: BoundedCents,
  settledCents: BoundedCents,
  holdCount: SmallCount,
  noteCount: SmallCount,
  disputeReason: Schema.NullOr(Text.schema),
  auditToken: Schema.Option(RedactedSecret),
})

export const EscrowLedgerV1 = EscrowLedgerV1Struct.pipe(
  Expr.refine($ =>
    Expr.all(Num.lte($.heldCents, $.balanceCents), Num.lte($.settledCents, $.balanceCents)),
  ),
)

// Bundle-compatible flat record (plain Schema.Int, no ranged checks, for safeIntK3 portable bundles)
export const EscrowBundleRowStruct = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  phase: EscrowPhase,
  balanceCents: Schema.Int,
  heldCents: Schema.Int,
  disputeReason: Schema.NullOr(Text.schema),
})

export const BundleDeposit = Transition.make({
  state: EscrowBundleRowStruct,
  input: Schema.Struct({ amountCents: Schema.Int }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Num.gt(input.amountCents, 0),
      Num.lte(Num.add(state.balanceCents, input.amountCents), 1_000_000_000),
    ),
  apply: ({ state, input }) => [Transition.add(state.balanceCents, input.amountCents)],
})

// SQL-friendly / Compile-friendly flat record (no Option/Redacted)
export const EscrowSqlRowStruct = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  phase: EscrowPhase,
  balanceCents: BoundedCents,
  heldCents: BoundedCents,
  settledCents: BoundedCents,
  holdCount: SmallCount,
  noteCount: SmallCount,
  disputeReason: Schema.NullOr(Text.schema),
})

export const EscrowSqlRow = EscrowSqlRowStruct.pipe(
  Expr.refine($ =>
    Expr.all(Num.lte($.heldCents, $.balanceCents), Num.lte($.settledCents, $.balanceCents)),
  ),
)

export const EscrowLedgerV2 = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  phase: EscrowPhase,
  balanceCents: BoundedCents,
  heldCents: BoundedCents,
  settledCents: BoundedCents,
  holdCount: SmallCount,
  noteCount: SmallCount,
  disputeReason: Schema.NullOr(Text.schema),
  auditToken: Schema.Option(RedactedSecret),
  tier: Schema.Literals(['standard', 'high-value']),
}).pipe(
  Expr.refine($ =>
    Expr.all(Num.lte($.heldCents, $.balanceCents), Num.lte($.settledCents, $.balanceCents)),
  ),
)

export const DepositedEvent = Schema.TaggedStruct('Deposited', {
  amountCents: PositiveCents,
})
export const HeldEvent = Schema.TaggedStruct('Held', {
  amountCents: PositiveCents,
})
export const SettledEvent = Schema.TaggedStruct('Settled', {
  amountCents: BoundedCents,
})
export const DisputedEvent = Schema.TaggedStruct('Disputed', {
  hasReason: Schema.Boolean,
})

export const initialLedgerV1: typeof EscrowLedgerV1.Type = {
  id: 'esc_001',
  tenantId: 'ten_alpha',
  phase: 'Open',
  balanceCents: 0,
  heldCents: 0,
  settledCents: 0,
  holdCount: 0,
  noteCount: 0,
  disputeReason: null,
  auditToken: Option.none(),
}

export const initialSqlRow: typeof EscrowSqlRow.Type = {
  id: 'esc_001',
  tenantId: 'ten_alpha',
  phase: 'Open',
  balanceCents: 0,
  heldCents: 0,
  settledCents: 0,
  holdCount: 0,
  noteCount: 0,
  disputeReason: null,
}

// 4a. Contract-first transitions (contracts & histories authored BEFORE .implement)

export const DepositContractBase = Transition.contract({
  state: EscrowLedgerV1,
  input: Schema.Struct({
    amountCents: PositiveCents,
    secretMemo: Schema.Option(RedactedSecret),
  }),
  supplied: {
    requestTenant: Text.wellFormed,
  },
})
  .requires(({ state, input, supplied }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Eq.is(state.tenantId, supplied.requestTenant),
      Num.lte(Num.add(state.balanceCents, input.amountCents), 1_000_000_000),
    ),
  )
  .emits(DepositedEvent)
  .ensures(({ state, input, next }) =>
    Expr.all(
      Eq.is(next.balanceCents, Num.add(state.balanceCents, input.amountCents)),
      Eq.is(next.heldCents, state.heldCents),
      Eq.is(next.phase, 'Open'),
    ),
  )

export const DepositContractHistory = History.authorContract(DepositContractBase, initialLedgerV1)
  .send(
    { amountCents: 1_000, secretMemo: Option.some(Redacted.make('SECRET_CROSS_TENANT_123')) },
    History.Expect.refused('Guard'),
    { supplied: { requestTenant: 'ten_evil' } },
  )
  .send(
    { amountCents: 5_000, secretMemo: Option.some(Redacted.make('SECRET_DEPOSIT_TOKEN_999')) },
    History.Expect.admitted(({ next }) => Eq.is(next.balanceCents, 5_000)),
    { supplied: { requestTenant: 'ten_alpha' } },
  )
  .done()

export const DepositContract = DepositContractBase.withHistory(DepositContractHistory)

export const HoldContract = Transition.contract({
  state: EscrowLedgerV1,
  input: Schema.Struct({ amountCents: PositiveCents }),
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Num.lte(Num.add(state.heldCents, input.amountCents), state.balanceCents),
      Num.lt(state.holdCount, 10_000),
    ),
  )
  .emits(HeldEvent)
  .ensures(({ state, input, next }) =>
    Expr.all(
      Eq.is(next.heldCents, Num.add(state.heldCents, input.amountCents)),
      Num.lte(next.heldCents, next.balanceCents),
    ),
  )

// Intentionally left UNIMPLEMENTED to exercise MK005 / Unimplemented in Tooling.obligations
export const RefundContract = Transition.contract({
  state: EscrowLedgerV1,
  input: Schema.Struct({ amountCents: PositiveCents }),
})
  .requires(({ state, input }) =>
    Expr.all(Eq.is(state.phase, 'Disputed'), Num.lte(input.amountCents, state.balanceCents)),
  )
  .ensures(({ state, input, next }) =>
    Eq.is(next.balanceCents, Num.sub(state.balanceCents, input.amountCents)),
  )

// 4b. Implementations of contracts

export const Deposit = DepositContract.implement({
  apply: ({ state, input }) => [
    Transition.add(state.balanceCents, input.amountCents),
    Transition.set(state.auditToken, input.secretMemo),
  ],
  emits: ({ input }) => [Transition.emit('Deposited', { amountCents: input.amountCents })],
})

export const Hold = HoldContract.implement({
  apply: ({ state, input }) => [
    Transition.add(state.heldCents, input.amountCents),
    Transition.add(state.holdCount, 1),
  ],
  emits: ({ input }) => [Transition.emit('Held', { amountCents: input.amountCents })],
})

export const Lock = Transition.make({
  state: EscrowLedgerV1,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.all(Eq.is(state.phase, 'Open'), Num.gt(state.heldCents, 0)),
  apply: ({ state }) => [Transition.set(state.phase, 'Locked')],
})

export const Settle = Transition.make({
  state: EscrowLedgerV1,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'Locked'),
  apply: ({ state }) => [
    Transition.set(state.phase, 'Settled'),
    Transition.set(state.settledCents, state.heldCents),
  ],
  emits: ({ state }) => [Transition.emit('Settled', { amountCents: state.heldCents })],
  ensures: ({ state, next }) =>
    Expr.all(Eq.is(next.phase, 'Settled'), Eq.is(next.settledCents, state.heldCents)),
})

export const Dispute = Transition.make({
  state: EscrowLedgerV1,
  input: Schema.Struct({ reason: Schema.NullOr(Text.schema) }),
  when: ({ state }) => Eq.is(state.phase, 'Locked'),
  apply: ({ state, input }) => [
    Transition.set(state.phase, 'Disputed'),
    Transition.set(state.disputeReason, input.reason),
  ],
  emits: ({ input }) => [Transition.emit('Disputed', { hasReason: Opt.isSome(input.reason) })],
})

export const AddAuditNote = Transition.make({
  state: EscrowLedgerV1,
  input: Schema.Struct({}),
  when: ({ state }) => Num.lt(state.noteCount, 10_000),
  apply: ({ state }) => [Transition.add(state.noteCount, 1)],
})

// Opaque transition & expression escape hatch
export const opaqueScoreExpr = Expr.opaque(
  {
    name: 'escrow.externalRiskScore',
    reads: [Path.from(EscrowLedgerV1).balanceCents],
  },
  (env: typeof EscrowLedgerV1.Type) => (env.balanceCents > 50_000 ? 100 : 10),
)

export const OpaqueRebalance = Transition.opaque({
  name: 'escrow.opaqueRebalance',
  state: EscrowLedgerV1,
  input: Schema.Struct({
    deltaCents: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  }),
  reads: ({ state }) => [state.balanceCents, state.heldCents],
  writes: ({ state }) => [state.noteCount],
  run: (state, _input) => ({
    ...state,
    noteCount: state.noteCount < 10_000 ? state.noteCount + 1 : state.noteCount,
  }),
})

export const EscrowLedgerMachineV1 = Machine.make({
  state: EscrowLedgerV1,
  start: initialLedgerV1,
  transitions: {
    Deposit,
    Hold,
    Lock,
    Settle,
    Dispute,
    AddAuditNote,
  },
})

export const EscrowLedgerMachineWithOpaque = Machine.make({
  state: EscrowLedgerV1,
  start: initialLedgerV1,
  transitions: {
    Deposit,
    Hold,
    Lock,
    Settle,
    Dispute,
    AddAuditNote,
    OpaqueRebalance,
  },
})

// Compilable flat machine (no root Expr.refine, no Option/Redacted) for Compile.machine / Bundle / SQL parity
export const SqlDeposit = Transition.make({
  state: EscrowSqlRowStruct,
  input: Schema.Struct({ amountCents: PositiveCents }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Num.lte(Num.add(state.balanceCents, input.amountCents), 1_000_000_000),
    ),
  apply: ({ state, input }) => [Transition.add(state.balanceCents, input.amountCents)],
})

export const SqlHold = Transition.make({
  state: EscrowSqlRowStruct,
  input: Schema.Struct({ amountCents: PositiveCents }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Num.lte(Num.add(state.heldCents, input.amountCents), state.balanceCents),
      Num.lt(state.holdCount, 10_000),
    ),
  apply: ({ state, input }) => [
    Transition.add(state.heldCents, input.amountCents),
    Transition.add(state.holdCount, 1),
  ],
})

export const SqlLock = Transition.make({
  state: EscrowSqlRowStruct,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.all(Eq.is(state.phase, 'Open'), Num.gt(state.heldCents, 0)),
  apply: ({ state }) => [Transition.set(state.phase, 'Locked')],
})

export const SqlSettle = Transition.make({
  state: EscrowSqlRowStruct,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'Locked'),
  apply: ({ state }) => [
    Transition.set(state.phase, 'Settled'),
    Transition.set(state.settledCents, state.heldCents),
  ],
})

export const SqlAddNote = Transition.make({
  state: EscrowSqlRowStruct,
  input: Schema.Struct({}),
  when: ({ state }) => Num.lt(state.noteCount, 10_000),
  apply: ({ state }) => [Transition.add(state.noteCount, 1)],
})

export const EscrowCompilableMachine = Machine.make({
  state: EscrowSqlRowStruct,
  start: initialSqlRow,
  transitions: {
    SqlDeposit,
    SqlHold,
    SqlLock,
    SqlSettle,
    SqlAddNote,
  },
})

export const HappyLedgerHistory = History.author(EscrowLedgerMachineV1, initialLedgerV1)
  .invariant(state => Ord.lte(state.heldCents, state.balanceCents))
  .send(
    EscrowLedgerMachineV1.transitions.Deposit,
    { amountCents: 10_000, secretMemo: Option.some(Redacted.make('SECRET_HISTORY_MEMO')) },
    History.Expect.admitted(({ next }) => Eq.is(next.balanceCents, 10_000)),
    { supplied: { requestTenant: 'ten_alpha' } },
  )
  .send(
    EscrowLedgerMachineV1.transitions.Hold,
    { amountCents: 6_000 },
    History.Expect.admitted(({ next }) => Eq.is(next.heldCents, 6_000)),
  )
  .send(
    EscrowLedgerMachineV1.transitions.Lock,
    {},
    History.Expect.admitted(({ next }) => Eq.is(next.phase, 'Locked')),
  )
  .send(
    EscrowLedgerMachineV1.transitions.Settle,
    {},
    History.Expect.admitted(({ next }) =>
      Expr.all(Eq.is(next.phase, 'Settled'), Eq.is(next.settledCents, 6_000)),
    ),
  )
  .done()

export const AdversarialLedgerHistory = History.author(EscrowLedgerMachineV1, initialLedgerV1)
  .send(EscrowLedgerMachineV1.transitions.Lock, {}, History.Expect.refused('Guard'))
  .send(EscrowLedgerMachineV1.transitions.Settle, {}, History.Expect.refused('Guard'))
  .send(
    EscrowLedgerMachineV1.transitions.Deposit,
    { amountCents: 5_000, secretMemo: Option.some(Redacted.make('SECRET_FORGED')) },
    History.Expect.refused('Guard'),
    { supplied: { requestTenant: 'ten_beta' } },
  )
  .send(
    EscrowLedgerMachineV1.transitions.Deposit,
    { amountCents: 5_000, secretMemo: Option.some(Redacted.make('SECRET_VALID')) },
    History.Expect.admitted(({ next }) => Eq.is(next.balanceCents, 5_000)),
    { supplied: { requestTenant: 'ten_alpha' } },
  )
  .send(
    EscrowLedgerMachineV1.transitions.Hold,
    { amountCents: 5_001 },
    History.Expect.refused('Guard'),
  )
  .done()

// ---------------------------------------------------------------------------
// 5. v1 -> v2 Migration (Reversible + Machine Migration)
// ---------------------------------------------------------------------------

export const EscrowV1ToV2 = Migration.make({
  from: EscrowLedgerV1,
  to: EscrowLedgerV2,
  transform: ({ from }) =>
    Migration.carry(from, EscrowLedgerV2, {
      tier: Expr.when(Num.gte(from.balanceCents, 50_000), {
        then: 'high-value',
        else: 'standard',
      }),
    }),
  ensures: ({ from, to }) =>
    Expr.all(
      Eq.is(to.balanceCents, from.balanceCents),
      Eq.is(to.heldCents, from.heldCents),
      Eq.is(to.phase, from.phase),
    ),
})

export const EscrowV2ToV1 = Migration.make({
  from: EscrowLedgerV2,
  to: EscrowLedgerV1,
  transform: ({ from }) => Migration.carry(from, EscrowLedgerV1, {}),
  ensures: ({ from, to }) =>
    Expr.all(
      Eq.is(to.balanceCents, from.balanceCents),
      Eq.is(to.heldCents, from.heldCents),
      Eq.is(to.phase, from.phase),
    ),
})

export const EscrowReversibleMigration = Migration.reversible({
  up: EscrowV1ToV2,
  down: EscrowV2ToV1,
})

export const DepositV2 = Transition.make({
  state: EscrowLedgerV2,
  input: Schema.Struct({ amountCents: PositiveCents, secretMemo: Schema.Option(RedactedSecret) }),
  supplied: { requestTenant: Text.wellFormed },
  when: ({ state, input, supplied }) =>
    Expr.all(
      Eq.is(state.phase, 'Open'),
      Eq.is(state.tenantId, supplied.requestTenant),
      Num.lte(Num.add(state.balanceCents, input.amountCents), 1_000_000_000),
    ),
  apply: ({ state, input }) => [
    Transition.add(state.balanceCents, input.amountCents),
    Transition.set(state.auditToken, input.secretMemo),
    Transition.set(
      state.tier,
      Expr.when(Num.gte(Num.add(state.balanceCents, input.amountCents), 50_000), {
        then: 'high-value',
        else: 'standard',
      }),
    ),
  ],
  emits: ({ input }) => [Transition.emit('Deposited', { amountCents: input.amountCents })],
})

export const AddAuditNoteV2 = Transition.make({
  state: EscrowLedgerV2,
  input: Schema.Struct({}),
  when: ({ state }) => Num.lt(state.noteCount, 10_000),
  apply: ({ state }) => [Transition.add(state.noteCount, 1)],
})

export const EscrowLedgerMachineV2 = Machine.make({
  state: EscrowLedgerV2,
  start: {
    ...initialLedgerV1,
    tier: 'standard',
  },
  transitions: {
    Deposit: DepositV2,
    AddAuditNote: AddAuditNoteV2,
  },
})

export const EscrowMachineMigration = Migration.machine({
  from: EscrowLedgerMachineV1,
  to: EscrowLedgerMachineV2,
  state: EscrowV1ToV2,
  commands: ({ from, to }) => [
    Migration.retire(from.Deposit, 'V2 replaces deposit input schema'),
    Migration.retire(from.Hold, 'Replaced by V2 settlement batching'),
    Migration.retire(from.Lock, 'Replaced by V2 settlement batching'),
    Migration.retire(from.Settle, 'Replaced by V2 settlement batching'),
    Migration.retire(from.Dispute, 'Replaced by V2 settlement batching'),
    Migration.keep(from.AddAuditNote, to.AddAuditNote),
  ],
})

// ---------------------------------------------------------------------------
// 6. Relations, ScopedRelations & Multi-Rule Policy (onNext, compose, restrict)
// ---------------------------------------------------------------------------

export const HoldRow = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  escrowId: Text.wellFormed,
  amountCents: BoundedCents,
  restricted: Schema.Boolean,
})

export const EscrowHoldsRelation = Relation.define({
  name: 'escrow_holds',
  from: HoldRow,
  to: EscrowSqlRow,
  by: child => [child.tenantId, child.escrowId],
  key: parent => [parent.tenantId, parent.id],
})

export const HoldPolicy = Policy.make({
  row: HoldRow,
  principal: Principal,
  always: ({ row, principal }) => ({
    sameTenant: Expr.all(principal.active, Eq.is(row.tenantId, principal.tenantId)),
  }),
  rules: ({ row, principal }) => ({
    canRead: Expr.any(Bool.not(row.restricted), Eq.is(principal.role, 'arbiter')),
  }),
})

export const ReadableEscrowHolds = Policy.readable(
  EscrowHoldsRelation,
  HoldPolicy,
  HoldPolicy.rules.canRead,
)

export const AllEscrowHolds = Policy.allRows(EscrowHoldsRelation, {
  disclosure: 'Existence check over all holds in tenant escrow for solvency gate',
})

const escrowRowOnly = Path.from(Schema.Struct({ row: EscrowSqlRow }))
const isOpenEscrowRow = Eq.is(escrowRowOnly.row.phase, 'Open')

export const BaseEscrowPolicy = Policy.make({
  row: EscrowSqlRow,
  principal: Principal,
  always: ({ row, principal }) => ({
    sameTenant: Expr.all(principal.active, Eq.is(row.tenantId, principal.tenantId)),
  }),
  rules: ({ row, principal }) => ({
    canRead: Expr.any(
      Eq.is(principal.role, 'buyer'),
      Eq.is(principal.role, 'seller'),
      Eq.is(principal.role, 'arbiter'),
      Eq.is(principal.role, 'auditor'),
    ),
    canSettle: Expr.all(
      Eq.is(row.phase, 'Locked'),
      Expr.any(Eq.is(principal.role, 'arbiter'), Eq.is(principal.role, 'seller')),
    ),
    canArbiterSettle: Expr.all(Eq.is(row.phase, 'Locked'), Eq.is(principal.role, 'arbiter')),
    hasReadableLargeHold: Relation.any(row, ReadableEscrowHolds, hold =>
      Num.gte(hold.amountCents, 10_000),
    ),
    hasAnyHoldIncludingRestricted: Relation.any(row, AllEscrowHolds, hold =>
      Num.gt(hold.amountCents, 0),
    ),
  }),
})

export const NextGuardPolicy = Policy.make({
  row: EscrowSqlRow,
  principal: Principal,
  always: ({ row, principal }) => ({
    sameTenant: Expr.all(principal.active, Eq.is(row.tenantId, principal.tenantId)),
  }),
  rules: ({ row, next, principal }) => ({
    canModifyBalance: Expr.all(
      Policy.onNext(isOpenEscrowRow),
      Expr.any(Eq.is(principal.role, 'arbiter'), Num.gte(next.balanceCents, row.balanceCents)),
    ),
  }),
})

export const ComposedEscrowPolicy = Policy.compose(BaseEscrowPolicy, NextGuardPolicy)
export const PublicEscrowPolicy = Policy.restrict(ComposedEscrowPolicy, {
  keep: [ComposedEscrowPolicy.rules.canRead, ComposedEscrowPolicy.rules.canSettle],
})

// ---------------------------------------------------------------------------
// 7. Kept Incremental Pipelines & Aggregates
// ---------------------------------------------------------------------------

export const HoldRowKeyed = Arr.keyed(HoldRow, each => each.id)

export const ActiveHoldsPipeline = Kept.pipe(
  HoldRowKeyed,
  Kept.filter(HoldRow, row => Bool.not(row.restricted)),
  Kept.sort(HoldRow, [
    { by: row => row.amountCents, direction: 'desc' },
    { by: row => row.id, direction: 'asc' },
  ]),
)

export const ActiveHoldsSumPipeline = Kept.pipeFold(
  Kept.pipe(
    HoldRowKeyed,
    Kept.filter(HoldRow, row => Bool.not(row.restricted)),
  ),
  Kept.sum(HoldRow, row => row.amountCents),
)

export const HoldAmountSumAggregate = Aggregates.sum(HoldRow, row => row.amountCents)
export const HoldCountAggregate = Aggregates.count(HoldRow, row => Bool.not(row.restricted))

// ---------------------------------------------------------------------------
// 8. Custom Operations & Language (Valid + Intentionally Law-Violating Impl)
// ---------------------------------------------------------------------------

export const FeeCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 }))

export const combineRiskOp = Operation.define({
  id: 'escrow.combineRisk',
  version: 1,
  args: [FeeCents, FeeCents],
  returns: Schema.Int,
  claims: {
    commutative: true,
    associative: true,
    total: true,
  },
})

export const feeWithBufferFn = Fn.params({
  base: FeeCents,
  extra: FeeCents,
})
  .returns(Schema.Int)
  .body(p => Num.add(p.base, p.extra))

export const feeWithBufferOp = Operation.derived({
  id: 'escrow.feeWithBuffer',
  version: 1,
  definition: feeWithBufferFn,
  args: p => [p.base, p.extra],
})

export const EscrowLanguage = Language.make({
  risk: {
    combineRisk: combineRiskOp,
    feeWithBuffer: feeWithBufferOp,
  },
})

// Honest implementation: (a, b) => Math.max(a, b) is commutative, associative, and total!
export const HonestEscrowImpls = Language.complete(
  EscrowLanguage,
  Operation.implementations(
    'escrow-honest',
    Operation.implement(combineRiskOp, (a, b) => (a >= b ? a : b)),
    feeWithBufferOp.implementation,
  ),
)

// Intentionally law-violating implementation: (a, b) => a * 2 + b is NEITHER commutative NOR associative!
export const LyingEscrowImpls = Language.complete(
  EscrowLanguage,
  Operation.implementations(
    'escrow-lying',
    Operation.implement(combineRiskOp, (a, b) => a * 2 + b),
    feeWithBufferOp.implementation,
  ),
)

// ---------------------------------------------------------------------------
// 9. Tooling SemanticIndex Entries
// ---------------------------------------------------------------------------

export const CrucibleRefs = Kit.refs('escrow.crucible', {
  EscrowLedgerMachineV1,
  DepositContract,
  Deposit,
  HoldContract,
  Hold,
  RefundContract,
  EscrowV1ToV2,
  EscrowMachineMigration,
  EscrowHoldsRelation,
  BaseEscrowPolicy,
  EscrowLanguage,
  ActiveHoldsPipeline,
})

export const CrucibleToolingEntries = [
  Tooling.Definition.transitionContract(CrucibleRefs.DepositContract),
  Tooling.Definition.transition(CrucibleRefs.Deposit, {
    implements: CrucibleRefs.DepositContract,
  }),
  Tooling.Definition.transitionContract(CrucibleRefs.HoldContract),
  Tooling.Definition.transition(CrucibleRefs.Hold, {
    implements: CrucibleRefs.HoldContract,
  }),
  Tooling.Definition.transitionContract(CrucibleRefs.RefundContract),
  Tooling.Definition.machine(CrucibleRefs.EscrowLedgerMachineV1),
  Tooling.Definition.migration(CrucibleRefs.EscrowV1ToV2),
  Tooling.Definition.relation(CrucibleRefs.EscrowHoldsRelation),
  Tooling.Definition.policy(CrucibleRefs.BaseEscrowPolicy),
  Tooling.Definition.language(CrucibleRefs.EscrowLanguage),
  Tooling.Definition.kept(CrucibleRefs.ActiveHoldsPipeline),
] as const

export const makeAccountsKeyed = (rows: ReadonlyArray<typeof AccountRow.Type>) =>
  Keyed.make(AccountsKeyed, rows)

export const makeHoldsKeyed = (rows: ReadonlyArray<typeof HoldRow.Type>) =>
  Keyed.make(HoldRowKeyed, rows)
