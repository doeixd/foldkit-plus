/**
 * The SQL torture tests' generator (`test/torture-*.test.ts`): random row
 * Schemas, rows of hard values, and terms over the places a row declares, as
 * data that shrinks. `sqlStress.ts` draws terms over one fixed row; here the
 * row itself is drawn, so a flattened column's name, its container's absence
 * and its Schema's kind are what varies. The databases, the literals and the
 * comparison are that file's.
 */
import { bigint, boolean, doublePrecision, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { appendFileSync } from 'node:fs'
import { customType, integer, sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import type { Table } from 'drizzle-orm'
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Str, Time } from '@doeixd/metakit'
import { CalendarDay, Decimal, Id, Text } from '@doeixd/metakit/domain'
import {
  MAX,
  numberLiterals,
  open,
  pgArray,
  seeded,
  textLiterals,
  type Database,
  type Dialect,
  type Draw,
} from '../../../metakit/test/support/sqlStress.js'
import { shapes } from '../../../metakit/test/support/shapes.js'

/** What a term answers with, and what a place holds: `opaque` is asked only whether it is there. */
export type Kind = 'num' | 'text' | 'bool' | 'nums' | 'texts' | 'opaque'

/** A column of a flattened row: the place it keeps, and how each database declares it. */
export interface Place {
  readonly path: ReadonlyArray<string>
  readonly kind: Kind
  readonly column: Readonly<Record<Dialect, string>>
  /** Whether a write of a drawn value of its kind may be stored there. */
  readonly nullable: boolean
}

/** A row as its Schema's `Type` holds it. */
export type Row = Readonly<Record<string, unknown>>

/** What a term is asked beside the row, bound as parameters. */
export const Given = Schema.Struct({
  n: Schema.Number,
  t: Schema.String,
  b: Schema.Boolean,
  none: Schema.NullOr(Schema.Int),
  // What `binder` puts a term's own literals in: slots of the Schemas a stored statement binds.
  i0: Schema.Int,
  i1: Schema.Int,
  i2: Schema.Int,
  t0: Schema.String,
  t1: Schema.String,
  t2: Schema.String,
  b0: Schema.Boolean,
  b1: Schema.Boolean,
})
export type Given = typeof Given.Type
const unbound = { i0: 0, i1: 0, i2: 0, t0: '', t1: '', t2: '', b0: false, b1: false }
/** Parameters a stored statement is first kept under, so the ones asked for are bound into a statement read back. */
export const givenBefore: Given = { n: 3, t: 'before', b: true, none: null, ...unbound }
export type Env = { readonly row: Row; readonly given: Given }
export type Term = Expr.Expr<Env, unknown>

/** A field's Schema with how to draw a value of it; `absent` is a key left out. */
export interface Drawn {
  readonly label: string
  readonly schema: Schema.Top
  readonly draw: (draw: Draw) => unknown
  readonly places: (at: ReadonlyArray<string>, nullable: boolean) => ReadonlyArray<Place>
  /** The structs, unions and records under the field, each asked only whether it is there. */
  readonly holders: (at: ReadonlyArray<string>) => ReadonlyArray<ReadonlyArray<string>>
  /** The structs it holds a value of, one for each variant of a union; none for a value of one column. */
  readonly members?: ReadonlyArray<Member>
}
/** A struct with the Schema it was declared by, which a write of it whole names. */
export interface Member {
  readonly schema: Schema.Struct<Schema.Struct.Fields>
  readonly tag: Option.Option<string>
  readonly fields: ReadonlyArray<readonly [string, Drawn]>
}
const absent: unique symbol = Symbol('a key left out')

const column = {
  int: { postgres: 'bigint', sqlite: 'INTEGER' },
  float: { postgres: 'float8', sqlite: '' },
  text: { postgres: 'text', sqlite: 'TEXT' },
  bool: { postgres: 'boolean', sqlite: 'INTEGER' },
  texts: { postgres: 'text[]', sqlite: 'TEXT' },
  ints: { postgres: 'bigint[]', sqlite: 'TEXT' },
  floats: { postgres: 'float8[]', sqlite: 'TEXT' },
} as const satisfies Record<string, Readonly<Record<Dialect, string>>>

/** Text that would do something if a statement held it. */
export const hostileText: ReadonlyArray<string> = [
  "'; DROP TABLE t; --",
  '$1',
  '?',
  '%',
  '_',
  '\\',
  '\\%',
  '"',
  "''",
  '/*',
  'NULL',
  'a%b_c\\d',
  'x'.repeat(5000),
]

const texts = (dialect: Dialect): ReadonlyArray<string> => [
  ...textLiterals(dialect),
  ...shapes.controlText.values,
  ...hostileText,
  'A ',
  'İ',
]

/** A value of `schema` from `pool`: the values it refuses are never drawn. */
const from = (schema: Schema.Top, pool: ReadonlyArray<unknown>) => {
  const admits = Schema.is(schema)
  const held = pool.filter(value => admits(value))
  if (held.length === 0) throw new Error('a pool with no value of its Schema')
  return ({ pick }: Draw) => pick(held)
}

const scalar = (
  label: string,
  kind: Kind,
  schema: Schema.Top,
  pool: ReadonlyArray<unknown>,
  type: Readonly<Record<Dialect, string>>,
): Drawn => ({
  label,
  schema,
  draw: from(schema, pool),
  places: (path, nullable) => [{ path, kind, column: type, nullable }],
  holders: () => [],
})

const AccountId = Id.make('Account')
const Slug = Schema.String.pipe(Schema.brand('Slug'))

/** The Schemas of one column. */
const scalars = (dialect: Dialect): ReadonlyArray<() => Drawn> => {
  // SQLite stores NaN as NULL, which its contract leaves to the table (`docs/targets.md`).
  const numbers = [...numberLiterals, Infinity, -Infinity, ...(dialect === 'postgres' ? [NaN] : [])]
  const pool = texts(dialect)
  const num = (label: string, schema: Schema.Top, values: ReadonlyArray<unknown> = numbers) =>
    scalar(label, 'num', schema, values, column.int)
  const txt = (label: string, schema: Schema.Top, values: ReadonlyArray<unknown> = pool) =>
    scalar(label, 'text', schema, values, column.text)
  return [
    () => num('Int', Schema.Int),
    () => num('Int', Schema.Int),
    () =>
      num(
        'Int 0..10',
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        [0, 1, 7, 10],
      ),
    () => num('Decimal', Decimal.make(), [0, 1, -1, 150, -250, MAX]),
    () =>
      num('CalendarDay', CalendarDay.schema, [0, 30, 59, -1, 20_000, ...shapes.calendarEnds.days]),
    () => num('Literals 1 2', Schema.Literals([1, 2]), [1, 2]),
    () => scalar('Number', 'num', Schema.Number, numbers, column.float),
    () => scalar('Finite', 'num', Schema.Finite, numbers, column.float),
    () => txt('String', Schema.String),
    () => txt('String', Schema.String),
    () => txt('Text', Text.schema),
    () => txt('NonEmpty', Schema.NonEmptyString),
    () => txt('Slug', Slug),
    () => txt('Id', AccountId),
    () => txt('Literals', Schema.Literals(['a', 'A', 'open']), ['a', 'A', 'open']),
    () => scalar('Boolean', 'bool', Schema.Boolean, [true, false], column.bool),
    () =>
      scalar('BigInt', 'opaque', Schema.BigInt, [0n, -1n, 2n ** 62n, BigInt(MAX) + 1n], column.int),
    () => scalar('Date', 'opaque', Schema.Date, [new Date(0), new Date(1e12)], column.text),
    () =>
      scalar(
        'DateTimeUtc',
        'opaque',
        Schema.DateTimeUtc,
        [DateTime.makeUnsafe(0), DateTime.makeUnsafe(1e12)],
        column.text,
      ),
    () =>
      scalar(
        'BigDecimal',
        'opaque',
        Schema.BigDecimal,
        [BigDecimal.fromStringUnsafe('1.10'), BigDecimal.fromStringUnsafe('-3')],
        column.text,
      ),
  ]
}

const listOf = (
  { pick }: Draw,
  pool: ReadonlyArray<unknown>,
  most: number,
): ReadonlyArray<unknown> => {
  const length = pick([0, 1, 1, 2, most])
  return Array.from({ length }, () => pick(pool))
}

/** The Schemas of one column that holds a list. */
const lists = (dialect: Dialect): ReadonlyArray<() => Drawn> => {
  const words = texts(dialect).filter(text => text.length < 100)
  const ints = numberLiterals.filter(Number.isSafeInteger)
  const list = (
    label: string,
    kind: 'nums' | 'texts',
    schema: Schema.Top,
    draw: (draw: Draw) => unknown,
    type: Readonly<Record<Dialect, string>>,
  ): Drawn => ({
    label,
    schema,
    draw,
    places: (path, nullable) => [{ path, kind, column: type, nullable }],
    holders: () => [],
  })
  const portable = words.filter(text => !text.includes('\u0000'))
  return [
    () =>
      list(
        'Array String',
        'texts',
        Schema.Array(Schema.String),
        draw => listOf(draw, words, 4),
        column.texts,
      ),
    () =>
      list(
        'Array Int',
        'nums',
        Schema.Array(Schema.Int),
        draw => listOf(draw, ints, 4),
        column.ints,
      ),
    () =>
      list(
        'Array NullOr Int',
        'nums',
        Schema.Array(Schema.NullOr(Schema.Int)),
        draw => listOf(draw, [null, ...ints], 4),
        column.ints,
      ),
    () =>
      list(
        'Array NullOr String',
        'texts',
        Schema.Array(Schema.NullOr(Schema.String)),
        draw => listOf(draw, [null, 'NULL', ...words], 4),
        column.texts,
      ),
    () =>
      list(
        'Array Finite',
        'nums',
        Schema.Array(Schema.Finite),
        draw => listOf(draw, [0, -0, 0.5, -2.25, 1e-200, 1e300], 3),
        column.floats,
      ),
    () =>
      list(
        'Tuple Int Int',
        'nums',
        Schema.Tuple([Schema.Int, Schema.Int]),
        ({ pick }) => [pick(ints), pick(ints)],
        column.ints,
      ),
    () =>
      list(
        'Set String',
        'texts',
        Sets.of(Schema.String),
        draw => new Set(listOf(draw, portable, 4)),
        column.texts,
      ),
    () =>
      list(
        'Set Int',
        'nums',
        Sets.of(Schema.Int),
        draw => new Set(listOf(draw, ints, 4)),
        column.ints,
      ),
  ]
}

/** The absence forms a field takes: every one reads as null and is stored as NULL. */
const wrappers: ReadonlyArray<{
  readonly label: string
  readonly wrap: (schema: Schema.Top) => Schema.Top
  readonly some: (value: unknown) => unknown
  readonly none: unknown
}> = [
  { label: 'NullOr', wrap: Schema.NullOr, some: value => value, none: null },
  { label: 'Option', wrap: Schema.Option, some: Option.some, none: Option.none() },
  {
    label: 'OptionFromNullOr',
    wrap: Schema.OptionFromNullOr,
    some: Option.some,
    none: Option.none(),
  },
  { label: 'optionalKey', wrap: Schema.optionalKey, some: value => value, none: absent },
  { label: 'optional', wrap: Schema.optional, some: value => value, none: undefined },
  { label: 'UndefinedOr', wrap: Schema.UndefinedOr, some: value => value, none: undefined },
]

/** The forms whose write SQL states the check of: `undefined` beside a value is declined by name. */
const stated = wrappers.filter(({ label }) => label !== 'optional' && label !== 'UndefinedOr')

const wrapped = (inner: Drawn, { pick }: Draw, forms = wrappers): Drawn => {
  const form = pick(forms)
  return {
    ...inner,
    label: `${form.label}(${inner.label})`,
    schema: form.wrap(inner.schema),
    draw: draw => (draw.next() < 0.35 ? form.none : form.some(inner.draw(draw))),
    places: at => inner.places(at, true),
  }
}

/**
 * Names a column is hard to call: SQL's own words, a quote, a delimiter, a
 * case twin, `json_each`'s columns, `Object.prototype`'s keys, text that
 * reads as a parameter, and one past Postgres's 63 bytes.
 */
export const hardNames: ReadonlyArray<string> = [
  'order',
  'select',
  'a',
  'A',
  'b',
  'a_b',
  'a"b',
  'a.b',
  "it's",
  'x y',
  'back\\slash',
  '$1',
  '?',
  '$',
  'é',
  'e\u0301',
  '\u{1F600}',
  'constructor',
  'toString',
  'toJSON',
  'node',
  'segments',
  'ast',
  'pipe',
  'valueOf',
  'then',
  '0',
  'id',
  'value',
  'key',
  'rowid',
  'TRUE',
  'NULL',
  '--',
  't',
  'n'.repeat(70),
]

const record = (fields: ReadonlyArray<readonly [string, Drawn]>, draw: Draw): Row =>
  Object.fromEntries(
    fields.flatMap(([name, field]) => {
      const value = field.draw(draw)
      return value === absent ? [] : [[name, value]]
    }),
  )

const schemaOf = (fields: ReadonlyArray<readonly [string, Drawn]>) =>
  Schema.Struct(Object.fromEntries(fields.map(([name, { schema }]) => [name, schema] as const)))

const shownFields = (fields: ReadonlyArray<readonly [string, Drawn]>): string =>
  fields.map(([name, { label }]) => `${JSON.stringify(name.slice(0, 12))}: ${label}`).join(', ')

const struct = (
  fields: ReadonlyArray<readonly [string, Drawn]>,
  schema = schemaOf(fields),
): Drawn => ({
  label: `{ ${shownFields(fields)} }`,
  schema,
  members: [{ schema, tag: Option.none(), fields }],
  draw: draw => record(fields, draw),
  places: (at, nullable) =>
    fields.flatMap(([name, field]) => field.places([...at, name], nullable)),
  holders: at => [at, ...fields.flatMap(([name, field]) => field.holders([...at, name]))],
})

/** A tagged union of structs; a field two members share is one column of one Schema. */
const union = (shared: readonly [string, Drawn], own: readonly [string, Drawn]): Drawn => {
  const members = [
    { tag: 'A', fields: [shared, own] },
    { tag: 'B', fields: [shared] },
    { tag: 'C', fields: [] },
  ].map(({ tag, fields }) => ({
    tag,
    fields,
    schema: Schema.TaggedStruct(
      tag,
      Object.fromEntries(fields.map(([name, { schema }]) => [name, schema])),
    ),
  }))
  return {
    members: members.map(({ tag, fields, schema }) => ({ schema, fields, tag: Option.some(tag) })),
    label: `A { ${shownFields([shared, own])} } | B { ${shownFields([shared])} } | C`,
    schema: Schema.Union(members.map(({ schema }) => schema)),
    draw: draw => {
      const { tag, fields } = draw.pick(members)
      return { _tag: tag, ...record(fields, draw) }
    },
    places: at => [
      { path: [...at, '_tag'], kind: 'text', column: column.text, nullable: false },
      ...[shared, own].flatMap(([name, field]) => field.places([...at, name], true)),
    ],
    holders: at => [at],
  }
}

/** A record of open keys: no column holds one, so a read of a key is refused by name. */
const open_: Drawn = {
  label: 'Record String Int',
  schema: Schema.Record(Schema.String, Schema.Int),
  draw: ({ pick }) => pick([{}, { k: 1 }, { k: 7, a: 2 }]),
  places: () => [],
  holders: at => [[...at, 'k']],
}

/** Names of which some meet once a struct's are joined to its own. */
const meeting: ReadonlyArray<string> = ['a', 'b', 'a_b', 'A', 'a_a', 'b_a']

const names = ({ pick, next }: Draw, count: number): ReadonlyArray<string> => {
  const taken = new Set<string>()
  const pool = next() < 0.3 ? meeting : hardNames
  while (taken.size < count) taken.add(pick(pool))
  return [...taken]
}

/** A row Schema that was drawn, with the places its table keeps. */
export interface Table_ {
  readonly fields: ReadonlyArray<readonly [string, Drawn]>
  readonly schema: Schema.Codec<Row, unknown>
  readonly label: string
  readonly places: ReadonlyArray<Place>
  readonly holders: ReadonlyArray<ReadonlyArray<string>>
  /** Keys of open records, which no column holds. */
  readonly keys: ReadonlyArray<ReadonlyArray<string>>
}

export const tableOf = (fields: Table_['fields']): Table_ => ({
  fields,
  // cast: the fields' `Type`s are drawn, so the row is known only as a record of its names.
  schema: schemaOf(fields) as unknown as Schema.Codec<Row, unknown>,
  label: `{ ${shownFields(fields)} }`,
  places: fields.flatMap(([name, field]) => field.places([name], false)),
  holders: fields.flatMap(([name, field]) => field.holders([name])),
  keys: fields.flatMap(([name, field]) => (field === open_ ? [[name, 'k']] : [])),
})

/** Schemas of one column whose check SQL does not state, so a write of one is declined by name. */
const unstated: ReadonlyArray<string> = ['Id', 'NonEmpty']

/** Operations SQL declines whatever they read, or over most operands. */
export const declinedOperations: ReadonlySet<string> = new Set([
  'anyNum',
  'everyText',
  'numAtOf',
  'numAt',
  'textAt',
  'div',
  'divBy',
  'rem',
  'addDays',
  'addMonths',
  'daysBetween',
  'startOfMonth',
])

/**
 * A row of the Schemas an `UPDATE` takes: each column's check is one SQL
 * states, and no struct may be absent, so no write is inside one that is.
 */
export const drawStatedTable = (draw: Draw, dialect: Dialect): Table_ => {
  const { pick, next } = draw
  const leaf = (): Drawn => {
    let inner = pick(scalars(dialect))()
    while (
      unstated.includes(inner.label) ||
      inner.places([], false).some(({ kind }) => kind === 'opaque')
    ) {
      inner = pick(scalars(dialect))()
    }
    return next() < 0.45 ? wrapped(inner, draw, stated) : inner
  }
  const field = (depth: number): Drawn => {
    const roll = next()
    if (depth === 0 || roll < 0.7) return leaf()
    if (roll < 0.92) {
      return struct(names(draw, pick([2, 3])).map(name => [name, field(depth - 1)] as const))
    }
    const [first = 'a', second = 'b'] = names(draw, 2)
    return union([first, leaf()], [second, leaf()])
  }
  return tableOf(names(draw, pick([3, 4, 5, 6])).map(name => [name, field(2)] as const))
}

/**
 * A row of three to six fields. With `writes`, mostly of the columns an
 * `UPDATE` writes: a set and a value only its decode reads are declined by name.
 */
export const drawTable = (draw: Draw, dialect: Dialect, writes = false): Table_ => {
  const { pick, next } = draw
  const written = (drawn: Drawn) =>
    drawn.places(['a'], false).every(({ kind }) => kind !== 'opaque') &&
    !drawn.label.startsWith('Set')
  const leaf = (): Drawn => {
    let inner = next() < (writes ? 0.12 : 0.25) ? pick(lists(dialect))() : pick(scalars(dialect))()
    while (writes && !written(inner) && next() < 0.9) inner = pick(scalars(dialect))()
    return next() < 0.5 ? wrapped(inner, draw) : inner
  }
  const field = (depth: number): Drawn => {
    const roll = next()
    if (depth === 0 || roll < 0.6) return leaf()
    const inner =
      roll < 0.85
        ? struct(names(draw, pick([1, 2, 3])).map(name => [name, field(depth - 1)] as const))
        : roll < 0.96
          ? (() => {
              const [first = 'a', second = 'b'] = names(draw, 2)
              return union([first, leaf()], [second, leaf()])
            })()
          : open_
    return next() < 0.5 ? wrapped(inner, draw) : inner
  }
  const fields = names(draw, pick([3, 4, 5, 6])).map(name => [name, field(2)] as const)
  // Beside an open record, sometimes the field its key's name would be once joined (a32e3a387).
  const beside = fields.flatMap(([name, drawn]) =>
    drawn === open_ && next() < 0.7 ? [[`${name}_k`, pick(scalars(dialect))()] as const] : [],
  )
  return tableOf([
    ...fields,
    ...beside.filter(([name]) => !fields.some(([other]) => other === name)),
  ])
}

/** The name the default columns give a place. */
export const columnName = (path: ReadonlyArray<string>): string => path.join('_')

/**
 * Two places of one name, as each database compares names: SQLite folds
 * ASCII case, and Postgres keeps a name's first 63 bytes.
 */
export const clash = (table: Table_, dialect: Dialect): 'none' | 'named' | 'cut' => {
  const all = table.places.map(({ path }) => columnName(path))
  const fold = (name: string) =>
    dialect === 'sqlite' ? name.replace(/[A-Z]/g, each => each.toLowerCase()) : name
  if (new Set(all.map(fold)).size < all.length) return 'named'
  const cut = (name: string) =>
    new TextDecoder().decode(new TextEncoder().encode(name).slice(0, 63))
  return dialect === 'postgres' && new Set(all.map(cut)).size < all.length ? 'cut' : 'none'
}

export const drawRow = (table: Table_, draw: Draw): Row => {
  const row = record(table.fields, draw)
  if (!Schema.is(table.schema)(row))
    throw new Error(`a drawn row its Schema refuses: ${table.label}`)
  return row
}

// Reading a place: evaluation says what each column holds.

/** The field `name` of what `path` reads, whose Schema was drawn, so its type is known to neither. */
export const childOf = Path.at as (path: object, name: string) => ReturnType<typeof Reflect.get> // cast: no overload takes a drawn path

export const under = (accessor: object, path: ReadonlyArray<string>): Term =>
  path.reduce<ReturnType<typeof Reflect.get>>(childOf, accessor)

const roots = new WeakMap<Schema.Top, { readonly row: object; readonly given: object }>()
const rootsOf = (table: Table_) => {
  const known = roots.get(table.schema)
  if (known !== undefined) return known
  const made = Path.forEnv({ row: table.schema, given: Given })
  roots.set(table.schema, made)
  return made
}

export const placeTerm = (table: Table_, path: ReadonlyArray<string>): Term =>
  under(rootsOf(table).row, path)

const noGiven: Given = { n: 0, t: '', b: false, none: null, ...unbound }

/** What evaluation reads at `path` of `row`: a set as the list of its elements, an absence as null. */
export const readPlace = (table: Table_, path: ReadonlyArray<string>, row: Row): unknown =>
  Result.getOrThrow(Expr.evalResult(placeTerm(table, path), { row, given: noGiven }))

const listLiteral = (items: ReadonlyArray<unknown>): string =>
  items.length === 0
    ? '{}'
    : `{${items
        .map(item =>
          item === null
            ? 'NULL'
            : typeof item === 'number'
              ? Object.is(item, -0)
                ? '-0'
                : String(item)
              : pgArray(1, [String(item)]).slice(1, -1),
        )
        .join(',')}}`

export const opaqueText = (value: unknown): unknown =>
  typeof value === 'bigint'
    ? value
    : value instanceof Date
      ? value.toISOString()
      : DateTime.isDateTime(value)
        ? DateTime.formatIso(value)
        : BigDecimal.isBigDecimal(value)
          ? BigDecimal.format(value)
          : (() => {
              throw new Error(`a value no column holds: ${String(value)}`)
            })()

/** A read value as the parameter its column is given. */
export const storedAs = (dialect: Dialect, place: Place, value: unknown): unknown => {
  if (value === null) return null
  if (Array.isArray(value)) {
    return dialect === 'sqlite' ? JSON.stringify(value) : listLiteral(value)
  }
  if (typeof value === 'boolean') return dialect === 'sqlite' ? (value ? 1 : 0) : value
  if (typeof value === 'number') {
    return dialect === 'postgres' && place.column.postgres === 'float8'
      ? Object.is(value, -0)
        ? '-0'
        : String(value)
      : value
  }
  return typeof value === 'string' ? value : opaqueText(value)
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`

/** The column that names a row to the test, which no row Schema declares. */
export const ROW = '__torture_row'

export const createTable = (
  table: Table_,
  dialect: Dialect,
  name: string,
  constraint = '',
): string =>
  `CREATE TABLE ${quoted(name)} (${[
    `${quoted(ROW)} integer`,
    ...table.places.map(({ path, column: type }) => `${quoted(columnName(path))} ${type[dialect]}`),
    ...(constraint === '' ? [] : [constraint]),
  ].join(', ')})`

/** Stores `rows`, each under its index; gives back what each said, stored or refused. */
export const insertInto = async (
  db: Database,
  table: Table_,
  name: string,
  rows: ReadonlyArray<Row>,
): Promise<ReadonlyArray<Result.Result<unknown, string>>> => {
  const marks = [ROW, ...table.places].map((_, at) =>
    db.dialect === 'postgres' ? `$${at + 1}` : '?',
  )
  const said: Array<Result.Result<unknown, string>> = []
  for (const [index, row] of rows.entries()) {
    said.push(
      await db.run(`INSERT INTO ${quoted(name)} VALUES (${marks.join(', ')})`, [
        index,
        ...table.places.map(place =>
          storedAs(db.dialect, place, readPlace(table, place.path, row)),
        ),
      ]),
    )
  }
  return said
}

const pgColumn = (type: string, name: string) => {
  switch (type) {
    case 'bigint':
      return bigint(name, { mode: 'number' })
    case 'float8':
      return doublePrecision(name)
    case 'boolean':
      return boolean(name)
    case 'text[]':
      return pgText(name).array()
    case 'bigint[]':
      return bigint(name, { mode: 'number' }).array()
    case 'float8[]':
      return doublePrecision(name).array()
    default:
      return pgText(name)
  }
}
const untyped = customType<{ data: number }>({ dataType: () => '' })
const sqliteColumn = (type: string, name: string, kind: Kind) =>
  kind === 'bool'
    ? integer(name, { mode: 'boolean' })
    : type === 'INTEGER'
      ? integer(name)
      : type === ''
        ? untyped(name)
        : sqliteText(name)

/** The table Drizzle is given: its keys are the names the lowering joins, each column of its declared type. */
export const drizzleTable = (table: Table_, dialect: Dialect, name: string): Table => {
  const keyed = <A>(make: (type: string, name: string, kind: Kind) => A): Record<string, A> =>
    Object.fromEntries(
      table.places.map(({ path, column: type, kind }) => {
        const key = columnName(path)
        return [key, make(type[dialect], key, kind)] as const
      }),
    )
  return dialect === 'postgres'
    ? pgTable(name, keyed(pgColumn))
    : sqliteTable(name, keyed(sqliteColumn))
}

// Terms as data.

export type Spec =
  | { readonly k: 'place'; readonly kind: Kind; readonly path: ReadonlyArray<string> }
  | { readonly k: 'lit'; readonly kind: Kind; readonly value: string | number | boolean }
  | { readonly k: 'given'; readonly kind: Kind; readonly slot: keyof Given }
  | {
      readonly k: 'op'
      readonly kind: Kind
      readonly op: string
      readonly args: ReadonlyArray<Spec>
      /** What the operation holds beside its operands: a list of candidates, a needle. */
      readonly held?: ReadonlyArray<string | number | null>
    }

interface Operation {
  readonly out: Kind
  readonly args: ReadonlyArray<Kind | 'any'>
  readonly held?: 'nums' | 'texts' | 'index' | 'num' | 'text' | 'divisor' | 'label'
  readonly build: (args: ReadonlyArray<Term>, held: ReadonlyArray<string | number | null>) => Term
}

type Num_ = Expr.Expr<Env, number | null>
type Text_ = Expr.Expr<Env, string | null>
type Bool_ = Expr.Expr<Env, boolean | null>
type Nums_ = Expr.Expr<Env, ReadonlyArray<number | null> | null>
type Texts_ = Expr.Expr<Env, ReadonlyArray<string | null> | null>
// casts: an operand is built of the kind its row of `operations` names, which `operand` checks.
const num = (args: ReadonlyArray<Term>, at: number) => args[at]! as Num_
const text = (args: ReadonlyArray<Term>, at: number) => args[at]! as Text_
const bool = (args: ReadonlyArray<Term>, at: number) => args[at]! as Bool_
const nums = (args: ReadonlyArray<Term>, at: number) => args[at]! as Nums_
const textsAt = (args: ReadonlyArray<Term>, at: number) => args[at]! as Texts_
const numbersOf = (held: ReadonlyArray<string | number | null>) =>
  held.filter((each): each is number | null => typeof each !== 'string')
const textsOf = (held: ReadonlyArray<string | number | null>) =>
  held.filter((each): each is string | null => typeof each !== 'number')

const numPair = (build: (a: Num_, b: Num_) => Term, out: Kind = 'num'): Operation => ({
  out,
  args: ['num', 'num'],
  build: args => build(num(args, 0), num(args, 1)),
})
const textPair = (build: (a: Text_, b: Text_) => Term, out: Kind = 'bool'): Operation => ({
  out,
  args: ['text', 'text'],
  build: args => build(text(args, 0), text(args, 1)),
})
const boolPair = (build: (a: Bool_, b: Bool_) => Term): Operation => ({
  out: 'bool',
  args: ['bool', 'bool'],
  build: args => build(bool(args, 0), bool(args, 1)),
})

export const operations: Readonly<Record<string, Operation>> = {
  add: numPair(Num.add),
  sub: numPair(Num.sub),
  mul: numPair(Num.mul),
  min: numPair(Num.min),
  max: numPair(Num.max),
  numOr: numPair(Opt.getOrElse),
  div: numPair((a, b) => Num.div(a, b, { rounding: 'floor', onZero: 'null' })),
  divBy: {
    out: 'num',
    args: ['num'],
    held: 'divisor',
    build: (args, held) => Num.div(num(args, 0), Number(held[0]), { rounding: 'half-even' }),
  },
  rem: numPair((a, b) => Num.rem(a, b, { onZero: 'null' })),
  neg: { out: 'num', args: ['num'], build: args => Num.neg(num(args, 0)) },
  abs: { out: 'num', args: ['num'], build: args => Num.abs(num(args, 0)) },
  addDays: numPair(Time.addDays),
  addMonths: numPair(Time.addMonths),
  daysBetween: numPair(Time.daysBetween),
  startOfMonth: { out: 'num', args: ['num'], build: args => Time.startOfMonth(num(args, 0)) },
  numWhen: {
    out: 'num',
    args: ['bool', 'num', 'num'],
    build: args => Expr.when(bool(args, 0), { then: num(args, 1), else: num(args, 2) }),
  },
  len: { out: 'num', args: ['text'], build: args => Str.len(text(args, 0)) },
  countNums: { out: 'num', args: ['nums'], build: args => Arr.count(nums(args, 0)) },
  countTexts: { out: 'num', args: ['texts'], build: args => Arr.count(textsAt(args, 0)) },
  numAt: {
    out: 'num',
    args: ['nums'],
    held: 'index',
    build: (args, held) => Arr.at(nums(args, 0), Number(held[0])),
  },
  numAtOf: {
    out: 'num',
    args: ['nums', 'num'],
    build: args => Arr.at(nums(args, 0), num(args, 1)),
  },
  textAt: {
    out: 'text',
    args: ['texts'],
    held: 'index',
    build: (args, held) => Arr.at(textsAt(args, 0), Number(held[0])),
  },
  concat: textPair(Str.concat, 'text'),
  textOr: textPair(Opt.getOrElse, 'text'),
  lower: { out: 'text', args: ['text'], build: args => Str.lowerAscii(text(args, 0)) },
  upper: { out: 'text', args: ['text'], build: args => Str.upperAscii(text(args, 0)) },
  trim: { out: 'text', args: ['text'], build: args => Str.trim(text(args, 0)) },
  textWhen: {
    out: 'text',
    args: ['bool', 'text', 'text'],
    build: args => Expr.when(bool(args, 0), { then: text(args, 1), else: text(args, 2) }),
  },
  lt: numPair(Ord.lt, 'bool'),
  lte: numPair(Ord.lte, 'bool'),
  gt: numPair(Ord.gt, 'bool'),
  gte: numPair(Ord.gte, 'bool'),
  numIs: numPair(Eq.is, 'bool'),
  numIsNot: numPair(Eq.isNot, 'bool'),
  numEquals: numPair(Eq.equals, 'bool'),
  textLt: textPair(Str.lt),
  textGte: textPair(Str.gte),
  textIs: textPair(Eq.is),
  textIsNot: textPair(Eq.isNot),
  textEquals: textPair(Eq.equals),
  startsWith: textPair(Str.startsWith),
  endsWith: textPair(Str.endsWith),
  contains: textPair(Str.contains),
  isEmpty: { out: 'bool', args: ['text'], build: args => Str.isEmpty(text(args, 0)) },
  boolIs: boolPair(Eq.is),
  boolEquals: boolPair(Eq.equals),
  numAmong: {
    out: 'bool',
    args: ['num'],
    held: 'nums',
    build: (args, held) => Eq.among(num(args, 0), numbersOf(held)),
  },
  numIn: {
    out: 'bool',
    args: ['num'],
    held: 'nums',
    build: (args, held) => Eq.inSet(num(args, 0), numbersOf(held)),
  },
  textAmong: {
    out: 'bool',
    args: ['text'],
    held: 'texts',
    build: (args, held) => Eq.among(text(args, 0), textsOf(held)),
  },
  textIn: {
    out: 'bool',
    args: ['text'],
    held: 'texts',
    build: (args, held) => Eq.inSet(text(args, 0), textsOf(held)),
  },
  and: boolPair(Bool.and),
  or: boolPair(Bool.or),
  implies: boolPair(Expr.implies),
  andThen: boolPair((a, b) => Expr.andThen(a, b, Expr.NullAs.False())),
  orElse: boolPair((a, b) => Expr.orElse(a, b, Expr.NullAs.Null())),
  numMatch: {
    out: 'num',
    args: ['text', 'num', 'num'],
    held: 'label',
    build: (args, held) =>
      Expr.matchOrElse(text(args, 0), { [String(held[0])]: num(args, 1) }, num(args, 2)),
  },
  not: { out: 'bool', args: ['bool'], build: args => Bool.not(bool(args, 0)) },
  boolWhen: {
    out: 'bool',
    args: ['bool', 'bool', 'bool'],
    build: args => Expr.when(bool(args, 0), { then: bool(args, 1), else: bool(args, 2) }),
  },
  isNone: { out: 'bool', args: ['any'], build: args => Opt.isNone(args[0]!) },
  isSome: { out: 'bool', args: ['any'], build: args => Opt.isSome(args[0]!) },
  hasNum: {
    out: 'bool',
    args: ['nums'],
    held: 'num',
    build: (args, held) => Arr.has(nums(args, 0), numbersOf(held)[0] ?? 0),
  },
  hasText: {
    out: 'bool',
    args: ['texts'],
    held: 'text',
    build: (args, held) => Arr.has(textsAt(args, 0), textsOf(held)[0] ?? ''),
  },
  emptyNums: { out: 'bool', args: ['nums'], build: args => Arr.isEmpty(nums(args, 0)) },
  emptyTexts: { out: 'bool', args: ['texts'], build: args => Arr.nonEmpty(textsAt(args, 0)) },
  anyNum: {
    out: 'bool',
    args: ['nums', 'num'],
    build: args => Arr.any(nums(args, 0), each => Ord.gt(each, num(args, 1))),
  },
  everyText: {
    out: 'bool',
    args: ['texts', 'text'],
    build: args => Arr.every(textsAt(args, 0), each => Eq.isNot(each, text(args, 1))),
  },
}

/** `spec` as a term, its places read by `place`. */
export const buildOver = (
  place: (path: ReadonlyArray<string>) => Term,
  given: (slot: keyof Given) => Term,
  spec: Spec,
): Term => {
  switch (spec.k) {
    case 'place':
      return place(spec.path)
    case 'lit':
      return Expr.lit(spec.value)
    case 'given':
      return given(spec.slot)
    case 'op':
      return operations[spec.op]!.build(
        spec.args.map(each => buildOver(place, given, each)),
        spec.held ?? [],
      )
  }
}

export const build = (table: Table_, spec: Spec): Term =>
  buildOver(
    path => placeTerm(table, path),
    slot => under(rootsOf(table).given, [slot]),
    spec,
  )

/** The row's Schema refined by `spec`, a predicate that reads the row alone. */
export const refinedBy = (table: Table_, spec: Spec): Schema.Codec<Row, unknown> =>
  table.schema.pipe(
    Expr.refine(row => {
      const term: unknown = buildOver(
        path => under(row, path),
        slot => under(rootsOf(table).given, [slot]),
        spec,
      )
      return term as Expr.Expr<Row, boolean | null> // cast: its places are read from the row given
    }),
  )

/** A generator of terms over `table`'s places. */
export const termsOver = (
  table: Table_,
  draw: Draw,
  dialect: Dialect,
  rows: ReadonlyArray<Row>,
  without: ReadonlySet<string> = new Set(),
) => {
  const { pick, next } = draw
  const words = texts(dialect).filter(each => each.length < 100)
  /** What the rows hold, so a comparison meets a value that is there. */
  const held = (kind: Kind): ReadonlyArray<string | number> =>
    table.places
      .filter(place => place.kind === kind)
      .flatMap(({ path }) => rows.map(row => readPlace(table, path, row)))
      .filter((value): value is string | number =>
        typeof value === 'string' ? value.length < 100 : typeof value === 'number',
      )
  const heldNumbers = held('num')
  const heldTexts = held('text')
  const small = [0, 1, 2, -1, 3, 7, 30, 59]
  const number = () => {
    const roll = next()
    return Number(
      roll < 0.4
        ? pick(small)
        : roll < 0.75 && heldNumbers.length > 0
          ? pick(heldNumbers)
          : pick(numberLiterals),
    )
  }
  const word = () => String(next() < 0.5 && heldTexts.length > 0 ? pick(heldTexts) : pick(words))
  const literal = (kind: Kind): Spec => {
    if (kind === 'num') return { k: 'lit', kind, value: number() }
    if (kind === 'text') return { k: 'lit', kind, value: word() }
    return { k: 'lit', kind: 'bool', value: pick([true, false]) }
  }
  const given = (kind: Kind): Spec =>
    kind === 'num'
      ? { k: 'given', kind, slot: without.size > 0 ? 'n' : pick(['n', 'none'] as const) }
      : { k: 'given', kind, slot: kind === 'text' ? 't' : 'b' }
  const placesOf = (kind: Kind) => table.places.filter(place => place.kind === kind)
  const leaf = (kind: Kind): Option.Option<Spec> => {
    const held = placesOf(kind)
    const roll = next()
    if (kind === 'num' && table.keys.length > 0 && next() < 0.1) {
      return Option.some({ k: 'place', kind, path: pick(table.keys) })
    }
    if (held.length > 0 && (roll < 0.7 || kind === 'nums' || kind === 'texts')) {
      return Option.some({ k: 'place', kind, path: pick(held).path })
    }
    if (kind === 'nums' || kind === 'texts' || kind === 'opaque') return Option.none()
    return Option.some(roll < 0.85 ? literal(kind) : given(kind))
  }
  /** Any place at all, a struct, a union or a key of a record among them. */
  const anywhere = (depth: number): Option.Option<Spec> => {
    if (next() < 0.25) return term(pick(['num', 'text', 'bool'] as const), depth)
    const all: ReadonlyArray<Spec> = [
      ...table.places.map(({ path, kind }): Spec => ({ k: 'place', kind, path })),
      ...table.holders.map((path): Spec => ({ k: 'place', kind: 'opaque', path })),
    ]
    return Option.some(pick(all))
  }
  const names = Object.keys(operations).filter(name => !without.has(name))
  const candidates = (held: Operation['held']): ReadonlyArray<string | number | null> => {
    switch (held) {
      case undefined:
        return []
      case 'label':
        return [pick(['a', 'A', 'B', 'open', word()])]
      case 'divisor':
        return [pick([1, 2, 3, -7, 100])]
      case 'index':
        return [pick([0, 1, 2, -1])]
      case 'num':
        return [number()]
      case 'text':
        return [word()]
      case 'nums':
        return Array.from({ length: pick([0, 1, 3]) }, () => (next() < 0.2 ? null : number()))
      case 'texts':
        return Array.from({ length: pick([0, 1, 3]) }, () => (next() < 0.2 ? null : word()))
    }
  }
  const term = (kind: Kind, depth: number): Option.Option<Spec> => {
    if (depth <= 0 || next() < 0.12) return leaf(kind)
    const op = pick(names.filter(name => operations[name]!.out === kind).concat('')) || ''
    const operation = operations[op]
    if (operation === undefined) return leaf(kind)
    const args: Array<Spec> = []
    for (const arg of operation.args) {
      const made = arg === 'any' ? anywhere(depth - 1) : term(arg, depth - 1)
      if (Option.isNone(made)) return leaf(kind)
      args.push(made.value)
    }
    const held = candidates(operation.held)
    return Option.some({
      k: 'op',
      kind,
      op,
      args,
      ...(operation.held === undefined ? {} : { held }),
    })
  }
  const must = (kind: Kind, depth: number): Spec =>
    Option.getOrElse(term(kind, depth), () => literal(kind))
  return {
    term: must,
    given: (): Given => ({
      n: number(),
      t: word(),
      b: pick([true, false]),
      none: null,
      ...unbound,
    }),
  }
}

/** Every smaller term of `spec`'s kind: an operand in its place, a smaller operand, a plain leaf. */
export const smaller = (spec: Spec): ReadonlyArray<Spec> => {
  if (spec.k !== 'op') return []
  const leaves: ReadonlyArray<Spec> =
    spec.kind === 'num'
      ? [{ k: 'lit', kind: 'num', value: 0 }]
      : spec.kind === 'text'
        ? [{ k: 'lit', kind: 'text', value: '' }]
        : spec.kind === 'bool'
          ? [
              { k: 'lit', kind: 'bool', value: true },
              { k: 'lit', kind: 'bool', value: false },
            ]
          : []
  return [
    ...leaves,
    ...spec.args.filter(({ kind }) => kind === spec.kind),
    ...(spec.held !== undefined && spec.held.length > 1
      ? spec.held.map((_, at) => ({ ...spec, held: spec.held!.filter((_, each) => each !== at) }))
      : []),
    ...spec.args.flatMap((arg, at) =>
      smaller(arg).map(each => ({
        ...spec,
        args: spec.args.map((old, index) => (index === at ? each : old)),
      })),
    ),
  ]
}

const slots = {
  num: ['i0', 'i1', 'i2'],
  text: ['t0', 't1', 't2'],
  bool: ['b0', 'b1'],
} as const

/**
 * Puts the literals of the terms given to `bind` in slots of their own, while
 * there are free ones, and what `given` holds as a number with them: a stored
 * statement binds no fraction, no number not said to be whole and no null.
 * `given()` is what holds the values.
 */
export const binder = (given: Given) => {
  const values: { -readonly [slot in keyof Given]: Given[slot] } = { ...given }
  const taken = { num: 0, text: 0, bool: 0 }
  const slotOf = (kind: Kind, value: unknown): Option.Option<keyof Given> => {
    if (kind !== 'num' && kind !== 'text' && kind !== 'bool') return Option.none()
    if (kind === 'num' && !Number.isSafeInteger(value)) return Option.none()
    const slot = slots[kind][taken[kind]]
    if (slot === undefined) return Option.none()
    taken[kind]++
    Object.assign(values, { [slot]: value })
    return Option.some(slot)
  }
  const bind = (spec: Spec): Spec => {
    switch (spec.k) {
      case 'place':
        return spec
      case 'op':
        return { ...spec, args: spec.args.map(bind) }
      case 'lit':
      case 'given': {
        const value = spec.k === 'lit' ? spec.value : given[spec.slot]
        return Option.match(slotOf(spec.kind, value), {
          onNone: () => spec,
          onSome: (slot): Spec => ({ k: 'given', kind: spec.kind, slot }),
        })
      }
    }
  }
  return { bind, given: (): Given => values }
}

const boundSlots = new Set<keyof Given>(Object.values(slots).flat())
/** Whether `spec` reads a slot `binder` put a value in; a term's own reads of what is given are in others. */
export const readsBound = (spec: Spec): boolean =>
  partsOf(spec).some(part => part.k === 'given' && boundSlots.has(part.slot))

/** The places and operations a term holds, to count what was drawn. */
export const partsOf = (spec: Spec): ReadonlyArray<Spec> =>
  spec.k === 'op' ? [spec, ...spec.args.flatMap(partsOf)] : [spec]

export const seedOf = (fixed: number): number =>
  process.env['SQL_TORTURE_SEED'] === undefined
    ? fixed
    : process.env['SQL_TORTURE_SEED'] === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(process.env['SQL_TORTURE_SEED'])

/** `count` on a commit's run, and as many times more as `SQL_TORTURE_TIMES` says on a long one. */
export const times = (count: number): number =>
  Math.round(count * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))

/** Counts by name, the most counted first. */
export const tally = () => {
  const counts = new Map<string, number>()
  return {
    add: (key: string, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by),
    of: (key: string) => counts.get(key) ?? 0,
    all: () => Object.fromEntries([...counts].sort(([, a], [, b]) => b - a)),
  }
}

/** The forms the values of `row` take, to count what was drawn: each absence, each collection, a bigint no number holds. */
export const formsOf = (table: Table_, row: Row): ReadonlyArray<string> => {
  const value = (held: unknown): ReadonlyArray<string> => {
    if (held === null) return ['null']
    if (held === undefined) return ['undefined']
    if (typeof held === 'bigint') return [abs(held) > BigInt(MAX) ? 'bigint past 2^53' : 'bigint']
    if (typeof held !== 'object') return []
    if (Option.isOption(held)) {
      return Option.isNone(held) ? ['Option none'] : ['Option some', ...value(held.value)]
    }
    if (held instanceof Set) return ['set']
    if (Array.isArray(held)) return ['list']
    if (Object.getPrototypeOf(held) !== Object.prototype) return []
    return '_tag' in held ? [`variant ${String(held._tag)}`] : ['struct or record']
  }
  const abs = (each: bigint) => (each < 0n ? -each : each)
  return table.fields.flatMap(([name, { label }]) => [
    ...(Object.hasOwn(row, name) ? value(row[name]) : ['key left out']),
    ...(label.startsWith('Record') ? ['open record'] : []),
  ])
}

/** A refusal's reason without the names it was asked of. */
export const reasonOf = (message: string): string =>
  message
    .replace(/^\[[^\]]*\] /, '')
    .replace(/^the write of .*?(: | is inside)/, 'the write: $1')
    .replace(/"[^"]*"/g, '…')
    .slice(0, 90)

/** Adds `counts` as a line of the file `SQL_TORTURE_REPORT` names. */
export const reportCounts = (counts: unknown): void => {
  const file = process.env['SQL_TORTURE_REPORT']
  if (file !== undefined) appendFileSync(file, `${JSON.stringify(counts)}\n`)
}

export { open, seeded, type Database, type Dialect, type Draw }
