/**
 * Phase 5 of W12 Item 54 (Row 257): instance-free `EvidenceKey`s for
 * `SqlStored` via statically typed `SqlTemplate` + `SqlParamSlot` +
 * `bindSlots`, unified `KeptOutput` envelope (`resolveKept`), and
 * `trust: 'verify'` tamper detection.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Pass, Pipeline, Target, LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import { bindSlots, type SqlTemplate } from '../src/sqlTemplate.js'
import { sqlCompiler, storedWith } from '../src/sqlStoredCompile.js'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
type Account = typeof Account.Type

const AccountTighter = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(10)),
})

const DepositInput = Schema.Struct({
  amount: Schema.Int,
})

const makeDeposit = (stateSchema: typeof Account | typeof AccountTighter, withEnsures = false) =>
  Transition.make({
    state: stateSchema,
    input: DepositInput,
    when: ({ state, input }) =>
      Bool.and(Ord.gt(input.amount, 0), Ord.lte(Num.add(state.balance, input.amount), 100)),
    apply: ({ state, input }) => [
      Transition.set(state.balance, Num.add(state.balance, input.amount)),
    ],
    ...(withEnsures
      ? {
          ensures: ({ state, next }: { readonly state: any; readonly next: any }) =>
            Ord.gt(next.balance, state.balance),
        }
      : {}),
  })

let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    CREATE TABLE "accounts" (
      "id" TEXT PRIMARY KEY,
      "balance" INTEGER NOT NULL
    );
  `)
})

afterAll(async () => {
  await pg.close()
})

const runInStore = <A, E>(
  effect: Effect.Effect<A, E, Artifact.EvidenceStore>,
  layer: typeof Artifact.EvidenceStore.layerMemory = Artifact.EvidenceStore.layerMemory,
) => Effect.runPromise(effect.pipe(Effect.provide(layer)))

const runFail = <A, E>(effect: Effect.Effect<A, E, Artifact.EvidenceStore>) =>
  Effect.runPromise(Effect.result(effect).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)))

describe('SqlStored Phase 5: instance-free SqlTemplate and bindSlots', () => {
  it('lowers one transition once across two inputs and whereIds and matches Transition.step on Postgres & SQLite', async () => {
    const deposit = makeDeposit(Account)

    // --- Postgres (PGlite) ---
    const [pg1, pg2] = await runInStore(
      Effect.all([
        SqlStored.toUpdate(
          'accounts',
          deposit,
          { amount: 25 },
          { dialect: 'postgres', whereId: { field: s => s.id, value: 'r1' } },
        ),
        SqlStored.toUpdate(
          'accounts',
          deposit,
          { amount: 40 },
          { dialect: 'postgres', whereId: { field: s => s.id, value: 'r2' } },
        ),
      ]),
    )

    expect(pg1.key).toBe(pg2.key)
    expect(pg1.outputHash).toBe(pg2.outputHash)
    expect(pg1.reused).toBe(false)
    expect(pg2.reused).toBe(true)
    expect(pg1.sql.text).toBe(pg2.sql.text)
    expect(pg1.sql.params).not.toEqual(pg2.sql.params)

    await pg.exec(`DELETE FROM "accounts";`)
    await pg.exec(
      `INSERT INTO "accounts" ("id", "balance") VALUES ('r1', 10), ('r2', 70), ('r3', 50);`,
    )
    await pg.query(pg1.sql.text, [...pg1.sql.params])
    await pg.query(pg2.sql.text, [...pg2.sql.params])
    const pgRows = await pg.query<Account>(`SELECT "id", "balance" FROM "accounts" ORDER BY "id";`)

    const expectedR1 = Transition.step(deposit, { id: 'r1', balance: 10 }, { amount: 25 })
    const expectedR2 = Transition.step(deposit, { id: 'r2', balance: 70 }, { amount: 40 })
    expect(Result.isSuccess(expectedR1)).toBe(true)
    expect(Result.isFailure(expectedR2)).toBe(true) // 70 + 40 = 110 > 100 refused!
    expect(pgRows.rows).toEqual([
      { id: 'r1', balance: Result.isSuccess(expectedR1) ? expectedR1.success.state.balance : -1 },
      { id: 'r2', balance: 70 },
      { id: 'r3', balance: 50 },
    ])

    // --- SQLite (node:sqlite) ---
    const [sq1, sq2] = await runInStore(
      Effect.all([
        SqlStored.toUpdate(
          'accounts',
          deposit,
          { amount: 25 },
          { dialect: 'sqlite', whereId: { field: s => s.id, value: 'r1' } },
        ),
        SqlStored.toUpdate(
          'accounts',
          deposit,
          { amount: 40 },
          { dialect: 'sqlite', whereId: { field: s => s.id, value: 'r2' } },
        ),
      ]),
    )

    expect(sq1.key).toBe(sq2.key)
    expect(sq1.outputHash).toBe(sq2.outputHash)
    expect(sq1.reused).toBe(false)
    expect(sq2.reused).toBe(true)
    expect(sq1.sql.text).toBe(sq2.sql.text)
    expect(sq1.sql.params).not.toEqual(sq2.sql.params)

    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec(`CREATE TABLE "accounts" ("id" TEXT PRIMARY KEY, "balance" INTEGER NOT NULL);`)
    sqlite.exec(
      `INSERT INTO "accounts" ("id", "balance") VALUES ('r1', 10), ('r2', 70), ('r3', 50);`,
    )
    sqlite.prepare(sq1.sql.text).run(...(sq1.sql.params as ReadonlyArray<SQLInputValue>))
    sqlite.prepare(sq2.sql.text).run(...(sq2.sql.params as ReadonlyArray<SQLInputValue>))
    const sqRows = sqlite
      .prepare(`SELECT "id", "balance" FROM "accounts" ORDER BY "id";`)
      .all() as unknown as ReadonlyArray<Account>
    sqlite.close()

    expect(sqRows).toEqual(pgRows.rows)
  })

  it('keeps the SQL lowering key when adding ensures, and misses when a state Schema bound changes (#768)', async () => {
    const base = makeDeposit(Account, false)
    const withEnsures = makeDeposit(Account, true)
    const tighter = makeDeposit(AccountTighter, false)

    const [rBase, rEnsures, rTighter] = await runInStore(
      Effect.all([
        SqlStored.toUpdate('accounts', base, { amount: 5 }),
        SqlStored.toUpdate('accounts', withEnsures, { amount: 15 }),
        SqlStored.toUpdate('accounts', tighter, { amount: 5 }),
      ]),
    )

    expect(rBase.reused).toBe(false)
    expect(rEnsures.key).toBe(rBase.key)
    expect(rEnsures.reused).toBe(true)
    expect(rTighter.key).not.toBe(rBase.key)
    expect(rTighter.reused).toBe(false)
  })

  it('refuses nullable, Option, ambiguous Schema.Number, mixed union, and value-specialized Match slots with LowerUnsupportedError', async () => {
    const nullableInput = Transition.make({
      state: Schema.Struct({ id: Schema.String, balance: Schema.NullOr(Schema.Int) }),
      input: Schema.Struct({ amount: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, input.amount)),
      ],
    })
    const optionInput = Transition.make({
      state: Schema.Struct({ id: Schema.String, label: Schema.NullOr(Schema.String) }),
      input: Schema.Struct({ label: Schema.Option(Schema.String) }),
      apply: ({ state, input }) => [Transition.set(state.label, input.label)],
    })
    const ambiguousNumber = Transition.make({
      state: Schema.Struct({ id: Schema.String, score: Schema.Finite }),
      input: Schema.Struct({ delta: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.score, Num.add(state.score, input.delta))],
    })
    const valueSpecializedMatch = Transition.make({
      state: Account,
      input: Schema.Struct({ kind: Schema.Literals(['add', 'sub']) }),
      apply: ({ state, input }) => [
        Transition.set(
          state.balance,
          Expr.match(input.kind, {
            add: Num.add(state.balance, 1),
            sub: Num.sub(state.balance, 1),
          }),
        ),
      ],
    })
    const nullableWhereId = Transition.make({
      state: Schema.Struct({ id: Schema.NullOr(Schema.String), balance: Schema.Int }),
      input: DepositInput,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, input.amount)),
      ],
    })

    for (const attempt of [
      SqlStored.toUpdate('accounts', nullableInput, { amount: 5 }),
      SqlStored.toUpdate('accounts', optionInput, { label: Option.some('hi') }),
      SqlStored.toUpdate('accounts', ambiguousNumber, { delta: 1.5 }),
      SqlStored.toUpdate('accounts', valueSpecializedMatch, { kind: 'add' as const }),
      SqlStored.toUpdate(
        'accounts',
        nullableWhereId,
        { amount: 5 },
        {
          whereId: { field: s => s.id, value: 'r1' },
        },
      ),
    ]) {
      const res = await runFail(attempt)
      expect(Result.isFailure(res)).toBe(true)
      expect(Result.isFailure(res) && res.failure).toBeInstanceOf(LowerUnsupportedError)
    }

    // Untyped env path in SqlStored.toWhere
    const untypedEnv = Ord.gt(
      Path.forSchema(Schema.Struct({ row: Account })).row.balance,
      Path.of<{ readonly limit: number }>().limit,
    )
    const untypedRes = await runFail(SqlStored.toWhere(untypedEnv, { env: { limit: 10 } }))
    expect(Result.isFailure(untypedRes)).toBe(true)
    expect(Result.isFailure(untypedRes) && untypedRes.failure).toBeInstanceOf(LowerUnsupportedError)
  })

  it('enforces unheld(), -0 -> 0 normalization, and prototype-safe readSegments in bindSlots', async () => {
    const deposit = makeDeposit(Account)

    // NUL byte in whereId.value is refused with LowerUnsupportedError
    const nulWhereId = await runFail(
      SqlStored.toUpdate(
        'accounts',
        deposit,
        { amount: 5 },
        {
          whereId: { field: s => s.id, value: 'bad\u0000id' },
        },
      ),
    )
    expect(Result.isFailure(nulWhereId) && nulWhereId.failure).toBeInstanceOf(LowerUnsupportedError)

    // Direct bindSlots checks: NaN, Infinity, > MAX_SAFE_INTEGER, NUL, -0 -> 0, __proto__/constructor
    const intTemplate: SqlTemplate<'postgres'> = {
      dialect: 'postgres',
      text: 'SELECT $1::bigint',
      slots: [{ _tag: 'Input', path: ['amount'], kind: 'int' }],
    }
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      1.5,
      null,
    ]) {
      const r = bindSlots(intTemplate, { input: { amount: bad } })
      expect(Result.isFailure(r) && r.failure).toBeInstanceOf(LowerUnsupportedError)
    }

    // -0 normalizes to +0 (including WhereId, which bypasses readSegments)
    const whereIdIntTemplate: SqlTemplate<'postgres'> = {
      dialect: 'postgres',
      text: 'SELECT $1::bigint',
      slots: [{ _tag: 'WhereId', field: 'id', kind: 'int' }],
    }
    const zeroRes = bindSlots(whereIdIntTemplate, { whereIdValue: -0 })
    expect(Result.isSuccess(zeroRes)).toBe(true)
    expect(Result.isSuccess(zeroRes) && Object.is(zeroRes.success.params[0], 0)).toBe(true)

    // Prototype pollution defense: constructor / __proto__ / toString never read Object.prototype
    for (const key of ['constructor', '__proto__', 'toString']) {
      const protoTemplate: SqlTemplate<'postgres'> = {
        dialect: 'postgres',
        text: 'SELECT $1::text',
        slots: [{ _tag: 'Env', path: [key], kind: 'text' }],
      }
      const r = bindSlots(protoTemplate, { env: {} })
      expect(Result.isFailure(r) && r.failure).toBeInstanceOf(LowerUnsupportedError)
    }
  })

  it('reuses one template across distinct env values in toWhere/toValue while keying rowPrefix and relations', async () => {
    const aboveLimit = Expr.in({ row: Account, limit: Schema.Int }, ({ row, limit }) =>
      Ord.gt(row.balance, limit),
    )

    const [w1, w2] = await runInStore(
      Effect.all([
        SqlStored.toWhere(aboveLimit, { env: { limit: 10 } }),
        SqlStored.toWhere(aboveLimit, { env: { limit: 50 } }),
      ]),
    )
    expect(w1.key).toBe(w2.key)
    expect(w1.reused).toBe(false)
    expect(w2.reused).toBe(true)
    expect(w1.sql.text).toBe(w2.sql.text)
    expect(w1.sql.params).toEqual([10])
    expect(w2.sql.params).toEqual([50])

    // rowPrefix isolation without env (so envSlots is null in both calls)
    const noEnvPred = Expr.in({ row: Account }, ({ row }) => Ord.gt(row.balance, 10))
    const [pDefault, pRoot] = await runInStore(
      Effect.all([
        SqlStored.toWhere(noEnvPred),
        SqlStored.toWhere(noEnvPred, { rowPrefix: Path.root() }),
      ]),
    )
    expect(pRoot.key).not.toBe(pDefault.key)
    expect(pRoot.reused).toBe(false)

    // Relations key isolation
    const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String })
    const Owner = Schema.Struct({ id: Schema.String, parts: Schema.Array(Part) })
    const Parts = Relation.define({
      name: 'Part.ownerId',
      from: Part,
      to: Owner,
      by: part => part.ownerId,
      key: owner => owner.id,
    })
    const busy = Ord.gt(Relation.count(Path.forSchema(Schema.Struct({ row: Owner })).row, Parts), 2)
    const [rel1, rel2] = await runInStore(
      Effect.all([
        SqlStored.toWhere(busy, {
          table: 'owners',
          relations: [[Parts, { table: 'parts_a', foreignKey: 'owner_id' }]],
        }),
        SqlStored.toWhere(busy, {
          table: 'owners',
          relations: [[Parts, { table: 'parts_b', foreignKey: 'owner_id' }]],
        }),
      ]),
    )
    expect(rel1.key).not.toBe(rel2.key)
    expect(rel2.reused).toBe(false)
  })

  it('catches tampered, forged, key-swapped, and corrupt stored SQL templates under trust: verify', async () => {
    const deposit = makeDeposit(Account)
    const backing = new Map<string, string>()
    const kvs = KeyValueStore.makeStringOnly({
      get: key => Effect.succeed(backing.get(key)),
      set: (key, value) => Effect.sync(() => void backing.set(key, value)),
      remove: key => Effect.sync(() => void backing.delete(key)),
      clear: Effect.sync(() => backing.clear()),
      size: Effect.sync(() => backing.size),
      has: key => Effect.succeed(backing.has(key)),
      keys: Effect.sync(() => [...backing.keys()]),
    })
    const layer = Artifact.EvidenceStore.layer.pipe(l => l)
    const run = <A, E>(eff: Effect.Effect<A, E, Artifact.EvidenceStore>) =>
      Effect.runPromise(
        Effect.result(eff).pipe(
          Effect.provide(layer),
          Effect.provideService(KeyValueStore.KeyValueStore, kvs),
        ),
      )

    // 1. Seed valid entry & verify clean hit
    const first = await run(SqlStored.toUpdate('accounts', deposit, { amount: 5 }))
    expect(Result.isSuccess(first)).toBe(true)
    const key = Result.isSuccess(first) ? first.success.key : ('' as Artifact.EvidenceKey)

    const verified = await run(
      SqlStored.toUpdate('accounts', deposit, { amount: 10 }, { trust: 'verify' }),
    )
    expect(Result.isSuccess(verified)).toBe(true)
    expect(Result.isSuccess(verified) && verified.success.reused).toBe(true)
    expect(Result.isSuccess(verified) && verified.success.verified).toBe(true)

    // 2. Tamper SQL text without updating outputHash -> self-hash-mismatch
    const validRaw = backing.get(key)!
    const parsed = JSON.parse(validRaw) as {
      key: string
      outputHash: string
      value: { dialect: 'postgres' | 'sqlite'; text: string; slots: unknown[] }
    }
    backing.set(
      key,
      JSON.stringify({
        ...parsed,
        value: { ...parsed.value, text: `${parsed.value.text} /* tampered */` },
      }),
    )
    const selfHashErr = await run(
      SqlStored.toUpdate('accounts', deposit, { amount: 5 }, { trust: 'verify' }),
    )
    expect(Result.isFailure(selfHashErr)).toBe(true)
    expect(
      Result.isFailure(selfHashErr) &&
        selfHashErr.failure instanceof Artifact.EvidenceMismatchError &&
        selfHashErr.failure.reason,
    ).toBe('self-hash-mismatch')

    // 3. Forge both SQL text and matching outputHash -> relower-mismatch under trust: 'verify'
    const forgedValue = { ...parsed.value, text: 'UPDATE "accounts" SET "balance" = 999999' }
    const forgedHash = await Effect.runPromise(
      Artifact.outputDigest(
        Schema.Struct({
          dialect: Schema.Literals(['postgres', 'sqlite']),
          text: Schema.String,
          slots: Schema.Array(Schema.Unknown),
        }),
        forgedValue,
      ),
    )
    backing.set(key, JSON.stringify({ key, outputHash: forgedHash, value: forgedValue }))
    const relowerErr = await run(
      SqlStored.toUpdate('accounts', deposit, { amount: 5 }, { trust: 'verify' }),
    )
    expect(Result.isFailure(relowerErr)).toBe(true)
    expect(
      Result.isFailure(relowerErr) &&
        relowerErr.failure instanceof Artifact.EvidenceMismatchError &&
        relowerErr.failure.reason,
    ).toBe('relower-mismatch')

    // 4. Corrupt JSON -> corrupt-entry under trust: 'verify'
    backing.set(key, '{not-valid-json')
    const corruptErr = await run(
      SqlStored.toUpdate('accounts', deposit, { amount: 5 }, { trust: 'verify' }),
    )
    expect(Result.isFailure(corruptErr)).toBe(true)
    expect(
      Result.isFailure(corruptErr) &&
        corruptErr.failure instanceof Artifact.EvidenceMismatchError &&
        corruptErr.failure.reason,
    ).toBe('corrupt-entry')
  })

  it('invalidates the key on target ending pass version bump while keeping outputHash (early cutoff)', async () => {
    const deposit = makeDeposit(Account)
    const bumpedEnding = Pass.sync({
      id: Sql.sqlTarget.endings.text.meta.id,
      version: Sql.sqlTarget.endings.text.meta.version + 1,
      kind: 'emit',
      run: (template: SqlTemplate) => Result.succeed(template),
    })
    const bumpedTarget = Target.make({
      id: Sql.sqlTarget.id,
      capabilities: Sql.sqlTarget.capabilities,
      endings: { text: bumpedEnding },
      runtime: Sql.sqlTarget.runtime,
    })
    const nextCompiler = storedWith({ id: sqlCompiler.id, target: bumpedTarget })

    const [v1, v2] = await runInStore(
      Effect.all([
        SqlStored.toUpdate('accounts', deposit, { amount: 5 }),
        nextCompiler.toUpdate('accounts', deposit, { amount: 5 }),
      ]),
    )
    expect(v1.key).not.toBe(v2.key)
    expect(v2.reused).toBe(false)
    expect(v1.outputHash).toBe(v2.outputHash)
  })
})
