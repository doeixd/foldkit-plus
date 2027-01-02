/**
 * Checks an UPDATE states of the state it leaves (the `Written` screen) that
 * it once declined: text holding no NUL (`Text.schema`), a list literal
 * decided against its column's check, and a record written whole that a
 * condition chooses, which owes on each row what the record it chooses there
 * owes. Each UPDATE leaves on SQLite and Postgres what `Transition.run`
 * leaves.
 * `pnpm mutate packages/metakit/test/sql-written-fits.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Ord, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'

const dialects = ['postgres', 'sqlite'] as const
let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)
afterAll(async () => {
  await pg?.close()
  lite?.close()
})

/** A parameter as node:sqlite binds it; SQLite holds a list as JSON text, so none is an array. */
const sqliteValue = (value: unknown): SQLInputValue => {
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'string'
  ) {
    return value
  }
  throw new Error(`node:sqlite binds no ${typeof value} parameter`)
}

const exec = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...params.map(sqliteValue))

/** A table `name` of `columns`, holding `rows` (each its id, then its columns' values). */
const table = async (
  dialect: Sql.SqlDialect,
  name: string,
  columns: ReadonlyArray<readonly [string, string]>,
  rows: ReadonlyArray<ReadonlyArray<SQLInputValue>>,
) => {
  await exec(dialect, `DROP TABLE IF EXISTS "${name}"`)
  await exec(
    dialect,
    `CREATE TABLE "${name}" ("id" INTEGER PRIMARY KEY, ${columns.map(([column, type]) => `"${column}" ${type}`).join(', ')})`,
  )
  const marks = rows[0]!.map((_, i) => (dialect === 'sqlite' ? '?' : `$${i + 1}`)).join(', ')
  for (const row of rows) await exec(dialect, `INSERT INTO "${name}" VALUES (${marks})`, row)
}

/** Runs `transition`'s UPDATE of `name`, then reads `columns` of each row in id order. */
const update = async <S, I>(
  dialect: Sql.SqlDialect,
  name: string,
  transition: Transition.Transition<S, I>,
  input: I,
  columns: ReadonlyArray<string>,
) => {
  const { text, params } = Result.getOrThrow(Sql.toUpdate(name, transition, input, { dialect }))
  await exec(dialect, text, params)
  const rows = await exec(
    dialect,
    `SELECT ${columns.map(column => `"${column}"`).join(', ')} FROM "${name}" ORDER BY "id"`,
  )
  return rows.map(row => columns.map(column => row[column]))
}

/** What evaluation leaves of each state, the state kept where the step refuses. */
const evaluated = <S, I>(
  transition: Transition.Transition<S, I>,
  states: ReadonlyArray<S>,
  input: I,
) => states.map(state => Result.getOrElse(Transition.run(transition, state, input), () => state))

describe('text holding no NUL (Text.schema)', () => {
  // `raw` may hold a NUL; `name` and `other`, each of its own Schema, may not.
  const State = Schema.Struct({
    name: Text.schema,
    other: Text.schema.check(Schema.isMinLength(1)),
    raw: Schema.String,
  })
  type State = typeof State.Type
  const Take = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.name, state.raw)],
  })
  const Copy = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.name, state.other)],
  })
  const rows = (dialect: Sql.SqlDialect): ReadonlyArray<State> => [
    { name: 'a', other: 'b', raw: 'kept' },
    // Postgres text cannot hold a NUL, so only SQLite has a row whose `raw` does.
    { name: 'c', other: 'd', raw: dialect === 'sqlite' ? 'x\u0000y' : 'plain' },
  ]
  const agree = async (dialect: Sql.SqlDialect, transition: typeof Take) => {
    const states = rows(dialect)
    await table(
      dialect,
      'named',
      [
        ['name', 'TEXT NOT NULL'],
        ['other', 'TEXT NOT NULL'],
        ['raw', 'TEXT NOT NULL'],
      ],
      states.map((state, i) => [i + 1, state.name, state.other, state.raw]),
    )
    // `raw` is not read back: some Node releases read SQLite text only up to a NUL.
    const columns = ['name', 'other']
    expect(await update(dialect, 'named', transition, {}, columns)).toEqual(
      evaluated(transition, states, {}).map(state => [state.name, state.other]),
    )
  }

  it.each(dialects)(
    '%s: an UPDATE writing text leaves what evaluation leaves, a row whose text holds a NUL unwritten',
    async dialect => {
      // The step refuses the row whose `raw` holds a NUL: the fixture shows it.
      if (dialect === 'sqlite') {
        expect(Result.isFailure(Transition.run(Take, rows(dialect)[1]!, {}))).toBe(true)
      }
      await agree(dialect, Take)
      await agree(dialect, Copy)
    },
  )

  it('states nothing of a read whose own Schema holds no NUL', () => {
    for (const dialect of dialects) {
      const { text } = Result.getOrThrow(Sql.toUpdate('named', Copy, {}, { dialect }))
      expect(text).not.toContain('char(0)')
    }
  })
})

/**
 * A Schema's check of plain text admits a NUL that an operator of a term
 * refuses, so a check SQL states must give the check's answer for such a text,
 * and one it cannot state is declined when the statement is built: a row is
 * never left unwritten for an answer the database could not give.
 */
describe('a check of text that may hold a NUL', () => {
  const plainText = ['a', '', 'ab', ' ']
  const nulText = ['\u0000', 'a\u0000', '\u0000a', 'a\u0000b']
  /** The step that writes `from` to a place of `to`, and whether it writes a text there. */
  const copyInto = <A>(to: Schema.Codec<A>, start: A) => {
    const copy = Transition.make({
      state: Schema.Struct({ from: Schema.String, to }),
      input: Schema.Struct({}),
      // cast: the text is judged by the check of the place, not by its type.
      apply: ({ state }) => [Transition.set(state.to, state.from as never)],
    })
    return {
      update: (dialect: Sql.SqlDialect) => Sql.toUpdate('copied', copy, {}, { dialect }),
      writes: (from: string) => Result.isSuccess(Transition.run(copy, { from, to: start }, {})),
    }
  }
  const stated = [
    ['not empty', copyInto(Schema.NonEmptyString, 'a')],
    ['null or not empty', copyInto(Schema.NullOr(Schema.NonEmptyString), 'a')],
    ['a length of at least 0', copyInto(Schema.String.check(Schema.isMinLength(0)), 'a')],
    ['a union of literals', copyInto(Schema.Literals(['a', 'ab']), 'a')],
    ['no NUL, and not empty', copyInto(Text.schema.check(Schema.isMinLength(1)), 'a')],
  ] as const
  const declined = [
    ['a length of at least 2', copyInto(Schema.String.check(Schema.isMinLength(2)), 'ab')],
    ['a length of at most 3', copyInto(Schema.String.check(Schema.isMaxLength(3)), 'a')],
    ['a pattern', copyInto(Schema.String.check(Schema.isPattern(/^a/)), 'a')],
    ['a start', copyInto(Schema.String.check(Schema.isStartingWith('a')), 'a')],
    ['an end', copyInto(Schema.String.check(Schema.isEndingWith('b')), 'b')],
    ['a part', copyInto(Schema.String.check(Schema.isIncluding('b')), 'b')],
    ['a count of code points', copyInto(Schema.String.check(Schema.isMinCodePoints(1)), 'a')],
  ] as const

  describe.each(dialects)('%s', dialect => {
    it.each(stated)('%s: the UPDATE writes the rows the step writes', async (_, copy) => {
      // Postgres text cannot hold a NUL.
      const texts = dialect === 'sqlite' ? [...plainText, ...nulText] : plainText
      await table(
        dialect,
        'copied',
        [
          ['from', 'TEXT NOT NULL'],
          ['to', 'TEXT'],
        ],
        texts.map((from, id) => [id, from, null]),
      )
      const { text, params } = Result.getOrThrow(copy.update(dialect))
      await exec(dialect, text, params)
      // Compared in the database: some Node releases read SQLite text only up to a NUL.
      const left = await exec(
        dialect,
        'SELECT "id", "to" IS NULL AS "kept", "to" = "from" AS "same" FROM "copied" ORDER BY "id"',
      )
      expect(left.map(row => (Number(row['kept']) === 1 ? 'kept' : Boolean(row['same'])))).toEqual(
        texts.map(from => (copy.writes(from) ? true : 'kept')),
      )
    })

    it.each(declined)('%s is declined when the statement is built', (_, copy) => {
      const lowered = copy.update(dialect)
      expect(Result.isFailure(lowered) && lowered.failure.message).toContain(
        'the write of to: SQL does not state the check of its Schema',
      )
    })
  })
})

describe('a list literal written to a column', () => {
  const Cell = Schema.Literals(['_', 'X'])
  const State = Schema.Struct({ board: Schema.Tuple([Cell, Cell]), moves: Schema.Int })
  type State = typeof State.Type
  const Clear = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.board, ['_', '_'])],
  })
  const states: ReadonlyArray<State> = [
    { board: ['X', '_'], moves: 1 },
    { board: ['X', 'X'], moves: 2 },
  ]

  it.each(dialects)(
    '%s: is decided against the check, and leaves what evaluation leaves',
    async dialect => {
      // Postgres holds a list as an array, SQLite as JSON text.
      const postgres = dialect === 'postgres'
      await table(
        dialect,
        'boards',
        [
          ['board', postgres ? 'TEXT[] NOT NULL' : 'TEXT NOT NULL'],
          ['moves', 'INTEGER NOT NULL'],
        ],
        states.map((state, i) => [
          i + 1,
          postgres ? `{${state.board.join(',')}}` : JSON.stringify(state.board),
          state.moves,
        ]),
      )
      const written = await update(dialect, 'boards', Clear, {}, ['board', 'moves'])
      const board = (held: unknown) => (postgres ? held : JSON.parse(String(held)))
      expect(written.map(([held, moves]) => [board(held), moves])).toEqual(
        evaluated(Clear, states, {}).map(state => [state.board, state.moves]),
      )
    },
  )
})

describe('a record written whole that a condition chooses', () => {
  const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
  const Phase = Schema.TaggedUnion({ Idle: {}, Counting: { n: Count } })
  const State = Schema.Struct({ cap: Schema.Int, phase: Phase })
  type State = typeof State.Type
  const { phase, from } = Machine.phases(State, state => state.phase)
  // The condition reads the row, so each row chooses its own record.
  const Step = from(phase.Idle, phase.Counting)
    .input(Schema.Struct({ by: Schema.Int }))
    .choose(({ state, input }) => [
      { when: Ord.gt(input.by, state.cap), to: phase.Idle },
      { otherwise: true, to: phase.Counting, with: { n: input.by } },
    ])
  const states: ReadonlyArray<State> = [
    { cap: 5, phase: Phase.cases.Counting.make({ n: 1 }) },
    { cap: 30, phase: Phase.cases.Counting.make({ n: 3 }) },
  ]
  const flat = (state: State) => [state.phase._tag, 'n' in state.phase ? state.phase.n : null]

  it.each(dialects)(
    '%s: owes the check of the record it chooses on each row, and only that',
    async dialect => {
      // At 20 the first row goes Idle, which owes nothing of `n`, and the second is refused: its
      // Counting record holds 20, past the bound. At 4 both count.
      expect(evaluated(Step, states, { by: 20 }).map(flat)).toEqual([
        ['Idle', null],
        ['Counting', 3],
      ])
      for (const input of [{ by: 20 }, { by: 4 }]) {
        await table(
          dialect,
          'phased',
          [
            ['cap', 'INTEGER NOT NULL'],
            ['phase__tag', 'TEXT NOT NULL'],
            ['phase_n', 'INTEGER'],
          ],
          states.map((state, i) => [i + 1, state.cap, ...flat(state)]),
        )
        expect(await update(dialect, 'phased', Step, input, ['phase__tag', 'phase_n'])).toEqual(
          evaluated(Step, states, input).map(flat),
        )
      }
    },
  )
})
