/**
 * The conformance corpus replayed through the SQL reader (W4 step A5, the
 * third leg #649 §8 asks for). Each expression bundle is rebuilt from its
 * table, lowered by `Sql.toValue` reading every slot as a column, and run on
 * SQLite and PGlite over its calls inside the profile, one row per call. Each
 * answer is the one the corpus records; where it records a refusal, SQL's
 * answer is `NULL` (SQL has no refusal value; `Sql.toValue` also allows an
 * error the database raises, which no call here meets, so none is taken). A
 * term the lowering declines is a translation-time refusal, listed by name.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { inspect } from 'node:util'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import type * as Artifact from '@doeixd/metakit/artifact'
import * as Sql from '@doeixd/metakit/sql'
import { decodeCase, readCorpus, slotShapes, valueShapes } from './corpus/replay.js'
import { boundary, shapeCounts, shapes, sqlBoundary } from './support/shapes.js'

const dialects = ['postgres', 'sqlite'] as const
type Dialect = (typeof dialects)[number]

let pg: PGlite
let db: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  db = new DatabaseSync(':memory:')
}, 60_000)
afterAll(async () => {
  await pg.close()
  db.close()
})

const columnType: Readonly<
  Record<Dialect, Readonly<Record<Artifact.PortableSlot['kind'], string>>>
> = {
  postgres: { int: 'BIGINT', bool: 'BOOLEAN', text: 'TEXT' },
  sqlite: { int: 'INTEGER', bool: 'INTEGER', text: 'TEXT' },
}

const sqliteParameter = (value: unknown): SQLInputValue => {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`SQLite is bound ${typeof value}`)
}

const query = async (
  dialect: Dialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> => {
  if (dialect === 'postgres') {
    return (await pg.query<Record<string, unknown>>(text, [...params])).rows
  }
  const statement = db.prepare(text)
  // An integer comes back as a bigint, which `read` turns into a number.
  statement.setReadBigInts(true)
  return statement.all(...params.map(sqliteParameter))
}

/** A selected value as the corpus records it: SQLite's 1 and 0 as booleans where one is expected. */
const read = (raw: unknown, like: unknown) => {
  const value = typeof raw === 'bigint' || typeof raw === 'number' ? Number(raw) + 0 : raw
  return typeof like === 'boolean' && (value === 1 || value === 0) ? value === 1 : value
}

/**
 * The slice every slot lies under (`row`, `state`), which `Sql.toValue` reads
 * as the row, or the root where they share none; and each slot's column, its
 * path under that slice joined by `_`, as the lowering names it.
 */
const layout = (bundle: Artifact.PortableBundle) => {
  const [first] = bundle.slots
  const head = first?.path[0]
  const shared = bundle.slots.every(slot => slot.path.length > 1 && slot.path[0] === head)
  const prefix = shared && head !== undefined ? [head] : []
  return {
    rowPrefix: Path.make<unknown, unknown>(prefix),
    columns: bundle.slots.map(slot => slot.path.slice(prefix.length).join('_')),
  }
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`

/**
 * `lowered` selected over a table of `calls`, one row each: `n` its place,
 * then a column per slot, cast to the slot's kind. None where the database
 * raised an error.
 */
const select = async (
  dialect: Dialect,
  bundle: Artifact.PortableBundle,
  lowered: Sql.SqlFragment,
  columns: ReadonlyArray<string>,
  calls: ReadonlyArray<ReadonlyArray<unknown>>,
) => {
  const values: Array<unknown> = []
  const placeholder = (value: unknown) => {
    values.push(value)
    return dialect === 'postgres' ? `$${lowered.params.length + values.length}` : '?'
  }
  const rows = calls.map((slots, n) => {
    const cells = bundle.slots.map(
      (slot, i) => `CAST(${placeholder(slots[i])} AS ${columnType[dialect][slot.kind]})`,
    )
    return `(${[`${n}`, ...cells].join(', ')})`
  })
  const names = ['n', ...columns].map(quote).join(', ')
  const text = `WITH t(${names}) AS (VALUES ${rows.join(', ')}) SELECT ${lowered.text} AS "v" FROM t ORDER BY "n"`
  // SQLite numbers `?` by place, and the table's come first in the text.
  const params =
    dialect === 'postgres' ? [...lowered.params, ...values] : [...values, ...lowered.params]
  try {
    return Result.succeed((await query(dialect, text, params)).map(row => row['v']))
  } catch (error) {
    return Result.fail(String(error))
  }
}

/** What the corpus records for a call: a value, a refusal, or a call outside the profile. */
const recorded = (expected: unknown) =>
  typeof expected === 'object' && expected !== null
    ? {
        value: 'value' in expected ? Option.some(expected.value) : Option.none(),
        refused: 'refused' in expected,
        outside: 'outsideProfile' in expected,
      }
    : { value: Option.none(), refused: false, outside: false }

describe('the safe-int-k3 corpus through the SQL reader', () => {
  it.each(dialects)(
    '%s answers each call as the corpus records',
    async dialect => {
      const file = readCorpus()
      // Row 78's shapes the database is sent: names in its columns, text in its cells.
      const drawn = shapeCounts([
        ...boundary(sqlBoundary),
        shapes.delimiterKey,
        shapes.controlText,
        shapes.targetColumn,
        shapes.caseOnlyLiterals,
      ])
      const failures: Array<string> = []
      const declined: Array<string> = []
      const counts = { lowered: 0, answered: 0, refused: 0 }
      for (const each of file.cases) {
        const { bundle, roots } = await Effect.runPromise(decodeCase(each))
        if (bundle._tag !== 'Expr') continue
        const vectors = each.vectors.filter(vector => !recorded(vector.expected).outside)
        const { rowPrefix, columns } = layout(bundle)
        const sql = Sql.toValue(roots.get(bundle.node)!, { dialect, rowPrefix })
        if (Result.isFailure(sql)) {
          declined.push(each.name)
          continue
        }
        counts.lowered++
        drawn.drew(...slotShapes(bundle))
        const answers = await select(
          dialect,
          bundle,
          sql.success,
          columns,
          vectors.map(vector => vector.slots),
        )
        if (Result.isFailure(answers)) {
          failures.push(`${each.name}: ${answers.failure} (${sql.success.text})`)
          continue
        }
        vectors.forEach(({ slots, expected }, i) => {
          drawn.drew(...valueShapes(slots))
          const raw = answers.success[i]
          const { value, refused } = recorded(expected)
          const agrees = Option.match(value, {
            onSome: want => {
              counts.answered++
              return read(raw, want) === want
            },
            onNone: () => {
              counts.refused++
              return refused && raw === null
            },
          })
          if (!agrees) {
            failures.push(
              `${each.name}: ${inspect({ slots, expected, raw, sql: sql.success.text })}`,
            )
          }
        })
      }
      // `MEASURE_CORPUS=1` prints the counts, for the inventory.
      if (process.env['MEASURE_CORPUS']) console.log(dialect, inspect({ counts, declined }))
      expect(failures.slice(0, 5), `${failures.length} disagreements`).toEqual([])
      expect(drawn.missing(), inspect(drawn.report())).toEqual([])
      // A conditional whose arms are different kinds of value has no SQL type.
      expect(declined).toEqual(['shape/arms of different kinds'])
      expect(counts.answered, inspect(counts)).toBeGreaterThan(5_000)
      expect(counts.refused, inspect(counts)).toBeGreaterThan(300)
    },
    60_000,
  )
})
