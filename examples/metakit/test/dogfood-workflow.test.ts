import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Pairs from '@doeixd/metakit/pairs'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Store from '@doeixd/metakit/store'
import * as Temporal from '@doeixd/metakit/temporal'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  AddItem,
  AddItemContract,
  AddItemHistory,
  HappyOrderHistory,
  OrderMachineMigration,
  OrderMachineV1,
  OrderPhaseMachine,
  OrderPolicy,
  OrderRefs,
  OrderReversibleMigration,
  OrderToolingEntries,
  OrderV1,
  OrderV1ToV2,
  RefusedOrderHistory,
  initialOrderV1,
} from '../src/dogfood-workflow/index.js'

describe('W11 Build 4 — Contract-First Order Workflow, Journal & Migration', () => {
  it('runs contract-first transition and verifies contract history', async () => {
    const stepped = Transition.step(AddItem, initialOrderV1, { priceCents: 2_500 })
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) {
      expect(stepped.success.state.totalCents).toBe(2_500)
      expect(stepped.success.state.itemCount).toBe(1)
      expect(stepped.success.emitted).toEqual([{ _tag: 'ItemAdded', priceCents: 2_500 }])
    }

    const contractVerification = await Effect.runPromise(
      History.verifyContract(AddItemContract, AddItem, AddItemHistory, {
        budget: { steps: 50, evaluations: 500 },
        runner: History.runner,
      }),
    )
    expect(History.passed(contractVerification)).toBe(true)
  })

  it('verifies authored happy and refused machine histories', async () => {
    const happy = await Effect.runPromise(
      History.verify(OrderMachineV1, HappyOrderHistory, History.runner, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )
    expect(History.passed(happy)).toBe(true)

    const refused = await Effect.runPromise(
      History.verify(OrderMachineV1, RefusedOrderHistory, History.runner, {
        budget: { steps: 50, evaluations: 500 },
      }),
    )
    expect(History.passed(refused)).toBe(true)
  })

  it('checks phase graph, Pairs.commutes, Pairs.walkPair, and Pairs.idempotent', () => {
    const reach = Machine.reachability(OrderPhaseMachine)
    expect(reach.unreachable).toEqual([])
    expect(reach.deadEnds.map(p => p.name).sort()).toEqual(['Cancelled', 'Fulfilled'])
    expect(Machine.diagram(OrderPhaseMachine)).toContain('stateDiagram-v2')
    expect(Machine.phaseTable(OrderPhaseMachine).format()).toContain('Draft')

    // On OrderPhaseMachine (no root Expr.refine), Pairs.commutes decides disjoint writes directly.
    expect(
      Verdict.isTrue(
        Pairs.commutes(
          OrderPhaseMachine.transitions.AddItem,
          OrderPhaseMachine.transitions.AddNote,
        ),
      ),
    ).toBe(true)

    // On OrderMachineV1 (root Expr.refine), Pairs.commutes conservatively returns Unknown;
    // Pairs.walkPair discharges the obligation.
    expect(
      Verdict.isUnknown(
        Pairs.commutes(OrderMachineV1.transitions.AddItem, OrderMachineV1.transitions.AddNote),
      ),
    ).toBe(true)
    const walked = Pairs.walkPair(
      OrderMachineV1,
      [OrderMachineV1.transitions.AddItem, OrderMachineV1.transitions.AddNote],
      { seed: 1, runs: 50 },
    )
    expect(walked._tag).toBe('Held')

    expect(Verdict.isTrue(Pairs.idempotent(OrderMachineV1.transitions.FlagOrder))).toBe(true)
  })

  it('runs v1 -> v2 migration and rollback', () => {
    const v1Order = {
      ...initialOrderV1,
      totalCents: 60_000,
      itemCount: 2,
    }
    expect(Migration.can(OrderV1ToV2, v1Order)).toBe(true)
    const migrated = Result.getOrThrow(Migration.runReversible(OrderReversibleMigration, v1Order))
    expect(migrated.priority).toBe('rush')
    expect(migrated.totalCents).toBe(60_000)

    const rolledBack = Result.getOrThrow(Migration.rollback(OrderReversibleMigration, migrated))
    expect(rolledBack).toEqual(v1Order)
  })

  it('probes Prove.machine, Prove.implements, Prove.migration, and Prove.machineMigration', async () => {
    const machineReport = await Effect.runPromise(
      Prove.machine(OrderMachineV1, {
        pin: [
          OrderMachineV1.transitions.AddItem,
          OrderMachineV1.transitions.Submit,
          OrderMachineV1.transitions.Pay,
          OrderMachineV1.transitions.Fulfill,
          OrderMachineV1.transitions.Cancel,
        ],
      }),
    )
    expect(machineReport.ok, machineReport.format()).toBe(true)

    const implProof = await Effect.runPromise(Prove.implements(AddItemContract, AddItem))
    expect(Verdict.isTrue(implProof)).toBe(true)

    const migProof = await Effect.runPromise(Prove.migration(OrderV1ToV2))
    expect(Verdict.isTrue(migProof)).toBe(true)

    const machMigProof = await Effect.runPromise(Prove.machineMigration(OrderMachineMigration))
    expect(machMigProof.ok).toBe(true)
  })

  it('probes Compile.machine parity against Machine.dispatch', () => {
    // OrderMachineV1's root Expr.refine is refused explicitly by Compile.machine.
    expect(() => Compile.machine(OrderMachineV1)).toThrow(LowerUnsupportedError)

    // OrderPhaseMachine lowers to plain JS and matches Machine.dispatch step-for-step.
    const compiled = Compile.machine(OrderPhaseMachine)
    const messages = [
      { _tag: 'Submit' as const, input: {} }, // refused: empty draft
      { _tag: 'AddItem' as const, input: { priceCents: 4_000 } },
      { _tag: 'AddNote' as const, input: {} },
      { _tag: 'FlagOrder' as const, input: {} },
      { _tag: 'Submit' as const, input: {} },
      { _tag: 'Pay' as const, input: { amountCents: 4_000 } },
      { _tag: 'Fulfill' as const, input: {} },
      { _tag: 'Cancel' as const, input: {} }, // refused: already fulfilled
    ]

    let refState = initialOrderV1
    let compState = initialOrderV1
    for (const msg of messages) {
      const refOut = Machine.dispatch(OrderPhaseMachine, refState, msg)
      const compOut = compiled(compState, msg)
      expect(compOut.ok).toBe(Result.isSuccess(refOut))
      if (Result.isSuccess(refOut) && compOut.ok) {
        expect(compOut.state).toEqual(refOut.success.state)
        expect(compOut.emitted).toEqual(refOut.success.emitted)
        refState = refOut.success.state
        compState = compOut.state
      }
    }
    expect(refState.phase).toBe('Fulfilled')
    expect(compState.phase).toBe('Fulfilled')
  })

  it('probes Abstract, Policy, Store, and SQL parity on PGlite and node:sqlite', async () => {
    const abs = Abstract.checkTransition(OrderV1, AddItem)
    expect(Verdict.isFalse(abs)).toBe(false)

    const customer = { role: 'customer' as const, active: true }
    const agent = { role: 'agent' as const, active: true }
    expect(
      Policy.allow(OrderPolicy, OrderPolicy.rules.canCancel, {
        row: initialOrderV1,
        principal: customer,
      }),
    ).toBe(true)

    expect(
      Verdict.isTrue(
        Policy.checkImplication(
          OrderPolicy,
          OrderPolicy.rules.canAdminCancel,
          OrderPolicy.rules.canCancel,
        ),
      ),
    ).toBe(true)

    const reqs = Temporal.requirements({ machine: OrderMachineV1 })
    const serializableStore: Store.StoreCapabilities = {
      name: 'SerializablePG',
      isolation: 'serializable',
      isolates: 'transaction',
      parentRowLock: true,
    }
    expect(Store.refused(serializableStore, reqs)).toEqual([])

    const rows = [
      { ...initialOrderV1, id: 'ord-draft', phase: 'Draft' as const },
      {
        ...initialOrderV1,
        id: 'ord-sub',
        phase: 'Submitted' as const,
        totalCents: 2_000,
        itemCount: 1,
      },
      {
        ...initialOrderV1,
        id: 'ord-paid',
        phase: 'Paid' as const,
        totalCents: 2_000,
        paidCents: 2_000,
        itemCount: 1,
      },
    ]

    // SQL CHECK + WHERE parity on PGlite
    const pgCheck = Result.getOrThrow(Sql.toCheck(OrderV1, { dialect: 'postgres' }))
    const pgWhere = Result.getOrThrow(
      Sql.toWhere(OrderPolicy.rules.canCancel, {
        dialect: 'postgres',
        env: { principal: agent },
      }),
    )
    const pg = new PGlite()
    try {
      await pg.exec(`
        CREATE TABLE orders (
          "id" TEXT PRIMARY KEY,
          "phase" TEXT NOT NULL,
          "totalCents" INTEGER NOT NULL,
          "paidCents" INTEGER NOT NULL,
          "itemCount" INTEGER NOT NULL,
          "notesCount" INTEGER NOT NULL,
          "flagged" BOOLEAN NOT NULL,
          ${pgCheck}
        )
      `)
      for (const r of rows) {
        await pg.query(
          `INSERT INTO orders ("id","phase","totalCents","paidCents","itemCount","notesCount","flagged") VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [r.id, r.phase, r.totalCents, r.paidCents, r.itemCount, r.notesCount, r.flagged],
        )
      }
      // Invalid row (paidCents > totalCents) rejected by generated CHECK
      await expect(
        pg.query(
          `INSERT INTO orders ("id","phase","totalCents","paidCents","itemCount","notesCount","flagged") VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          ['ord-bad', 'Draft', 100, 200, 1, 0, false],
        ),
      ).rejects.toThrow()

      const pgRes = await pg.query<{ id: string }>(
        `SELECT "id" FROM orders WHERE ${pgWhere.text} ORDER BY "id"`,
        [...pgWhere.params],
      )
      const expectedIds = rows
        .filter(row =>
          Policy.allow(OrderPolicy, OrderPolicy.rules.canCancel, { row, principal: agent }),
        )
        .map(r => r.id)
        .sort()
      expect(pgRes.rows.map(r => r.id)).toEqual(expectedIds)
    } finally {
      await pg.close()
    }

    // SQL CHECK + WHERE parity on node:sqlite
    const sqliteCheck = Result.getOrThrow(Sql.toCheck(OrderV1, { dialect: 'sqlite' }))
    const sqliteWhere = Result.getOrThrow(
      Sql.toWhere(OrderPolicy.rules.canCancel, {
        dialect: 'sqlite',
        env: { principal: agent },
      }),
    )
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE orders (
          "id" TEXT PRIMARY KEY,
          "phase" TEXT NOT NULL,
          "totalCents" INTEGER NOT NULL,
          "paidCents" INTEGER NOT NULL,
          "itemCount" INTEGER NOT NULL,
          "notesCount" INTEGER NOT NULL,
          "flagged" INTEGER NOT NULL,
          ${sqliteCheck}
        )
      `)
      const ins = db.prepare(
        `INSERT INTO orders ("id","phase","totalCents","paidCents","itemCount","notesCount","flagged") VALUES (?,?,?,?,?,?,?)`,
      )
      for (const r of rows) {
        ins.run(
          r.id,
          r.phase,
          r.totalCents,
          r.paidCents,
          r.itemCount,
          r.notesCount,
          r.flagged ? 1 : 0,
        )
      }
      expect(() => ins.run('ord-bad', 'Draft', 100, 200, 1, 0, 0)).toThrow()

      const sqliteRows = db
        .prepare(`SELECT "id" FROM orders WHERE ${sqliteWhere.text} ORDER BY "id"`)
        .all(...sqliteWhere.params)
      const expectedIds = rows
        .filter(row =>
          Policy.allow(OrderPolicy, OrderPolicy.rules.canCancel, { row, principal: agent }),
        )
        .map(r => r.id)
        .sort()
      expect(sqliteRows.map(r => r.id)).toEqual(expectedIds)
    } finally {
      db.close()
    }
  })

  it('probes Tooling index, context, obligations, and ToolingVerify.verify', async () => {
    const idx = await Effect.runPromise(Tooling.makeIndex(OrderToolingEntries))
    const ctx = await Effect.runPromise(Tooling.context(idx, OrderRefs.OrderMachineV1))
    expect(ctx.kind).toBe('machine')

    const obls = await Effect.runPromise(Tooling.obligations(idx))
    expect(obls.claims.length).toBeGreaterThanOrEqual(2)
    expect(obls.counts.Unimplemented).toBe(1)
    expect(obls.counts.Unknown).toBe(1)

    const verified = await Effect.runPromise(ToolingVerify.verify(idx, { timeoutMs: 5_000 }))
    expect(verified.counts.Proven).toBeGreaterThan(0)
    expect(verified.counts.Refuted).toBe(0)
    expect(verified.counts.Unimplemented).toBe(1)
  })

  it('probes Journal lifecycle and Visible optimistic model', async () => {
    const program = Effect.gen(function* () {
      const stream = Journal.stream('order-1')
      const opened = yield* Journal.open(stream, OrderMachineV1, initialOrderV1)
      const a1 = yield* Journal.append(
        stream,
        OrderMachineV1,
        { _tag: 'AddItem', input: { priceCents: 2_000 } },
        { expectedRevision: opened.latestRevision },
      )
      const a2 = yield* Journal.append(
        stream,
        OrderMachineV1,
        { _tag: 'Submit', input: {} },
        { expectedRevision: a1.revision },
      )
      const cp = yield* Journal.checkpoint(stream, OrderMachineV1)
      const replayed = yield* Journal.replay(stream, {
        plan: undefined,
        redactedPlan: Journal.redactedPlanOf(OrderV1),
      })
      const verified = yield* Journal.verify(stream, OrderMachineV1, {
        runner: History.runner,
        budget: { steps: 50, evaluations: 500 },
      })
      const migrated = yield* Journal.migrate(stream, OrderMachineMigration)
      return { opened, a1, a2, cp, replayed, verified, migrated }
    }).pipe(Effect.provide(Journal.memoryStore))

    const res = await Effect.runPromise(program)
    const replayedOrder = Schema.decodeUnknownSync(OrderV1)(res.replayed.state)
    expect(replayedOrder.phase).toBe('Submitted')
    expect(replayedOrder.totalCents).toBe(2_000)
    expect(Journal.passed(res.verified)).toBe(true)
    expect(res.migrated.startV2.phase).toBe('Submitted')
    expect(res.migrated.startV2.priority).toBe('normal')

    // Visible optimistic model: enqueue local intent and rebase onto newer authoritative state
    const vis = Visible.make(OrderMachineV1, initialOrderV1, { baseRevision: 0 })
    const vis1 = Result.getOrThrow(
      Visible.enqueue(vis, {
        id: 'intent-1',
        command: {
          _tag: 'Sent',
          arm: 'AddItem',
          input: { priceCents: 1_000 },
          supplied: {},
        },
      }),
    )
    expect(vis1.state.totalCents).toBe(1_000)
    expect(vis1.pending).toHaveLength(1)

    const rebased = Visible.rebase(vis1, { ...initialOrderV1, notesCount: 1 }, 1)
    expect(rebased.state.notesCount).toBe(1)
    expect(rebased.state.totalCents).toBe(1_000)

    const dropped = Visible.drop(rebased, 'intent-1')
    const acked = Visible.rebase(
      dropped,
      { ...initialOrderV1, notesCount: 1, totalCents: 1_000, itemCount: 1 },
      2,
    )
    expect(acked.pending).toHaveLength(0)
    expect(acked.state.totalCents).toBe(1_000)
  })
})
