import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Str, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Compile from '@doeixd/metakit/compile'
import * as Conformance from '@doeixd/metakit/conformance'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Pairs from '@doeixd/metakit/pairs'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  AccountId,
  AccountRow,
  AccountsKeyed,
  ActiveHoldsPipeline,
  ActiveHoldsSumPipeline,
  AdversarialLedgerHistory,
  BaseEscrowPolicy,
  BundleDeposit,
  ComposedEscrowPolicy,
  CompositeKeySchema,
  CrucibleRefs,
  CrucibleToolingEntries,
  Deposit,
  DepositContract,
  DepositContractHistory,
  EscrowBundleRowStruct,
  EscrowCompilableMachine,
  EscrowHoldsRelation,
  EscrowLedgerMachineV1,
  EscrowLedgerMachineV2,
  EscrowLedgerMachineWithOpaque,
  EscrowLedgerV1,
  EscrowMachineMigration,
  EscrowPortfolioMachine,
  EscrowReversibleMigration,
  EscrowSqlRow,
  EscrowSqlRowStruct,
  EscrowStatesMachine,
  EscrowV1ToV2,
  HappyLedgerHistory,
  Hold,
  HoldAmountSumAggregate,
  HoldContract,
  HoldCountAggregate,
  HoldRow,
  HonestEscrowImpls,
  LyingEscrowImpls,
  OpaqueRebalance,
  PatchCompositeBalance,
  PublicEscrowPolicy,
  RedactedSecret,
  RemoveCompositeAccount,
  SqlDeposit,
  TenantId,
  combineRiskOp,
  feeWithBufferOp,
  initialLedgerV1,
  initialSqlRow,
  makeAccountsKeyed,
  opaqueScoreExpr,
} from '../src/dogfood-crucible/index.js'

const tenantAlpha = Id.value(TenantId, 'ten_alpha')
const tenantBeta = Id.value(TenantId, 'ten_beta')
const accOne = Id.value(AccountId, 'acc_001')
const accTwo = Id.value(AccountId, 'acc_002')

describe('W11 Build 12 — Soundness & Cross-Feature Interaction Crucible', () => {
  // -------------------------------------------------------------------------
  // 1. Nested Machine.states + Machine.each + Option + Redacted + Forged Msgs
  // -------------------------------------------------------------------------
  it('enforces Machine.states lifecycle, answers/internal isolation, and rejects forged client messages', () => {
    const start = Option.getOrThrow(EscrowStatesMachine.start)
    expect(start._tag).toBe('Open')

    const clientDecoder = Schema.decodeUnknownResult(Machine.messages(EscrowStatesMachine))
    const answerDecoder = Schema.decodeUnknownResult(Machine.answers(EscrowStatesMachine))

    // Valid client message: LockEscrow with Redacted secret
    const secretVal = 'TOP_SECRET_LOCK_NOTE_8812'
    const lockedRes = Machine.dispatchClient(EscrowStatesMachine, start, {
      _tag: 'LockEscrow',
      input: { lockAmountCents: 25_000, secretNote: Redacted.make(secretVal) },
    })
    expect(Result.isSuccess(lockedRes)).toBe(true)
    const lockedState = Result.getOrThrow(lockedRes).state
    expect(lockedState._tag).toBe('Locked')
    if (lockedState._tag === 'Locked') {
      expect(Option.isSome(lockedState.auditToken)).toBe(true)
      if (Option.isSome(lockedState.auditToken)) {
        expect(Redacted.value(lockedState.auditToken.value)).toBe(secretVal)
      }
    }

    // Out-of-phase message: LockEscrow again while Locked -> refused
    const doubleLock = Machine.dispatchClient(EscrowStatesMachine, lockedState, {
      _tag: 'LockEscrow',
      input: { lockAmountCents: 1_000, secretNote: Redacted.make('again') },
    })
    expect(Result.isFailure(doubleLock)).toBe(true)

    // Forged client message targeting an 'answers' arm (SettlementConfirmed) MUST be rejected
    const forgedAnswer = clientDecoder({
      _tag: 'SettlementConfirmed',
      input: { receiptCode: 'rcpt_forged' },
    })
    expect(Result.isFailure(forgedAnswer)).toBe(true)
    const forgedAnswerDispatch = Machine.dispatchClient(
      EscrowStatesMachine,
      lockedState,
      // @ts-expect-error answer arm is excluded from client messages
      { _tag: 'SettlementConfirmed', input: { receiptCode: 'rcpt_forged' } },
    )
    expect(Result.isFailure(forgedAnswerDispatch)).toBe(true)

    // A request body, through the bounded way in, is a message the machine takes
    const fromBody = (body: string) =>
      Effect.runSync(
        Effect.result(
          Artifact.decodeValue(JSON.parse(body), {
            schema: Schema.toCodecJson(Machine.messages(EscrowStatesMachine)),
          }),
        ),
      )
    const locked = fromBody(
      '{"_tag":"LockEscrow","input":{"lockAmountCents":100,"secretNote":"n"}}',
    )
    const lockedFromBody = Machine.dispatchClient(
      EscrowStatesMachine,
      start,
      Result.getOrThrow(locked),
    )
    expect(Result.getOrThrow(lockedFromBody).state._tag).toBe('Locked')
    const forged = fromBody('{"_tag":"SettlementConfirmed","input":{"receiptCode":"rcpt_forged"}}')
    expect(Result.isFailure(forged)).toBe(true)

    // Answer decoder accepts SettlementConfirmed and host dispatch settles
    const validAnswer = answerDecoder({
      _tag: 'SettlementConfirmed',
      input: { receiptCode: 'rcpt_real_01' },
    })
    expect(Result.isSuccess(validAnswer)).toBe(true)
    const settledRes = Machine.dispatch(
      EscrowStatesMachine,
      lockedState,
      Result.getOrThrow(validAnswer),
    )
    expect(Result.isSuccess(settledRes)).toBe(true)
    expect(Result.getOrThrow(settledRes).state._tag).toBe('Settled')

    // Dispute branch with Option.none() and forged internal arm (AuditOverride)
    const disputedRes = Machine.dispatchClient(EscrowStatesMachine, lockedState, {
      _tag: 'RaiseDispute',
      input: { reason: Option.none() },
    })
    expect(Result.isSuccess(disputedRes)).toBe(true)
    const disputedState = Result.getOrThrow(disputedRes).state
    expect(disputedState._tag).toBe('Disputed')

    // Forged client message targeting an 'internal' arm MUST be rejected by both decoders and dispatchClient
    expect(
      Result.isFailure(clientDecoder({ _tag: 'AuditOverride', input: { receiptCode: 'rcpt_x' } })),
    ).toBe(true)
    expect(
      Result.isFailure(answerDecoder({ _tag: 'AuditOverride', input: { receiptCode: 'rcpt_x' } })),
    ).toBe(true)
    const forgedInternal = Machine.dispatchClient(
      EscrowStatesMachine,
      disputedState,
      // @ts-expect-error internal arm is excluded from client messages
      { _tag: 'AuditOverride', input: { receiptCode: 'rcpt_x' } },
    )
    expect(Result.isFailure(forgedInternal)).toBe(true)

    // Host dispatch accepts AuditOverride
    const overridden = Machine.dispatch(EscrowStatesMachine, disputedState, {
      _tag: 'AuditOverride',
      input: { receiptCode: 'rcpt_audit_ok' },
    })
    expect(Result.isSuccess(overridden)).toBe(true)
    expect(Result.getOrThrow(overridden).state._tag).toBe('Settled')

    // Forged smuggled `supplied` property on client message for EscrowLedgerMachineV1
    const ledgerClientDecoder = Schema.decodeUnknownResult(Machine.messages(EscrowLedgerMachineV1))
    const smuggled = ledgerClientDecoder({
      _tag: 'Deposit',
      input: { amountCents: 500, secretMemo: Option.some(Redacted.make('memo')) },
      supplied: { requestTenant: 'ten_alpha' },
    })
    expect(Result.isFailure(smuggled)).toBe(true)
  })

  it('exercises Machine.each keyed child transitions, composite Key.by keys, and stepObserved parity', () => {
    const start = Option.getOrThrow(EscrowPortfolioMachine.start)

    // Cross-tenant account registration refused
    const wrongTenant = Machine.dispatch(EscrowPortfolioMachine, start, {
      _tag: 'RegisterPortfolioAccount',
      input: { tenantId: tenantBeta, accountId: accOne, initialBalanceCents: 1_000 },
    })
    expect(Result.isFailure(wrongTenant)).toBe(true)

    // Register two accounts and run lifted Machine.each transitions
    const s1 = Result.getOrThrow(
      Machine.dispatch(EscrowPortfolioMachine, start, {
        _tag: 'RegisterPortfolioAccount',
        input: { tenantId: tenantAlpha, accountId: accOne, initialBalanceCents: 10_000 },
      }),
    ).state
    const s2 = Result.getOrThrow(
      Machine.dispatch(EscrowPortfolioMachine, s1, {
        _tag: 'RegisterPortfolioAccount',
        input: { tenantId: tenantAlpha, accountId: accTwo, initialBalanceCents: 5_000 },
      }),
    ).state

    // Deposit into accOne via Machine.each lifted transition + stepObserved parity
    const obsStep = Machine.stepObserved(EscrowPortfolioMachine.transitions.DepositAccount, s2, {
      accountId: accOne,
      amountCents: 2_500,
    })
    expect(Result.isSuccess(obsStep)).toBe(true)
    const { state: s3, writes } = Result.getOrThrow(obsStep)
    const replayed = Machine.applyObserved(s2, writes)
    expect(Keyed.toArray(replayed.accounts)).toEqual(Keyed.toArray(s3.accounts))
    expect(Option.getOrThrow(Keyed.get(s3.accounts, accOne)).balanceCents).toBe(12_500)
    expect(Option.getOrThrow(Keyed.get(s3.accounts, accTwo)).balanceCents).toBe(5_000)

    // Hold exceeding balance on accTwo refused
    const badHold = Machine.dispatch(EscrowPortfolioMachine, s3, {
      _tag: 'HoldAccount',
      input: { accountId: accTwo, amountCents: 5_001 },
    })
    expect(Result.isFailure(badHold)).toBe(true)

    // Composite Key.by [tenantId, accountId] admission, encoding, duplicate-key refusal, and patch/remove
    expect(Result.isSuccess(Key.admit(CompositeKeySchema))).toBe(true)
    expect(Result.isFailure(Key.admit(Schema.String))).toBe(true)
    expect(Result.isFailure(Key.admit(Schema.Number))).toBe(true)
    expect(Result.isFailure(Key.admit(RedactedSecret))).toBe(true)

    const encodeKey = Key.encode(CompositeKeySchema)
    const decodeKey = Key.decode(CompositeKeySchema)
    const encoded = encodeKey([tenantAlpha, accOne])
    expect(Result.getOrThrow(decodeKey(encoded))).toEqual([tenantAlpha, accOne])

    // Duplicate composite key refused on decode
    const dupDecode = Schema.decodeUnknownResult(AccountsKeyed)([
      {
        tenantId: 'ten_alpha',
        accountId: 'acc_001',
        balanceCents: 100,
        heldCents: 0,
        frozen: false,
      },
      {
        tenantId: 'ten_alpha',
        accountId: 'acc_001',
        balanceCents: 200,
        heldCents: 0,
        frozen: false,
      },
    ])
    expect(Result.isFailure(dupDecode)).toBe(true)

    // Composite vault patch & remove
    const vault0 = {
      accounts: makeAccountsKeyed([
        {
          tenantId: tenantAlpha,
          accountId: accOne,
          balanceCents: 1_000,
          heldCents: 0,
          frozen: false,
        },
        {
          tenantId: tenantBeta,
          accountId: accOne,
          balanceCents: 2_000,
          heldCents: 0,
          frozen: false,
        },
      ]),
    }
    const vault1 = Result.getOrThrow(
      Transition.run(PatchCompositeBalance, vault0, {
        key: [tenantAlpha, accOne],
        newBalanceCents: 9_000,
      }),
    )
    expect(Option.getOrThrow(Keyed.get(vault1.accounts, [tenantAlpha, accOne])).balanceCents).toBe(
      9_000,
    )
    expect(Option.getOrThrow(Keyed.get(vault1.accounts, [tenantBeta, accOne])).balanceCents).toBe(
      2_000,
    )
    const vault2 = Result.getOrThrow(
      Transition.run(RemoveCompositeAccount, vault1, { key: [tenantAlpha, accOne] }),
    )
    expect(Option.isNone(Keyed.get(vault2.accounts, [tenantAlpha, accOne]))).toBe(true)
    expect(Option.isSome(Keyed.get(vault2.accounts, [tenantBeta, accOne]))).toBe(true)
  })

  // -------------------------------------------------------------------------
  // 2. Contract-First Verification & Redaction Scrubbing in Diagnostics
  // -------------------------------------------------------------------------
  it('verifies contract-first histories and scrubs Schema.Redacted from Transition.explain', async () => {
    const contractVer = await Effect.runPromise(
      History.verifyContract(DepositContract, Deposit, DepositContractHistory, {
        runner: History.runner,
      }),
    )
    // Deposit reads input.secretMemo (Schema.Redacted), so History.verifyContract skips redacted steps honestly
    // instead of fabricating secrets: run._tag === 'Partial', skipped.redacted === 2.
    expect(contractVer.run._tag).toBe('Partial')
    if (contractVer.run._tag === 'Partial') {
      expect(contractVer.run.skipped.redacted).toBe(2)
    }

    // HoldContract has no redacted reads -> History.verifyContract passes fully!
    const holdHistory = History.authorContract(HoldContract, {
      ...initialLedgerV1,
      balanceCents: 10_000,
    })
      .send({ amountCents: 12_000 }, History.Expect.refused('Guard'))
      .send(
        { amountCents: 4_000 },
        History.Expect.admitted(({ next }) => Eq.is(next.heldCents, 4_000)),
      )
      .done()
    const holdContractVer = await Effect.runPromise(
      History.verifyContract(HoldContract, Hold, holdHistory, {
        runner: History.runner,
      }),
    )
    expect(History.passed(holdContractVer)).toBe(true)

    // HappyLedgerHistory and AdversarialLedgerHistory contain Deposit (redacted read) -> Partial with redacted skips,
    // never fabricating or leaking secrets.
    const happyVer = await Effect.runPromise(
      History.verify(EscrowLedgerMachineV1, HappyLedgerHistory, History.runner),
    )
    expect(happyVer.run._tag).toBe('Partial')
    expect(JSON.stringify(happyVer)).not.toContain('SECRET_HISTORY_MEMO')

    const advVer = await Effect.runPromise(
      History.verify(EscrowLedgerMachineV1, AdversarialLedgerHistory, History.runner),
    )
    expect(advVer.run._tag).toBe('Partial')
    expect(JSON.stringify(advVer)).not.toContain('SECRET_FORGED')
    expect(JSON.stringify(advVer)).not.toContain('SECRET_VALID')

    // Redaction scrubbing in Transition.explain
    const secretNeedle = 'SUPER_SECRET_AUDIT_VALUE_9481'
    const explanation = Transition.explain(Deposit, {
      state: { ...initialLedgerV1, auditToken: Option.some(Redacted.make(secretNeedle)) },
      input: { amountCents: 500, secretMemo: Option.some(Redacted.make(secretNeedle)) },
      supplied: { requestTenant: 'ten_wrong' },
    })
    const serialized = JSON.stringify(explanation)
    expect(serialized).not.toContain(secretNeedle)
  })

  // -------------------------------------------------------------------------
  // 3. Adversarial Edge-Value & 6-Reader Cross-Execution Soundness Matrix
  // -------------------------------------------------------------------------
  it('maintains cross-reader soundness across Reference, Prepared, Compiled, Bundle, SQLite, and PGlite on edge values', async () => {
    const $ = Path.from(EscrowSqlRowStruct)
    const available = Num.sub($.balanceCents, $.heldCents)
    const canAutoSettle = Expr.all(
      Eq.is($.phase, 'Locked'),
      Ord.gt(available, 0),
      Opt.isNone($.disputeReason),
    )
    const canAutoSettleEnv = Expr.in({ state: EscrowSqlRowStruct }, ({ state }) =>
      Expr.all(
        Eq.is(state.phase, 'Locked'),
        Ord.gt(Num.sub(state.balanceCents, state.heldCents), 0),
        Opt.isNone(state.disputeReason),
      ),
    )
    const canAutoSettleBundleEnv = Expr.in({ state: EscrowBundleRowStruct }, ({ state }) =>
      Expr.all(
        Eq.is(state.phase, 'Locked'),
        Ord.gt(Num.sub(state.balanceCents, state.heldCents), 0),
        Opt.isNone(state.disputeReason),
      ),
    )
    const sumOverflowExpr = Num.add($.balanceCents, 1)
    const strCheckExpr = Eq.is(Str.trim($.id), 'esc_001')

    const preparedAvail = Effect.runSync(Interpreter.prepare(available))
    const compiledAvail = Compile.expr(available)
    const compiledAuto = Compile.expr(canAutoSettle)
    const compiledOverflow = Compile.expr(sumOverflowExpr)
    const compiledStr = Compile.expr(strCheckExpr)

    // Portable bundle refuses ranged integers explicitly by name (BundleRefusedError)
    const rangedBundleExit = Effect.runSyncExit(
      Artifact.encodeExprBundle(canAutoSettleEnv, {
        env: { state: EscrowSqlRowStruct },
        profile: Language.safeIntK3,
      }),
    )
    expect(rangedBundleExit._tag).toBe('Failure')

    // Portable bundle succeeds on unranged EscrowBundleRowStruct + decodeBundle + bundleVectors parity
    const exprBundle = Effect.runSync(
      Artifact.encodeExprBundle(canAutoSettleBundleEnv, {
        env: { state: EscrowBundleRowStruct },
        profile: Language.safeIntK3,
      }),
    )
    const decodedBundle = Effect.runSync(
      Artifact.decodeBundle(exprBundle, {
        env: { state: EscrowBundleRowStruct },
        profile: Language.safeIntK3,
      }),
    )
    expect(decodedBundle.fingerprint).toBe(exprBundle.fingerprint)

    const edgeRows: ReadonlyArray<typeof EscrowSqlRowStruct.Type> = [
      {
        ...initialSqlRow,
        id: 'esc_001',
        phase: 'Locked',
        balanceCents: 100,
        heldCents: 40,
        disputeReason: null,
      },
      {
        ...initialSqlRow,
        id: 'esc_002',
        phase: 'Locked',
        balanceCents: 0,
        heldCents: -0,
        disputeReason: null,
      },
      {
        ...initialSqlRow,
        id: 'esc_003',
        phase: 'Locked',
        balanceCents: 500,
        heldCents: 100,
        disputeReason: 'chargeback',
      },
      {
        ...initialSqlRow,
        id: 'esc_004',
        phase: 'Open',
        balanceCents: 500,
        heldCents: 100,
        disputeReason: null,
      },
    ]

    const vectors = Conformance.bundleVectors(
      canAutoSettleBundleEnv,
      exprBundle,
      edgeRows.map(state => ({ state })),
    )
    expect(vectors).toHaveLength(edgeRows.length)

    // Compare Reference, Prepared, Compiled, Bundle on valid edge rows (including -0 vs 0, null)
    for (let i = 0; i < edgeRows.length; i++) {
      const row = edgeRows[i]!
      const refAvail = Result.getOrThrow(Expr.evalResult(available, row))
      const prepAvail = preparedAvail.evaluateSync(row)
      const compAvail = compiledAvail(row)
      expect(compAvail.ok).toBe(true)
      expect(prepAvail).toEqual(refAvail)
      if (compAvail.ok) {
        expect(
          Object.is(compAvail.value === 0 ? 0 : compAvail.value, refAvail === 0 ? 0 : refAvail),
        ).toBe(true)
      }

      const refAuto = Result.getOrThrow(Expr.evalResult(canAutoSettle, row))
      const compAuto = compiledAuto(row)
      expect(compAuto.ok).toBe(true)
      if (compAuto.ok) {
        expect(compAuto.value).toBe(refAuto)
      }
      const vec = vectors[i]!
      expect(vec.expected).toEqual({ value: refAuto })
    }

    // Adversarial edge inputs: NaN, Infinity, MAX_SAFE_INTEGER overflow, NUL byte in string, lone surrogate
    const nanRow = { ...initialSqlRow, balanceCents: Number.NaN, heldCents: 0 }
    const infRow = { ...initialSqlRow, balanceCents: Number.POSITIVE_INFINITY, heldCents: 0 }
    const maxSafeRow = { ...initialSqlRow, balanceCents: Number.MAX_SAFE_INTEGER, heldCents: 0 }
    const nulRow = { ...initialSqlRow, id: 'esc_\0_001' }

    // NaN & Infinity refused consistently in Reference, Prepared, and Compiled
    for (const badRow of [nanRow, infRow]) {
      expect(Result.isFailure(Expr.evalResult(available, badRow))).toBe(true)
      const prepBad = preparedAvail.evaluateSync(badRow)
      expect(typeof prepBad === 'object' && prepBad !== null && '_tag' in prepBad).toBe(true)
      const compRes = compiledAvail(badRow)
      expect(compRes.ok).toBe(false)
    }

    // MAX_SAFE_INTEGER + 1 refused consistently across Reference and Compiled
    expect(Result.isFailure(Expr.evalResult(sumOverflowExpr, maxSafeRow))).toBe(true)
    expect(compiledOverflow(maxSafeRow).ok).toBe(false)

    // NUL byte in text refused consistently across Reference and Compiled
    expect(Result.isFailure(Expr.evalResult(strCheckExpr, nulRow))).toBe(true)
    expect(compiledStr(nulRow).ok).toBe(false)

    // Lone surrogate refused by Text.wellFormed & Id.make
    expect(Schema.is(Text.wellFormed)('ok_text')).toBe(true)
    expect(Schema.is(Text.wellFormed)('bad\uD800surrogate')).toBe(false)
    expect(Schema.is(TenantId)('ten_\uD800')).toBe(false)
    expect(Schema.is(TenantId)('')).toBe(false)

    // Machine parity: Reference vs Compiled vs Loadable Bundle on EscrowCompilableMachine
    const compiledMachine = Compile.machine(EscrowCompilableMachine)
    const depositLoadable = Effect.runSync(
      Artifact.encodeLoadable(BundleDeposit, { profile: Language.safeIntK3 }),
    )
    const loadedDeposit = Result.getOrThrow(
      Interpreter.load(depositLoadable, [Eq.isOp, Ord.gtOp, Ord.lteOp, Num.addOp, Bool.andOp]),
    )

    const seq = [
      { _tag: 'SqlLock' as const, input: {} }, // refused: heldCents === 0
      { _tag: 'SqlDeposit' as const, input: { amountCents: 8_000 } },
      { _tag: 'SqlHold' as const, input: { amountCents: 9_000 } }, // refused: > balance
      { _tag: 'SqlHold' as const, input: { amountCents: 5_000 } },
      { _tag: 'SqlAddNote' as const, input: {} },
      { _tag: 'SqlLock' as const, input: {} },
      { _tag: 'SqlSettle' as const, input: {} },
      { _tag: 'SqlDeposit' as const, input: { amountCents: 1_000 } }, // refused: Settled
    ]
    let refSt = initialSqlRow
    let compSt = initialSqlRow
    for (const msg of seq) {
      const r = Machine.dispatch(EscrowCompilableMachine, refSt, msg)
      const c = compiledMachine(compSt, msg)
      expect(c.ok).toBe(Result.isSuccess(r))
      if (msg._tag === 'SqlDeposit') {
        const l = Transition.step(loadedDeposit, refSt, msg.input)
        expect(Result.isSuccess(l)).toBe(Result.isSuccess(r))
        if (Result.isSuccess(l) && Result.isSuccess(r)) {
          expect(l.success.state).toEqual(r.success.state)
        }
      }
      if (Result.isSuccess(r) && c.ok) {
        expect(c.state).toEqual(r.success.state)
        refSt = r.success.state
        compSt = c.state
      }
    }
    expect(refSt.phase).toBe('Settled')
    expect(refSt.settledCents).toBe(5_000)

    // SQL parity on PGlite & node:sqlite: CHECK (refuses Text.wellFormed by name -> toCheckPartial), WHERE, UPDATE, and Aggregates.sql
    expect(Result.isFailure(Sql.toCheck(EscrowSqlRow, { dialect: 'postgres' }))).toBe(true)
    const pgCheckPartial = Result.getOrThrow(
      Sql.toCheckPartial(EscrowSqlRow, { dialect: 'postgres' }),
    )
    expect(pgCheckPartial.omitted.length).toBeGreaterThanOrEqual(2)
    const pgCheck = pgCheckPartial.sql
    const pgWhere = Result.getOrThrow(
      Sql.toWhere(canAutoSettle, { dialect: 'postgres', rowPrefix: Path.root() }),
    )
    const pgUpdate = Result.getOrThrow(
      Sql.toUpdate(
        'escrows',
        SqlDeposit,
        { amountCents: 2_000 },
        {
          dialect: 'postgres',
          whereId: { field: s => s.id, value: 'esc_004' },
        },
      ),
    )

    const expectedAutoIds = edgeRows
      .filter(r => Expr.holds(canAutoSettle, r))
      .map(r => r.id)
      .sort()

    const pg = new PGlite()
    try {
      await pg.exec(`
        CREATE TABLE escrows (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "phase" TEXT NOT NULL,
          "balanceCents" INTEGER NOT NULL,
          "heldCents" INTEGER NOT NULL,
          "settledCents" INTEGER NOT NULL,
          "holdCount" INTEGER NOT NULL,
          "noteCount" INTEGER NOT NULL,
          "disputeReason" TEXT,
          ${pgCheck}
        )
      `)
      for (const r of edgeRows) {
        await pg.query(
          `INSERT INTO escrows ("id","tenantId","phase","balanceCents","heldCents","settledCents","holdCount","noteCount","disputeReason") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            r.id,
            r.tenantId,
            r.phase,
            r.balanceCents,
            r.heldCents,
            r.settledCents,
            r.holdCount,
            r.noteCount,
            r.disputeReason,
          ],
        )
      }
      // Invalid row violating heldCents <= balanceCents rejected by CHECK
      await expect(
        pg.query(
          `INSERT INTO escrows ("id","tenantId","phase","balanceCents","heldCents","settledCents","holdCount","noteCount","disputeReason") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          ['esc_bad', 'ten_alpha', 'Open', 100, 200, 0, 0, 0, null],
        ),
      ).rejects.toThrow()

      const pgRes = await pg.query<{ id: string }>(
        `SELECT "id" FROM escrows WHERE ${pgWhere.text} ORDER BY "id"`,
        [...pgWhere.params],
      )
      expect(pgRes.rows.map(r => r.id)).toEqual(expectedAutoIds)

      // Execute Sql.toUpdate on esc_004 (Open) and verify match with Transition.run
      await pg.query(pgUpdate.text, [...pgUpdate.params])
      const updated = await pg.query<{ balanceCents: number }>(
        `SELECT "balanceCents" FROM escrows WHERE "id" = 'esc_004'`,
      )
      const expectedStep = Result.getOrThrow(
        Transition.run(SqlDeposit, edgeRows[3]!, { amountCents: 2_000 }),
      )
      expect(updated.rows[0]!.balanceCents).toBe(expectedStep.balanceCents)
    } finally {
      await pg.close()
    }

    // Same parity on node:sqlite + AggregatesSql
    expect(Result.isFailure(Sql.toCheck(EscrowSqlRow, { dialect: 'sqlite' }))).toBe(true)
    const sqliteCheck = Result.getOrThrow(
      Sql.toCheckPartial(EscrowSqlRow, { dialect: 'sqlite' }),
    ).sql
    const sqliteWhere = Result.getOrThrow(
      Sql.toWhere(canAutoSettle, { dialect: 'sqlite', rowPrefix: Path.root() }),
    )
    const sqliteUpdate = Result.getOrThrow(
      Sql.toUpdate(
        'escrows',
        SqlDeposit,
        { amountCents: 2_000 },
        {
          dialect: 'sqlite',
          whereId: { field: s => s.id, value: 'esc_004' },
        },
      ),
    )
    const sqlite = new DatabaseSync(':memory:')
    try {
      sqlite.exec(`
        CREATE TABLE escrows (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "phase" TEXT NOT NULL,
          "balanceCents" INTEGER NOT NULL,
          "heldCents" INTEGER NOT NULL,
          "settledCents" INTEGER NOT NULL,
          "holdCount" INTEGER NOT NULL,
          "noteCount" INTEGER NOT NULL,
          "disputeReason" TEXT,
          ${sqliteCheck}
        )
      `)
      const ins = sqlite.prepare(
        `INSERT INTO escrows ("id","tenantId","phase","balanceCents","heldCents","settledCents","holdCount","noteCount","disputeReason") VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      for (const r of edgeRows) {
        ins.run(
          r.id,
          r.tenantId,
          r.phase,
          r.balanceCents,
          r.heldCents,
          r.settledCents,
          r.holdCount,
          r.noteCount,
          r.disputeReason,
        )
      }
      expect(() => ins.run('esc_bad', 'ten_alpha', 'Open', 100, 200, 0, 0, 0, null)).toThrow()

      const sqliteRows = sqlite
        .prepare(`SELECT "id" FROM escrows WHERE ${sqliteWhere.text} ORDER BY "id"`)
        .all(...sqliteWhere.params)
      expect(sqliteRows.map(r => r.id)).toEqual(expectedAutoIds)

      const toSqliteParams = (
        params: ReadonlyArray<string | number | boolean | null | ReadonlyArray<unknown>>,
      ): ReadonlyArray<string | number | null> =>
        params.map(p => {
          if (typeof p === 'boolean') return p ? 1 : 0
          if (typeof p === 'string' || typeof p === 'number' || p === null) return p
          throw new Error('Unexpected non-scalar sqlite parameter')
        })

      sqlite.prepare(sqliteUpdate.text).run(...toSqliteParams(sqliteUpdate.params))
      const updated = sqlite
        .prepare(`SELECT "balanceCents" FROM escrows WHERE "id" = 'esc_004'`)
        .get()
      expect(updated).toEqual({ balanceCents: 2_500 })

      // AggregatesSql parity on node:sqlite
      const holdRows: ReadonlyArray<typeof HoldRow.Type> = [
        {
          id: 'h1',
          tenantId: 'ten_alpha',
          escrowId: 'esc_001',
          amountCents: 3_000,
          restricted: false,
        },
        {
          id: 'h2',
          tenantId: 'ten_alpha',
          escrowId: 'esc_001',
          amountCents: 7_000,
          restricted: true,
        },
        {
          id: 'h3',
          tenantId: 'ten_alpha',
          escrowId: 'esc_001',
          amountCents: 2_000,
          restricted: false,
        },
      ]
      sqlite.exec(`
        CREATE TABLE holds (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "escrowId" TEXT NOT NULL,
          "amountCents" INTEGER NOT NULL,
          "restricted" INTEGER NOT NULL
        )
      `)
      const insHold = sqlite.prepare(
        `INSERT INTO holds ("id","tenantId","escrowId","amountCents","restricted") VALUES (?,?,?,?,?)`,
      )
      for (const h of holdRows) {
        insHold.run(h.id, h.tenantId, h.escrowId, h.amountCents, h.restricted ? 1 : 0)
      }
      const sumSql = Result.getOrThrow(
        AggregatesSql.toSql(HoldAmountSumAggregate, {
          dialect: 'sqlite',
          sqliteSum: { maxRows: 1000, maxAbsContribution: 1_000_000_000 },
        }),
      )
      const countSql = Result.getOrThrow(
        AggregatesSql.toSql(HoldCountAggregate, { dialect: 'sqlite' }),
      )
      const sumRow = sqlite
        .prepare(`SELECT ${sumSql.value.text} AS v FROM holds`)
        .get(...toSqliteParams(sumSql.value.params))
      const countRow = sqlite
        .prepare(`SELECT ${countSql.value.text} AS v FROM holds`)
        .get(...toSqliteParams(countSql.value.params))
      expect(sumRow).toEqual({ v: Aggregates.evaluate(HoldAmountSumAggregate, holdRows) })
      expect(countRow).toEqual({ v: Aggregates.evaluate(HoldCountAggregate, holdRows) })
    } finally {
      sqlite.close()
    }
    // Six readers and PGlite's start: about 3 s on a workstation, past the 5 s default on CI's unit shard.
  }, 30_000)

  // -------------------------------------------------------------------------
  // 4. Policies, ScopedRelations (readable / allRows) & Cross-Tenant Isolation
  // -------------------------------------------------------------------------
  it('enforces multi-rule Policy (onNext, compose, restrict, decide) and ScopedRelation isolation with SQL parity', async () => {
    const buyerAlpha = {
      tenantId: 'ten_alpha',
      actorId: 'usr_buyer',
      role: 'buyer' as const,
      active: true,
      scopes: ['read'],
    }
    const arbiterAlpha = {
      tenantId: 'ten_alpha',
      actorId: 'usr_arb',
      role: 'arbiter' as const,
      active: true,
      scopes: ['read', 'settle'],
    }
    const arbiterBeta = {
      tenantId: 'ten_beta',
      actorId: 'usr_arb_b',
      role: 'arbiter' as const,
      active: true,
      scopes: ['read', 'settle'],
    }

    const lockedAlpha: typeof EscrowSqlRow.Type = {
      ...initialSqlRow,
      id: 'esc_001',
      tenantId: 'ten_alpha',
      phase: 'Locked',
      balanceCents: 20_000,
      heldCents: 15_000,
    }

    // Cross-tenant principal swap denied even for arbiter
    expect(
      Policy.allow(ComposedEscrowPolicy, ComposedEscrowPolicy.rules.canSettle, {
        row: lockedAlpha,
        principal: arbiterAlpha,
      }),
    ).toBe(true)
    expect(
      Policy.allow(ComposedEscrowPolicy, ComposedEscrowPolicy.rules.canSettle, {
        row: lockedAlpha,
        principal: arbiterBeta,
      }),
    ).toBe(false)

    // Policy.decide & Policy.restrict
    const decision = Policy.decide(PublicEscrowPolicy, PublicEscrowPolicy.rules.canSettle, {
      row: lockedAlpha,
      principal: buyerAlpha,
    })
    expect(decision._tag).toBe('Denied')

    // Policy.onNext: buyer cannot decrease balance, arbiter can
    expect(
      Policy.allow(ComposedEscrowPolicy, ComposedEscrowPolicy.rules.canModifyBalance, {
        row: { ...initialSqlRow, balanceCents: 5_000 },
        next: { ...initialSqlRow, balanceCents: 4_000 },
        principal: buyerAlpha,
      }),
    ).toBe(false)
    expect(
      Policy.allow(ComposedEscrowPolicy, ComposedEscrowPolicy.rules.canModifyBalance, {
        row: { ...initialSqlRow, balanceCents: 5_000 },
        next: { ...initialSqlRow, balanceCents: 4_000 },
        principal: arbiterAlpha,
      }),
    ).toBe(true)

    // ScopedRelation: readable vs allRows
    const holds: ReadonlyArray<typeof HoldRow.Type> = [
      {
        id: 'h1',
        tenantId: 'ten_alpha',
        escrowId: 'esc_001',
        amountCents: 15_000,
        restricted: true,
      },
      {
        id: 'h2',
        tenantId: 'ten_alpha',
        escrowId: 'esc_001',
        amountCents: 2_000,
        restricted: false,
      },
    ]
    const rowWithHolds = Relation.withRows(lockedAlpha, EscrowHoldsRelation, holds, { whole: true })

    // Buyer cannot see the restricted 15_000 hold -> hasReadableLargeHold is false,
    // while hasAnyHoldIncludingRestricted (Policy.allRows) is true!
    expect(
      Policy.allow(BaseEscrowPolicy, BaseEscrowPolicy.rules.hasReadableLargeHold, {
        row: rowWithHolds,
        principal: buyerAlpha,
      }),
    ).toBe(false)
    expect(
      Policy.allow(BaseEscrowPolicy, BaseEscrowPolicy.rules.hasAnyHoldIncludingRestricted, {
        row: rowWithHolds,
        principal: buyerAlpha,
      }),
    ).toBe(true)
    // Arbiter CAN see restricted holds -> hasReadableLargeHold is true!
    expect(
      Policy.allow(BaseEscrowPolicy, BaseEscrowPolicy.rules.hasReadableLargeHold, {
        row: rowWithHolds,
        principal: arbiterAlpha,
      }),
    ).toBe(true)

    // Policy implication: synchronous Zone checker widens honestly to Unknown on disjunction,
    // while Z3 Prove.policyImplies proves it True!
    const syncImplies = Policy.checkImplication(
      BaseEscrowPolicy,
      BaseEscrowPolicy.rules.canArbiterSettle,
      BaseEscrowPolicy.rules.canSettle,
    )
    expect(Verdict.isFalse(syncImplies)).toBe(false)
    const provedImplies = await Effect.runPromise(
      Prove.policyImplies(
        BaseEscrowPolicy,
        BaseEscrowPolicy.rules.canArbiterSettle,
        BaseEscrowPolicy.rules.canSettle,
      ),
    )
    expect(Verdict.isTrue(provedImplies)).toBe(true)

    // SQL lowering of Policy.readable correlated subquery (composite key) on PGlite & node:sqlite
    const pgReadableWhere = Result.getOrThrow(
      Sql.toWhere(BaseEscrowPolicy.rules.hasReadableLargeHold, {
        dialect: 'postgres',
        table: 'escrows',
        env: { principal: buyerAlpha },
        relations: [
          [
            EscrowHoldsRelation,
            { table: 'holds', foreignKey: ['tenantId', 'escrowId'], key: ['tenantId', 'id'] },
          ],
        ],
      }),
    )
    const pg = new PGlite()
    try {
      await pg.exec(`
        CREATE TABLE escrows ("id" TEXT, "tenantId" TEXT, "phase" TEXT, "balanceCents" INTEGER, "heldCents" INTEGER, "settledCents" INTEGER, "holdCount" INTEGER, "noteCount" INTEGER, "disputeReason" TEXT);
        CREATE TABLE holds ("id" TEXT, "tenantId" TEXT, "escrowId" TEXT, "amountCents" INTEGER, "restricted" BOOLEAN);
        INSERT INTO escrows VALUES ('esc_001', 'ten_alpha', 'Locked', 20000, 15000, 0, 2, 0, NULL);
        INSERT INTO holds VALUES ('h1', 'ten_alpha', 'esc_001', 15000, true), ('h2', 'ten_alpha', 'esc_001', 2000, false);
      `)
      const res = await pg.query(`SELECT "id" FROM escrows WHERE ${pgReadableWhere.text}`, [
        ...pgReadableWhere.params,
      ])
      expect(res.rows).toEqual([])
    } finally {
      await pg.close()
    }
  }, 60_000)

  // -------------------------------------------------------------------------
  // 5. Kept Incremental Pipelines & Change.plan vs Full Recomputation
  // -------------------------------------------------------------------------
  it('matches Kept incremental maintenance and Change.plan against full recomputation across generated deltas', () => {
    const initialRows: ReadonlyArray<typeof HoldRow.Type> = [
      {
        id: 'h1',
        tenantId: 'ten_alpha',
        escrowId: 'esc_001',
        amountCents: 1_000,
        restricted: false,
      },
      {
        id: 'h2',
        tenantId: 'ten_alpha',
        escrowId: 'esc_001',
        amountCents: 5_000,
        restricted: true,
      },
      {
        id: 'h3',
        tenantId: 'ten_alpha',
        escrowId: 'esc_001',
        amountCents: 3_000,
        restricted: false,
      },
    ]

    const toEntries = (rows: ReadonlyArray<typeof HoldRow.Type>) =>
      rows.map(r => [r.id, r] as const)

    let rowsMap = new Map(initialRows.map(r => [r.id, r]))
    let listState = Kept.initPipeline(ActiveHoldsPipeline, toEntries(initialRows))
    let sumState = Kept.initPipeline(ActiveHoldsSumPipeline, toEntries(initialRows))

    const deltaSteps: ReadonlyArray<ReadonlyArray<Kept.RowDelta<typeof HoldRow.Type>>> = [
      [
        {
          _tag: 'Added',
          key: 'h4',
          row: {
            id: 'h4',
            tenantId: 'ten_alpha',
            escrowId: 'esc_001',
            amountCents: 4_000,
            restricted: false,
          },
        },
      ],
      [
        {
          _tag: 'Updated',
          key: 'h2',
          before: rowsMap.get('h2')!,
          after: {
            id: 'h2',
            tenantId: 'ten_alpha',
            escrowId: 'esc_001',
            amountCents: 5_000,
            restricted: false,
          },
        },
      ],
      [{ _tag: 'Removed', key: 'h1', row: rowsMap.get('h1')! }],
      [], // empty delta: O(1) no-op
      [
        {
          _tag: 'Added',
          key: 'h5',
          row: {
            id: 'h5',
            tenantId: 'ten_alpha',
            escrowId: 'esc_001',
            amountCents: 0,
            restricted: false,
          },
        },
      ],
    ]

    for (const batch of deltaSteps) {
      for (const d of batch) {
        if (d._tag === 'Added') rowsMap.set(d.row.id, d.row)
        else if (d._tag === 'Updated') rowsMap.set(d.after.id, d.after)
        else if (d._tag === 'Removed') rowsMap.delete(d.row.id)
      }
      listState = Kept.stepPipeline(listState, batch).state
      sumState = Kept.stepPipeline(sumState, batch).state

      const snapshotEntries = toEntries([...rowsMap.values()])
      const fullList = Kept.evaluatePipeline(ActiveHoldsPipeline, snapshotEntries)
      const fullSum = Kept.evaluatePipeline(ActiveHoldsSumPipeline, snapshotEntries)
      expect(Kept.pipelineOutcome(listState)).toEqual(fullList)
      expect(Kept.pipelineOutcome(sumState)).toEqual(fullSum)
    }

    // Change.plan: SqlAddNote does not touch balanceCents - heldCents -> Keep
    const $ = Path.from(EscrowSqlRowStruct)
    const available = Num.sub($.balanceCents, $.heldCents)
    const facts = Abstract.facts({ state: EscrowSqlRowStruct, input: Schema.Struct({}) })
    const notePlan = Effect.runSync(
      Change.plan(EscrowCompilableMachine.transitions.SqlAddNote, available, { facts }),
    )
    expect(notePlan._tag).toBe('Keep')
    let evalCalls = 0
    const nextVal = Change.next(notePlan, {
      held: 4_000,
      before: { state: { ...initialSqlRow, balanceCents: 5_000, heldCents: 1_000 }, input: {} },
      evaluate: () => {
        evalCalls += 1
        return 4_000
      },
    })
    expect(nextVal).toBe(4_000)
    expect(evalCalls).toBe(0)
  })

  // -------------------------------------------------------------------------
  // 6. Journal + VisibleModel + v1 -> v2 Migration + Rollback + Redaction
  // -------------------------------------------------------------------------
  it('replays and verifies Journal across v1 -> v2 Migration with VisibleModel and redaction safety', async () => {
    const secretJournalNeedle = 'SECRET_JOURNAL_LEAK_PROBE_4412'
    const program = Effect.gen(function* () {
      const stream = Journal.stream('escrow-crucible-1')
      const opened = yield* Journal.open(stream, EscrowLedgerMachineV1, initialLedgerV1)
      const a1 = yield* Journal.append(
        stream,
        EscrowLedgerMachineV1,
        {
          _tag: 'Deposit',
          input: {
            amountCents: 60_000,
            secretMemo: Option.some(Redacted.make(secretJournalNeedle)),
          },
        },
        { expectedRevision: 0, supplied: { requestTenant: 'ten_alpha' } },
      )
      const cp = yield* Journal.checkpoint(stream, EscrowLedgerMachineV1)
      const replayed = yield* Journal.replay(stream, { schema: EscrowLedgerV1 })
      const verified = yield* Journal.verify(stream, EscrowLedgerMachineV1, {
        runner: History.runner,
        budget: { steps: 50, evaluations: 500 },
      })
      const migrated = yield* Journal.migrate(stream, EscrowMachineMigration)
      return { opened, a1, cp, replayed, verified, migrated }
    }).pipe(Effect.provide(Journal.memoryStore))

    const res = await Effect.runPromise(program)
    // Redacted-read step is skipped during verification and scrubbed from checkpoint (zero secret leak),
    // with zero false CheckpointStateMismatch across the checkpoint boundary.
    expect(res.verified.totalSkipped.redacted).toBe(1)
    expect(res.verified.boundaryFailures).toEqual([])
    expect(JSON.stringify(res.verified)).not.toContain(secretJournalNeedle)
    expect(res.migrated.startV2.balanceCents).toBe(60_000)
    expect(res.migrated.startV2.tier).toBe('high-value')

    // Non-redacted journal stream passes Journal.verify cleanly across checkpoint + migration!
    const cleanProgram = Effect.gen(function* () {
      const stream = Journal.stream('escrow-clean-1')
      yield* Journal.open(stream, EscrowLedgerMachineV1, initialLedgerV1)
      yield* Journal.append(
        stream,
        EscrowLedgerMachineV1,
        { _tag: 'AddAuditNote', input: {} },
        { expectedRevision: 0 },
      )
      yield* Journal.checkpoint(stream, EscrowLedgerMachineV1)
      const verified = yield* Journal.verify(stream, EscrowLedgerMachineV1, {
        runner: History.runner,
        budget: { steps: 50, evaluations: 500 },
      })
      const migrated = yield* Journal.migrate(stream, EscrowMachineMigration)
      return { verified, migrated }
    }).pipe(Effect.provide(Journal.memoryStore))
    const cleanRes = await Effect.runPromise(cleanProgram)
    expect(Journal.passed(cleanRes.verified)).toBe(true)
    expect(cleanRes.migrated.startV2.noteCount).toBe(1)

    // Migration.keep on an arm whose input contains Schema.Redacted succeeds when V1 and V2
    // preserve the same redacted place.
    const keptRedactedMigration = Migration.machine({
      from: EscrowLedgerMachineV1,
      to: EscrowLedgerMachineV2,
      state: EscrowV1ToV2,
      commands: ({ from, to }) => [
        Migration.keep(from.Deposit, to.Deposit),
        Migration.retire(from.Hold, 'retired'),
        Migration.retire(from.Lock, 'retired'),
        Migration.retire(from.Settle, 'retired'),
        Migration.retire(from.Dispute, 'retired'),
        Migration.keep(from.AddAuditNote, to.AddAuditNote),
      ],
    })
    expect(keptRedactedMigration.dispositions.size).toBe(6)

    // Reversible migration round-trip v1 -> v2 -> v1
    const v1State = { ...initialLedgerV1, balanceCents: 60_000 }
    const v2State = Result.getOrThrow(Migration.runReversible(EscrowReversibleMigration, v1State))
    expect(v2State.tier).toBe('high-value')
    const backToV1 = Result.getOrThrow(Migration.rollback(EscrowReversibleMigration, v2State))
    expect(backToV1).toEqual(v1State)

    // VisibleModel optimistic enqueue + rebase + drop
    const vis0 = Visible.make(EscrowCompilableMachine, initialSqlRow, { baseRevision: 0 })
    const vis1 = Result.getOrThrow(
      Visible.enqueue(vis0, {
        id: 'opt-dep-1',
        command: { _tag: 'Sent', arm: 'SqlDeposit', input: { amountCents: 3_000 }, supplied: {} },
      }),
    )
    expect(vis1.state.balanceCents).toBe(3_000)
    const rebased = Visible.rebase(vis1, { ...initialSqlRow, noteCount: 2 }, 1)
    expect(rebased.state.noteCount).toBe(2)
    expect(rebased.state.balanceCents).toBe(3_000)
    const dropped = Visible.drop(rebased, 'opt-dep-1')
    expect(dropped.pending).toHaveLength(0)
  })

  // -------------------------------------------------------------------------
  // 7. Custom Ops + Conformance Law Violation + RewritePolicy + Opaque Widening
  // -------------------------------------------------------------------------
  it('catches lying custom op laws via Conformance, enforces RewritePolicy.verified, and widens honestly on Opaque', async () => {
    const honestReport = Conformance.checkOperation(combineRiskOp, HonestEscrowImpls)
    expect(honestReport.ok).toBe(true)

    // Intentionally law-violating impl MUST fail commutative & associative checks
    const lyingReport = Conformance.checkOperation(combineRiskOp, LyingEscrowImpls)
    expect(lyingReport.ok).toBe(false)

    // Verified rewrite policy trusts HonestEscrowImpls and refuses LyingEscrowImpls
    const verifiedPolicy = Expr.RewritePolicy.verified(honestReport.evidence)
    expect(
      Expr.RewritePolicy.applies(
        verifiedPolicy,
        combineRiskOp.descriptor,
        'commutative',
        HonestEscrowImpls,
      ),
    ).toBe(true)
    expect(
      Expr.RewritePolicy.applies(
        verifiedPolicy,
        combineRiskOp.descriptor,
        'commutative',
        LyingEscrowImpls,
      ),
    ).toBe(false)

    // Derived op executes via HonestEscrowImpls
    const feeExpr = feeWithBufferOp(100, 25)
    expect(Expr.eval(feeExpr, {}, { foreign: HonestEscrowImpls })).toBe(125)

    // Opaque expression & transition widen honestly across every reader
    expect(Result.isFailure(Sql.toValue(opaqueScoreExpr, { dialect: 'postgres' }))).toBe(true)
    expect(() => Compile.expr(opaqueScoreExpr)).toThrow(LowerUnsupportedError)
    expect(Effect.runSyncExit(Artifact.encodeExpr(opaqueScoreExpr))._tag).toBe('Failure')

    const absOpaque = Abstract.checkTransition(EscrowLedgerV1, OpaqueRebalance)
    expect(Verdict.isTrue(absOpaque)).toBe(false)

    const proveOpaque = await Effect.runPromise(
      Prove.machine(EscrowLedgerMachineWithOpaque, {
        allowUnknown: [[EscrowLedgerMachineWithOpaque.transitions.OpaqueRebalance, 'opaque step']],
      }),
    )
    expect(proveOpaque.ok).toBe(true)
    expect(proveOpaque.format()).toContain('OpaqueRebalance')
  })

  // -------------------------------------------------------------------------
  // 8. Prover, Abstract, Pairs, Graph, Tooling & EvidenceStore Cache Isolation
  // -------------------------------------------------------------------------
  it('verifies Prove.*, Pairs.*, Abstract, Graph, Tooling (MK005 + witness scrubbing), and SqlStored cache isolation', async () => {
    const machineProof = await Effect.runPromise(
      Prove.machine(EscrowLedgerMachineV1, {
        pin: [
          EscrowLedgerMachineV1.transitions.Deposit,
          EscrowLedgerMachineV1.transitions.Hold,
          EscrowLedgerMachineV1.transitions.Lock,
          EscrowLedgerMachineV1.transitions.Settle,
          EscrowLedgerMachineV1.transitions.Dispute,
        ],
      }),
    )
    expect(machineProof.ok, machineProof.format()).toBe(true)

    // Deposit writes Schema.Option(Schema.Redacted(...)) -> Prove.implements widens honestly to Unknown
    const depImpl = await Effect.runPromise(Prove.implements(DepositContract, Deposit))
    expect(Verdict.isUnknown(depImpl)).toBe(true)
    // Hold writes plain integer fields -> Prove.implements proves True!
    expect(Verdict.isTrue(await Effect.runPromise(Prove.implements(HoldContract, Hold)))).toBe(true)
    // EscrowV1ToV2 carries Schema.Option(Schema.Redacted) -> Prove.migration widens honestly to Unknown
    const migV1V2 = await Effect.runPromise(Prove.migration(EscrowV1ToV2))
    expect(Verdict.isFalse(migV1V2)).toBe(false)

    // Plain Text.schema row migration (no Redacted, no lone-surrogate check) -> Prove.migration proves True!
    const PlainRowV1 = Schema.Struct({
      id: Text.schema,
      balanceCents: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
      heldCents: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
    }).pipe(Expr.refine($ => Num.lte($.heldCents, $.balanceCents)))
    const PlainRowV2 = Schema.Struct({
      id: Text.schema,
      balanceCents: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
      heldCents: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
      tier: Schema.Literals(['standard', 'high-value']),
    }).pipe(Expr.refine($ => Num.lte($.heldCents, $.balanceCents)))
    const sqlMig = Migration.make({
      from: PlainRowV1,
      to: PlainRowV2,
      transform: ({ from }) =>
        Migration.carry(from, PlainRowV2, {
          tier: Expr.when(Num.gte(from.balanceCents, 50_000), {
            then: 'high-value',
            else: 'standard',
          }),
        }),
    })
    expect(Verdict.isTrue(await Effect.runPromise(Prove.migration(sqlMig)))).toBe(true)
    const machMig = await Effect.runPromise(Prove.machineMigration(EscrowMachineMigration))
    expect(Verdict.isFalse(machMig.state)).toBe(false)

    // Pairs: disjoint writes on compilable machine commute statically; refined machine discharges via walkPair
    expect(
      Verdict.isTrue(
        Pairs.commutes(
          EscrowCompilableMachine.transitions.SqlDeposit,
          EscrowCompilableMachine.transitions.SqlAddNote,
        ),
      ),
    ).toBe(true)
    const walked = Pairs.walkPair(
      EscrowLedgerMachineV1,
      [EscrowLedgerMachineV1.transitions.Hold, EscrowLedgerMachineV1.transitions.AddAuditNote],
      { seed: 7, runs: 30 },
    )
    expect(walked._tag).toBe('Held')

    // Abstract checkTransition
    expect(Verdict.isFalse(Abstract.checkTransition(EscrowLedgerV1, Deposit))).toBe(false)

    // Graph footprints & analyze
    const fp = Graph.footprints(EscrowLedgerMachineV1)
    expect(fp.AddAuditNote.writes.must.length).toBeGreaterThan(0)
    const ledgerPath = Path.from(EscrowLedgerV1)
    const analysis = Graph.analyze(EscrowLedgerMachineV1, {
      available: Num.sub(ledgerPath.balanceCents, ledgerPath.heldCents),
      notes: ledgerPath.noteCount,
    })
    expect(analysis.affectedBy.AddAuditNote).toContain('notes')
    expect(analysis.affectedBy.AddAuditNote).not.toContain('available')

    // Tooling index, context, obligations (RefundContract -> Unimplemented / MK005), verify
    const idx = await Effect.runPromise(Tooling.makeIndex(CrucibleToolingEntries))
    const ctx = await Effect.runPromise(Tooling.context(idx, CrucibleRefs.EscrowLedgerMachineV1))
    expect(ctx.kind).toBe('machine')

    const obls = await Effect.runPromise(Tooling.obligations(idx))
    expect(obls.counts.Unimplemented).toBe(1)

    const verified = await Effect.runPromise(ToolingVerify.verify(idx, { timeoutMs: 5_000 }))
    expect(verified.counts.Refuted).toBe(0)
    expect(verified.counts.Unimplemented).toBe(1)
    expect(verified.counts.Proven).toBeGreaterThan(0)

    // SqlStored cache isolation: reuse on identical args, miss on dialect/principal change
    const arbiterA = {
      tenantId: 'ten_alpha',
      actorId: 'u1',
      role: 'arbiter' as const,
      active: true,
      scopes: [],
    }
    const arbiterB = {
      tenantId: 'ten_beta',
      actorId: 'u2',
      role: 'arbiter' as const,
      active: true,
      scopes: [],
    }
    const cacheRes = await Effect.runPromise(
      Effect.gen(function* () {
        const r1 = yield* SqlStored.toWhere(BaseEscrowPolicy.rules.canSettle, {
          dialect: 'postgres',
          env: { principal: arbiterA },
        })
        const r2 = yield* SqlStored.toWhere(BaseEscrowPolicy.rules.canSettle, {
          dialect: 'postgres',
          env: { principal: arbiterA },
        })
        const r3 = yield* SqlStored.toWhere(BaseEscrowPolicy.rules.canSettle, {
          dialect: 'sqlite',
          env: { principal: arbiterA },
        })
        const r4 = yield* SqlStored.toWhere(BaseEscrowPolicy.rules.canSettle, {
          dialect: 'postgres',
          env: { principal: arbiterB },
        })
        return { r1, r2, r3, r4 }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )
    expect(cacheRes.r1.reused).toBe(false)
    expect(cacheRes.r2.reused).toBe(true)
    expect(cacheRes.r3.reused).toBe(false)
    // Template reuse across principals: SQL template is reused, while bound params MUST isolate tenantId!
    expect(cacheRes.r4.sql.params).toContain('ten_beta')
    expect(cacheRes.r4.sql.params).not.toContain('ten_alpha')
    expect(cacheRes.r1.sql.params).toContain('ten_alpha')
    expect(cacheRes.r1.sql.params).not.toEqual(cacheRes.r4.sql.params)
  })
})
