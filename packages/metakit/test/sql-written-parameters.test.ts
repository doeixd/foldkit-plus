/**
 * Every check an UPDATE states of what it writes (the `Written` screen), over a
 * parameter, a column and terms computed of each, as it is lowered for one
 * input (`Sql.toUpdate`) and for any (`toUpdate` of `/sql/stored`): each runs
 * on SQLite and Postgres and leaves what `Transition.run` leaves.
 *
 * The two readers differ. For one input the text written is a literal, so its
 * check is answered as the statement is built and no parameter is asked; only
 * the stored statement asks the database of a parameter, which Postgres has to
 * give a type.
 * `pnpm mutate packages/metakit/test/sql-written-parameters.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Num, Opt, Ord, Str, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { Text } from '@doeixd/metakit/domain'
import * as Sql from '@doeixd/metakit/sql'
import * as Time from '@doeixd/metakit/time'
import * as Stored from '@doeixd/metakit/sql/stored'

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

type Row = Readonly<Record<string, unknown>>
const exec = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<ReadonlyArray<Row>> =>
  dialect === 'postgres'
    ? (await pg.query<Row>(text, [...params])).rows
    : // cast: a SQLite statement binds numbers and text alone (`SqlParam`).
      lite.prepare(text).all(...(params as ReadonlyArray<SQLInputValue>))

const Short = Schema.String.check(Schema.isMinLength(1))
const texts = {
  'not empty': Short,
  'null or not empty': Schema.NullOr(Short),
  'no NUL': Text.schema,
  'null or no NUL': Schema.NullOr(Text.schema),
  'no NUL and not empty': Text.schema.check(Schema.isMinLength(1)),
  'one of two': Schema.Literals(['a', 'b']),
  'null or one of two': Schema.NullOr(Schema.Literals(['a', 'b'])),
}
const numbers = {
  whole: Schema.Int,
  'null or whole': Schema.NullOr(Schema.Int),
  'at least 2': Schema.Number.check(Schema.isGreaterThanOrEqualTo(2)),
  'null or at least 2': Schema.NullOr(Schema.Number.check(Schema.isGreaterThanOrEqualTo(2))),
  'below 5, or NaN refused': Schema.Number.check(Schema.isLessThan(5)),
  'null or below 5': Schema.NullOr(Schema.Number.check(Schema.isLessThan(5))),
  'whole, 2 to 5': Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 })),
  'one of two numbers': Schema.Literals([1, 7]),
}

// A parameter of a number not said to be whole is one a stored statement declines.
const Given = Schema.Struct({ t: Schema.String, n: Schema.Int })
type Given = typeof Given.Type
const textTerms = ['a parameter', 'a column', 'of a parameter', 'of both', 'of a column'] as const

/** The step that writes the term `from` names to a place of the Schema `to`. */
const writing = (to: Schema.Top, kind: 'text' | 'number', from: (typeof textTerms)[number]) =>
  Transition.make({
    state: Schema.Struct({ t: Schema.String, n: Schema.Number, to }),
    input: Given,
    apply: ({ state, input }) => {
      const terms =
        kind === 'text'
          ? {
              'a parameter': input.t,
              'a column': state.t,
              'of a parameter': Str.lowerAscii(input.t),
              'of both': Str.concat(input.t, state.t),
              'of a column': Str.trim(state.t),
            }
          : {
              'a parameter': input.n,
              'a column': state.n,
              'of a parameter': Num.neg(input.n),
              'of both': Num.add(input.n, state.n),
              'of a column': Num.abs(state.n),
            }
      // cast: the value is judged by the check of the place, not by its type.
      return [Transition.set(state.to, terms[from] as never)]
    },
  })

/** What an input gives: no NUL and no NaN, which no statement binds. */
const inputs: ReadonlyArray<Given> = [
  { t: 'a', n: 1 },
  { t: '', n: 2 },
  { t: 'B', n: 5 },
  { t: ' ', n: -3 },
  { t: 'ab', n: 7 },
  { t: 'b', n: 0 },
]

/** What the rows hold. */
const samples = (dialect: Sql.SqlDialect) => ({
  texts: ['a', '', 'B', ' ', 'ab', ...(dialect === 'sqlite' ? ['\u0000', 'a\u0000'] : [])],
  // Neither driver gives SQLite a NaN: it is held as null.
  numbers: [1, 2, 2.5, 5, -3, 7, 0, ...(dialect === 'postgres' ? [Number.NaN] : [])],
})

const statementOf = (
  reader: 'one input' | 'any input',
  step: ReturnType<typeof writing>,
  input: Given,
  dialect: Sql.SqlDialect,
) =>
  reader === 'one input'
    ? Promise.resolve(Sql.toUpdate('put', step, input, { dialect }))
    : Effect.runPromise(
        Effect.result(Stored.toUpdate('put', step, input, { dialect })).pipe(
          Effect.map(result => Result.map(result, ({ sql }) => sql)),
          Effect.provide(Artifact.EvidenceStore.layerMemory),
        ),
      )

describe.each(dialects)('%s', dialect => {
  const { texts: heldTexts, numbers: heldNumbers } = samples(dialect)
  const states = Array.from({ length: Math.max(heldTexts.length, heldNumbers.length) }, (_, i) => ({
    t: heldTexts[i % heldTexts.length]!,
    n: heldNumbers[i % heldNumbers.length]!,
  }))
  beforeAll(async () => {
    const [text, number] = dialect === 'postgres' ? ['TEXT', 'FLOAT8'] : ['TEXT', 'REAL']
    for (const [name, type] of [
      ['put_text', text],
      ['put_number', number],
    ]) {
      await exec(
        dialect,
        `CREATE TABLE "${name}" ("id" INTEGER PRIMARY KEY, "t" ${text} NOT NULL, "n" ${number} NOT NULL, "to" ${type})`,
      )
      for (const [id, { t, n }] of states.entries())
        await exec(
          dialect,
          `INSERT INTO "${name}" VALUES (${dialect === 'sqlite' ? '?, ?, ?' : '$1, $2, $3'}, NULL)`,
          [id, t, n],
        )
    }
  })

  const cells = (['text', 'number'] as const).flatMap(kind =>
    Object.entries(kind === 'text' ? texts : numbers).flatMap(([check, to]) =>
      textTerms.map(from => ({ kind, check, to, from })),
    ),
  )

  it.each(['one input', 'any input'] as const)(
    'as lowered for %s, each check writes the rows the step writes',
    async reader => {
      const wrong: Array<string> = []
      const declined = new Set<string>()
      let asked = 0
      let written = 0
      for (const { kind, check, to, from } of cells) {
        const step = writing(to, kind, from)
        const name = `${check}, ${from}`
        for (const [i, input] of inputs.entries()) {
          // A term of columns alone does not differ by its input.
          if (i > 0 && (from === 'a column' || from === 'of a column')) continue
          const lowered = await statementOf(reader, step, input, dialect)
          if (Result.isFailure(lowered)) {
            declined.add(`${name}: ${lowered.failure.message}`)
            continue
          }
          const table = `put_${kind}`
          const text = lowered.success.text.replaceAll('"put"', `"${table}"`)
          const say = (what: string) =>
            wrong.push(`${name}, ${JSON.stringify(input)}: ${what}\n  ${text}`)
          try {
            await exec(dialect, text, lowered.success.params)
          } catch (error) {
            say(String(error))
            continue
          }
          asked++
          const left = await exec(
            dialect,
            `SELECT "to" IS NULL AS "kept" FROM "${table}" ORDER BY "id"`,
          )
          for (const [id, state] of states.entries()) {
            const writes = Result.isSuccess(
              // cast: the place starts as a value of its Schema or not: only what is written is judged.
              Transition.run(step, { ...state, to: startOf(to) } as never, input),
            )
            const wrote = Number(left[id]!['kept']) === 0
            if (writes) written++
            if (writes !== wrote)
              say(`row ${id} ${JSON.stringify(state)} is ${wrote ? '' : 'not '}written`)
          }
          await exec(dialect, `UPDATE "${table}" SET "to" = NULL`)
        }
      }
      expect(wrong.slice(0, 5).join('\n')).toBe('')
      expect([...declined]).toEqual([])
      expect(asked).toBe(300)
      expect(written).toBeGreaterThan(300)
    },
    60_000,
  )
})

/** A value of the Schema, for the state before the step. */
const startOf = (to: Schema.Top): unknown => [null, 'a', 1, 2].find(value => Schema.is(to)(value))

/**
 * An operation that asks whether its operands are null, given a parameter
 * beside a column: the column gives the parameter no type.
 */
describe('an operation over a parameter and a column', () => {
  const Day = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
  const State = Schema.Struct({
    tags: Schema.NullOr(Schema.Array(Text.schema)),
    from: Day,
    to: Schema.NullOr(Day),
    word: Schema.NullOr(Schema.String),
    is: Schema.Boolean,
  })
  const Asked = Schema.Struct({ t: Text.schema, n: Day, m: Day })
  const step = (term: (state: any, input: any) => unknown) =>
    Transition.make({
      state: State,
      input: Asked,
      // cast: each term below answers a boolean or null, which a guard reads as not met.
      when: ({ state, input }) => term(state, input) as never,
      apply: ({ state }) => [Transition.set(state.is, true)],
    })
  const steps = {
    'a list has it': step((state, input) => Arr.has(state.tags, input.t)),
    'two spans overlap': step((state, input) =>
      Time.overlaps(state.from, state.to, input.n, input.m),
    ),
    'a text ends with it': step((state, input) => Str.endsWith(state.word, input.t)),
    'it or a column': step((state, input) => Ord.lt(Opt.getOrElse(state.to, input.n), 3)),
    'a product with it': step((state, input) => Opt.isNone(Num.mul(state.to, input.n))),
  }
  const rows: ReadonlyArray<typeof State.Type> = [
    { tags: ['a', 'b'], from: 1, to: 3, word: 'ab', is: false },
    { tags: null, from: 5, to: null, word: null, is: false },
  ]
  const given: ReadonlyArray<typeof Asked.Type> = [
    { t: 'b', n: 2, m: 6 },
    { t: '', n: 20, m: 30 },
  ]

  it.each(dialects)('%s: answers as evaluation does', async dialect => {
    const wrong: Array<string> = []
    for (const [name, each] of Object.entries(steps)) {
      for (const input of given) {
        await exec(dialect, 'DROP TABLE IF EXISTS "put"')
        await exec(
          dialect,
          dialect === 'postgres'
            ? 'CREATE TABLE "put" ("id" INTEGER, "tags" TEXT[], "from" BIGINT, "to" BIGINT, "word" TEXT, "is" BOOLEAN)'
            : 'CREATE TABLE "put" ("id" INTEGER, "tags" TEXT, "from" INTEGER, "to" INTEGER, "word" TEXT, "is" INTEGER)',
        )
        for (const [id, row] of rows.entries())
          await exec(
            dialect,
            `INSERT INTO "put" VALUES (${dialect === 'sqlite' ? '?, ?, ?, ?, ?, ?' : '$1, $2, $3, $4, $5, $6'})`,
            dialect === 'postgres'
              ? [id, row.tags, row.from, row.to, row.word, row.is]
              : [
                  id,
                  row.tags === null ? null : JSON.stringify(row.tags),
                  row.from,
                  row.to,
                  row.word,
                  Number(row.is),
                ],
          )
        const lowered = await Effect.runPromise(
          Effect.result(Stored.toUpdate('put', each, input, { dialect })).pipe(
            Effect.provide(Artifact.EvidenceStore.layerMemory),
          ),
        )
        const said = `${name}, ${JSON.stringify(input)}`
        if (Result.isFailure(lowered)) {
          wrong.push(`${said}: ${lowered.failure.message}`)
          continue
        }
        const { text, params } = lowered.success.sql
        try {
          await exec(dialect, text, params)
        } catch (error) {
          wrong.push(`${said}: ${String(error)}\n  ${text}`)
          continue
        }
        const left = await exec(dialect, 'SELECT "is" FROM "put" ORDER BY "id"')
        const answers = rows.map(
          row => Result.getOrElse(Transition.run(each, row, input), () => row).is,
        )
        if (String(left.map(row => Boolean(row['is']))) !== String(answers))
          wrong.push(`${said}: ${JSON.stringify(left)}, not ${String(answers)}\n  ${text}`)
      }
    }
    expect(wrong.join('\n')).toBe('')
  })
})
