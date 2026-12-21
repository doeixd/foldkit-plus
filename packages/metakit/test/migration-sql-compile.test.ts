// @vitest-environment node
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'

const runProve = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(Prove.z3SolverLayer)) as Effect.Effect<A, E>)

let pg: PGlite
let sqlite: DatabaseSync

beforeAll(async () => {
  pg = await PGlite.create()
  sqlite = new DatabaseSync(':memory:')
})

afterAll(async () => {
  await pg.close()
  sqlite.close()
})

// ---------------------------------------------------------------------------
// 1. Sql.migrationPreflight / migrationUpdate / migrationSelect
// ---------------------------------------------------------------------------

describe('Sql.migration* on PGlite (Postgres) and node:sqlite (SQLite)', () => {
  const AccountV1 = Schema.Struct({
    id: Schema.Int,
    balance_dollars: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    note: Schema.NullOr(Schema.String),
  })

  const AccountV2 = Schema.Struct({
    id: Schema.Int,
    balance_cents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    label: Schema.String,
    tier: Schema.Literals(['free', 'pro']),
  })

  // Partial migration with nullable -> non-null (`note -> label`) and arithmetic scaling.
  const v1ToV2 = Migration.make({
    from: AccountV1,
    to: AccountV2,
    when: ({ from }) => Ord.lte(from.balance_dollars, 1_000),
    transform: ({ from }) =>
      Rec.make(AccountV2, {
        id: from.id,
        balance_cents: Num.mul(from.balance_dollars, 100),
        // Intentionally passes nullable `from.note` into non-null `label` to test H6 NULL preflight & screen!
        label: from.note as unknown as Expr.Expr<
          Migration.MigrationEnv<typeof AccountV1.Type>,
          string
        >,
        tier: Expr.when(Ord.gte(from.balance_dollars, 500), { then: 'pro', else: 'free' }),
      }),
  })

  const rows = [
    { id: 1, balance_dollars: 10, note: 'ok-free' }, // succeeds -> free, 1000
    { id: 2, balance_dollars: 600, note: 'ok-pro' }, // succeeds -> pro, 60000
    { id: 3, balance_dollars: 2000, note: 'guard-fail' }, // fails `when` (> 1000)
    { id: 4, balance_dollars: 50, note: null }, // fails `toSchema` non-null `label` (H6)
    { id: 5, balance_dollars: -5, note: 'bad-from' }, // fails `fromSchema` (>= 0) & `toSchema` (>= 0)
  ] as const

  it('agrees row-for-row with Migration.run on Postgres (PGlite)', async () => {
    await pg.exec(`
      CREATE TABLE accounts_v1 (
        id INTEGER PRIMARY KEY,
        balance_dollars INTEGER,
        note TEXT
      );
    `)
    for (const r of rows) {
      await pg.query('INSERT INTO accounts_v1 (id, balance_dollars, note) VALUES ($1, $2, $3)', [
        r.id,
        r.balance_dollars,
        r.note,
      ])
    }

    const expectedOk = new Map<number, typeof AccountV2.Type>()
    const expectedFail = new Set<number>()
    for (const r of rows) {
      const ran = Migration.run(v1ToV2, r as typeof AccountV1.Type)
      if (Result.isSuccess(ran)) expectedOk.set(r.id, ran.success)
      else expectedFail.add(r.id)
    }
    expect([...expectedOk.keys()].sort()).toEqual([1, 2])
    expect([...expectedFail].sort()).toEqual([3, 4, 5])

    const preflight = Result.getOrThrow(
      Sql.migrationPreflight('accounts_v1', v1ToV2, { dialect: 'postgres' }),
    )
    const badRows = await pg.query<{ id: number }>(preflight.text, [...preflight.params])
    expect(badRows.rows.map(r => r.id).sort()).toEqual([...expectedFail].sort())

    const select = Result.getOrThrow(
      Sql.migrationSelect('accounts_v1', v1ToV2, { dialect: 'postgres' }),
    )
    const migrated = await pg.query<typeof AccountV2.Type>(select.text, [...select.params])
    expect(migrated.rows.map(r => r.id).sort()).toEqual([...expectedOk.keys()].sort())
    for (const row of migrated.rows) {
      expect(row).toEqual(expectedOk.get(row.id))
    }
  })

  it('agrees row-for-row with Migration.run on SQLite (node:sqlite)', () => {
    sqlite.exec(`
      CREATE TABLE accounts_v1 (
        id INTEGER PRIMARY KEY,
        balance_dollars INTEGER,
        note TEXT
      );
    `)
    const insert = sqlite.prepare(
      'INSERT INTO accounts_v1 (id, balance_dollars, note) VALUES (?, ?, ?)',
    )
    for (const r of rows) insert.run(r.id, r.balance_dollars, r.note)

    const preflight = Result.getOrThrow(
      Sql.migrationPreflight('accounts_v1', v1ToV2, { dialect: 'sqlite' }),
    )
    const badRows = sqlite
      .prepare(preflight.text)
      .all(...(preflight.params as ReadonlyArray<SQLInputValue>)) as unknown as ReadonlyArray<{
      id: number
    }>
    expect(badRows.map(r => r.id).sort()).toEqual([3, 4, 5])

    const select = Result.getOrThrow(
      Sql.migrationSelect('accounts_v1', v1ToV2, { dialect: 'sqlite' }),
    )
    const migrated = sqlite
      .prepare(select.text)
      .all(...(select.params as ReadonlyArray<SQLInputValue>)) as unknown as ReadonlyArray<
      typeof AccountV2.Type
    >
    expect(migrated).toEqual([
      { id: 1, balance_cents: 1000, label: 'ok-free', tier: 'free' },
      { id: 2, balance_cents: 60000, label: 'ok-pro', tier: 'pro' },
    ])
  })

  it('migrationUpdate enforces toSchema fit screen atomically in WHERE on Postgres and SQLite', async () => {
    const RowV1 = Schema.Struct({
      id: Schema.Int,
      score: Schema.Int,
      tag: Schema.NullOr(Schema.String),
    })
    const RowV2 = Schema.Struct({
      id: Schema.Int,
      score: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
      tag: Schema.Literals(['A', 'B']),
    })
    const bump = Migration.make({
      from: RowV1,
      to: RowV2,
      transform: ({ from }) =>
        Migration.carry(from, RowV2, {
          score: Num.add(from.score, 10),
          tag: from.tag as unknown as Expr.Expr<
            Migration.MigrationEnv<typeof RowV1.Type>,
            'A' | 'B'
          >,
        }),
    })

    // Postgres
    await pg.exec('CREATE TABLE scores (id INTEGER PRIMARY KEY, score INTEGER, tag TEXT);')
    await pg.exec(`
      INSERT INTO scores (id, score, tag) VALUES
        (1, 50, 'A'),
        (2, 95, 'B'),
        (3, 20, 'C'),
        (4, 30, NULL);
    `)
    const pgUpd = Result.getOrThrow(Sql.migrationUpdate('scores', bump, { dialect: 'postgres' }))
    expect(pgUpd.text).not.toContain('"id" =')
    await pg.query(pgUpd.text, [...pgUpd.params])
    const pgAfter = await pg.query<{ id: number; score: number; tag: string | null }>(
      'SELECT id, score, tag FROM scores ORDER BY id',
    )
    // Only row 1 satisfies score+10 <= 100 and tag in ('A','B') and tag IS NOT NULL.
    expect(pgAfter.rows).toEqual([
      { id: 1, score: 60, tag: 'A' },
      { id: 2, score: 95, tag: 'B' },
      { id: 3, score: 20, tag: 'C' },
      { id: 4, score: 30, tag: null },
    ])

    // SQLite
    sqlite.exec('CREATE TABLE scores (id INTEGER PRIMARY KEY, score INTEGER, tag TEXT);')
    sqlite.exec(`
      INSERT INTO scores (id, score, tag) VALUES
        (1, 50, 'A'),
        (2, 95, 'B'),
        (3, 20, 'C'),
        (4, 30, NULL);
    `)
    const sqUpd = Result.getOrThrow(Sql.migrationUpdate('scores', bump, { dialect: 'sqlite' }))
    sqlite.prepare(sqUpd.text).run(...(sqUpd.params as ReadonlyArray<SQLInputValue>))
    const sqAfter = sqlite.prepare('SELECT id, score, tag FROM scores ORDER BY id').all()
    expect(sqAfter).toEqual([
      { id: 1, score: 60, tag: 'A' },
      { id: 2, score: 95, tag: 'B' },
      { id: 3, score: 20, tag: 'C' },
      { id: 4, score: 30, tag: null },
    ])
  })

  it('refuses Schema.Redacted reads/writes with LowerUnsupportedError', () => {
    const WithSecret = Schema.Struct({
      id: Schema.Int,
      token: Schema.Redacted(Schema.String),
    })
    const keepSecret = Migration.make({
      from: WithSecret,
      to: WithSecret,
      transform: ({ from }) =>
        Rec.make(WithSecret, {
          id: Num.add(from.id, 1),
          token: from.token,
        }),
    })

    const preRes = Sql.migrationPreflight('secrets', keepSecret)
    const updRes = Sql.migrationUpdate('secrets', keepSecret)
    const selRes = Sql.migrationSelect('secrets', keepSecret)
    expect(Result.isFailure(preRes)).toBe(true)
    expect(Result.isFailure(updRes)).toBe(true)
    expect(Result.isFailure(selRes)).toBe(true)
    if (Result.isFailure(preRes)) expect(preRes.failure.message).toMatch(/redacted/i)
    if (Result.isFailure(updRes)) expect(updRes.failure.message).toMatch(/redacted/i)
    if (Result.isFailure(selRes)) expect(selRes.failure.message).toMatch(/redacted/i)
  })

  it('migrationPreflight catches invalid fromSchema rows even when transform output fits toSchema', () => {
    const StrictFrom = Schema.Struct({
      id: Schema.Int,
      v: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const LooseTo = Schema.Struct({ id: Schema.Int, v: Schema.Int })
    const constZero = Migration.make({
      from: StrictFrom,
      to: LooseTo,
      transform: ({ from }) => Rec.make(LooseTo, { id: from.id, v: 0 }),
    })
    sqlite.exec('CREATE TABLE from_only (id INTEGER PRIMARY KEY, v INTEGER);')
    sqlite.exec('INSERT INTO from_only (id, v) VALUES (1, 10), (2, -5);')
    const preflight = Result.getOrThrow(
      Sql.migrationPreflight('from_only', constZero, { dialect: 'sqlite' }),
    )
    const bad = sqlite
      .prepare(preflight.text)
      .all(...(preflight.params as ReadonlyArray<SQLInputValue>)) as unknown as ReadonlyArray<{
      id: number
    }>
    expect(bad.map(r => r.id)).toEqual([2])
  })

  it('migrationPreflightPartial reports omitted checks while migrationPreflight refuses them', () => {
    const From = Schema.Struct({ code: Schema.String })
    const To = Schema.Struct({ code: Schema.String.check(Schema.isPattern(/^[A-Z]+$/)) })
    const m = Migration.make({
      from: From,
      to: To,
      transform: ({ from }) => Rec.make(To, { code: from.code }),
    })
    expect(Result.isFailure(Sql.migrationPreflight('codes', m, { dialect: 'sqlite' }))).toBe(true)
    const partial = Result.getOrThrow(
      Sql.migrationPreflightPartial('codes', m, { dialect: 'sqlite' }),
    )
    expect(partial.omitted.length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// 2. Compile.migration
// ---------------------------------------------------------------------------

describe('Compile.migration agrees with Migration.run', () => {
  const V1 = Schema.Struct({
    id: Schema.String,
    amount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    note: Schema.NullOr(Schema.String),
  })

  const V2 = Schema.Struct({
    id: Schema.String,
    cents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    note: Schema.Option(Schema.String),
    currency: Schema.Literals(['USD', 'EUR']),
  })

  const withSupplied = Migration.make({
    from: V1,
    to: V2,
    supplied: { defaultCurrency: Schema.Literals(['USD', 'EUR']) },
    when: ({ from }) => Ord.lte(from.amount, 10_000),
    transform: ({ from, supplied }) =>
      Rec.make(V2, {
        id: from.id,
        cents: Num.mul(from.amount, 100),
        note: from.note,
        currency: supplied.defaultCurrency,
      }),
  })

  it('produces a standalone ES module and matches Migration.run outcomes', () => {
    const compiled = Compile.migration(withSupplied)
    expect(Compile.isCompiled(compiled)).toBe(true)
    const src = Compile.source(compiled)
    expect(src).toContain('@doeixd/metakit/lowered')
    expect(src).not.toContain('effect')

    const ok = compiled({ id: 'a1', amount: 25, note: 'hi' }, { defaultCurrency: 'USD' })
    const refOk = Result.getOrThrow(
      Migration.run(withSupplied, { id: 'a1', amount: 25, note: 'hi' }, { defaultCurrency: 'USD' }),
    )
    // Run in this process it builds the Effect `Option` `Migration.run` builds.
    expect(ok).toStrictEqual({
      ok: true,
      value: { id: 'a1', cents: 2500, note: Option.some('hi'), currency: 'USD' },
    })
    expect(refOk.cents).toBe(2500)
    expect(Option.getOrNull(refOk.note)).toBe('hi')

    const okNull = compiled({ id: 'a2', amount: 0, note: null }, { defaultCurrency: 'EUR' })
    expect(okNull).toStrictEqual({
      ok: true,
      value: { id: 'a2', cents: 0, note: Option.none(), currency: 'EUR' },
    })

    // Guard failure
    const guardFail = compiled({ id: 'a3', amount: 99_999, note: null }, { defaultCurrency: 'USD' })
    expect(guardFail).toEqual({ ok: false, why: { _tag: 'Guard', answer: false } })
    expect(
      Result.isFailure(
        Migration.run(
          withSupplied,
          { id: 'a3', amount: 99_999, note: null },
          { defaultCurrency: 'USD' },
        ),
      ),
    ).toBe(true)

    // Invalid from
    const badFrom = compiled({ id: 'a4', amount: -1, note: null }, { defaultCurrency: 'USD' })
    expect(badFrom).toEqual({
      ok: false,
      why: { _tag: 'State', at: [{ _tag: 'Field', name: 'amount' }] },
    })

    // Invalid supplied
    const badSup = compiled(
      { id: 'a5', amount: 1, note: null },
      { defaultCurrency: 'JPY' as 'USD' },
    )
    expect(badSup).toEqual({ ok: false, why: { _tag: 'Supplied' } })
  })

  it('enforces read-once getter isolation on both from and supplied', () => {
    const SimpleV1 = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
    const SimpleV2 = Schema.Struct({
      n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      k: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const m = Migration.make({
      from: SimpleV1,
      to: SimpleV2,
      supplied: { k: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) },
      when: ({ from }) => Ord.lte(from.n, 10),
      transform: ({ from, supplied }) => Rec.make(SimpleV2, { n: from.n, k: supplied.k }),
    })
    const compiled = Compile.migration(m)

    let fromReads = 0
    const trickyFrom = {
      get n() {
        fromReads++
        return fromReads === 1 ? 5 : 999
      },
    }
    let supReads = 0
    const trickySup = {
      get k() {
        supReads++
        return supReads === 1 ? 3 : -100
      },
    }
    // `taken` rejects getters as non-data (`Input`/`Supplied` or reads once); both `Migration.run` and `Compile.migration` reject non-data getters.
    const compiledRes = compiled(trickyFrom as typeof SimpleV1.Type, trickySup as { k: number })
    const refRes = Migration.run(m, trickyFrom as typeof SimpleV1.Type, trickySup as { k: number })
    expect(compiledRes.ok).toBe(false)
    expect(Result.isFailure(refRes)).toBe(true)
    expect(fromReads).toBeLessThanOrEqual(1)
    expect(supReads).toBeLessThanOrEqual(1)
  })

  it('rebuilds KeyedTable HoldPlan targets and refuses duplicate keys', () => {
    const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const From = Schema.Struct({ items: Schema.Array(Item) })
    const To = Schema.Struct({ items: Arr.keyed(Item, row => row.id) })
    const toKeyed = Migration.make({
      from: From,
      to: To,
      transform: ({ from }) => Rec.make(To, { items: from.items }),
    })
    const compiled = Compile.migration(toKeyed)

    const good = compiled({
      items: [
        { id: 'x', qty: 1 },
        { id: 'y', qty: 2 },
      ],
    })
    expect(good.ok).toBe(true)

    const dup = compiled({
      items: [
        { id: 'x', qty: 1 },
        { id: 'x', qty: 2 },
      ],
    })
    const refDup = Migration.run(toKeyed, {
      items: [
        { id: 'x', qty: 1 },
        { id: 'x', qty: 2 },
      ],
    })
    expect(dup.ok).toBe(false)
    expect(Result.isFailure(refDup)).toBe(true)
    if (!dup.ok && Result.isFailure(refDup)) {
      expect(dup.why._tag).toBe(refDup.failure.why._tag)
    }

    // Target Schema refinement failure -> Invalid in both Compile.migration and Migration.run
    const Pos = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
    const AnyInt = Schema.Struct({ n: Schema.Int })
    const subOne = Migration.make({
      from: AnyInt,
      to: Pos,
      transform: ({ from }) => Rec.make(Pos, { n: Num.sub(from.n, 1) }),
    })
    const compiledSub = Compile.migration(subOne)
    const inv = compiledSub({ n: 0 })
    const refInv = Migration.run(subOne, { n: 0 })
    expect(inv.ok).toBe(false)
    expect(Result.isFailure(refInv)).toBe(true)
    if (!inv.ok && Result.isFailure(refInv)) {
      expect(inv.why._tag).toBe('Invalid')
      expect(refInv.failure.why._tag).toBe('Invalid')
    }
  })
})

// ---------------------------------------------------------------------------
// 3. Prove.diffDirection
// ---------------------------------------------------------------------------

describe('Prove.diffDirection across Expr, Transition, Fn, Machine, and Migration', () => {
  const State = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
  const Input = Schema.Struct({ delta: Schema.Int })

  it('classifies changed Expr (with and without schemas), Transition, Fn, and Migration', async () => {
    const ExprEnv = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
    const exprBefore = Expr.in({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }, ({ n }) =>
      Ord.gte(n, 10),
    )
    const exprAfter = Expr.in({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }, ({ n }) =>
      Ord.gte(n, 5),
    ) // weaker

    const trBefore = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Ord.gte(state.n, 5),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
    })
    const trAfter = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Ord.gte(state.n, 20), // stronger
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
    })

    const fnBefore = Fn.params({ x: Schema.Int })
      .where(({ x }) => Ord.gte(x, 0))
      .returns(Schema.Int)
      .body(({ x }) => Num.add(x, 1))
    const fnAfter = Fn.params({ x: Schema.Int })
      .where(({ x }) => Ord.gte(x, 10)) // stronger
      .returns(Schema.Int)
      .body(({ x }) => Num.add(x, 1))

    const V2 = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
    const migBefore = Migration.make({
      from: State,
      to: V2,
      when: ({ from }) => Ord.lte(from.n, 100),
      transform: ({ from }) => Rec.make(V2, { n: from.n }),
    })
    const migAfter = Migration.make({
      from: State,
      to: V2,
      when: ({ from }) => Ord.lte(from.n, 200), // weaker
      transform: ({ from }) => Rec.make(V2, { n: from.n }),
    })

    const mBefore = Machine.make({ state: State, transitions: { Bump: trBefore } })
    const mAfter = Machine.make({ state: State, transitions: { Bump: trAfter } })

    const BeforeRefs = Kit.refs('DiffTest', {
      withSchema: exprBefore,
      noSchema: exprBefore,
      bump: trBefore,
      inc: fnBefore,
      counter: mBefore,
      v1: migBefore,
    })
    const AfterRefs = Kit.refs('DiffTest', {
      withSchema: exprAfter,
      noSchema: exprAfter,
      bump: trAfter,
      inc: fnAfter,
      counter: mAfter,
      v1: migAfter,
    })

    const beforeEntries: ReadonlyArray<Tooling.DefinitionEntry> = [
      Tooling.Definition.expr(BeforeRefs.withSchema),
      Tooling.Definition.expr(BeforeRefs.noSchema),
      Tooling.Definition.transition(BeforeRefs.bump),
      Tooling.Definition.fn(BeforeRefs.inc),
      Tooling.Definition.machine(BeforeRefs.counter),
      Tooling.Definition.migration(BeforeRefs.v1),
    ]
    const afterEntries: ReadonlyArray<Tooling.DefinitionEntry> = [
      Tooling.Definition.expr(AfterRefs.withSchema),
      Tooling.Definition.expr(AfterRefs.noSchema),
      Tooling.Definition.transition(AfterRefs.bump),
      Tooling.Definition.fn(AfterRefs.inc),
      Tooling.Definition.machine(AfterRefs.counter),
      Tooling.Definition.migration(AfterRefs.v1),
    ]

    const report = await runProve(
      Prove.diffDirection(beforeEntries, afterEntries, {
        schemas: new Map([[BeforeRefs.withSchema.address, ExprEnv]]),
      }),
    )

    const byId = new Map(report.directions.map(d => [d.id, d]))
    expect(byId.get(BeforeRefs.withSchema.address)?.direction._tag).toBe('Weaker')
    const noSchemaDir = byId.get(BeforeRefs.noSchema.address)?.direction
    expect(noSchemaDir?._tag).toBe('Unknown')
    if (noSchemaDir?._tag === 'Unknown') {
      expect(noSchemaDir.reason).toBe('no-schema')
    }
    expect(byId.get(BeforeRefs.bump.address)?.direction._tag).toBe('Stronger')
    expect(byId.get(BeforeRefs.inc.address)?.direction._tag).toBe('Stronger')
    expect(byId.get(BeforeRefs.counter.address)?.direction._tag).toBe('Equal')
    expect(byId.get(BeforeRefs.counter.address)?.details['arm:Bump']?._tag).toBe('Stronger')
    expect(byId.get(BeforeRefs.v1.address)?.direction._tag).toBe('Weaker')
  })
})

// ---------------------------------------------------------------------------
// 4. migrationHashes, reversibleMigrationContract, machineMigrationHashes
// ---------------------------------------------------------------------------

describe('migration content hashes', () => {
  const V1 = Schema.Struct({ n: Schema.Int })
  const V2 = Schema.Struct({ n: Schema.Int })

  it('is deterministic and isolates ensures to contract hash only', async () => {
    const build = (withEnsures: boolean) =>
      withEnsures
        ? Migration.make({
            from: V1,
            to: V2,
            transform: ({ from }) => Rec.make(V2, { n: Num.add(from.n, 1) }),
            ensures: ({ from, to }) => Eq.is(to.n, Num.add(from.n, 1)),
          })
        : Migration.make({
            from: V1,
            to: V2,
            transform: ({ from }) => Rec.make(V2, { n: Num.add(from.n, 1) }),
          })

    const h1 = await Effect.runPromise(Artifact.migrationHashes(build(false)))
    const h2 = await Effect.runPromise(Artifact.migrationHashes(build(false)))
    const h3 = await Effect.runPromise(Artifact.migrationHashes(build(true)))

    expect(h1).toEqual(h2)
    expect(h3.executable).toBe(h1.executable)
    expect(h3.contract).not.toBe(h1.contract)
  })

  it('hashes reversible migrations and machine migrations with commutes isolated to contract', async () => {
    const up = Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Rec.make(V2, { n: Num.add(from.n, 1) }),
    })
    const down = Migration.make({
      from: V2,
      to: V1,
      transform: ({ from }) => Rec.make(V1, { n: Num.sub(from.n, 1) }),
    })
    const revPlain = Migration.reversible({ up, down })
    const revEq = Migration.reversible({
      up,
      down,
      equivalence: ({ before, after }) => Eq.is(before.n, after.n),
    })
    const r1 = await Effect.runPromise(Artifact.reversibleMigrationContract(revPlain))
    const r2 = await Effect.runPromise(Artifact.reversibleMigrationContract(revEq))
    expect(r1.hash).not.toBe(r2.hash)

    const bump = Transition.make({
      state: V1,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const m1 = Machine.make({ state: V1, transitions: { Bump: bump } })
    const m2 = Machine.make({ state: V2, transitions: { Bump: bump } })
    const mmNoCommute = Migration.machine({
      from: m1,
      to: m2,
      state: up,
      commands: ({ from, to }) => [Migration.keep(from.Bump, to.Bump)],
    })
    const mmCommute = Migration.machine({
      from: m1,
      to: m2,
      state: up,
      commands: ({ from, to }) => [Migration.keep(from.Bump, to.Bump, { commutes: true })],
    })
    const mh1 = await Effect.runPromise(Artifact.machineMigrationHashes(mmNoCommute))
    const mh2 = await Effect.runPromise(Artifact.machineMigrationHashes(mmCommute))
    expect(mh2.executable).toBe(mh1.executable)
    expect(mh2.contract).not.toBe(mh1.contract)
  })

  it('indexes Definition.migration in Tooling.manifest and Tooling.semanticDiff', async () => {
    const mA = Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Rec.make(V2, { n: Num.add(from.n, 1) }),
    })
    const mB = Migration.make({
      from: V1,
      to: V2,
      transform: ({ from }) => Rec.make(V2, { n: Num.add(from.n, 2) }),
    })
    const refA = Kit.refs('M', { step: mA }).step
    const refB = Kit.refs('M', { step: mB }).step
    const manA = await Effect.runPromise(Tooling.manifest([Tooling.Definition.migration(refA)]))
    const manB = await Effect.runPromise(Tooling.manifest([Tooling.Definition.migration(refB)]))
    const diff = Tooling.semanticDiff(manA, manB)
    expect(diff.changed).toEqual([refA.address])
  })

  it('keep Secret helper type compiles cleanly (Redacted.make)', () => {
    expect(Redacted.value(Redacted.make('s'))).toBe('s')
  })
})
