import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Id } from '@doeixd/metakit/domain'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import { relationFingerprint } from '../src/relationHash.js'

const PersonId = Id.make('Person')
const CompanyId = Id.make('Company')
const EmploymentId = Id.make('Employment')
const TenantId = Id.make('Tenant')

const Person = Schema.Struct({
  id: PersonId,
  name: Schema.String,
  managerId: Schema.NullOr(PersonId),
})

const Company = Schema.Struct({
  id: CompanyId,
  name: Schema.String,
})

const Employment = Schema.Struct({
  id: EmploymentId,
  personId: PersonId,
  companyId: CompanyId,
  title: Schema.String,
  salary: Schema.Int,
  active: Schema.Boolean,
})

const Room = Schema.Struct({
  tenantId: TenantId,
  code: Schema.String,
  label: Schema.String,
})

const Booking = Schema.Struct({
  id: Schema.String,
  tenantId: Schema.NullOr(TenantId),
  roomCode: Schema.NullOr(Schema.String),
  seats: Schema.Int,
})

const EmploymentsOfPerson = Relation.define({
  name: 'Employment.person',
  from: Employment,
  by: e => e.personId,
  to: Person,
  key: p => p.id,
})

const DirectReports = Relation.define({
  name: 'Person.manager',
  from: Person,
  by: p => p.managerId,
  to: Person,
  key: m => m.id,
})

const BookingsOfRoom = Relation.define({
  name: 'Booking.room',
  from: Booking,
  by: b => [b.tenantId, b.roomCode],
  to: Room,
  key: r => [r.tenantId, r.code],
})

const pid = (raw: string) => Id.value(PersonId, raw)
const cid = (raw: string) => Id.value(CompanyId, raw)
const eid = (raw: string) => Id.value(EmploymentId, raw)
const tid = (raw: string) => Id.value(TenantId, raw)

describe('Relation.define runtime checks & unhashable Schemas', () => {
  it('stores both endpoint Schemas, key arrays, and a unique Symbol slot', () => {
    expect(EmploymentsOfPerson._tag).toBe('Relation')
    expect(EmploymentsOfPerson.name).toBe('Employment.person')
    expect(typeof EmploymentsOfPerson.slot).toBe('symbol')
    expect(EmploymentsOfPerson.from).toBe(Employment)
    expect(EmploymentsOfPerson.to).toBe(Person)
    expect(EmploymentsOfPerson.by).toEqual(['personId'])
    expect(EmploymentsOfPerson.key).toEqual(['id'])
    expect(BookingsOfRoom.by).toEqual(['tenantId', 'roomCode'])
    expect(BookingsOfRoom.key).toEqual(['tenantId', 'code'])
  })

  it('refuses mismatched arity, mismatched scalar kind, and mismatched Id brands at runtime', () => {
    const BadChild = Schema.Struct({ a: Schema.String, b: Schema.Int })
    const BadParent = Schema.Struct({ id: Schema.String, n: Schema.Int })

    expect(() =>
      Relation.define({
        name: 'bad.arity',
        from: BadChild,
        to: BadParent,
        by: ((c: any) => [c.a, c.b]) as any,
        key: (p: any) => p.id,
      }),
    ).toThrow(/by has 2 column\(s\) but key has 1/)

    expect(() =>
      Relation.define({
        name: 'bad.kind',
        from: BadChild,
        to: BadParent,
        by: ((c: any) => c.b) as any,
        key: (p: any) => p.id,
      }),
    ).toThrow(/by field "b" \(number\) does not match key field "id" \(string\)/)

    expect(() =>
      Relation.define({
        name: 'bad.brand',
        from: Employment,
        to: Person,
        by: ((e: any) => e.companyId) as any,
        key: (p: any) => p.id,
      }),
    ).toThrow(/by field "companyId" \(Id "Company"\) does not match key field "id" \(Id "Person"\)/)

    const UnbrandedChild = Schema.Struct({ personId: Schema.String })
    expect(() =>
      Relation.define({
        name: 'bad.unbranded',
        from: UnbrandedChild,
        to: Person,
        by: ((c: any) => c.personId) as any,
        key: (p: any) => p.id,
      }),
    ).toThrow(/do not share the same Id brand/)
  })

  it('allows unhashable Schemas in memory and fails cleanly with Unhashable when hashed', () => {
    const CustomChild = Schema.Struct({
      personId: PersonId,
      note: Schema.String.check(Schema.makeFilter(s => s.length > 0)),
    })
    const CustomRel = Relation.define({
      name: 'Custom.person',
      from: CustomChild,
      by: c => c.personId,
      to: Person,
      key: p => p.id,
    })
    const $p = Path.from(Person)
    const ada = Relation.withRows({ id: pid('p1'), name: 'Ada', managerId: null }, CustomRel, [
      { personId: pid('p1'), note: 'ok' },
    ])
    expect(Expr.eval(Relation.count($p, CustomRel), ada)).toBe(1)

    const hashed = Effect.runSync(Effect.result(relationFingerprint(CustomRel)))
    expect(Result.isFailure(hashed)).toBe(true)
    if (Result.isFailure(hashed)) {
      expect(hashed.failure._tag).toBe('Unhashable')
    }
  })
})

describe('Two-layer identity: slot isolation, Node.key, and #745 SQL cache isolation', () => {
  const Parent = Schema.Struct({ id: Schema.String, name: Schema.String })
  const ChildA = Schema.Struct({ id: Schema.String, parentId: Schema.String, score: Schema.Int })
  const ChildB = Schema.Struct({
    id: Schema.String,
    parentId: Schema.String,
    label: Schema.String,
  })

  const RelA = Relation.define({
    name: 'Child.parent',
    from: ChildA,
    by: c => c.parentId,
    to: Parent,
    key: p => p.id,
  })
  const RelB = Relation.define({
    name: 'Child.parent',
    from: ChildB,
    by: c => c.parentId,
    to: Parent,
    key: p => p.id,
  })

  it('gives same-name relations distinct Symbol slots preserved across spread, eval, and judge', () => {
    expect(RelA.slot).not.toBe(RelB.slot)

    const base = { id: 'p1', name: 'Ada' }
    const withBoth = Relation.withRows(
      Relation.withRows(base, RelA, [{ id: 'a1', parentId: 'p1', score: 10 }]),
      RelB,
      [
        { id: 'b1', parentId: 'p1', label: 'x' },
        { id: 'b2', parentId: 'p1', label: 'y' },
      ],
    )
    const spreadCopy = { ...withBoth }

    const $p = Path.from(Parent)
    const countA = Relation.count($p, RelA)
    const countB = Relation.count($p, RelB)

    expect(Node.key(Path.nodeOf(countA))).not.toBe(Node.key(Path.nodeOf(countB)))
    expect(Expr.eval(countA, spreadCopy)).toBe(1)
    expect(Expr.eval(countB, spreadCopy)).toBe(2)

    // Partial parent row (name unknown): judge still resolves each relation's Symbol slot
    const partialWithBoth = Relation.withRows(
      Relation.withRows({ id: 'p1' } as typeof Parent.Type, RelA, [
        { id: 'a1', parentId: 'p1', score: 10 },
      ]),
      RelB,
      [
        { id: 'b1', parentId: 'p1', label: 'x' },
        { id: 'b2', parentId: 'p1', label: 'y' },
      ],
    )
    const judgedA = Expr.judge(Ord.gte(countA, 1), partialWithBoth)
    const judgedB = Expr.judge(Ord.gte(countB, 2), partialWithBoth)
    expect(judgedA._tag).toBe('True')
    expect(judgedB._tag).toBe('True')

    // Rows given under RelB alone are never read as RelA's: the fold refuses and says so.
    const onlyB = Relation.withRows(base, RelB, [{ id: 'b1', parentId: 'p1', label: 'x' }])
    expect(Expr.evalResult(countA, onlyB)).toMatchObject({
      failure: { detail: expect.stringContaining('another relation named "Child.parent"') },
    })
    expect(Expr.eval(countB, onlyB)).toBe(1)
  })

  it('computes distinct memoized 256-bit RelationIds and isolates SqlStored cache (#745)', () => {
    const idA1 = Effect.runSync(relationFingerprint(RelA))
    const idA2 = Effect.runSync(relationFingerprint(RelA))
    const idB = Effect.runSync(relationFingerprint(RelB))

    expect(idA1).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(idB).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(idA1).toBe(idA2)
    expect(idA1).not.toBe(idB)

    const $root = Path.from(Schema.Struct({ row: Parent }))
    const exprA = Ord.gte(Relation.count($root.row, RelA), 1)
    const exprB = Ord.gte(Relation.count($root.row, RelB), 1)

    const tableSpec = { table: 'children', foreignKey: 'parent_id' } as const
    const [r1, r2, r3, namesake] = Effect.runSync(
      Effect.gen(function* () {
        const first = yield* SqlStored.toWhere(exprA, {
          table: 'parents',
          relations: [[RelA, tableSpec]],
        })
        const second = yield* SqlStored.toWhere(exprB, {
          table: 'parents',
          relations: [[RelB, tableSpec]],
        })
        const repeat = yield* SqlStored.toWhere(exprA, {
          table: 'parents',
          relations: [[RelA, tableSpec]],
        })
        const namesake = yield* Effect.result(
          SqlStored.toWhere(exprA, {
            table: 'parents',
            relations: [[RelB, tableSpec]],
          }),
        )
        return [first, second, repeat, namesake] as const
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(r1.reused).toBe(false)
    expect(r2.reused).toBe(false)
    expect(r3.reused).toBe(true)
    expect(Result.isFailure(namesake)).toBe(true)
  })
})

describe('Relation.inverse', () => {
  it('swaps ends, memoizes involution, and supports custom names', () => {
    const inv = Relation.inverse(EmploymentsOfPerson)
    expect(inv.name).toBe('Employment.person:inverse')
    expect(inv.from).toBe(Person)
    expect(inv.to).toBe(Employment)
    expect(inv.by).toEqual(['id'])
    expect(inv.key).toEqual(['personId'])

    const back = Relation.inverse(inv)
    expect(back).toBe(EmploymentsOfPerson)
    expect(back.slot).toBe(EmploymentsOfPerson.slot)

    const custom = Relation.inverse(EmploymentsOfPerson, { name: 'Person.ofEmployment' })
    expect(custom.name).toBe('Person.ofEmployment')
    expect(custom).not.toBe(inv)
    expect(Relation.inverse(EmploymentsOfPerson)).toBe(inv)

    // Evaluate inverse over model-held list
    const Env = Schema.Struct({ emp: Employment, people: Schema.Array(Person) })
    const $ = Path.from(Env)
    const hasNamedPerson = Relation.any($.emp, Relation.over(inv, $.people), p =>
      Eq.is(p.name, 'Ada'),
    )
    expect(
      Expr.eval(hasNamedPerson, {
        emp: {
          id: eid('e1'),
          personId: pid('p1'),
          companyId: cid('c1'),
          title: 'Engineer',
          salary: 100,
          active: true,
        },
        people: [
          { id: pid('p1'), name: 'Ada', managerId: null },
          { id: pid('p2'), name: 'Grace', managerId: null },
        ],
      }),
    ).toBe(true)
  })
})

describe('Relation.over parity across slot, list, SQLite, and PGlite', () => {
  const people: ReadonlyArray<typeof Person.Type> = [
    { id: pid('p1'), name: 'Ada', managerId: null },
    { id: pid('p2'), name: 'Grace', managerId: pid('p1') },
    { id: pid('p3'), name: 'Linus', managerId: pid('p1') },
    { id: pid('p4'), name: 'Lonely', managerId: null },
  ]

  // Parallel edges: Ada has two Employment rows at the same company (c1)
  const employments: ReadonlyArray<typeof Employment.Type> = [
    {
      id: eid('e1'),
      personId: pid('p1'),
      companyId: cid('c1'),
      title: 'Staff Engineer',
      salary: 200,
      active: true,
    },
    {
      id: eid('e2'),
      personId: pid('p1'),
      companyId: cid('c1'),
      title: 'Advisor',
      salary: 50,
      active: false,
    },
    {
      id: eid('e3'),
      personId: pid('p2'),
      companyId: cid('c2'),
      title: 'Admiral',
      salary: 180,
      active: true,
    },
    {
      id: eid('e4'),
      personId: pid('p3'),
      companyId: cid('c2'),
      title: 'Maintainer',
      salary: 0,
      active: true,
    },
  ]

  let sqlite: DatabaseSync
  let pg: PGlite

  beforeAll(async () => {
    sqlite = new DatabaseSync(':memory:')
    sqlite.exec(`
      CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL, manager_id TEXT);
      CREATE TABLE employments (
        id TEXT PRIMARY KEY,
        person_id TEXT NOT NULL,
        company_id TEXT NOT NULL,
        title TEXT NOT NULL,
        salary INTEGER NOT NULL,
        active INTEGER NOT NULL
      );
    `)
    const insP = sqlite.prepare('INSERT INTO people (id, name, manager_id) VALUES (?, ?, ?)')
    for (const p of people) insP.run(p.id, p.name, p.managerId)
    const insE = sqlite.prepare(
      'INSERT INTO employments (id, person_id, company_id, title, salary, active) VALUES (?, ?, ?, ?, ?, ?)',
    )
    for (const e of employments) {
      insE.run(e.id, e.personId, e.companyId, e.title, e.salary, e.active ? 1 : 0)
    }

    pg = new PGlite()
    await pg.exec(`
      CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL, manager_id TEXT);
      CREATE TABLE employments (
        id TEXT PRIMARY KEY,
        person_id TEXT NOT NULL,
        company_id TEXT NOT NULL,
        title TEXT NOT NULL,
        salary INTEGER NOT NULL,
        active BOOLEAN NOT NULL
      );
    `)
    for (const p of people) {
      await pg.query('INSERT INTO people (id, name, manager_id) VALUES ($1, $2, $3)', [
        p.id,
        p.name,
        p.managerId,
      ])
    }
    for (const e of employments) {
      await pg.query(
        'INSERT INTO employments (id, person_id, company_id, title, salary, active) VALUES ($1, $2, $3, $4, $5, $6)',
        [e.id, e.personId, e.companyId, e.title, e.salary, e.active],
      )
    }
  })

  afterAll(async () => {
    sqlite.close()
    await pg.close()
  })

  it('agrees across slot, Relation.over list, SQLite, and PGlite for all folds and self-relations', async () => {
    const $p = Path.from(Schema.Struct({ row: Person })).row
    const Env = Schema.Struct({
      person: Person,
      employments: Schema.Array(Employment),
      people: Schema.Array(Person),
    })
    const $env = Path.from(Env)
    const empsOver = Relation.over(EmploymentsOfPerson, $env.employments)
    const reportsOver = Relation.over(DirectReports, $env.people)

    const cases: ReadonlyArray<{
      readonly name: string
      readonly slotExpr: Expr.Expr<{ readonly row: typeof Person.Type }, unknown>
      readonly listExpr: Expr.Expr<typeof Env.Type, unknown>
      readonly isBool?: boolean
    }> = [
      {
        name: 'count all employments (parallel edges + empty)',
        slotExpr: Relation.count($p, EmploymentsOfPerson),
        listExpr: Relation.count($env.person, empsOver),
      },
      {
        name: 'count active employments',
        slotExpr: Relation.count($p, EmploymentsOfPerson, e => e.active),
        listExpr: Relation.count($env.person, empsOver, e => e.active),
      },
      {
        name: 'any active employment',
        slotExpr: Relation.any($p, EmploymentsOfPerson, e => e.active),
        listExpr: Relation.any($env.person, empsOver, e => e.active),
        isBool: true,
      },
      {
        name: 'every employment active (vacuously true on empty, false on mixed)',
        slotExpr: Relation.every($p, EmploymentsOfPerson, e => e.active),
        listExpr: Relation.every($env.person, empsOver, e => e.active),
        isBool: true,
      },
      {
        name: 'sum salary',
        slotExpr: Relation.sum($p, EmploymentsOfPerson, e => e.salary),
        listExpr: Relation.sum($env.person, empsOver, e => e.salary),
      },
      {
        name: 'min salary',
        slotExpr: Relation.min($p, EmploymentsOfPerson, e => e.salary),
        listExpr: Relation.min($env.person, empsOver, e => e.salary),
      },
      {
        name: 'max salary of active',
        slotExpr: Relation.max(
          $p,
          EmploymentsOfPerson,
          e => e.salary,
          e => e.active,
        ),
        listExpr: Relation.max(
          $env.person,
          empsOver,
          e => e.salary,
          e => e.active,
        ),
      },
      {
        name: 'self-relation direct reports count (with null managerId)',
        slotExpr: Relation.count($p, DirectReports),
        listExpr: Relation.count($env.person, reportsOver),
      },
    ]

    const colName = (segments: ReadonlyArray<string>): string => {
      const name = segments.join('_')
      if (name === 'managerId') return '"manager_id"'
      if (name === 'personId') return '"person_id"'
      if (name === 'companyId') return '"company_id"'
      return `"${name}"`
    }

    const relations: Sql.RelationTables = [
      [EmploymentsOfPerson, { table: 'employments', foreignKey: 'person_id', key: 'id' }],
      [DirectReports, { table: 'people', foreignKey: 'manager_id', key: 'id' }],
    ]

    for (const c of cases) {
      const slotAnswers = people.map(p => {
        const withEmps = Relation.withRows(
          p,
          EmploymentsOfPerson,
          employments.filter(e => e.personId === p.id),
        )
        const withAll = Relation.withRows(
          withEmps,
          DirectReports,
          people.filter(other => other.managerId === p.id),
        )
        return Expr.eval(c.slotExpr, { row: withAll })
      })

      const listAnswers = people.map(p => Expr.eval(c.listExpr, { person: p, employments, people }))
      expect(listAnswers, `${c.name}: list vs slot`).toEqual(slotAnswers)

      const sqliteFrag = Result.getOrThrow(
        Sql.toValue(c.slotExpr, {
          dialect: 'sqlite',
          table: 'people',
          column: colName,
          relations,
        }),
      )
      const sqliteRows = sqlite
        .prepare(`SELECT id, (${sqliteFrag.text}) AS v FROM people ORDER BY id`)
        .all(...(sqliteFrag.params as ReadonlyArray<SQLInputValue>)) as unknown as ReadonlyArray<{
        id: string
        v: unknown
      }>
      const sqliteAnswers = sqliteRows.map(r =>
        c.isBool && typeof r.v === 'number' ? r.v !== 0 : r.v,
      )
      expect(sqliteAnswers, `${c.name}: sqlite vs slot`).toEqual(slotAnswers)

      const pgFrag = Result.getOrThrow(
        Sql.toValue(c.slotExpr, {
          dialect: 'postgres',
          table: 'people',
          column: colName,
          relations,
        }),
      )
      const pgRes = await pg.query<{ id: string; v: unknown }>(
        `SELECT id, (${pgFrag.text}) AS v FROM people ORDER BY id`,
        [...pgFrag.params],
      )
      const pgAnswers = pgRes.rows.map(r =>
        typeof r.v === 'bigint' || (typeof r.v === 'string' && !c.isBool) ? Number(r.v) : r.v,
      )
      expect(pgAnswers, `${c.name}: postgres vs slot`).toEqual(slotAnswers)
    }
  })

  it('handles composite keys, null keys, null parent rows, keyed lists, and refusal isolation in Relation.over', () => {
    const Env = Schema.Struct({
      room: Schema.NullOr(Room),
      bookings: Schema.Array(Booking),
    })
    const $ = Path.from(Env)
    const bookingsOver = Relation.over(BookingsOfRoom, $.bookings)
    const sumSeats = Relation.sum($.room, bookingsOver, b => b.seats)

    const allBookings: ReadonlyArray<typeof Booking.Type> = [
      { id: 'b1', tenantId: tid('t1'), roomCode: 'A1', seats: 4 },
      { id: 'b2', tenantId: tid('t1'), roomCode: 'A1', seats: 6 },
      { id: 'b3', tenantId: tid('t1'), roomCode: null, seats: 99 },
      { id: 'b4', tenantId: null, roomCode: 'A1', seats: 99 },
      { id: 'b5', tenantId: tid('t2'), roomCode: 'A1', seats: 12 },
    ]

    expect(
      Expr.eval(sumSeats, {
        room: { tenantId: tid('t1'), code: 'A1', label: 'Conf' },
        bookings: allBookings,
      }),
    ).toBe(10)
    expect(Expr.eval(sumSeats, { room: null, bookings: allBookings })).toBe(null)

    // Null parent key never matches null foreign key
    const NullParent = Schema.Struct({ id: Schema.NullOr(Schema.String) })
    const NullChild = Schema.Struct({ pid: Schema.NullOr(Schema.String) })
    const NullRel = Relation.define({
      name: 'NullChild.parent',
      from: NullChild,
      by: c => c.pid,
      to: NullParent,
      key: p => p.id,
    })
    const NullEnv = Schema.Struct({ parent: NullParent, children: Schema.Array(NullChild) })
    const $n = Path.from(NullEnv)
    expect(
      Expr.eval(Relation.count($n.parent, Relation.over(NullRel, $n.children)), {
        parent: { id: null },
        children: [{ pid: null }, { pid: 'a' }],
      }),
    ).toBe(0)

    // Refusal in test on an UNRELATED row (p3 has salary=0 -> 100/0) does NOT refuse p1
    const EmpEnv = Schema.Struct({
      person: Person,
      employments: Schema.Array(Employment),
    })
    const $e = Path.from(EmpEnv)
    const safeCheck = Relation.every(
      $e.person,
      Relation.over(EmploymentsOfPerson, $e.employments),
      e => Ord.gt(Num.div(1000, e.salary, { rounding: 'toward-zero' }), 0),
    )
    expect(Expr.eval(safeCheck, { person: people[0]!, employments })).toBe(true)
    expect(() => Expr.eval(safeCheck, { person: people[2]!, employments })).toThrow(
      /division by zero/,
    )

    // Keyed list works with Relation.over
    const KeyedPerson = Schema.Struct({ id: Schema.String, name: Schema.String })
    const KeyedEmp = Schema.Struct({ id: Schema.String, personId: Schema.String })
    const KeyedRel = Relation.define({
      name: 'KeyedEmp.person',
      from: KeyedEmp,
      by: e => e.personId,
      to: KeyedPerson,
      key: p => p.id,
    })
    const KeyedEmpEnv = Schema.Struct({
      emp: KeyedEmp,
      people: Arr.keyed(KeyedPerson, p => p.id),
    })
    const $k = Path.from(KeyedEmpEnv)
    const invKeyed = Relation.inverse(KeyedRel)
    const keyedPeople = Schema.decodeUnknownSync(Arr.keyed(KeyedPerson, p => p.id))([
      { id: 'p1', name: 'Ada' },
      { id: 'p2', name: 'Grace' },
    ])
    expect(
      Expr.eval(Relation.count($k.emp, Relation.over(invKeyed, $k.people)), {
        emp: { id: 'e1', personId: 'p1' },
        people: keyedPeople,
      }),
    ).toBe(1)
  })
})
