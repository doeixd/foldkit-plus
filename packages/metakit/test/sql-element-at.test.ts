/**
 * `arr.at` at a literal index in SQL (row 120): the dialect's element read at
 * a constant position of a list held in a column, JSON on SQLite and an array
 * on Postgres, with no subquery. Tic-tac-toe's win rule, two nested `For`
 * over a tuple, is a plain boolean expression of element reads, which a
 * `CHECK` can hold (row 131).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, For, Opt, Path } from '../src/index.js'
import * as Language from '../src/language.js'
import * as Node from '../src/node.js'
import * as Sql from '../src/sql.js'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])
const Row = Schema.Struct({
  board: Board,
  mover: Schema.Literals(['X', 'O']),
  nums: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
  flags: Schema.Array(Schema.Boolean),
})
type RowValue = typeof Row.Type
const $ = Path.forSchema(Schema.Struct({ row: Row }))

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const

const hasWon = <Env>(
  board: Expr.Expr<Env, typeof Board.Type>,
  mover: Expr.ExprInput<Env, 'X' | 'O'>,
) =>
  For.any(For.table('lines', LINES), ({ each: line }) =>
    For.every(line, ({ each: i }) => Eq.is(Arr.at(board, i), mover)),
  )

type Term = Expr.Expr<{ readonly row: RowValue }, unknown>

/** The lowered text of `expr`, its parameters in order, as SQL the row's table answers. */
const select = (dialect: 'sqlite' | 'postgres', expr: Term) => {
  const lowered = Sql.lowerNode(expr.node, { dialect, rowPrefix: $.row })
  if (Result.isFailure(lowered)) throw new Error(lowered.failure.message)
  const params: Array<number | string | null> = []
  const text = Sql.pieces(lowered.success)
    .map(piece =>
      Sql.SqlPiece.$match(piece, {
        Text: ({ text: t }) => t,
        Value: ({ value }) => {
          // SQLite binds a boolean as 1 or 0; Postgres reads the text of one.
          const bound =
            typeof value === 'boolean'
              ? dialect === 'sqlite'
                ? Number(value)
                : String(value)
              : value
          if (typeof bound !== 'number' && typeof bound !== 'string' && bound !== null) {
            throw new Error(`unexpected parameter ${String(bound)}`)
          }
          params.push(bound)
          return dialect === 'postgres' ? `$${params.length}` : '?'
        },
        Column: ({ segments }) => `"${segments.join('_')}"`,
        Foreign: () => {
          throw new Error('unexpected foreign')
        },
        Each: () => {
          throw new Error('unexpected each')
        },
        Rows: () => {
          throw new Error('unexpected rows')
        },
      }),
    )
    .join('')
  return { text, sql: `SELECT ${text} AS ans FROM t`, params }
}

/** A seeded generator, so every run draws the same boards. */
const draws = (seed: number) => {
  let state = seed
  return (bound: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state % bound
  }
}

const draw = draws(120)
const cells = ['empty', 'X', 'O'] as const
const cell = () => cells[draw(3)]!
const rows: ReadonlyArray<RowValue> = Array.from({ length: 60 }, (_, n) => ({
  board: [cell(), cell(), cell(), cell(), cell(), cell(), cell(), cell(), cell()],
  mover: n % 2 === 0 ? 'X' : 'O',
  nums:
    n % 7 === 0
      ? null
      : Array.from({ length: draw(4) }, () => (draw(5) === 0 ? null : draw(9) - 4)),
  flags: Array.from({ length: draw(3) }, () => draw(2) === 0),
}))

const terms: ReadonlyArray<readonly [string, Term]> = [
  ['the win rule', hasWon($.row.board, $.row.mover)],
  ['a text position', Arr.at($.row.board, 4)],
  // The same read spelled as the position's path (row 228), which is the one term.
  ['a text position by its path', Eq.is($.row.board[8], $.row.mover)],
  ['a number at the front', Arr.at($.row.nums, 0)],
  ['a number past the end', Arr.at($.row.nums, 3)],
  ['a negative index', Arr.at($.row.nums, -1)],
  ['a boolean compared', Eq.is(Arr.at($.row.flags, 1), true)],
  ['a missing number is null', Opt.isNone(Arr.at($.row.nums, 1))],
  // Past what a Postgres subscript holds, either way: no list is that long.
  ['an index far below zero', Arr.at($.row.nums, -(2 ** 40))],
  ['an index far past the end', Arr.at($.row.nums, 2 ** 40)],
]

/** A row's answer as evaluation gives it: SQLite holds a boolean as 0 or 1. */
const fromSqlite = (expected: unknown, raw: unknown): unknown =>
  typeof expected === 'boolean' && typeof raw === 'number' ? raw !== 0 : raw

describe('arr.at at a literal index on SQLite and Postgres', () => {
  const sqlite = new DatabaseSync(':memory:')
  let pg: PGlite
  beforeAll(async () => {
    sqlite.exec('CREATE TABLE t (board TEXT, mover TEXT, nums TEXT, flags TEXT)')
    pg = await PGlite.create()
    await pg.exec('CREATE TABLE t (board TEXT[], mover TEXT, nums INTEGER[], flags BOOLEAN[])')
  })
  afterAll(async () => {
    sqlite.close()
    await pg.close()
  })

  it.each(terms)(
    '%s answers as evaluation does, with no subquery',
    async (_name, expr) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        expect(select(dialect, expr).text).not.toMatch(/SELECT|json_each|unnest/)
      }
      for (const row of rows) {
        const expected = Expr.eval(expr, { row })
        sqlite.exec('DELETE FROM t')
        sqlite
          .prepare('INSERT INTO t VALUES (?, ?, ?, ?)')
          .run(
            JSON.stringify(row.board),
            row.mover,
            row.nums === null ? null : JSON.stringify(row.nums),
            JSON.stringify(row.flags),
          )
        const sq = select('sqlite', expr)
        const sqRaw = sqlite.prepare(sq.sql).get(...sq.params)?.['ans']
        expect(fromSqlite(expected, sqRaw), `sqlite on ${JSON.stringify(row)}`).toEqual(expected)

        await pg.exec('DELETE FROM t')
        await pg.query('INSERT INTO t VALUES ($1, $2, $3, $4)', [
          row.board,
          row.mover,
          row.nums,
          row.flags,
        ])
        const pq = select('postgres', expr)
        const pgRes = await pg.query<{ ans: unknown }>(pq.sql, [...pq.params])
        expect(pgRes.rows[0]!.ans, `postgres on ${JSON.stringify(row)}`).toEqual(expected)
      }
    },
    60_000,
  )
})

describe('a CHECK holds the win rule', () => {
  const Game = Schema.Struct({
    board: Board,
    winner: Schema.Literals(['none', 'X', 'O']),
  }).pipe(
    Expr.refine(
      $ =>
        Expr.implies(
          Bool.not(Eq.is($.winner, 'none')),
          Bool.or(hasWon($.board, 'X'), hasWon($.board, 'O')),
        ),
      { message: 'a winner holds a line' },
    ),
  )

  // The cells' literal set is in a list, which a CHECK does not read: `toCheck` refuses the Game,
  // and the partial CHECK names it and holds the win rule over boards of those cells.
  const partial = (dialect: 'sqlite' | 'postgres') => {
    expect(Result.isFailure(Sql.toCheck(Game, { dialect }))).toBe(true)
    const { sql, omitted } = Result.getOrThrow(Sql.toCheckPartial(Game, { dialect }))
    expect(omitted.map(each => each.at)).toEqual([['board']])
    return sql
  }

  it('writes it with no subquery, and SQLite refuses the rows the Schema refuses', () => {
    const check = partial('sqlite')
    expect(check).not.toMatch(/SELECT|json_each/)
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`CREATE TABLE g (board TEXT NOT NULL, winner TEXT NOT NULL, ${check})`)
      const insert = db.prepare('INSERT INTO g VALUES (?, ?)')
      for (const row of rows) {
        for (const winner of ['none', 'X', 'O'] as const) {
          const game = { board: row.board, winner }
          const admitted = Schema.is(Game)(game)
          const stored = (() => {
            try {
              insert.run(JSON.stringify(game.board), winner)
              return true
            } catch {
              return false
            }
          })()
          expect(stored, `${JSON.stringify(game)}`).toBe(admitted)
        }
      }
    } finally {
      db.close()
    }
  })

  it('writes it on Postgres with element reads of the array', () => {
    const check = partial('postgres')
    expect(check).not.toMatch(/SELECT|unnest/)
    expect(check).toContain('[array_lower("board", 1) + 4]')
  })
})

describe('what SQL does not read', () => {
  const Lists = Schema.Struct({
    at: Schema.Int,
    held: Schema.Array(Schema.Option(Schema.Int)),
    records: Schema.Array(Schema.Struct({ id: Schema.String })),
    ints: Schema.Array(Schema.Int),
    mixed: Schema.Tuple([Schema.Int, Schema.Literals(['a', 'b'])]),
    headed: Schema.TupleWithRest(Schema.Tuple([Schema.Literals(['a', 'b'])]), [Schema.Int]),
  })
  const l = Path.forSchema(Schema.Struct({ row: Lists }))
  const reason = (expr: Expr.Expr<{ readonly row: typeof Lists.Type }, unknown>) => {
    const lowered = Sql.lowerNode(expr.node, { dialect: 'sqlite', rowPrefix: l.row })
    return Result.isFailure(lowered) ? lowered.failure.message : 'lowered'
  }

  it('compares a position of a tuple of mixed kinds as the kind of that position', () => {
    expect(reason(Eq.is(Arr.at(l.row.mixed, 0), 2))).toBe('lowered')
    expect(reason(Eq.is(Arr.at(l.row.mixed, 1), 'a'))).toBe('lowered')
    // Past a tuple's fixed positions the element read is the rest's, of its kind alone.
    expect(reason(Eq.is(Arr.at(l.row.headed, 1), 2))).toBe('lowered')
  })

  it('readiness answers as the lowering does', () => {
    const sql = { _tag: 'sql', dialect: 'sqlite' } as const
    expect(Language.readiness(Arr.at(l.row.ints, 0), sql).unsupportedNodes).toEqual([])
    expect(
      Language.readiness(Arr.at(l.row.ints, l.row.at), sql).unsupportedNodes.map(
        each => each.detail,
      ),
    ).toEqual(['core operator "arr.at" is not supported by SQL lowering'])
  })

  it.each([
    ['a computed index', Arr.at(l.row.ints, l.row.at), /only at a literal index/],
    ['a position held as an Option', Arr.at(l.row.held, 0), /a number, text or a boolean/],
    ['a position holding a record', Arr.at(l.row.records, 0), /a number, text or a boolean/],
    [
      'a list built from terms',
      Arr.at(Arr.make(Schema.Array(Schema.Int), [l.row.at]), 0),
      /only of a list held in a column/,
    ],
  ] as const)('%s', (_name, expr, why) => {
    expect(reason(expr)).toMatch(why)
  })
})

describe('a text element read out of a SQLite list', () => {
  const Tags = Schema.Struct({ tags: Schema.Array(Schema.String) })
  const tags = Path.forSchema(Schema.Struct({ row: Tags })).row.tags
  // JSON as another writer may hold it: an escaped pair, lone escapes, U+FFFD and the two non-characters GLOB reads as it.
  const stored = String.raw`["😀", "a𐀀\udfffb", "\ud800\ud800", "�", "￾￿", "", "plain"]`
  const held: ReadonlyArray<string> = JSON.parse(stored)

  it.each(held.map((each, at) => [at, each] as const))(
    'at %i reads each lone surrogate as one U+FFFD, as evaluation does',
    (at, each) => {
      const db = new DatabaseSync(':memory:')
      try {
        db.exec('CREATE TABLE t (tags TEXT)')
        db.prepare('INSERT INTO t VALUES (?)').run(stored)
        const value = Result.getOrThrow(Sql.toValue(Arr.at(tags, at), { dialect: 'sqlite' }))
        // Read as bytes: a driver may cut text at a NUL or read bad bytes its own way.
        const got = db.prepare(`SELECT hex(${value.text}) AS "h" FROM t`).get(...value.params)?.[
          'h'
        ]
        expect(got).toBe(Buffer.from(Node.wellFormed(each), 'utf8').toString('hex').toUpperCase())
      } finally {
        db.close()
      }
    },
  )
})
