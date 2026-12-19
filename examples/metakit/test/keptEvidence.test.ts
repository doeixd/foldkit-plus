/**
 * W4 step C6 on this example: every machine and function here proved twice,
 * and the SQL its state Schemas and operations compile to compiled twice,
 * against one `EvidenceStore`. The second run reuses what the first kept, and
 * asks the solver about nothing it proved. The times are logged with
 * `[kept evidence]`.
 */
import { Effect, Layer, Schema } from 'effect'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Prove from '@doeixd/metakit/prove'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import { describe, expect, it } from 'vitest'
import { DialogMachine } from '../src/dialog/index.js'
import { affine } from '../src/integers/index.js'
import { PermissionsMachine } from '../src/permissions.js'
import { Reserve, sql as stockSql, StockMachine, roundUp } from '../src/stock/index.js'
import { ProgressMachine } from '../src/techtree/index.js'
import { TreasuryMachine } from '../src/treasury/index.js'
import { AccountMachine, fits, sql as vendorSql } from '../src/vendor/index.js'
import { BillingMachine, DocumentMachine, ReviewMachine } from '../src/workflow/index.js'

const proofs: ReadonlyArray<Effect.Effect<Prove.MachineProofReport, Prove.SolverUnavailableError>> =
  [
    Prove.machine(DialogMachine, { strict: false }),
    Prove.machine(PermissionsMachine, { strict: false }),
    Prove.machine(StockMachine, { strict: false }),
    Prove.machine(ProgressMachine, { strict: false }),
    Prove.machine(TreasuryMachine, { strict: false }),
    Prove.machine(AccountMachine, { strict: false }),
    Prove.machine(BillingMachine, { strict: false }),
    Prove.machine(DocumentMachine, { strict: false }),
    Prove.machine(ReviewMachine, { strict: false }),
  ]

const stateSchemas: ReadonlyArray<Schema.Top> = [
  DialogMachine.stateSchema,
  PermissionsMachine.stateSchema,
  StockMachine.stateSchema,
  ProgressMachine.stateSchema,
  TreasuryMachine.stateSchema,
  AccountMachine.stateSchema,
  BillingMachine.stateSchema,
  DocumentMachine.stateSchema,
  ReviewMachine.stateSchema,
]

/** Prove every machine and `affine` once; how many arms were proved and reused, and how often Z3 was asked. */
const proveAll = Effect.gen(function* () {
  const z3 = yield* Prove.Solver
  let asked = 0
  const counting = Layer.succeed(Prove.Solver, {
    ...z3,
    solve: problem =>
      Effect.suspend(() => {
        asked++
        return z3.solve(problem)
      }),
  })
  const started = performance.now()
  const reports = yield* Effect.forEach(proofs, proof => proof.pipe(Effect.provide(counting)))
  yield* Prove.fn(affine).pipe(Effect.provide(counting))
  const entries = reports.flatMap(report => report.entries)
  return {
    ms: performance.now() - started,
    asked,
    proved: entries.filter(entry => entry.status === 'proved').length,
    reused: entries.filter(entry => entry.reused).length,
    arms: entries.length,
  }
})

/** Compile every statement once; how many compiled and how many were served from the store. */
const compileAll = Effect.gen(function* () {
  const started = performance.now()
  const statements: ReadonlyArray<
    Effect.Effect<{ readonly reused: boolean }, unknown, Artifact.EvidenceStore>
  > = [
    ...stateSchemas.flatMap(schema =>
      (['sqlite', 'postgres'] as const).map(dialect => SqlStored.toCheck(schema, { dialect })),
    ),
    ...(['sqlite', 'postgres'] as const).map(dialect =>
      SqlStored.toUpdate(
        'items',
        Reserve,
        { qty: 7 },
        {
          dialect,
          foreign: stockSql,
          loweringIdentities: [[roundUp, 'stock.roundUp/sql@1']],
          whereId: { field: state => state.sku, value: 'a' },
        },
      ),
    ),
    SqlStored.toUpdate(
      'accounts',
      AccountMachine.transitions.ApiSpend,
      { amount: 3 },
      {
        dialect: 'sqlite',
        foreign: vendorSql,
        loweringIdentities: [[fits, 'quota.fits/sql@1']],
        whereId: { field: state => state.id, value: 'v1' },
      },
    ),
  ]
  const compiled = yield* Effect.all(statements)
  return {
    ms: performance.now() - started,
    statements: compiled.length,
    reused: compiled.filter(({ reused }) => reused).length,
  }
})

describe('kept evidence on examples/metakit', () => {
  it('proves and compiles once, and the second run reuses what the first kept', async () => {
    const { proofs, sql } = await Effect.runPromise(
      Effect.gen(function* () {
        return {
          proofs: [yield* proveAll, yield* proveAll],
          sql: [yield* compileAll, yield* compileAll],
        }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )
    const [cold, warm] = proofs
    const [first, second] = sql
    console.log(`[kept evidence] ${JSON.stringify({ proofs, sql })}`)
    expect(cold!.proved).toBeGreaterThan(20)
    expect(cold!.reused).toBe(0)
    expect(warm!.reused).toBe(cold!.proved)
    expect(warm!.proved).toBe(cold!.proved)
    expect(first!.reused).toBe(0)
    expect(first!.statements).toBeGreaterThan(15)
    expect(second!.reused).toBe(first!.statements)
  }, 300_000)
})
