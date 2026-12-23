/**
 * Correlated outer-row reads and 2-level nested related folds across
 * `Expr.eval`, `Expr.judge` (whole and partial), `Sql.toWhere` (SQLite &
 * PGlite Postgres), and `Drizzle.toWhere` (SQLite & PGlite Postgres).
 * `pnpm mutate packages/metakit-drizzle/test/relation-correlated.mutations.ts`
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { integer as pgInt, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer as sqInt, sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import { withRelated } from '../../metakit/src/relatedRows.js'
import * as Sql from '@doeixd/metakit/sql'

const Company = Schema.Struct({
  id: Schema.String,
  dept: Schema.String,
  minScore: Schema.Int,
})
type CompanyRow = typeof Company.Type

const Employment = Schema.Struct({
  id: Schema.String,
  companyId: Schema.String,
  dept: Schema.String,
  score: Schema.Int,
})
type EmploymentRow = typeof Employment.Type

const Task = Schema.Struct({
  id: Schema.String,
  empId: Schema.String,
  dept: Schema.String,
  weight: Schema.Int,
})
type TaskRow = typeof Task.Type

const Employee = Schema.Struct({
  id: Schema.String,
  managerId: Schema.NullOr(Schema.String),
  dept: Schema.String,
  salary: Schema.Int,
})
type EmployeeRow = typeof Employee.Type

const EmpsOfCompany = Relation.define({
  name: 'Employment.company',
  from: Employment,
  by: e => e.companyId,
  to: Company,
  key: c => c.id,
})

const TasksOfEmp = Relation.define({
  name: 'Task.emp',
  from: Task,
  by: t => t.empId,
  to: Employment,
  key: e => e.id,
})

const ReportsOfManager = Relation.define({
  name: 'Employee.manager',
  from: Employee,
  by: e => e.managerId,
  to: Employee,
  key: m => m.id,
})

const companyPath = Path.forSchema(Schema.Struct({ row: Company })).row
const empPath = Path.forSchema(Schema.Struct({ row: Employee })).row

// Drizzle schemas (SQLite & Postgres)
const sqCompanies = sqliteTable('companies', {
  id: sqText('id').primaryKey(),
  dept: sqText('dept').notNull(),
  minScore: sqInt('minScore').notNull(),
})
const sqEmployments = sqliteTable('employments', {
  id: sqText('id').primaryKey(),
  companyId: sqText('companyId').notNull(),
  dept: sqText('dept').notNull(),
  score: sqInt('score').notNull(),
})
const sqTasks = sqliteTable('tasks', {
  id: sqText('id').primaryKey(),
  empId: sqText('empId').notNull(),
  dept: sqText('dept').notNull(),
  weight: sqInt('weight').notNull(),
})
const sqEmployees = sqliteTable('employees', {
  id: sqText('id').primaryKey(),
  managerId: sqText('managerId'),
  dept: sqText('dept').notNull(),
  salary: sqInt('salary').notNull(),
})

const pgCompanies = pgTable('companies', {
  id: pgText('id').primaryKey(),
  dept: pgText('dept').notNull(),
  minScore: pgInt('minScore').notNull(),
})
const pgEmployments = pgTable('employments', {
  id: pgText('id').primaryKey(),
  companyId: pgText('companyId').notNull(),
  dept: pgText('dept').notNull(),
  score: pgInt('score').notNull(),
})
const pgTasks = pgTable('tasks', {
  id: pgText('id').primaryKey(),
  empId: pgText('empId').notNull(),
  dept: pgText('dept').notNull(),
  weight: pgInt('weight').notNull(),
})
const pgEmployees = pgTable('employees', {
  id: pgText('id').primaryKey(),
  managerId: pgText('managerId'),
  dept: pgText('dept').notNull(),
  salary: pgInt('salary').notNull(),
})

// Fixtures crafted so unqualified `"dept"`, wrong alias depth, or shadowed self-join
// columns produce different selected row sets.
const companyRows: ReadonlyArray<CompanyRow> = [
  { id: 'c1', dept: 'eng', minScore: 5 },
  { id: 'c2', dept: 'sales', minScore: 8 },
  { id: 'c3', dept: 'ops', minScore: 3 },
  { id: 'c4', dept: 'hr', minScore: 10 },
]

const employmentRows: ReadonlyArray<EmploymentRow> = [
  // c1 (dept: eng, minScore: 5): e1 matches dept & score, e2 differs on dept
  { id: 'e1', companyId: 'c1', dept: 'eng', score: 6 },
  { id: 'e2', companyId: 'c1', dept: 'sales', score: 9 },
  // c2 (dept: sales, minScore: 8): two eng employees (neither matches company.dept, both share dept)
  { id: 'e3', companyId: 'c2', dept: 'eng', score: 10 },
  { id: 'e4', companyId: 'c2', dept: 'eng', score: 9 },
  // c3 (dept: ops, minScore: 3): e5 matches company.dept, score 4
  { id: 'e5', companyId: 'c3', dept: 'ops', score: 4 },
  // c4 has no employments
]

const taskRows: ReadonlyArray<TaskRow> = [
  // e1 (c1/eng, score 6): t1 matches e1 & c1 dept, weight 10; t2 differs on dept
  { id: 't1', empId: 'e1', dept: 'eng', weight: 10 },
  { id: 't2', empId: 'e1', dept: 'ops', weight: 2 },
  // e2 (c1/sales, score 9): t3 matches e2.dept (sales) but NOT c1.dept (eng)
  { id: 't3', empId: 'e2', dept: 'sales', weight: 15 },
  // e3 (c2/eng, score 10): t4 matches e3.dept (eng) but NOT c2.dept (sales), weight 12 & 14
  { id: 't4', empId: 'e3', dept: 'eng', weight: 12 },
  { id: 't5', empId: 'e3', dept: 'eng', weight: 14 },
  // e5 (c3/ops, score 4): t6 has dept eng (neither e5 nor c3)
  { id: 't6', empId: 'e5', dept: 'eng', weight: 100 },
]

const employeeRows: ReadonlyArray<EmployeeRow> = [
  // m1 (eng, 100) -> r1 (eng, 120) -> s1 (eng, 130)
  // m2 (sales, 100) -> r2 (eng, 120) -> s2 (sales, 130)
  // m3 (ops, 150) -> r3 (ops, 90)
  { id: 'm1', managerId: null, dept: 'eng', salary: 100 },
  { id: 'r1', managerId: 'm1', dept: 'eng', salary: 120 },
  { id: 's1', managerId: 'r1', dept: 'eng', salary: 130 },
  { id: 'm2', managerId: null, dept: 'sales', salary: 100 },
  { id: 'r2', managerId: 'm2', dept: 'eng', salary: 120 },
  { id: 's2', managerId: 'r2', dept: 'sales', salary: 130 },
  { id: 'm3', managerId: null, dept: 'ops', salary: 150 },
  { id: 'r3', managerId: 'm3', dept: 'ops', salary: 90 },
]

const attachCompanies = (): ReadonlyArray<CompanyRow> =>
  companyRows.map(c => {
    const emps = employmentRows
      .filter(e => e.companyId === c.id)
      .map(e =>
        Relation.withRows(
          e,
          TasksOfEmp,
          taskRows.filter(t => t.empId === e.id),
        ),
      )
    return Relation.withRows(c, EmpsOfCompany, emps)
  })

const attachEmployees = (): ReadonlyArray<EmployeeRow> => {
  const byManager = (id: string, depth: number): ReadonlyArray<EmployeeRow> =>
    employeeRows
      .filter(e => e.managerId === id)
      .map(child =>
        depth > 0
          ? Relation.withRows(child, ReportsOfManager, byManager(child.id, depth - 1))
          : child,
      )
  return employeeRows.map(e => Relation.withRows(e, ReportsOfManager, byManager(e.id, 2)))
}

const isSqliteParam = (v: unknown): v is string | number =>
  typeof v === 'string' || typeof v === 'number'

let sqDb: DatabaseSync
let sqOrm: ReturnType<typeof drizzleSqlite>
let pgDb: PGlite
let pgOrm: ReturnType<typeof drizzlePg>

beforeAll(async () => {
  sqDb = new DatabaseSync(':memory:')
  sqDb.exec(`
    CREATE TABLE "companies" ("id" TEXT PRIMARY KEY, "dept" TEXT NOT NULL, "minScore" INTEGER NOT NULL);
    CREATE TABLE "employments" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "dept" TEXT NOT NULL, "score" INTEGER NOT NULL);
    CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "empId" TEXT NOT NULL, "dept" TEXT NOT NULL, "weight" INTEGER NOT NULL);
    CREATE TABLE "employees" ("id" TEXT PRIMARY KEY, "managerId" TEXT, "dept" TEXT NOT NULL, "salary" INTEGER NOT NULL);
  `)
  for (const r of companyRows) {
    sqDb.prepare('INSERT INTO "companies" VALUES (?, ?, ?)').run(r.id, r.dept, r.minScore)
  }
  for (const r of employmentRows) {
    sqDb
      .prepare('INSERT INTO "employments" VALUES (?, ?, ?, ?)')
      .run(r.id, r.companyId, r.dept, r.score)
  }
  for (const r of taskRows) {
    sqDb.prepare('INSERT INTO "tasks" VALUES (?, ?, ?, ?)').run(r.id, r.empId, r.dept, r.weight)
  }
  for (const r of employeeRows) {
    sqDb
      .prepare('INSERT INTO "employees" VALUES (?, ?, ?, ?)')
      .run(r.id, r.managerId, r.dept, r.salary)
  }
  sqOrm = drizzleSqlite({ client: sqDb })

  pgDb = new PGlite()
  await pgDb.exec(`
    CREATE TABLE "companies" ("id" TEXT PRIMARY KEY, "dept" TEXT NOT NULL, "minScore" INTEGER NOT NULL);
    CREATE TABLE "employments" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "dept" TEXT NOT NULL, "score" INTEGER NOT NULL);
    CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "empId" TEXT NOT NULL, "dept" TEXT NOT NULL, "weight" INTEGER NOT NULL);
    CREATE TABLE "employees" ("id" TEXT PRIMARY KEY, "managerId" TEXT, "dept" TEXT NOT NULL, "salary" INTEGER NOT NULL);
  `)
  for (const r of companyRows) {
    await pgDb.query('INSERT INTO "companies" VALUES ($1, $2, $3)', [r.id, r.dept, r.minScore])
  }
  for (const r of employmentRows) {
    await pgDb.query('INSERT INTO "employments" VALUES ($1, $2, $3, $4)', [
      r.id,
      r.companyId,
      r.dept,
      r.score,
    ])
  }
  for (const r of taskRows) {
    await pgDb.query('INSERT INTO "tasks" VALUES ($1, $2, $3, $4)', [
      r.id,
      r.empId,
      r.dept,
      r.weight,
    ])
  }
  for (const r of employeeRows) {
    await pgDb.query('INSERT INTO "employees" VALUES ($1, $2, $3, $4)', [
      r.id,
      r.managerId,
      r.dept,
      r.salary,
    ])
  }
  pgOrm = drizzlePg({ client: pgDb })
})

afterAll(async () => {
  sqDb.close()
  await pgDb.close()
})

const companySqlRelations: Sql.RelationTables = [
  [EmpsOfCompany, { table: 'employments', foreignKey: 'companyId', key: 'id' }],
  [TasksOfEmp, { table: 'tasks', foreignKey: 'empId', key: 'id' }],
]

const companySqDrizzleRelations: Drizzle.DrizzleRelations = [
  [
    EmpsOfCompany,
    { table: sqEmployments, foreignKey: sqEmployments.companyId, key: sqCompanies.id },
  ],
  [TasksOfEmp, { table: sqTasks, foreignKey: sqTasks.empId, key: sqEmployments.id }],
]

const companyPgDrizzleRelations: Drizzle.DrizzleRelations = [
  [
    EmpsOfCompany,
    { table: pgEmployments, foreignKey: pgEmployments.companyId, key: pgCompanies.id },
  ],
  [TasksOfEmp, { table: pgTasks, foreignKey: pgTasks.empId, key: pgEmployments.id }],
]

const empSqlRelations: Sql.RelationTables = [
  [ReportsOfManager, { table: 'employees', foreignKey: 'managerId', key: 'id' }],
]

const empSqDrizzleRelations: Drizzle.DrizzleRelations = [
  [
    ReportsOfManager,
    { table: sqEmployees, foreignKey: sqEmployees.managerId, key: sqEmployees.id },
  ],
]

const empPgDrizzleRelations: Drizzle.DrizzleRelations = [
  [
    ReportsOfManager,
    { table: pgEmployees, foreignKey: pgEmployees.managerId, key: pgEmployees.id },
  ],
]

const evalCompanyIds = (
  pred: Expr.Expr<{ readonly row: CompanyRow }, boolean | null>,
): ReadonlyArray<string> =>
  attachCompanies()
    .filter(row => Expr.eval(pred, { row }) === true)
    .map(r => r.id)
    .sort()

const evalEmployeeIds = (
  pred: Expr.Expr<{ readonly row: EmployeeRow }, boolean | null>,
): ReadonlyArray<string> =>
  attachEmployees()
    .filter(row => Expr.eval(pred, { row }) === true)
    .map(r => r.id)
    .sort()

const assertCompanyParity = async (
  pred: Expr.Expr<{ readonly row: CompanyRow }, boolean | null>,
  expectedIds: ReadonlyArray<string>,
) => {
  expect(evalCompanyIds(pred)).toEqual(expectedIds)

  // Expr.judge (whole)
  for (const row of attachCompanies()) {
    const v = Expr.judge(pred, { row })
    const expected = expectedIds.includes(row.id)
    expect(Verdict.isTrue(v)).toBe(expected)
    expect(Verdict.isFalse(v)).toBe(!expected)
  }

  // Sql.toWhere (SQLite)
  const sqWhere = Result.getOrThrow(
    Sql.toWhere(pred, { dialect: 'sqlite', table: 'companies', relations: companySqlRelations }),
  )
  const sqRows = sqDb
    .prepare(`SELECT "id" FROM "companies" WHERE ${sqWhere.text} ORDER BY "id"`)
    .all(...sqWhere.params.filter(isSqliteParam))
    .map(r => String(r['id']))
  expect(sqRows).toEqual(expectedIds)

  // Sql.toWhere (PGlite Postgres)
  const pgWhere = Result.getOrThrow(
    Sql.toWhere(pred, { dialect: 'postgres', table: 'companies', relations: companySqlRelations }),
  )
  const pgRows = (
    await pgDb.query<{ id: string }>(
      `SELECT "id" FROM "companies" WHERE ${pgWhere.text} ORDER BY "id"`,
      [...pgWhere.params],
    )
  ).rows.map(r => r.id)
  expect(pgRows).toEqual(expectedIds)

  // Drizzle.toWhere (SQLite)
  const drSqWhere = Result.getOrThrow(
    Drizzle.toWhere(pred, sqCompanies, { dialect: 'sqlite', relations: companySqDrizzleRelations }),
  )
  const drSqRows = sqOrm
    .select({ id: sqCompanies.id })
    .from(sqCompanies)
    .where(drSqWhere)
    .all()
    .map(r => r.id)
    .sort()
  expect(drSqRows).toEqual(expectedIds)

  // Drizzle.toWhere (PGlite Postgres)
  const drPgWhere = Result.getOrThrow(
    Drizzle.toWhere(pred, pgCompanies, {
      dialect: 'postgres',
      relations: companyPgDrizzleRelations,
    }),
  )
  const drPgRows = (await pgOrm.select({ id: pgCompanies.id }).from(pgCompanies).where(drPgWhere))
    .map(r => r.id)
    .sort()
  expect(drPgRows).toEqual(expectedIds)
}

const assertEmployeeParity = async (
  pred: Expr.Expr<{ readonly row: EmployeeRow }, boolean | null>,
  expectedIds: ReadonlyArray<string>,
) => {
  expect(evalEmployeeIds(pred)).toEqual(expectedIds)

  for (const row of attachEmployees()) {
    const v = Expr.judge(pred, { row })
    const expected = expectedIds.includes(row.id)
    expect(Verdict.isTrue(v)).toBe(expected)
    expect(Verdict.isFalse(v)).toBe(!expected)
  }

  const sqWhere = Result.getOrThrow(
    Sql.toWhere(pred, { dialect: 'sqlite', table: 'employees', relations: empSqlRelations }),
  )
  const sqRows = sqDb
    .prepare(`SELECT "id" FROM "employees" WHERE ${sqWhere.text} ORDER BY "id"`)
    .all(...sqWhere.params.filter(isSqliteParam))
    .map(r => String(r['id']))
  expect(sqRows).toEqual(expectedIds)

  const pgWhere = Result.getOrThrow(
    Sql.toWhere(pred, { dialect: 'postgres', table: 'employees', relations: empSqlRelations }),
  )
  const pgRows = (
    await pgDb.query<{ id: string }>(
      `SELECT "id" FROM "employees" WHERE ${pgWhere.text} ORDER BY "id"`,
      [...pgWhere.params],
    )
  ).rows.map(r => r.id)
  expect(pgRows).toEqual(expectedIds)

  const drSqWhere = Result.getOrThrow(
    Drizzle.toWhere(pred, sqEmployees, { dialect: 'sqlite', relations: empSqDrizzleRelations }),
  )
  const drSqRows = sqOrm
    .select({ id: sqEmployees.id })
    .from(sqEmployees)
    .where(drSqWhere)
    .all()
    .map(r => r.id)
    .sort()
  expect(drSqRows).toEqual(expectedIds)

  const drPgWhere = Result.getOrThrow(
    Drizzle.toWhere(pred, pgEmployees, { dialect: 'postgres', relations: empPgDrizzleRelations }),
  )
  const drPgRows = (await pgOrm.select({ id: pgEmployees.id }).from(pgEmployees).where(drPgWhere))
    .map(r => r.id)
    .sort()
  expect(drPgRows).toEqual(expectedIds)
}

describe('correlated outer-row reads', () => {
  it('any: qualifies outer column when inner table shares column name "dept"', async () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e => Eq.is(e.dept, companyPath.dept))
    await assertCompanyParity(pred, ['c1', 'c3'])
  })

  it('every: compares inner score against outer minScore', async () => {
    const pred = Relation.every(companyPath, EmpsOfCompany, e =>
      Ord.gte(e.score, companyPath.minScore),
    )
    // c1 (6>=5, 9>=5), c2 (10>=8, 9>=8), c3 (4>=3), c4 (vacuously true)
    await assertCompanyParity(pred, ['c1', 'c2', 'c3', 'c4'])

    const stricter = Relation.every(companyPath, EmpsOfCompany, e =>
      Ord.gt(e.score, Num.add(companyPath.minScore, 1)),
    )
    // c1: e1 score 6 is NOT > 6 -> false; c2: 10>9, 9 not >9 -> false; c3: 4 not >4 -> false; c4: empty -> true
    await assertCompanyParity(stricter, ['c4'])
  })

  it('count and sum: read outer columns in both where and value', async () => {
    const predCount = Ord.gte(
      Relation.count(companyPath, EmpsOfCompany, e => Eq.is(e.dept, companyPath.dept)),
      1,
    )
    await assertCompanyParity(predCount, ['c1', 'c3'])

    const predSum = Ord.gte(
      Relation.sum(
        companyPath,
        EmpsOfCompany,
        e => Num.add(e.score, companyPath.minScore),
        e => Eq.is(e.dept, companyPath.dept),
      ),
      10,
    )
    // c1: e1(6+5=11) >= 10 -> true; c3: e5(4+3=7) -> false
    await assertCompanyParity(predSum, ['c1'])
  })

  it('self-join: outer and inner tables are identical and share "dept" and "salary"', async () => {
    const pred = Relation.any(empPath, ReportsOfManager, r =>
      Bool.and(Eq.is(r.dept, empPath.dept), Ord.gt(r.salary, empPath.salary)),
    )
    // m1 (eng, 100) has r1 (eng, 120); r1 (eng, 120) has s1 (eng, 130)
    // m2 (sales, 100) has r2 (eng, 120) -> dept differs
    // m3 (ops, 150) has r3 (ops, 90) -> salary lower
    await assertEmployeeParity(pred, ['m1', 'r1'])
  })
})

describe('2-level nested related folds', () => {
  it('reads innermost (depth 0), parent (depth 1), and root columns simultaneously', async () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Relation.any(e, TasksOfEmp, t =>
        Bool.and(Eq.is(t.dept, e.dept), Eq.is(t.dept, companyPath.dept)),
      ),
    )
    // Only c1 -> e1 (eng) -> t1 (eng) matches all three dept columns
    await assertCompanyParity(pred, ['c1'])
  })

  it('nested count over child relation comparing depth 0 weight against depth 1 score', async () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Ord.gte(
        Relation.count(e, TasksOfEmp, t => Ord.gt(t.weight, e.score)),
        2,
      ),
    )
    // c2 -> e3 (score 10) has t4 (12) and t5 (14) -> count 2
    await assertCompanyParity(pred, ['c2'])
  })

  it('nested fold whose inner source is the root row (ofDepth === root inside nested scope)', async () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e1 =>
      Relation.any(companyPath, EmpsOfCompany, e2 =>
        Bool.and(Bool.not(Eq.is(e2.id, e1.id)), Eq.is(e2.dept, e1.dept)),
      ),
    )
    // c2 has e3 (eng) and e4 (eng) with distinct ids and same dept
    await assertCompanyParity(pred, ['c2'])
  })

  it('2-level self-join: 3 nested instances of "employees" with distinct aliases', async () => {
    const pred = Relation.any(empPath, ReportsOfManager, r1 =>
      Relation.any(r1, ReportsOfManager, r2 =>
        Bool.and(Eq.is(r2.dept, empPath.dept), Ord.gt(r2.salary, r1.salary)),
      ),
    )
    // m1 (eng) -> r1 (120) -> s1 (eng, 130): s1.dept == m1.dept & 130 > 120 -> true
    // m2 (sales) -> r2 (120) -> s2 (sales, 130): s2.dept == m2.dept & 130 > 120 -> true
    await assertEmployeeParity(pred, ['m1', 'm2'])
  })

  it('nested fold inside absorbing Bool.not exercises rowsRefusal with nested scopes', async () => {
    const pred = Bool.not(
      Relation.any(companyPath, EmpsOfCompany, e =>
        Relation.any(e, TasksOfEmp, t => Ord.gt(Num.add(t.weight, e.score), 100)),
      ),
    )
    // c3 -> e5 (4) -> t6 (100): 104 > 100 -> inner true -> not is false
    await assertCompanyParity(pred, ['c1', 'c2', 'c4'])
  })

  it('nested fold inside Opt.isNone exercises refusal lowering on nested count', async () => {
    const pred = Opt.isNone(
      Relation.any(companyPath, EmpsOfCompany, e =>
        Relation.any(e, TasksOfEmp, t => Ord.gt(Num.add(t.weight, e.score), 100)),
      ),
    )
    await assertCompanyParity(pred, [])
  })
})

describe('Expr.judge on partial correlated and nested related rows', () => {
  it('returns Unknown when outer field read by correlated body is missing', () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e => Eq.is(e.dept, companyPath.dept))
    // The judge receives partial rows; use the same relation-slot maker without a complete row type.
    const partialCompany = withRelated(
      { id: 'c1', minScore: 5 },
      EmpsOfCompany,
      [{ id: 'e1', companyId: 'c1', dept: 'eng', score: 6 }],
      true,
    )
    const v = Expr.judge(pred, { row: partialCompany })
    expect(Verdict.isUnknown(v)).toBe(true)
  })

  it('decides True on partial inner slot when a held grandchild passes, Unknown when none passes', () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Relation.any(e, TasksOfEmp, t => Eq.is(t.dept, companyPath.dept)),
    )
    const e1Passing = Relation.withRows(
      { id: 'e1', companyId: 'c1', dept: 'eng', score: 6 },
      TasksOfEmp,
      [{ id: 't1', empId: 'e1', dept: 'eng', weight: 10 }],
      { whole: false },
    )
    const cPassing = Relation.withRows({ id: 'c1', dept: 'eng', minScore: 5 }, EmpsOfCompany, [
      e1Passing,
    ])
    expect(Verdict.isTrue(Expr.judge(pred, { row: cPassing }))).toBe(true)

    const e1Failing = Relation.withRows(
      { id: 'e1', companyId: 'c1', dept: 'eng', score: 6 },
      TasksOfEmp,
      [{ id: 't2', empId: 'e1', dept: 'ops', weight: 2 }],
      { whole: false },
    )
    const cUnknown = Relation.withRows({ id: 'c1', dept: 'eng', minScore: 5 }, EmpsOfCompany, [
      e1Failing,
    ])
    expect(Verdict.isUnknown(Expr.judge(pred, { row: cUnknown }))).toBe(true)
  })

  it('decides True/False when a bound parent row is partial (missing unread fields) but holds its related slot', () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Relation.any(e, TasksOfEmp, t => Eq.is(t.dept, companyPath.dept)),
    )
    const partialParentMatch = withRelated(
      { id: 'e1', dept: 'eng' },
      TasksOfEmp,
      [{ id: 't1', empId: 'e1', dept: 'eng', weight: 10 }],
      true,
    )
    const companyMatch = withRelated(
      { id: 'c1', dept: 'eng', minScore: 5 },
      EmpsOfCompany,
      [partialParentMatch],
      true,
    )
    expect(Verdict.isTrue(Expr.judge(pred, { row: companyMatch }))).toBe(true)

    const partialParentMiss = withRelated(
      { id: 'e1', dept: 'eng' },
      TasksOfEmp,
      [{ id: 't2', empId: 'e1', dept: 'ops', weight: 2 }],
      true,
    )
    const companyMiss = withRelated(
      { id: 'c1', dept: 'eng', minScore: 5 },
      EmpsOfCompany,
      [partialParentMiss],
      true,
    )
    expect(Verdict.isFalse(Expr.judge(pred, { row: companyMiss }))).toBe(true)
  })

  it('returns Unknown when inner related slot is absent on bound parent row', () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Relation.any(e, TasksOfEmp, t => Eq.is(t.dept, companyPath.dept)),
    )
    const cMissingInner = Relation.withRows({ id: 'c1', dept: 'eng', minScore: 5 }, EmpsOfCompany, [
      { id: 'e1', companyId: 'c1', dept: 'eng', score: 6 },
    ])
    expect(Verdict.isUnknown(Expr.judge(pred, { row: cMissingInner }))).toBe(true)
  })
})

describe('Drizzle nested key ownership validation', () => {
  it('refuses a nested relation whose key column belongs to the root table instead of the parent relation table', () => {
    const pred = Relation.any(companyPath, EmpsOfCompany, e =>
      Relation.any(e, TasksOfEmp, t => Eq.is(t.dept, e.dept)),
    )
    const badRelations: Drizzle.DrizzleRelations = [
      [
        EmpsOfCompany,
        { table: sqEmployments, foreignKey: sqEmployments.companyId, key: sqCompanies.id },
      ],
      // Wrong key: sqCompanies.id instead of sqEmployments.id
      [TasksOfEmp, { table: sqTasks, foreignKey: sqTasks.empId, key: sqCompanies.id }],
    ]
    const res = Drizzle.toWhere(pred, sqCompanies, { dialect: 'sqlite', relations: badRelations })
    expect(Result.isFailure(res)).toBe(true)
    if (Result.isFailure(res)) {
      expect(res.failure.message).toContain('is not a column of its table')
    }
  })
})
