/**
 * Stress: `Sql.toCheck` and `Drizzle.toCheck` held to the Schema, on
 * Postgres (PGlite) and SQLite (`node:sqlite`). Seeded single-field Schemas
 * (a kind, a refinement, an absence wrapper) and a few whole-row ones (a
 * root `Expr.refine`, a tagged union, a brand, `BigDecimal`, `DateTimeUtc`)
 * are each put on a table as its `CHECK`, and every candidate column value is
 * inserted: the database must store exactly the values that decode to one
 * `Schema.is` admits. A candidate is a stored form beside the value it
 * decodes to, or none where it decodes to nothing.
 *
 * Seed 20261218; 160 generated Schemas per dialect, each with every candidate
 * of its kind (about 20).
 */
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { SQL } from 'drizzle-orm'
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Opt, Ord, Str } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Sql from '@doeixd/metakit/sql'
import { compositionShapes } from './support/compositionShapes.js'
import {
  MAX,
  dialects,
  open,
  seeded,
  shown,
  type Database,
  type Dialect,
} from './support/sqlStress.js'
import { shapeCounts, shapes } from './support/shapes.js'

const SEED = 20261218
const SCHEMAS = 160
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const controls: ReadonlyArray<string> = shapes.controlText.values
const lone: ReadonlyArray<string> = shapes.loneSurrogate.values

type Codec = Schema.Codec<unknown, unknown>
type Kind = 'int' | 'number' | 'text' | 'boolean'

/** A stored column value beside the value it decodes to (none: it decodes to nothing). */
interface Candidate {
  readonly stored: unknown
  readonly value: Option.Option<unknown>
}
const same = (value: unknown): Candidate => ({ stored: value, value: Option.some(value) })

const candidates = (kind: Kind, dialect: Dialect): ReadonlyArray<Candidate> => {
  switch (kind) {
    case 'int':
      return [
        ...[0, 1, -1, 7, 10, 11, MAX, -MAX, 2 ** 31 - 1, 2 ** 31, -(2 ** 31)].map(same),
        // Past the safe range, and a fraction: Schema.Int refuses both.
        ...pastSafe.map(same),
        same(1.5),
        same(null),
        // SQLite stores text that reads as an integer in an INTEGER column as the integer, and other text as text.
        ...(dialect === 'sqlite'
          ? [{ stored: '1', value: Option.some(1) }, same('x'), same('1.5x')]
          : []),
      ]
    case 'number':
      return [
        ...[0, -0, 0.5, -2.25, 1e308, 1e-200, MAX + 1, 7, 10, 11].map(same),
        ...(dialect === 'postgres' ? [same(NaN), same(Infinity), same(-Infinity)] : [same('x')]),
        same(null),
      ]
    case 'text':
      return [
        ...[
          '',
          'a',
          'A',
          'b',
          'ab',
          'abc',
          'a ',
          'open',
          'Open',
          'closed',
          'é',
          'é',
          '\u{1F600}\u{1F600}',
          '\u{1F600}\u{1F600}\u{1F600}',
        ].map(same),
        ...controls.map(same),
        // A lone surrogate reaches the column as U+FFFD; the value decoded is what the driver reads.
        ...lone.map(each => ({
          stored: each,
          value: Option.some(each.replace(/[\ud800-\udfff]/g, '�')),
        })),
        ...(dialect === 'sqlite' ? [same('a\u0000b')] : []),
        same(null),
      ]
    case 'boolean':
      return dialect === 'postgres'
        ? [same(true), same(false), same(null)]
        : [
            { stored: 1, value: Option.some(true) },
            { stored: 0, value: Option.some(false) },
            { stored: 2, value: Option.none() },
            { stored: 'true', value: Option.none() },
            same(null),
          ]
  }
}

const columnType = (kind: Kind, dialect: Dialect): string =>
  dialect === 'postgres'
    ? { int: 'bigint', number: 'float8', text: 'text', boolean: 'boolean' }[kind]
    : // SQLite: an integer column with INTEGER affinity, the others with none, so a CHECK sees what is stored.
      { int: 'INTEGER', number: '', text: 'TEXT', boolean: '' }[kind]

/**
 * One generated field: its kind, its Schema and a name for the report. A
 * field that is not `nullable` gets a `NOT NULL` column, as `Sql.toCheck`
 * says: a null passes a check of its kind, and `NOT NULL` is the table's.
 */
interface Field {
  readonly kind: Kind
  readonly schema: Codec
  readonly label: string
  readonly nullable: boolean
}

/** Seeded single-field Schemas: a kind, a refinement of it, then an absence wrapper. */
const fields = (seed: number): ReadonlyArray<Field> => {
  const { pick } = seeded(seed)
  const bounds = [-MAX, -1, 0, 7, 10, MAX, 2 ** 31 - 1]
  type Refined = Omit<Field, 'nullable'>
  const refined = (): Refined =>
    pick<() => Refined>([
      () => ({ kind: 'int', schema: Schema.Int, label: 'Int' }),
      () => {
        const [minimum, maximum] = [pick(bounds), pick(bounds)].sort((a, b) => a - b)
        return {
          kind: 'int',
          schema: Schema.Int.check(Schema.isBetween({ minimum: minimum!, maximum: maximum! })),
          label: `Int between ${minimum} ${maximum}`,
        }
      },
      () => {
        const bound = pick(bounds)
        return {
          kind: 'int',
          schema: Schema.Int.check(Schema.isGreaterThan(bound)),
          label: `Int > ${bound}`,
        }
      },
      () => ({ kind: 'int', schema: Schema.Literals([0, 1, MAX]), label: 'Literals 0 1 MAX' }),
      () => {
        const { schema, admits } = pick(shapes.pastSafeRange.schemas)
        return { kind: 'number', schema, label: `past safe ${shown(admits)}` }
      },
      () => ({ kind: 'number', schema: Schema.Number, label: 'Number' }),
      () => ({ kind: 'number', schema: Schema.Finite, label: 'Finite' }),
      () => {
        const bound = pick([0, 7, 10])
        return {
          kind: 'number',
          schema: Schema.Finite.check(Schema.isLessThanOrEqualTo(bound)),
          label: `Finite <= ${bound}`,
        }
      },
      () => ({ kind: 'text', schema: Schema.String, label: 'String' }),
      () => {
        const literals = pick<ReadonlyArray<string>>([
          shapes.caseOnlyLiterals.literals,
          ['open', 'closed'],
        ])
        return {
          kind: 'text',
          schema: Schema.Literals(literals),
          label: `Literals ${literals.join(' ')}`,
        }
      },
      () => {
        const length = pick([1, 2, 3])
        return {
          kind: 'text',
          schema: Text.schema.check(Schema.isMaxCodePoints(length)),
          label: `Text maxCodePoints ${length}`,
        }
      },
      () => ({ kind: 'text', schema: Text.schema, label: 'Text' }),
      () => ({
        kind: 'text',
        schema: Schema.String.pipe(Schema.brand('Slug')),
        label: 'String brand',
      }),
      () => ({ kind: 'boolean', schema: Schema.Boolean, label: 'Boolean' }),
      () => ({ kind: 'boolean', schema: Schema.Literal(true), label: 'Literal true' }),
    ])()
  return Array.from({ length: SCHEMAS }, () => {
    const field = refined()
    return pick<() => Field>([
      () => ({ ...field, nullable: false }),
      () => ({
        ...field,
        schema: Schema.NullOr(field.schema),
        label: `NullOr ${field.label}`,
        nullable: true,
      }),
    ])()
  })
}

/** A Schema of rows and the shapes of row 78 or the composition table it draws. */
interface Case {
  readonly label: string
  readonly schema: Codec
  readonly columns: Readonly<Record<Dialect, string>>
  /** Each candidate row: the values stored in column order, beside the row they decode to. */
  readonly rows: ReadonlyArray<{
    readonly stored: ReadonlyArray<unknown>
    readonly value: Option.Option<unknown>
  }>
  readonly drew: ReadonlyArray<{ readonly label: string }>
}

const fieldCase = (field: Field, dialect: Dialect): Case => {
  return {
    label: field.label,
    schema: Schema.Struct({ f: field.schema }),
    columns: {
      postgres: `"f" ${columnType(field.kind, 'postgres')}${field.nullable ? '' : ' NOT NULL'}`,
      sqlite: `"f" ${columnType(field.kind, 'sqlite')}${field.nullable ? '' : ' NOT NULL'}`,
    },
    rows: candidates(field.kind, dialect).map(({ stored, value }) => ({
      stored: [stored],
      value: Option.map(value, f => ({ f })),
    })),
    drew: [
      shapes.schemaRule,
      ...(field.label.includes('past safe') ? [shapes.pastSafeRange] : []),
      ...(field.label.endsWith('Literals a A') ? [shapes.caseOnlyLiterals] : []),
    ],
  }
}

/** Whole-row Schemas: a root refinement, optional and Option fields, a tagged union, Effect data. */
const rowCases = (dialect: Dialect): ReadonlyArray<Case> => {
  const states = compositionShapes.refinedRootSchema.states
  const Refined = Schema.Struct({ lo: Schema.Int, hi: Schema.Int, note: Schema.String }).pipe(
    Expr.refine(r => Bool2(Ord.lte(r.lo, r.hi), Str.isEmpty(r.note))),
  )
  const int = dialect === 'postgres' ? 'bigint' : 'INTEGER'
  const txt = dialect === 'postgres' ? 'text' : 'TEXT'
  return [
    {
      label: 'root Expr.refine lo <= hi or note empty',
      schema: Refined,
      columns: {
        postgres: `"lo" bigint NOT NULL, "hi" bigint NOT NULL, "note" text NOT NULL`,
        sqlite: `"lo" INTEGER NOT NULL, "hi" INTEGER NOT NULL, "note" TEXT NOT NULL`,
      },
      rows: [
        ...states.map(s => ({ stored: [s.lo, s.hi, s.note], value: Option.some(s) })),
        { stored: [5, 1, 'x'], value: Option.some({ lo: 5, hi: 1, note: 'x' }) },
        { stored: [5, 1, ''], value: Option.some({ lo: 5, hi: 1, note: '' }) },
        { stored: [null, 1, ''], value: Option.some({ lo: null, hi: 1, note: '' }) },
      ],
      drew: [compositionShapes.refinedRootSchema],
    },
    {
      label: 'optionalKey, NullOr and Option of an Int > 0',
      schema: Schema.Struct({
        k: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
        n: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
        o: Schema.OptionFromNullOr(Schema.Int.check(Schema.isGreaterThan(0))),
      }),
      columns: {
        postgres: `"k" bigint, "n" bigint, "o" bigint`,
        sqlite: `"k" INTEGER, "n" INTEGER, "o" INTEGER`,
      },
      rows: [
        { stored: [null, null, null], value: Option.some({ n: null, o: Option.none() }) },
        { stored: [1, 1, 1], value: Option.some({ k: 1, n: 1, o: Option.some(1) }) },
        { stored: [-1, 1, 1], value: Option.some({ k: -1, n: 1, o: Option.some(1) }) },
        { stored: [1, -1, 1], value: Option.some({ k: 1, n: -1, o: Option.some(1) }) },
        { stored: [1, 1, -1], value: Option.some({ k: 1, n: 1, o: Option.some(-1) }) },
      ],
      drew: [shapes.optionField, shapes.nullOntoHeldKey],
    },
    {
      label: 'a tagged union with a checked field',
      schema: Schema.Struct({
        v: Schema.Union([
          Schema.TaggedStruct('A', { n: Schema.Int.check(Schema.isGreaterThan(0)) }),
          Schema.TaggedStruct('B', { s: Schema.Literals(['x', 'y']) }),
        ]),
      }),
      columns: {
        postgres: `"v__tag" text, "v_n" bigint, "v_s" text`,
        sqlite: `"v__tag" TEXT, "v_n" INTEGER, "v_s" TEXT`,
      },
      rows: [
        { stored: ['A', 1, null], value: Option.some({ v: { _tag: 'A', n: 1 } }) },
        { stored: ['A', -1, null], value: Option.some({ v: { _tag: 'A', n: -1 } }) },
        { stored: ['B', null, 'x'], value: Option.some({ v: { _tag: 'B', s: 'x' } }) },
        { stored: ['B', null, 'z'], value: Option.some({ v: { _tag: 'B', s: 'z' } }) },
        { stored: ['C', null, null], value: Option.none() },
      ],
      drew: [shapes.variantField],
    },
    {
      label: 'BigDecimal and DateTimeUtc, as their encoded text',
      schema: Schema.Struct({ amount: Schema.BigDecimal, at: Schema.DateTimeUtc }),
      columns: {
        postgres: `"amount" text NOT NULL, "at" text NOT NULL`,
        sqlite: `"amount" TEXT NOT NULL, "at" TEXT NOT NULL`,
      },
      rows: [
        ...compositionShapes.effectDataInStep.amounts.map((amount, index) => {
          const at = compositionShapes.effectDataInStep.times[index % 3]!
          return {
            stored: [BigDecimal.format(amount), DateTime.formatIso(at)],
            value: Option.some({ amount, at }),
          }
        }),
        { stored: ['not a number', '2026-06-15T12:30:00.000Z'], value: Option.none() },
        { stored: ['1', 'yesterday'], value: Option.none() },
      ],
      drew: [compositionShapes.effectDataInStep],
    },
    {
      // A column under a nullable struct cannot be NOT NULL: the table has no way to say "null only with its struct".
      label: 'a struct under NullOr whose field is checked',
      schema: Schema.Struct({
        o: Schema.NullOr(
          Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)), y: Schema.Int }),
        ),
      }),
      columns: { postgres: `"o_x" ${int}, "o_y" ${int}`, sqlite: `"o_x" ${int}, "o_y" ${int}` },
      rows: [
        { stored: [null, null], value: Option.some({ o: null }) },
        { stored: [-1, 1], value: Option.some({ o: { x: -1, y: 1 } }) },
        { stored: [1, 1], value: Option.some({ o: { x: 1, y: 1 } }) },
        { stored: [1, null], value: Option.some({ o: { x: 1, y: null } }) },
      ],
      drew: [shapes.absentAncestor],
    },
    {
      label: 'a list whose elements are checked',
      schema: Schema.Struct({ xs: Schema.Array(Schema.Int.check(Schema.isGreaterThan(0))) }),
      columns: { postgres: `"xs" bigint[]`, sqlite: `"xs" ${txt}` },
      rows: [
        {
          stored: [dialect === 'postgres' ? '{1,2}' : '[1,2]'],
          value: Option.some({ xs: [1, 2] }),
        },
        {
          stored: [dialect === 'postgres' ? '{1,-2}' : '[1,-2]'],
          value: Option.some({ xs: [1, -2] }),
        },
      ],
      drew: [shapes.boundedFold],
    },
  ]
}

/** `a or b`, so a root refinement holds of rows of either kind. */
function Bool2<E>(a: Expr.Expr<E, boolean | null>, b: Expr.Expr<E, boolean | null>) {
  return Opt.getOrElse(Expr.orElse(a, b, Expr.NullAs.False()), false)
}

/** A Drizzle table with no column types it would refuse, for its `toCheck`. */
const drizzleTableOf = (dialect: Dialect, name: string, columns: string) => {
  const names = [...columns.matchAll(/"([^"]+)"/g)].map(each => each[1]!)
  return dialect === 'postgres'
    ? pgTable(name, Object.fromEntries(names.map(each => [each, pgText(each)])))
    : sqliteTable(name, Object.fromEntries(names.map(each => [each, text(each)])))
}

/** A Drizzle `CHECK` expression as text, its columns unqualified. */
const asText = (built: SQL, table: string): string =>
  `CHECK (${built
    .toQuery({
      escapeName: name => `"${name}"`,
      escapeParam: () => {
        throw new Error('a CHECK takes no parameter')
      },
      escapeString: value => `'${value.replaceAll("'", "''")}'`,
    })
    .sql.replaceAll(`"${table}".`, '')})`

/** Whether the database stores each candidate row, against whether it decodes to a value the Schema admits. */
const disagreements = async (
  db: Database,
  table: string,
  check: string,
  test: Case,
): Promise<ReadonlyArray<string>> => {
  const created = await db.run(`CREATE TABLE "${table}" (${test.columns[db.dialect]}, ${check})`)
  if (Result.isFailure(created))
    return [`${test.label}: the CHECK does not create: ${created.failure} ${check}`]
  const is = Schema.is(test.schema)
  const found: Array<string> = []
  for (const row of test.rows) {
    const marks = row.stored
      .map((_, index) => (db.dialect === 'postgres' ? `$${index + 1}` : '?'))
      .join(', ')
    const stored = await db.run(`INSERT INTO "${table}" VALUES (${marks})`, row.stored)
    const admitted = Result.isSuccess(stored)
    const want = Option.match(row.value, { onNone: () => false, onSome: is })
    if (admitted !== want) {
      found.push(
        `${test.label} stored ${shown(row.stored)}: Schema.is ${want}, CHECK stores ${admitted} (${check})`,
      )
    }
  }
  return found
}

/**
 * The disagreements known, by the start of the line each prints: each a
 * finding of `docs/design/metakit/probes/sql-stress-2026-12-18.md`. The
 * replay test below fails once one no longer reproduces.
 */
const known: ReadonlyArray<{
  readonly id: string
  readonly dialects: ReadonlyArray<Dialect>
  readonly line: RegExp
}> = [
  {
    // A struct under NullOr is present where its witness column (`o_x`) is not null; a null in
    // another never-null field under it is a value Schema.is refuses, which no NOT NULL can forbid.
    id: 'SS-C1',
    dialects: ['postgres', 'sqlite'],
    line: /^(Sql|Drizzle)\.toCheck a struct under NullOr whose field is checked stored \[1,null\]: Schema\.is false, CHECK stores true/,
  },
  {
    // SQLite types a column by nothing: a Schema.Number field's CHECK states no kind, so text is stored.
    id: 'SS-C2',
    dialects: ['sqlite'],
    line: /^(Sql|Drizzle)\.toCheck (NullOr )?Number stored \["x"\]: Schema\.is false, CHECK stores true \(CHECK \(TRUE\)\)$/,
  },
  {
    // The encoded text of a BigDecimal or a DateTimeUtc is not checked, and not named as omitted.
    id: 'SS-C3',
    dialects: ['postgres', 'sqlite'],
    line: /^(Sql|Drizzle)\.toCheck BigDecimal and DateTimeUtc, as their encoded text stored \["(not a number|1)","[^"]*"\]: Schema\.is false, CHECK stores true \(CHECK \(TRUE\)\)$/,
  },
]

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  it('stores exactly the rows that decode to a value Schema.is admits', async () => {
    let n = 0
    const found: Array<string> = []
    const declined = new Map<string, number>()
    let checked = 0
    const applies: ReadonlyArray<{ readonly label: string }> = [
      shapes.schemaRule,
      shapes.pastSafeRange,
      shapes.caseOnlyLiterals,
      shapes.optionField,
      shapes.nullOntoHeldKey,
      shapes.absentAncestor,
      compositionShapes.refinedRootSchema,
      compositionShapes.effectDataInStep,
    ]
    const counts = shapeCounts(applies)
    const cases = [...fields(SEED).map(field => fieldCase(field, dialect)), ...rowCases(dialect)]
    for (const test of cases) {
      for (const door of ['Sql.toCheck', 'Drizzle.toCheck'] as const) {
        const table = `c${n++}`
        // A Schema given to a door is drawn, whether the door states its rules or refuses them by name.
        counts.drew(...test.drew)
        let check: Result.Result<string, { readonly message: string }>
        try {
          check =
            door === 'Sql.toCheck'
              ? Sql.toCheck(test.schema, { dialect })
              : Result.map(
                  Drizzle.toCheck(
                    test.schema,
                    drizzleTableOf(dialect, table, test.columns[dialect]),
                    { dialect },
                  ),
                  built => asText(built, table),
                )
        } catch (error) {
          found.push(`${door} ${test.label}: threw ${String(error)}`)
          continue
        }
        if (Result.isFailure(check)) {
          const reason = `${door} ${test.label}: ${check.failure.message.slice(0, 120)}`
          declined.set(reason, (declined.get(reason) ?? 0) + 1)
          continue
        }
        checked++
        found.push(
          ...(await disagreements(db, table, check.success, test)).map(line => `${door} ${line}`),
        )
      }
    }
    if (process.env['SQL_STRESS_REPORT']) {
      console.log(
        JSON.stringify(
          { dialect, checked, declined: Object.fromEntries(declined), shapes: counts.report() },
          null,
          1,
        ),
      )
    }
    const mine = known.filter(each => each.dialects.includes(dialect))
    expect(found.filter(line => !mine.some(each => each.line.test(line)))).toEqual([])
    // Each known disagreement still reproduces: one that does not is fixed, and leaves `known`.
    expect(
      mine.filter(each => !found.some(line => each.line.test(line))).map(each => each.id),
    ).toEqual([])
    expect(checked).toBeGreaterThan(SCHEMAS)
    expect(counts.missing()).toEqual([])
  }, 120_000)
})
