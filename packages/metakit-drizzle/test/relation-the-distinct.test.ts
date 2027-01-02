/**
 * Kernel folds `the` and `countDistinct` across `Expr.eval`, `Relation.over`,
 * `Arr.*`, `Expr.judge` / `Expr.residualize`, `Sql` (SQLite & PGlite Postgres),
 * `Drizzle` (SQLite & PGlite Postgres), `Kept.the` / `Kept.countDistinct`,
 * and partial-row `lowerBound` soundness.
 * `pnpm mutate packages/metakit-drizzle/test/relation-the-distinct.mutations.ts`
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
  doublePrecision as pgFloat,
  integer as pgInt,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import {
  integer as sqInt,
  real as sqReal,
  sqliteTable,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import { Id } from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const PersonId = Id.make('Person', Schema.String)
const CompanyId = Id.make('Company', Schema.String)

const Person = Schema.Struct({
  id: PersonId,
  name: Schema.String,
})
type PersonRow = typeof Person.Type

const Employment = Schema.Struct({
  id: Schema.String,
  personId: PersonId,
  companyId: CompanyId,
  title: Schema.String,
  tag: Schema.NullOr(Schema.String),
  score: Schema.Int,
  rawNum: Schema.NullOr(Schema.Number),
  active: Schema.Boolean,
})
type EmploymentRow = typeof Employment.Type

const EmpsOfPerson = Relation.define({
  name: 'Employment.person',
  from: Employment,
  by: e => e.personId,
  to: Person,
  key: p => p.id,
})

const personRoot = Path.forSchema(Schema.Struct({ row: Person })).row
const listRoot = Path.forSchema(
  Schema.Struct({
    row: Person,
    employments: Schema.Array(Employment),
  }),
)

// Drizzle tables (SQLite & Postgres)
const sqPeople = sqliteTable('people', {
  id: sqText('id').primaryKey(),
  name: sqText('name').notNull(),
})
const sqEmps = sqliteTable('employments', {
  id: sqText('id').primaryKey(),
  personId: sqText('personId').notNull(),
  companyId: sqText('companyId').notNull(),
  title: sqText('title').notNull(),
  tag: sqText('tag'),
  score: sqInt('score').notNull(),
  rawNum: sqReal('rawNum'),
  active: sqInt('active', { mode: 'boolean' }).notNull(),
})

const pgPeople = pgTable('people', {
  id: pgText('id').primaryKey(),
  name: pgText('name').notNull(),
})
const pgEmps = pgTable('employments', {
  id: pgText('id').primaryKey(),
  personId: pgText('personId').notNull(),
  companyId: pgText('companyId').notNull(),
  title: pgText('title').notNull(),
  tag: pgText('tag'),
  score: pgInt('score').notNull(),
  rawNum: pgFloat('rawNum'),
  active: pgInt('active').notNull(),
})

const pid = Schema.decodeUnknownSync(PersonId)
const cid = Schema.decodeUnknownSync(CompanyId)

const peopleData: ReadonlyArray<PersonRow> = [
  { id: pid('p0'), name: 'Zero' },
  { id: pid('p1'), name: 'Ada' },
  { id: pid('p2'), name: 'Grace' },
  { id: pid('p3'), name: 'Linus' },
]

const empsData: ReadonlyArray<EmploymentRow> = [
  // p0: 0 employments
  // p1: 1 active employment
  {
    id: 'e1',
    personId: pid('p1'),
    companyId: cid('c1'),
    title: 'Staff',
    tag: 'lead',
    score: 10,
    rawNum: 1.5,
    active: true,
  },
  // p2: 3 employments across 2 distinct companies (c1, c1, c2), 1 null tag
  {
    id: 'e2',
    personId: pid('p2'),
    companyId: cid('c1'),
    title: 'Engineer',
    tag: 'core',
    score: 20,
    rawNum: 0,
    active: true,
  },
  {
    id: 'e3',
    personId: pid('p2'),
    companyId: cid('c1'),
    title: 'Advisor',
    tag: null,
    score: 30,
    rawNum: -0,
    active: true,
  },
  {
    id: 'e4',
    personId: pid('p2'),
    companyId: cid('c2'),
    title: 'Fellow',
    tag: 'core',
    score: 40,
    rawNum: 2.5,
    active: false,
  },
  // p3: 2 employments with all-null tags
  {
    id: 'e5',
    personId: pid('p3'),
    companyId: cid('c3'),
    title: 'Founder',
    tag: null,
    score: 50,
    rawNum: null,
    active: true,
  },
  {
    id: 'e6',
    personId: pid('p3'),
    companyId: cid('c3'),
    title: 'Board',
    tag: null,
    score: 60,
    rawNum: null,
    active: false,
  },
]

const evalCatch = <E, A>(expr: Expr.Expr<E, A>, env: E): A | Node.Refusal => {
  try {
    return Expr.eval(expr, env)
  } catch (err) {
    if (Node.isRefusal(err)) return err
    throw err
  }
}

const attachEmps = (p: PersonRow): PersonRow =>
  Relation.withRows(
    p,
    EmpsOfPerson,
    empsData.filter(e => e.personId === p.id),
  )

describe('Part (f): kernel folds `the` and `countDistinct`', () => {
  let sqlite: DatabaseSync
  let pg: PGlite

  beforeAll(async () => {
    sqlite = new DatabaseSync(':memory:')
    sqlite.exec(`
      CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE employments (
        id TEXT PRIMARY KEY,
        personId TEXT NOT NULL,
        companyId TEXT NOT NULL,
        title TEXT NOT NULL,
        tag TEXT,
        score INTEGER NOT NULL,
        rawNum REAL,
        active INTEGER NOT NULL
      );
    `)
    const insP = sqlite.prepare('INSERT INTO people (id, name) VALUES (?, ?)')
    for (const p of peopleData) insP.run(p.id, p.name)
    const insE = sqlite.prepare(
      'INSERT INTO employments (id, personId, companyId, title, tag, score, rawNum, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const e of empsData) {
      insE.run(e.id, e.personId, e.companyId, e.title, e.tag, e.score, e.rawNum, e.active ? 1 : 0)
    }

    pg = new PGlite()
    await pg.exec(`
      CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE employments (
        id TEXT PRIMARY KEY,
        "personId" TEXT NOT NULL,
        "companyId" TEXT NOT NULL,
        title TEXT NOT NULL,
        tag TEXT,
        score INTEGER NOT NULL,
        "rawNum" DOUBLE PRECISION,
        active BOOLEAN NOT NULL
      );
    `)
    for (const p of peopleData) {
      await pg.query('INSERT INTO people (id, name) VALUES ($1, $2)', [p.id, p.name])
    }
    for (const e of empsData) {
      await pg.query(
        'INSERT INTO employments (id, "personId", "companyId", title, tag, score, "rawNum", active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [e.id, e.personId, e.companyId, e.title, e.tag, e.score, e.rawNum, e.active],
      )
    }
  })

  afterAll(async () => {
    sqlite.close()
    await pg.close()
  })

  describe('Relation.the & Arr.the evaluation', () => {
    const theTitle = Relation.the(personRoot, EmpsOfPerson, e => e.title)
    const theActiveTitle = Relation.the(
      personRoot,
      EmpsOfPerson,
      e => e.title,
      e => e.active,
    )
    const theOver = Relation.the(
      listRoot.row,
      Relation.over(EmpsOfPerson, listRoot.employments),
      e => e.title,
    )

    it('returns null on 0 matches, value on 1 match, and refuses ambiguous on >1 matches', () => {
      expect(evalCatch(theTitle, { row: attachEmps(peopleData[0]!) })).toBeNull()
      expect(evalCatch(theTitle, { row: attachEmps(peopleData[1]!) })).toBe('Staff')
      const ambig = evalCatch(theTitle, { row: attachEmps(peopleData[2]!) })
      expect(Node.isRefusal(ambig)).toBe(true)
      if (Node.isRefusal(ambig)) expect(ambig.reason).toBe('ambiguous')

      // Filtered to 1 match: p3 has 1 active employment ('Founder')
      expect(evalCatch(theActiveTitle, { row: attachEmps(peopleData[3]!) })).toBe('Founder')
      // p2 has 2 active employments -> ambiguous
      const ambigActive = evalCatch(theActiveTitle, { row: attachEmps(peopleData[2]!) })
      expect(Node.isRefusal(ambigActive)).toBe(true)
      if (Node.isRefusal(ambigActive)) expect(ambigActive.reason).toBe('ambiguous')
    })

    it('agrees with Relation.over and Arr.the', () => {
      for (const p of peopleData) {
        const slotAns = evalCatch(theTitle, { row: attachEmps(p) })
        const listAns = evalCatch(theOver, { row: p, employments: empsData })
        if (Node.isRefusal(slotAns)) {
          expect(Node.isRefusal(listAns)).toBe(true)
          if (Node.isRefusal(listAns)) expect(listAns.reason).toBe(slotAns.reason)
        } else {
          expect(listAns).toBe(slotAns)
        }
      }

      const arrThe = Arr.the(
        listRoot.employments,
        e => e.title,
        e => Eq.is(e.id, 'e1'),
      )
      expect(evalCatch(arrThe, { row: peopleData[0]!, employments: empsData })).toBe('Staff')
      const arrAmbig = Arr.the(
        listRoot.employments,
        e => e.title,
        e => e.active,
      )
      const r = evalCatch(arrAmbig, { row: peopleData[0]!, employments: empsData })
      expect(Node.isRefusal(r)).toBe(true)
      if (Node.isRefusal(r)) expect(r.reason).toBe('ambiguous')
    })

    it('lets where refusal win over >1 matches', () => {
      const badWhere = Relation.the(
        personRoot,
        EmpsOfPerson,
        e => e.title,
        e => Ord.gt(Num.div(10, Num.sub(e.score, 20), { rounding: 'toward-zero' }), 0),
      )
      const ans = evalCatch(badWhere, { row: attachEmps(peopleData[2]!) })
      expect(Node.isRefusal(ans)).toBe(true)
      if (Node.isRefusal(ans)) expect(ans.reason).toBe('ill-typed')
    })

    it('judges ambiguous immediately even when whole: false', () => {
      const expr = Eq.is(theTitle, 'Staff')
      const partialAmbig = Relation.withRows(peopleData[2]!, EmpsOfPerson, empsData.slice(1, 3), {
        whole: false,
      })
      const vAmbig = Expr.judge(expr, { row: partialAmbig })
      expect(Verdict.isFalse(vAmbig)).toBe(true)
      if (Verdict.isFalse(vAmbig)) {
        expect(Option.isSome(vAmbig.witness)).toBe(true)
        if (Option.isSome(vAmbig.witness)) expect(vAmbig.witness.value.reason).toBe('ambiguous')
      }

      const partialOne = Relation.withRows(peopleData[1]!, EmpsOfPerson, empsData.slice(0, 1), {
        whole: false,
      })
      expect(Verdict.isUnknown(Expr.judge(expr, { row: partialOne }))).toBe(true)
    })
  })

  describe('Relation.countDistinct & Arr.countDistinct evaluation', () => {
    const distinctCos = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.companyId)
    const distinctTags = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.tag)
    const distinctRaw = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.rawNum)
    const distinctOver = Relation.countDistinct(
      listRoot.row,
      Relation.over(EmpsOfPerson, listRoot.employments),
      e => e.companyId,
    )

    it('counts distinct non-null values, normalizes -0 to 0, and returns 0 on empty/all-null', () => {
      expect(Expr.eval(distinctCos, { row: attachEmps(peopleData[0]!) })).toBe(0)
      expect(Expr.eval(distinctCos, { row: attachEmps(peopleData[1]!) })).toBe(1)
      expect(Expr.eval(distinctCos, { row: attachEmps(peopleData[2]!) })).toBe(2)
      expect(Expr.eval(distinctCos, { row: attachEmps(peopleData[3]!) })).toBe(1)

      // p2 has tags ['core', null, 'core'] -> 1; p3 has [null, null] -> 0
      expect(Expr.eval(distinctTags, { row: attachEmps(peopleData[2]!) })).toBe(1)
      expect(Expr.eval(distinctTags, { row: attachEmps(peopleData[3]!) })).toBe(0)

      // p2 has rawNum [0, -0, 2.5] -> 2 distinct (0 and 2.5)
      expect(Expr.eval(distinctRaw, { row: attachEmps(peopleData[2]!) })).toBe(2)

      // Agrees with Relation.over
      for (const p of peopleData) {
        expect(Expr.eval(distinctOver, { row: p, employments: empsData })).toBe(
          Expr.eval(distinctCos, { row: attachEmps(p) }),
        )
      }

      // Arr.countDistinct
      const arrDistinct = Arr.countDistinct(listRoot.employments, e => e.companyId)
      expect(Expr.eval(arrDistinct, { row: peopleData[0]!, employments: empsData })).toBe(3)
    })

    it('refuses NaN, ±Infinity (non-finite) and NUL byte strings (unportable)', () => {
      const badNaN = Relation.withRows(peopleData[0]!, EmpsOfPerson, [
        { ...empsData[0]!, rawNum: Number.NaN },
      ])
      const rNaN = evalCatch(distinctRaw, { row: badNaN })
      expect(Node.isRefusal(rNaN)).toBe(true)
      if (Node.isRefusal(rNaN)) expect(rNaN.reason).toBe('non-finite')

      const badInf = Relation.withRows(peopleData[0]!, EmpsOfPerson, [
        { ...empsData[0]!, rawNum: Number.POSITIVE_INFINITY },
      ])
      const rInf = evalCatch(distinctRaw, { row: badInf })
      expect(Node.isRefusal(rInf)).toBe(true)
      if (Node.isRefusal(rInf)) expect(rInf.reason).toBe('non-finite')

      const badNul = Relation.withRows(peopleData[0]!, EmpsOfPerson, [
        { ...empsData[0]!, tag: 'a\u0000b' },
      ])
      const rNul = evalCatch(distinctTags, { row: badNul })
      expect(Node.isRefusal(rNul)).toBe(true)
      if (Node.isRefusal(rNul)) expect(rNul.reason).toBe('unportable')
    })
  })

  describe('SQL (SQLite & PGlite Postgres) & Drizzle 4-way parity', () => {
    const querySqlite = (expr: Expr.Expr<{ readonly row: PersonRow }, boolean | null>) => {
      const res = Sql.toWhere(expr, {
        dialect: 'sqlite',
        table: 'people',
        relations: [[EmpsOfPerson, { table: 'employments', foreignKey: 'personId', key: 'id' }]],
      })
      expect(Result.isSuccess(res)).toBe(true)
      if (Result.isFailure(res)) throw res.failure
      const rows = sqlite
        .prepare(`SELECT id FROM people WHERE ${res.success.text} ORDER BY id`)
        .all(...res.success.params)
      return rows.map(r => String(r['id']))
    }

    const queryPg = async (expr: Expr.Expr<{ readonly row: PersonRow }, boolean | null>) => {
      const res = Sql.toWhere(expr, {
        dialect: 'postgres',
        table: 'people',
        relations: [[EmpsOfPerson, { table: 'employments', foreignKey: 'personId', key: 'id' }]],
      })
      expect(Result.isSuccess(res)).toBe(true)
      if (Result.isFailure(res)) throw res.failure
      const out = await pg.query<{ readonly id: string }>(
        `SELECT id FROM people WHERE ${res.success.text} ORDER BY id`,
        [...res.success.params],
      )
      return out.rows.map(r => r.id)
    }

    const queryDrizzleSqlite = (expr: Expr.Expr<{ readonly row: PersonRow }, boolean | null>) => {
      const db = drizzleSqlite({ client: sqlite })
      const w = Drizzle.toWhere(expr, sqPeople, {
        dialect: 'sqlite',
        relations: [
          [EmpsOfPerson, { table: sqEmps, foreignKey: sqEmps.personId, key: sqPeople.id }],
        ],
      })
      expect(Result.isSuccess(w)).toBe(true)
      if (Result.isFailure(w)) throw w.failure
      return db
        .select({ id: sqPeople.id })
        .from(sqPeople)
        .where(w.success)
        .all()
        .map(r => r.id)
        .sort()
    }

    const queryDrizzlePg = async (expr: Expr.Expr<{ readonly row: PersonRow }, boolean | null>) => {
      const db = drizzlePg({ client: pg })
      const w = Drizzle.toWhere(expr, pgPeople, {
        dialect: 'postgres',
        relations: [
          [EmpsOfPerson, { table: pgEmps, foreignKey: pgEmps.personId, key: pgPeople.id }],
        ],
      })
      expect(Result.isSuccess(w)).toBe(true)
      if (Result.isFailure(w)) throw w.failure
      const rows = await db.select({ id: pgPeople.id }).from(pgPeople).where(w.success)
      return rows.map(r => r.id).sort()
    }

    const evalIds = (expr: Expr.Expr<{ readonly row: PersonRow }, boolean | null>) =>
      peopleData
        .filter(p => evalCatch(expr, { row: attachEmps(p) }) === true)
        .map(p => p.id)
        .sort()

    it('matches across eval, SQLite, Postgres, and Drizzle for `the` and absorbing operators', async () => {
      const cases = [
        // Basic equality on `the`
        Eq.is(
          Relation.the(personRoot, EmpsOfPerson, e => e.title),
          'Staff',
        ),
        // Filtered `the` with parameter in `where` AND parameter in outer comparison (SQLite ? order)
        Eq.is(
          Relation.the(
            personRoot,
            EmpsOfPerson,
            e => e.title,
            e => Ord.gte(e.score, 50),
          ),
          'Founder',
        ),
        // Literal value arm on Postgres (tests typedArm)
        Eq.is(
          Relation.the(
            personRoot,
            EmpsOfPerson,
            () => 'only-one',
            e => Ord.lt(e.score, 15),
          ),
          'only-one',
        ),
        // Absorbing Opt.isNone(the): p0 (0 matches) is true; p2 & p3 (ambiguous) MUST NOT be true!
        Opt.isNone(Relation.the(personRoot, EmpsOfPerson, e => e.title)),
        // Absorbing Opt.getOrElse(the, 'none'): p0 -> 'none'; p2 & p3 (ambiguous) MUST NOT become 'none'!
        Eq.is(
          Opt.getOrElse(
            Relation.the(personRoot, EmpsOfPerson, e => e.title),
            'none',
          ),
          'none',
        ),
      ]

      for (const expr of cases) {
        const expected = evalIds(expr)
        expect(querySqlite(expr)).toEqual(expected)
        expect(await queryPg(expr)).toEqual(expected)
        expect(queryDrizzleSqlite(expr)).toEqual(expected)
        expect(await queryDrizzlePg(expr)).toEqual(expected)
      }
    })

    it('matches across eval, SQLite, Postgres, and Drizzle for `countDistinct`', async () => {
      const cases = [
        Ord.gte(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.companyId),
          2,
        ),
        Eq.is(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.companyId),
          0,
        ),
        Eq.is(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.tag),
          0,
        ),
        Eq.is(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.rawNum),
          2,
        ),
        Ord.gte(
          Relation.countDistinct(
            personRoot,
            EmpsOfPerson,
            e => e.companyId,
            e => Ord.gte(e.score, 20),
          ),
          2,
        ),
      ]

      for (const expr of cases) {
        const expected = evalIds(expr)
        expect(querySqlite(expr)).toEqual(expected)
        expect(await queryPg(expr)).toEqual(expected)
        expect(queryDrizzleSqlite(expr)).toEqual(expected)
        expect(await queryDrizzlePg(expr)).toEqual(expected)
      }
    })

    it('screens NaN in Postgres and NUL in SQLite for `countDistinct`', async () => {
      // Insert a row with NUL byte into SQLite for a fresh person
      sqlite.prepare('INSERT INTO people (id, name) VALUES (?, ?)').run('p_nul', 'Nul')
      sqlite
        .prepare(
          'INSERT INTO employments (id, personId, companyId, title, tag, score, rawNum, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run('e_nul', 'p_nul', 'c1', 'Bad', 'a\u0000b', 1, 1, 1)
      const tagEq = Eq.is(
        Opt.getOrElse(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.tag),
          -1,
        ),
        1,
      )
      // p_nul must NOT match 1 (NUL byte refuses)
      expect(querySqlite(tagEq)).not.toContain('p_nul')
      sqlite.prepare('DELETE FROM employments WHERE id = ?').run('e_nul')
      sqlite.prepare('DELETE FROM people WHERE id = ?').run('p_nul')

      // Insert a row with NaN into Postgres for a fresh person
      await pg.query('INSERT INTO people (id, name) VALUES ($1, $2)', ['p_nan', 'Nan'])
      await pg.query(
        'INSERT INTO employments (id, "personId", "companyId", title, tag, score, "rawNum", active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        ['e_nan', 'p_nan', 'c1', 'Bad', 'ok', 1, Number.NaN, true],
      )
      const numEq = Eq.is(
        Opt.getOrElse(
          Relation.countDistinct(personRoot, EmpsOfPerson, e => e.rawNum),
          -1,
        ),
        1,
      )
      expect(await queryPg(numEq)).not.toContain('p_nan')
      await pg.query('DELETE FROM employments WHERE id = $1', ['e_nan'])
      await pg.query('DELETE FROM people WHERE id = $1', ['p_nan'])
    })

    it('refuses non-scalar value in SQL lowering by name', () => {
      const RowWithNested = Schema.Struct({
        id: Schema.String,
        personId: PersonId,
        meta: Schema.Struct({ k: Schema.String }),
      })
      const NestedRel = Relation.define({
        name: 'Nested.person',
        from: RowWithNested,
        by: r => r.personId,
        to: Person,
        key: p => p.id,
      })
      const badThe = Opt.isNone(Relation.the(personRoot, NestedRel, r => r.meta))
      const res = Sql.toWhere(badThe, {
        dialect: 'postgres',
        table: 'people',
        relations: [[NestedRel, { table: 'nested', foreignKey: 'personId', key: 'id' }]],
      })
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) expect(res.failure.message).toContain('requires a scalar value')
    })
  })

  describe('Kept.the & Kept.countDistinct incremental retraction', () => {
    it('Kept.the recovers from ambiguous when one of two matching rows is removed', () => {
      const spec = Kept.the(
        Employment,
        e => e.title,
        e => e.active,
      )
      let state = Kept.initFold(spec, [])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(null))

      // Add 1st active row
      state = Kept.stepFold(state, [Kept.addedDelta('e1', empsData[0]!, 0)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue('Staff'))

      // Add 2nd active row -> ambiguous refusal
      state = Kept.stepFold(state, [Kept.addedDelta('e2', empsData[1]!, 1)])
      const ambig = Kept.foldOutcome(state)
      expect(ambig._tag).toBe('Refused')
      if (ambig._tag === 'Refused') expect(ambig.refusal.reason).toBe('ambiguous')

      // Remove 1st row -> recovers 'Engineer' in O(1) without rescanning
      state = Kept.stepFold(state, [Kept.removedDelta('e1', empsData[0]!, 0)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue('Engineer'))

      // Remove 2nd row -> back to null
      state = Kept.stepFold(state, [Kept.removedDelta('e2', empsData[1]!, 0)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(null))
    })

    it('Kept.countDistinct refcounts duplicates and recovers when a refused row is removed', () => {
      const spec = Kept.countDistinct(Employment, e => e.tag)
      let state = Kept.initFold(spec, [
        ['e2', empsData[1]!], // tag: 'core'
        ['e3', empsData[2]!], // tag: null
        ['e4', empsData[3]!], // tag: 'core'
      ])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(1))

      // Remove one 'core' -> still 1
      state = Kept.stepFold(state, [Kept.removedDelta('e2', empsData[1]!, 0)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(1))

      // Add a NUL-byte tag -> Refused('unportable')
      const badRow: EmploymentRow = { ...empsData[0]!, id: 'ebad', tag: 'x\u0000y' }
      state = Kept.stepFold(state, [Kept.addedDelta('ebad', badRow, 2)])
      const ref = Kept.foldOutcome(state)
      expect(ref._tag).toBe('Refused')
      if (ref._tag === 'Refused') expect(ref.refusal.reason).toBe('unportable')

      // Remove the bad row -> recovers to 1
      state = Kept.stepFold(state, [Kept.removedDelta('ebad', badRow, 2)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(1))

      // Remove the last 'core' -> 0
      state = Kept.stepFold(state, [Kept.removedDelta('e4', empsData[3]!, 1)])
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(0))
    })

    it('Kept.fromExpr lowers Arr.the and Arr.countDistinct', () => {
      const exprThe = Arr.the(
        listRoot.employments,
        e => e.title,
        e => Eq.is(e.id, 'e1'),
      )
      const builtThe = Kept.fromExpr(exprThe)
      expect(builtThe.pipeline._tag).toBe('FoldPipeline')

      const exprDist = Arr.countDistinct(listRoot.employments, e => e.companyId)
      const builtDist = Kept.fromExpr(exprDist)
      expect(builtDist.pipeline._tag).toBe('FoldPipeline')
    })
  })
})

describe('Part (g): partial-row lowerBound in Expr.judge & Expr.residualize', () => {
  const partialTwo = Relation.withRows(
    peopleData[2]!,
    EmpsOfPerson,
    [empsData[1]!, empsData[2]!], // 2 active rows, both companyId = c1 (1 distinct)
    { whole: false },
  )
  const partialThreeTwoDistinct = Relation.withRows(
    peopleData[2]!,
    EmpsOfPerson,
    [empsData[1]!, empsData[2]!, empsData[3]!], // 3 rows, 2 distinct companyIds (c1, c2)
    { whole: false },
  )

  it('settles count >= k, > k, < k, <= k (and symmetric) in both judge and residualize when bodyCannotRefuse holds', () => {
    const cnt = Relation.count(personRoot, EmpsOfPerson, e => e.active)
    const env = { row: partialTwo }

    // Known true: lb = 2
    for (const expr of [Ord.gte(cnt, 2), Ord.gt(cnt, 1), Ord.lte(2, cnt), Ord.lt(1, cnt)]) {
      expect(Verdict.isTrue(Expr.judge(expr, env))).toBe(true)
      const res = Path.nodeOf(Expr.residualize(expr, env))
      expect(Node.$is('Lit')(res) && res.value === true).toBe(true)
    }

    // Known false: lb = 2
    for (const expr of [Ord.lt(cnt, 2), Ord.lte(cnt, 1), Ord.gt(2, cnt), Ord.gte(1, cnt)]) {
      expect(Verdict.isFalse(Expr.judge(expr, env))).toBe(true)
      const res = Path.nodeOf(Expr.residualize(expr, env))
      expect(Node.$is('Lit')(res) && res.value === false).toBe(true)
    }

    // Must stay Unknown (never answers <= or < as True without whole: true, nor >= above lb)
    for (const expr of [Ord.gte(cnt, 3), Ord.gt(cnt, 2), Ord.lte(cnt, 2), Ord.lt(cnt, 3)]) {
      expect(Verdict.isUnknown(Expr.judge(expr, env))).toBe(true)
      const res = Path.nodeOf(Expr.residualize(expr, env))
      expect(Node.$is('Lit')(res)).toBe(false)
    }
  })

  it('settles countDistinct >= k / < k when value Schema cannot refuse (Id.make / Schema.Int)', () => {
    const distCo = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.companyId)
    const env = { row: partialThreeTwoDistinct } // lb = 2 distinct companyIds

    expect(Verdict.isTrue(Expr.judge(Ord.gte(distCo, 2), env))).toBe(true)
    expect(Verdict.isTrue(Expr.judge(Ord.gt(distCo, 1), env))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(Ord.lt(distCo, 2), env))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(Ord.lte(distCo, 1), env))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(Ord.gte(distCo, 3), env))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(Ord.lte(distCo, 2), env))).toBe(true)

    const resTrue = Path.nodeOf(Expr.residualize(Ord.gte(distCo, 2), env))
    expect(Node.$is('Lit')(resTrue) && resTrue.value === true).toBe(true)
  })

  it('soundness guard: stays Unknown on ALL FOUR comparisons when body can refuse', () => {
    // 1. count with refusable where (division by zero possible on unheld rows)
    const unsafeCount = Relation.count(personRoot, EmpsOfPerson, e =>
      Ord.gt(Num.div(100, e.score, { rounding: 'toward-zero' }), 1),
    )
    const env = { row: partialTwo }
    for (const expr of [
      Ord.gte(unsafeCount, 2),
      Ord.gt(unsafeCount, 1),
      Ord.lt(unsafeCount, 2),
      Ord.lte(unsafeCount, 1),
      // Negated < MUST NOT become True when unheld rows could refuse!
      Bool.not(Ord.lt(unsafeCount, 2)),
    ]) {
      expect(Verdict.isUnknown(Expr.judge(expr, env))).toBe(true)
      const res = Path.nodeOf(Expr.residualize(expr, env))
      expect(Node.$is('Lit')(res)).toBe(false)
    }

    // 2. countDistinct over plain Schema.String (may hold \u0000 on unheld rows)
    const unsafeTextDist = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.title)
    for (const expr of [Ord.gte(unsafeTextDist, 2), Ord.lt(unsafeTextDist, 2)]) {
      expect(Verdict.isUnknown(Expr.judge(expr, env))).toBe(true)
    }

    // 3. countDistinct over plain Schema.Number (may hold NaN on unheld rows)
    const unsafeNumDist = Relation.countDistinct(personRoot, EmpsOfPerson, e => e.rawNum)
    for (const expr of [Ord.gte(unsafeNumDist, 1), Ord.lt(unsafeNumDist, 1)]) {
      expect(Verdict.isUnknown(Expr.judge(expr, { row: partialThreeTwoDistinct }))).toBe(true)
    }
  })
})
