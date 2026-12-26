/**
 * The SQL writer (`sqlWriter.ts`) with a library that is not Drizzle: tables are
 * plain records of columns, a statement is a list of text and values, and an
 * update is an object. Each statement runs on SQLite and is held to
 * evaluation, which says the writer's parts and the renderer's order agree.
 *
 * Broken in turn: `pnpm mutate packages/metakit/test/sql-writer.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as SqlWriter from '../src/sqlWriter.js'
import { open, type Database } from './support/sqlStress.js'

interface Table {
  readonly name: string
  readonly schema?: string
  readonly columns: Readonly<Record<string, SqlWriter.SqlColumnType & { readonly as: string }>>
}
type Part = string | { readonly value: SqlWriter.SqlParam }
type Parts = ReadonlyArray<Part>

const quote = (name: string) => `"${name}"`
const describeTable = (table: Table): SqlWriter.SqlTable<string, string> => {
  const at = (key: string) => {
    const column = Object.hasOwn(table.columns, key) ? table.columns[key] : undefined
    return column === undefined
      ? Result.fail(`${table.name} has no column "${key}"`)
      : Result.succeed({ ref: column.as, name: column.as, type: column })
  }
  return {
    name: table.name,
    ...(table.schema === undefined ? {} : { schema: table.schema }),
    at: path => at(path.join('_')),
    named: at,
    id: () => at('id'),
  }
}

const Query = SqlWriter.make({
  table: describeTable,
  text: (sql): Parts => [sql],
  param: value => [{ value }],
  join: parts => parts.flat(),
  column: (name, row) =>
    SqlWriter.SqlRow.$match(row, {
      Own: () => [quote(name)],
      Outer: () => [`"owners".${quote(name)}`],
      Related: ({ alias }) => [`${quote(alias)}.${quote(name)}`],
    }),
  from: ({ name }: Table, alias) => Result.succeed([`${quote(name)} AS ${quote(alias)}`]),
  update: (sets, where) => ({ sets, where }),
})

const statement = (parts: Parts) => ({
  text: parts.map(part => (typeof part === 'string' ? part : '?')).join(''),
  params: parts.flatMap(part => (typeof part === 'string' ? [] : [part.value])),
})

const scalar = (sql: string, as: string) => ({ sql, as, kind: 'scalar' }) as const
const Owner = Schema.Struct({ id: Schema.String, limit: Schema.Int })
const Item = Schema.Struct({ id: Schema.String, owner: Schema.String, size: Schema.Int })
const Items = Relation.make('Item.owner', Item)
const owners: Table = {
  name: 'owners',
  columns: { id: scalar('text', 'owner_id'), limit: scalar('integer', 'cap') },
}
const items: Table = {
  name: 'items',
  columns: {
    id: scalar('text', 'id'),
    owner: scalar('text', 'owner'),
    size: scalar('integer', 'size'),
  },
}
const { row } = Path.forEnv({ row: Owner })
const relations = [[Items, { table: items, foreignKey: 'owner' }]] as const
const sqlite = { dialect: 'sqlite', relations } as const

/** Two values in the fold and one in its test, each of which picks other rows when bound out of place. */
const heavy = Ord.gt(
  Relation.sum(
    row,
    Items,
    item => Num.add(Num.mul(item.size, 3), 2),
    item => Ord.lt(item.size, 10),
  ),
  row.limit,
)

describe('statements written for a library of plain records', () => {
  let db: Database
  beforeAll(async () => {
    db = await open('sqlite')
    await db.exec(`CREATE TABLE "owners" ("owner_id" TEXT, "cap" INTEGER);
      CREATE TABLE "items" ("id" TEXT, "owner" TEXT, "size" INTEGER);
      INSERT INTO "owners" VALUES ('a', 10), ('b', 10), ('c', 0);
      INSERT INTO "items" VALUES ('1', 'a', 2), ('2', 'a', 3), ('3', 'b', 1), ('4', 'b', 50)`)
  })
  afterAll(() => db.close())

  it('selects the rows a predicate over related rows holds of', async () => {
    const { text, params } = statement(Result.getOrThrow(Query.toWhere(heavy, owners, sqlite)))
    // a: (2*3+2) + (3*3+2) = 19 > 10. b: 1*3+2 = 5, its row of 50 left out. c: 0.
    expect(await db.run(`SELECT "owner_id" FROM "owners" WHERE ${text}`, params)).toEqual(
      Result.succeed([{ owner_id: 'a' }]),
    )
  })

  it('reads a value', async () => {
    const value = Result.getOrThrow(
      Query.toValue(Num.add(Num.mul(row.limit, 2), 1), owners, sqlite),
    )
    const { text, params } = statement(value)
    expect(await db.run(`SELECT ${text} AS "v" FROM "owners"`, params)).toEqual(
      Result.succeed([{ v: 21 }, { v: 21 }, { v: 1 }]),
    )
  })

  it.each(['sqlite', 'postgres'] as const)(
    'asks the writer once for each value, in the order the %s statement holds them',
    dialect => {
      let asked = 0
      const Numbered = SqlWriter.make({
        table: describeTable,
        text: (): ReadonlyArray<number> => [],
        param: () => [asked++],
        join: parts => parts.flat(),
        column: () => [],
        from: () => Result.succeed([]),
        update: (_, where) => where,
      })
      const value = <E>(item: { readonly size: Expr.Expr<E, number> }) =>
        Num.add(Num.mul(item.size, 3), 2)
      const test = <E>(item: { readonly size: Expr.Expr<E, number> }) => Ord.lt(item.size, 10)
      const folds = [
        Relation.sum(row, Items, value, test),
        Relation.min(row, Items, value, test),
        Relation.max(row, Items, value, test),
        Relation.the(row, Items, value, test),
        Relation.countDistinct(row, Items, value, test),
        Relation.count(row, Items, test),
      ].map(fold => Ord.gt(Num.add(fold, 4), row.limit))
      const tests = [Relation.any(row, Items, test), Relation.every(row, Items, test), ...folds]
      for (const each of [...tests, tests.reduce((all, one) => Bool.and(all, one))]) {
        asked = 0
        const order = Result.getOrThrow(Numbered.toWhere(each, owners, { dialect, relations }))
        expect(asked).toBeGreaterThan(0)
        expect(order).toEqual(Array.from({ length: asked }, (_, at) => at))
      }
    },
  )

  it('gives an update its columns in the order they are written, by what the library calls them', () => {
    const Raise = Transition.make({
      state: Owner,
      input: Schema.Struct({ by: Schema.Int }),
      when: ({ state, input }) => Ord.lt(Num.add(state.limit, input.by), 100),
      apply: ({ state, input }) => [
        Transition.set(state.limit, Num.add(state.limit, input.by)),
        Transition.set(state.id, 'raised'),
      ],
    })
    const { sets, where } = Result.getOrThrow(
      Query.toUpdate(Raise, { by: 7 }, owners, { dialect: 'sqlite' }),
    )
    expect(sets.map(([name, value]) => [name, statement(value).params])).toEqual([
      ['cap', [7]],
      ['owner_id', ['raised']],
    ])
    expect(statement(where).params).toContain(100)
  })
})

describe('what a writer says about a table is held to', () => {
  const postgres = { relations } as const
  const failure = (written: Result.Result<unknown, { readonly message: string }>) =>
    Option.getOrThrow(Result.getFailure(written)).message

  it.each([
    [
      'at',
      { ...owners, columns: { id: scalar('text', 'owner_id') } },
      'owners has no column "limit"',
    ],
    ['name', { ...owners, name: 'a\u0000b' }, 'NUL'],
    ['schema', { ...owners, schema: 'a\u0000b' }, 'NUL'],
    [
      'the name of a column',
      { ...owners, columns: { ...owners.columns, limit: scalar('integer', '\ud800') } },
      'lone surrogate',
    ],
    [
      'two paths of one name',
      { ...owners, columns: { id: scalar('text', 'x'), limit: scalar('integer', 'x') } },
      'both name the column "x"',
    ],
    [
      'a type whose text compares otherwise',
      { ...owners, columns: { ...owners.columns, id: scalar('char(3)', 'id') } },
      'char(3)',
    ],
  ])('refuses %s', (_, table, message) => {
    const both = Bool.and(Eq.is(row.id, 'a'), Ord.gt(row.limit, 1))
    expect(failure(Query.toWhere(both, table, postgres))).toContain(message)
  })

  it('refuses the key of a join by the name its column has', () => {
    const table: Table = {
      ...items,
      columns: { ...items.columns, owner: scalar('char(3)', 'own"er') },
    }
    const joined = Query.toWhere(
      Relation.any(row, Items, item => Ord.lt(item.size, 10)),
      owners,
      { relations: [[Items, { table, foreignKey: 'owner' }]] },
    )
    expect(failure(joined)).toContain('the column "own"er" is char(3)')
  })

  it('reads each column once in a statement', () => {
    let reads = 0
    const counted: Table = {
      ...owners,
      columns: {
        ...owners.columns,
        get limit() {
          reads++
          return scalar('integer', 'cap')
        },
      },
    }
    // `hasOwn` finds the getter without running it.
    Result.getOrThrow(
      Query.toWhere(Bool.and(Ord.gt(row.limit, 1), Ord.lt(row.limit, 9)), counted, postgres),
    )
    expect(reads).toBe(1)
  })

  it('keeps a same-named table of another schema apart, and one of the same schema together', () => {
    const own = { ...owners, schema: 'a' }
    const other = {
      ...items,
      name: 'owners',
      columns: { ...items.columns, size: scalar('integer', 'cap') },
    }
    const over = (schema: string) =>
      Query.toWhere(Bool.and(Ord.gt(row.limit, 1), heavy), own, {
        relations: [[Items, { table: { ...other, schema }, foreignKey: 'owner' }]],
      })
    expect(Result.isSuccess(over('b'))).toBe(true)
    expect(failure(over('a'))).toContain('both name the column "cap"')
  })
})

it('reads a native enum and a uuid as text, and text kept to a few values as it is', () => {
  const read = (type: SqlWriter.SqlColumnType) =>
    statement(
      Result.getOrThrow(
        Query.toValue(row.id, {
          name: 'owners',
          columns: { id: { ...type, as: 'id' } },
        }),
      ),
    ).text
  expect(read({ sql: 'mood', kind: 'enum' })).toContain('"id"::text')
  expect(read({ kind: 'array', of: { sql: 'mood', kind: 'enum' } })).toContain('"id"::text[]')
  expect(read({ sql: 'uuid', kind: 'scalar' })).toContain('"id"::text')
  expect(read({ sql: 'text', kind: 'scalar' })).not.toContain('::text')
  expect(read({ kind: 'array', of: { sql: 'uuid', kind: 'scalar' } })).toContain('"id"::text[]')
})

it('infers every type from the writer', () => {
  expectTypeOf(Query.toWhere).parameter(1).toEqualTypeOf<Table>()
  expectTypeOf(Query.toValue(row.limit, owners)).toMatchTypeOf<Result.Result<Parts, unknown>>()
  const wrong = () =>
    Query.toWhere(heavy, owners, {
      // @ts-expect-error: this writer names a key by text
      relations: [[Items, { table: items, foreignKey: 1 }]],
    })
  void wrong
})
