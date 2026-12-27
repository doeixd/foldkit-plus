/**
 * The CHECK constraints an Entity's own declarations imply: each field's rules
 * that SQL can say exactly, and each state invariant. The Entity owns the rules;
 * the table, its columns and their storage stay the application's, and `bind`
 * checks those against the Entity (kind, nullability) as it always has.
 *
 * A rule compiles only where the database's answer is the Schema's for every
 * value of the field's kind the column can hold: a CHECK never refuses a row the
 * Schema accepts, and never accepts one it refuses. Anything else is listed as
 * held by the server only (`checkConstraints(...).serverOnly`), neither dropped
 * in silence nor refused, since the server still holds it on every declared
 * write. What no column holds is outside the law, and so outside any CHECK:
 * Postgres refuses NUL in text, and SQLite stores a NaN it is sent as NULL.
 */
import {
  getColumnTable,
  getTableName,
  sql,
  type AnyColumn,
  type SQL,
  type Table,
} from 'drizzle-orm'
import type { CheckBuilder as PgCheckBuilder, PgColumn } from 'drizzle-orm/pg-core'
import {
  check as sqliteCheck,
  getTableConfig as sqliteTableConfig,
  SQLiteDialect,
  type CheckBuilder as SQLiteCheckBuilder,
  type SQLiteColumn,
} from 'drizzle-orm/sqlite-core'
import { Match, Option, Result, Schema, SchemaAST } from 'effect'
import * as Domain from 'foldkit-entity'
import { SchemaShape, type Invariant } from 'foldkit-entity'
import type { AnyEntityBinding, RelationBinding } from './binding.js'
import {
  compileCheckPredicates,
  QueryCompileError,
  type CompileTarget,
  type StoredRelation,
} from './compile.js'
import { isPostgresTable, isSqliteTable, postgresOperations } from './dialect.js'
import { operatorsFrom, type BindingOperators } from './operators.js'
import { quoted } from './quoted.js'
import { textRead } from './termRead.js'

type Dialect = 'sqlite' | 'postgres'

/** One CHECK: its name, and its condition as its dialect writes it, every value inlined. */
interface DerivedCheck {
  readonly name: string
  readonly condition: string
}

interface Derived {
  readonly checks: ReadonlyArray<DerivedCheck>
  readonly serverOnly: ReadonlyArray<string>
}

const fail = (message: string): never => {
  throw new Error(`[foldkit-remote-drizzle] ${message}`)
}

const dialectOf = (table: Table): Dialect => (isPostgresTable(table) ? 'postgres' : 'sqlite')

/**
 * SQL as its dialect writes it, with no parameter left: a constraint binds none.
 * Wrapped, so a table's own check is read without being marked to inline.
 */
const render = (table: Table, condition: SQL, what: string): string => {
  const query = (
    isPostgresTable(table) ? postgresOperations().dialect() : new SQLiteDialect()
  ).sqlToQuery(sql`${condition}`.inlineParams())
  if (query.params.length > 0)
    throw new QueryCompileError(`${what} compares a value a constraint cannot hold`)
  return query.sql
}

const number = (value: number): SQL => sql.raw(String(value))

/** What a rule is held of: a column, or the value an update would leave in it. */
type Held = AnyColumn | SQL

/** How a dialect counts a column's code points. */
type Count = (column: Held) => SQL

const plainLength: Count = column => sql`length(${column})`

const BACKSLASH = String.fromCharCode(92)
/**
 * SQLite's `length` stops at the first NUL, which a Schema counts. JSON writes a
 * NUL as a six-character escape, which `replace` turns into one space before
 * the string is read back; each escaped backslash is spelled as an escape of its
 * own first, so a value holding those six characters as text is not taken for a
 * NUL. Postgres needs none of it: it holds no NUL in text.
 */
const nulSafeLength: Count = column =>
  sql`length(json_extract(replace(replace(json_quote(${column}), ${sql.raw(
    `'${BACKSLASH}${BACKSLASH}', '${BACKSLASH}u005c'`,
  )}), ${sql.raw(`'${BACKSLASH}u0000'`)}, ' '), '$'))`

const atLeast = (count: Count, column: Held, minimum: number): ReadonlyArray<SQL> =>
  minimum <= 0 ? [] : [sql`${count(column)} >= ${number(minimum)}`]
const atMost = (count: Count, column: Held, maximum: number): ReadonlyArray<SQL> => [
  sql`${count(column)} <= ${number(maximum)}`,
]

/**
 * A pattern SQL can say exactly: one bracket of ASCII letters, digits, `_`, `.`,
 * space or `-`, repeated over the whole string, as `/^[a-z0-9_]{3,15}$/`. Every
 * string it accepts is ASCII, so a length in UTF-16 units is a length in the
 * characters SQL counts.
 */
interface AsciiClass {
  /** The bracket's contents, as both GLOB and a Postgres regex read them. */
  readonly body: string
  readonly minimum: number
  readonly maximum: Option.Option<number>
}

const CLASS = /^\^\[((?:\\[dw]|[\w. ](?:-\w)?)+)(-?)\](?:(\+)|(\*)|\{(\d+)(?:(,)(\d*))?\})\$$/
const ITEM = /\\([dw])|([\w. ])(?:-(\w))?/g
const kindOfChar = (char: string): Option.Option<string> =>
  /[0-9]/.test(char)
    ? Option.some('digit')
    : /[a-z]/.test(char)
      ? Option.some('lower')
      : /[A-Z]/.test(char)
        ? Option.some('upper')
        : Option.none()

const asciiClass = (source: string, flags: string): Option.Option<AsciiClass> => {
  const whole = flags === '' || flags === 'u' ? CLASS.exec(source) : null
  if (whole === null) return Option.none()
  const [, items = '', dash, plus, star, exactly, comma, upTo] = whole
  const parts: Array<string> = []
  for (const [, escape, from = '', to] of items.matchAll(ITEM)) {
    if (escape !== undefined) parts.push(escape === 'd' ? '0-9' : 'A-Za-z0-9_')
    else if (to === undefined) parts.push(from)
    else {
      // A range is read the same everywhere only within one run of letters or digits.
      const same = Option.all([kindOfChar(from), kindOfChar(to)]).pipe(
        Option.exists(([a, b]) => a === b && from <= to),
      )
      if (!same) return Option.none()
      parts.push(`${from}-${to}`)
    }
  }
  const body = `${parts.join('')}${dash}`
  if (plus !== undefined) return Option.some({ body, minimum: 1, maximum: Option.none() })
  if (star !== undefined) return Option.some({ body, minimum: 0, maximum: Option.none() })
  const least = Number(exactly)
  return Option.some({
    body,
    minimum: least,
    maximum:
      comma === undefined
        ? Option.some(least)
        : upTo === ''
          ? Option.none()
          : Option.some(Number(upTo)),
  })
}

/**
 * GLOB stops at a NUL as `length` does, and no class holds one, so on SQLite a
 * NUL anywhere refuses the value; with none, `length` counts it all.
 */
const classSql = (column: Held, held: AsciiClass, dialect: Dialect): ReadonlyArray<SQL> => [
  ...(dialect === 'sqlite'
    ? [
        sql`instr(${column}, char(0)) = 0`,
        sql`${column} not glob ${sql.raw(`'*[^${held.body}]*'`)}`,
      ]
    : [sql`${column} !~ ${sql.raw(`'[^${held.body}]'`)}`]),
  ...atLeast(plainLength, column, held.minimum),
  ...Option.match(held.maximum, {
    onNone: () => [],
    onSome: maximum => atMost(plainLength, column, maximum),
  }),
]

const Pattern = Schema.Struct({ source: Schema.String, flags: Schema.String })
const PATTERN = 'effect/schema/isPattern'
const classOf = (payload: Schema.Json): Option.Option<AsciiClass> =>
  Schema.decodeUnknownOption(Pattern)(payload).pipe(
    Option.flatMap(({ source, flags }) => asciiClass(source, flags)),
  )

const Bound = (key: string) => Schema.Struct({ [key]: Schema.Number })
const Between = Schema.Struct({
  minimum: Schema.Number,
  maximum: Schema.Number,
  exclusiveMinimum: Schema.optional(Schema.Boolean),
  exclusiveMaximum: Schema.optional(Schema.Boolean),
})

/** Lengths in UTF-16 units: exact in SQL only over ASCII. */
const UNIT_LENGTHS = new Set([
  'effect/schema/isMinLength',
  'effect/schema/isMaxLength',
  'effect/schema/isBetweenLength',
])

interface Context {
  readonly dialect: Dialect
  /** An ASCII class compiled beside: every value it passes is ASCII, with no NUL. */
  readonly ascii: boolean
}

type Translate = (
  payload: Schema.Json,
  column: Held,
  context: Context,
) => Option.Option<ReadonlyArray<SQL>>

/**
 * Postgres orders NaN above every number, while Effect's upper bounds accept it
 * and its lower bounds refuse it, so each bound says what it does with NaN.
 */
const NAN = sql.raw(`'NaN'::double precision`)
const lower = (column: Held, condition: SQL, dialect: Dialect): SQL =>
  dialect === 'postgres' ? sql`(${condition} and ${column} <> ${NAN})` : condition
const upper = (column: Held, condition: SQL, dialect: Dialect): SQL =>
  dialect === 'postgres' ? sql`(${condition} or ${column} = ${NAN})` : condition

const bound =
  (key: string, side: typeof lower, toSql: (column: Held, value: number) => SQL): Translate =>
  (payload, column, { dialect }) =>
    Schema.decodeUnknownOption(Bound(key))(payload).pipe(
      Option.map(read => read[key]!),
      Option.filter(Number.isFinite),
      Option.map(value => [side(column, toSql(column, value), dialect)]),
    )

const lengths =
  (
    read: (payload: Schema.Json) => Option.Option<readonly [number, Option.Option<number>]>,
    exact: (minimum: number, ascii: boolean) => boolean,
  ): Translate =>
  (payload, column, { dialect, ascii }) => {
    const count = dialect === 'sqlite' && !ascii ? nulSafeLength : plainLength
    return read(payload).pipe(
      Option.filter(([minimum]) => exact(minimum, ascii)),
      Option.map(([minimum, maximum]) => [
        ...atLeast(count, column, minimum),
        ...Option.match(maximum, {
          onNone: () => [],
          onSome: most => atMost(count, column, most),
        }),
      ]),
    )
  }

const least = (key: string) => (payload: Schema.Json) =>
  Schema.decodeUnknownOption(Bound(key))(payload).pipe(
    Option.map(read => [read[key]!, Option.none<number>()] as const),
  )
const most = (key: string) => (payload: Schema.Json) =>
  Schema.decodeUnknownOption(Bound(key))(payload).pipe(
    Option.map(read => [0, Option.some(read[key]!)] as const),
  )
const range = (payload: Schema.Json) =>
  Schema.decodeUnknownOption(Between)(payload).pipe(
    Option.map(read => [read.minimum, Option.some(read.maximum)] as const),
  )
const always = () => true
const overAscii = (_: number, ascii: boolean) => ascii

/** Whether `text` has no lone surrogate (`String.prototype.isWellFormed`, past this lib). */
const wellFormed = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at)
    if (unit >= 0xdc00 && unit <= 0xdfff) return false
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = text.charCodeAt(at + 1)
      if (!(low >= 0xdc00 && low <= 0xdfff)) return false
      at++
    }
  }
  return true
}

/** The value a containment rule names, under the payload key it is given as. */
const Needle = (key: string) => Schema.Struct({ [key]: Schema.String })

/**
 * A rule matching `needle` at one place in the text (`at`), held over the
 * text's own UTF-8 bytes on SQLite and its characters under the binary
 * collation on Postgres, so a column's collation cannot widen it. JavaScript
 * compares UTF-16 units; the two agree for a well-formed needle, so a lone
 * surrogate (which a text the column holds can start with only as half a
 * pair) stays the server's. Postgres holds no NUL, so a needle with one stays
 * the server's there; SQLite's bytes hold it.
 */
const containing =
  (key: string, at: 'start' | 'end' | 'within'): Translate =>
  (payload, column, { dialect }) =>
    Schema.decodeUnknownOption(Needle(key))(payload).pipe(
      Option.map(read => read[key]!),
      Option.filter(wellFormed),
      Option.filter(needle => dialect === 'sqlite' || !needle.includes('\u0000')),
      Option.map((needle): ReadonlyArray<SQL> => {
        if (needle === '') return []
        if (dialect === 'sqlite') {
          const bytes = new TextEncoder().encode(needle)
          const hex = sql.raw(
            `X'${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}'`,
          )
          const blob = sql`cast(${column} as blob)`
          // `substr` of an empty blob is NULL, and a CHECK passes a NULL condition.
          return [
            at === 'start'
              ? sql`coalesce(substr(${blob}, 1, ${number(bytes.length)}), X'') = ${hex}`
              : at === 'end'
                ? sql`coalesce(substr(${blob}, ${number(-bytes.length)}), X'') = ${hex}`
                : sql`instr(${blob}, ${hex}) > 0`,
          ]
        }
        const text = sql.raw(`'${needle.replaceAll("'", "''")}' collate "C"`)
        const characters = number([...needle].length)
        return [
          at === 'start'
            ? sql`left(${column}, ${characters}) = ${text}`
            : at === 'end'
              ? sql`right(${column}, ${characters}) = ${text}`
              : sql`strpos(${column} collate "C", ${text}) > 0`,
        ]
      }),
    )

/** By `representation.id`, the field rules SQL holds exactly, and how. */
const TEXT: Readonly<Record<string, Translate>> = {
  'effect/schema/isMinCodePoints': lengths(least('minCodePoints'), always),
  'effect/schema/isMaxCodePoints': lengths(most('maxCodePoints'), always),
  'effect/schema/isBetweenCodePoints': lengths(range, always),
  // At least one unit is at least one character, so a non-empty rule is exact anywhere.
  'effect/schema/isMinLength': lengths(least('minLength'), (n, ascii) => ascii || n <= 1),
  'effect/schema/isMaxLength': lengths(most('maxLength'), overAscii),
  'effect/schema/isBetweenLength': lengths(range, overAscii),
  [PATTERN]: (payload, column, { dialect }) =>
    Option.map(classOf(payload), held => classSql(column, held, dialect)),
  'effect/schema/isStartingWith': containing('startsWith', 'start'),
  'effect/schema/isEndingWith': containing('endsWith', 'end'),
  'effect/schema/isIncluding': containing('includes', 'within'),
}

const FINITE = 'effect/schema/isFinite'
/** The rules that refuse NaN and both infinities. */
const FINITES = new Set([FINITE, 'effect/schema/isInt'])

const NUMBER: Readonly<Record<string, Translate>> = {
  'effect/schema/isGreaterThan': bound(
    'exclusiveMinimum',
    lower,
    (c, v) => sql`${c} > ${number(v)}`,
  ),
  'effect/schema/isGreaterThanOrEqualTo': bound(
    'minimum',
    lower,
    (c, v) => sql`${c} >= ${number(v)}`,
  ),
  'effect/schema/isLessThan': bound('exclusiveMaximum', upper, (c, v) => sql`${c} < ${number(v)}`),
  'effect/schema/isLessThanOrEqualTo': bound('maximum', upper, (c, v) => sql`${c} <= ${number(v)}`),
  // A safe integer: whole, and within ±(2^53 - 1), which also refuses NaN and both
  // infinities. Inside that range the cast and the truncation are exact.
  'effect/schema/isInt': (_, column, { dialect }) =>
    Option.some([
      dialect === 'postgres'
        ? sql`(abs(${column}) <= ${number(Number.MAX_SAFE_INTEGER)} and ${column} = trunc(${column}))`
        : sql`(abs(${column}) <= ${number(Number.MAX_SAFE_INTEGER)} and ${column} = cast(${column} as integer))`,
    ]),
  // Postgres' NaN passes `> -Infinity` and fails `< Infinity`.
  [FINITE]: (_, column, { dialect }) =>
    Option.some([
      dialect === 'postgres'
        ? sql`(${column} > '-Infinity'::double precision and ${column} < 'Infinity'::double precision)`
        : sql`abs(${column}) <= ${number(Number.MAX_VALUE)}`,
    ]),
  // Both ends refuse NaN on Postgres, as Effect's isBetween does.
  'effect/schema/isBetween': (payload, column) =>
    Schema.decodeUnknownOption(Between)(payload).pipe(
      Option.filter(({ minimum, maximum }) => Number.isFinite(minimum) && Number.isFinite(maximum)),
      Option.map(({ minimum, maximum, exclusiveMinimum, exclusiveMaximum }) => [
        exclusiveMinimum === true
          ? sql`${column} > ${number(minimum)}`
          : sql`${column} >= ${number(minimum)}`,
        exclusiveMaximum === true
          ? sql`${column} < ${number(maximum)}`
          : sql`${column} <= ${number(maximum)}`,
      ]),
    ),
}

/** Every filter of a check list, a group's members in its place. */
const filtersIn = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
): ReadonlyArray<SchemaAST.Filter<unknown>> =>
  checks.flatMap(check =>
    Match.value(check).pipe(
      Match.tagsExhaustive({
        Filter: filter => [filter],
        FilterGroup: group => filtersIn(group.checks),
      }),
    ),
  )

/**
 * Every filter anywhere in a schema: what a field's rules are, compiled or not.
 * A recursive schema meets its own suspension again, which is read once.
 */
const filtersOf = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST> = new Set(),
): ReadonlyArray<SchemaAST.Filter<unknown>> => {
  if (seen.has(ast)) return []
  seen.add(ast)
  const inner = (each: SchemaAST.AST) => filtersOf(each, seen)
  return [
    ...filtersIn(ast.checks ?? []),
    ...(SchemaAST.isUnion(ast)
      ? ast.types.flatMap(inner)
      : SchemaAST.isDeclaration(ast)
        ? ast.typeParameters.flatMap(inner)
        : SchemaAST.isObjects(ast)
          ? [
              ...ast.propertySignatures.map(signature => signature.type),
              ...ast.indexSignatures.flatMap(signature => [signature.parameter, signature.type]),
            ].flatMap(inner)
          : SchemaAST.isArrays(ast)
            ? [...ast.elements, ...ast.rest].flatMap(inner)
            : SchemaAST.isSuspend(ast)
              ? inner(ast.thunk())
              : []),
  ]
}

const describe = (filter: SchemaAST.Filter<unknown>, why: Option.Option<string>): string => {
  const id = filter.annotations?.representation?.id
  const said = filter.annotations?.expected ?? id ?? 'a check of its own'
  return Option.match(why, {
    onSome: reason => `${said} (${reason})`,
    onNone: () =>
      id !== undefined && UNIT_LENGTHS.has(id)
        ? `${said} (counted in UTF-16 units; SQL counts code points, as Schema.isMaxCodePoints does)`
        : said,
  })
}

const literalList = (values: ReadonlyArray<unknown>): Option.Option<SQL> => {
  if (values.every(value => typeof value === 'number' && Number.isFinite(value)))
    return Option.some(sql.raw(values.map(String).join(', ')))
  if (values.every(value => typeof value === 'string' && !value.includes('\u0000')))
    return Option.some(
      sql.raw(values.map(value => `'${String(value).replaceAll("'", "''")}'`).join(', ')),
    )
  return Option.none()
}

/**
 * One field's rules as one condition over its column, and the rules SQL cannot
 * say. The column holds the encoded value, so that side is read; a rule only the
 * decoded side has (one made after a transformation) is the server's. `of` is
 * what the rules are held of: the column, or what an update would leave in it.
 */
const fieldRules = (
  ast: SchemaAST.AST,
  column: AnyColumn,
  dialect: Dialect,
  of: Held = column,
): { readonly parts: ReadonlyArray<SQL>; readonly serverOnly: ReadonlyArray<string> } => {
  const encoded = SchemaAST.toEncoded(ast)
  const compiled = new Set<SchemaAST.Filter<unknown>>()
  const withheld = new Map<SchemaAST.Filter<unknown>, string>()
  const parts: Array<SQL> = []
  const shapes: Array<string> = []
  // Postgres' `real` is float4: a CHECK would compare a rounding of the number written.
  const rounds = dialect === 'postgres' && column.getSQLType() === 'real'
  const ROUNDS = 'a float4 column holds the number rounded; double precision compiles it'
  const asText = textRead(column, of)
  const present = SchemaShape.present(encoded)
  const literals = present.flatMap(member => (SchemaAST.isLiteral(member) ? [member.literal] : []))
  const [only] = present
  if (present.length > 0 && literals.length === present.length) {
    const listed = `one of ${literals.map(value => String(value)).join(', ')}`
    if (rounds && literals.some(value => typeof value === 'number'))
      shapes.push(`${listed} (${ROUNDS})`)
    else
      Option.match(literalList(literals), {
        onNone: () => shapes.push(listed),
        onSome: list =>
          typeof literals[0] === 'string'
            ? Result.match(asText, {
                onFailure: why => shapes.push(`${listed} (${why})`),
                onSuccess: text =>
                  parts.push(
                    dialect === 'sqlite'
                      ? sql`${text} collate binary in (${list})`
                      : sql`(${text} collate "C") in (${list})`,
                  ),
              })
            : parts.push(sql`${of} in (${list})`),
      })
  } else if (
    present.length === 1 &&
    only !== undefined &&
    (SchemaAST.isString(only) || SchemaAST.isNumber(only))
  ) {
    const numeric = SchemaAST.isNumber(only)
    const table = numeric ? NUMBER : TEXT
    const represented = filtersIn(only.checks ?? []).flatMap(filter => {
      const representation = filter.annotations?.representation
      return representation === undefined ? [] : [{ filter, ...representation }]
    })
    const ascii = represented.some(
      ({ id, payload }) => id === PATTERN && Option.isSome(classOf(payload)),
    )
    const finite = represented.some(({ id }) => FINITES.has(id))
    // A bound decides NaN one way or the other, and SQLite holds no NaN to decide.
    const why =
      numeric && rounds
        ? Option.some(ROUNDS)
        : numeric && dialect === 'sqlite' && !finite
          ? Option.some('SQLite stores NaN as NULL; a finite field (Schema.Finite) compiles it')
          : numeric
            ? Option.none<string>()
            : Result.getFailure(asText)
    const read = numeric ? of : Result.getOrElse(asText, () => of)
    for (const { filter, id, payload } of represented) {
      if (!Object.hasOwn(table, id)) continue
      if (Option.isSome(why)) {
        withheld.set(filter, why.value)
        continue
      }
      Option.match(table[id]!(payload, read, { dialect, ascii }), {
        onNone: () => {},
        onSome: held => {
          compiled.add(filter)
          parts.push(...held)
        },
      })
    }
  }
  for (const member of present) {
    if (SchemaAST.isEnum(member)) shapes.push('a value of an enum')
    if (SchemaAST.isTemplateLiteral(member)) shapes.push('a template literal')
  }
  const every = new Set([...filtersOf(SchemaAST.toType(ast)), ...filtersOf(encoded)])
  return {
    parts,
    serverOnly: [
      ...shapes,
      ...[...every]
        .filter(filter => !compiled.has(filter))
        .map(filter => describe(filter, Option.fromNullishOr(withheld.get(filter)))),
    ],
  }
}

/**
 * A field's stored-Schema rules over the value an update would leave in
 * `column` (the column itself for a field it leaves alone), as the condition
 * SQL states them by, exactly as the field's CHECK does (one unknown passes):
 * none when SQL cannot state every rule, and no condition for a field with no
 * rule. Not exported from the package.
 */
export const storedRule = (
  ast: SchemaAST.AST,
  column: AnyColumn,
): Option.Option<(value: Held) => ReadonlyArray<SQL>> => {
  const dialect = dialectOf(getColumnTable(column))
  const { parts, serverOnly } = fieldRules(ast, column, dialect)
  if (serverOnly.length > 0) return Option.none()
  if (parts.length === 0) return Option.some(() => [])
  return Option.some(value => [
    sql`(${sql.join([...fieldRules(ast, column, dialect, value).parts], sql` and `)}) is not false`,
  ])
}

/**
 * Every CHECK an Entity implies for its table: one per column whose field has
 * rules SQL holds exactly, named `<table>_<column>_check`, and one per state
 * invariant, named `<table>_<id>`.
 */
const derive = (
  owner: string,
  fields: ReadonlyArray<readonly [string, SchemaAST.AST]>,
  invariants: ReadonlyArray<Invariant>,
  target: CompileTarget,
): Derived => {
  const table = getTableName(target.table)
  const dialect = dialectOf(target.table)
  const checks: Array<DerivedCheck> = []
  const serverOnly: Array<string> = []
  for (const [field, ast] of fields) {
    const column = target.columns[field]!
    const rules = fieldRules(ast, column, dialect)
    serverOnly.push(...rules.serverOnly.map(rule => `${owner}.${field}: ${rule}`))
    if (rules.parts.length > 0)
      checks.push({
        name: `${table}_${column.name}_check`,
        condition: render(
          target.table,
          sql.join([...rules.parts], sql` and `),
          `${owner}.${field}`,
        ),
      })
  }
  for (const held of invariants) {
    // A constraint sees one row, so only a state invariant (reading no row before) is one.
    if (Domain.Entity.readsBefore(held)) {
      serverOnly.push(`${owner}'s invariant "${held.id}": reads the row before the write`)
      continue
    }
    if (held.elsewhere.length > 0) {
      const reads = held.elsewhere.map(({ entity, key }) => `${entity}.${key}`).join(', ')
      serverOnly.push(`${owner}'s invariant "${held.id}": reads ${reads} of another row`)
      continue
    }
    const what = `${owner}'s invariant "${held.id}"`
    const condition = sql.join(
      [...compileCheckPredicates([held.predicate], target, what)],
      sql` and `,
    )
    // A plain check passes a row its condition calls unknown (a null); an invariant does not.
    checks.push({
      name: `${table}_${held.id}`,
      condition: render(target.table, sql`(${condition}) is true`, what),
    })
  }
  const names = new Set<string>()
  for (const { name } of checks) {
    if (names.has(name)) fail(`${owner} names two CHECKs "${name}"; rename the invariant`)
    names.add(name)
  }
  return { checks, serverOnly }
}

/** The columns `one` relations are stored on, as a compile target reads them (`{ field }`). */
const linksOf = (
  given: Readonly<Record<string, AnyColumn | undefined>>,
): Readonly<Record<string, StoredRelation>> => {
  const links = Object.create(null) as Record<string, StoredRelation>
  for (const [key, field] of Object.entries(given))
    if (field !== undefined) links[key] = { kind: 'one', field }
  return links
}

/** An Entity's fields beside the column each is stored in, failing for one with none. */
const fieldsOf = (
  entity: Domain.AnyEntity,
  columns: Readonly<Record<string, AnyColumn | undefined>>,
  overrides: Readonly<Record<string, AnyColumn | undefined>>,
): {
  readonly columns: Record<string, AnyColumn>
  readonly fields: Array<readonly [string, SchemaAST.AST]>
  readonly given: Record<string, Schema.Top>
} => {
  const resolved = Object.create(null) as Record<string, AnyColumn>
  const fields: Array<readonly [string, SchemaAST.AST]> = []
  const given: Record<string, Schema.Top> = Object.create(null)
  const members: Readonly<Record<string, Domain.EntityMember>> = entity.fields
  for (const [field, member] of Object.entries(members)) {
    if (member._tag !== 'Field') continue
    resolved[field] =
      overrides[field] ??
      (Object.hasOwn(columns, field) ? columns[field] : undefined) ??
      fail(`field "${field}" on entity "${entity.name}" has no column; name one under "fields"`)
    fields.push([field, member.schema.ast])
    given[field] = member.schema as Schema.Top
  }
  return { columns: resolved, fields, given }
}

/** The keys of an Entity's `one` relations. */
type LinkKeys<E extends Domain.AnyEntity> = {
  [K in keyof E['relations'] & string]: E['relations'][K]['cardinality'] extends 'one' ? K : never
}[keyof E['relations'] & string]

/** Options for `entityChecks`, matching what `bind` is given for the same table. */
export interface EntityCheckOptions<E extends Domain.AnyEntity> {
  /** A column for a field whose name differs from the column's key; the rest match by key. */
  readonly fields?: { readonly [K in keyof E['fields']]?: AnyColumn } | undefined
  /**
   * The column each `one` relation an invariant reads is stored on, as `bind`'s
   * `{ field }`: `follower: t.followerId`. An invariant reading one not named
   * here is refused.
   */
  readonly relations?: { readonly [K in LinkKeys<E>]?: AnyColumn } | undefined
  /** How an invariant's primitive operators run in SQL; each kernel's when not given. */
  readonly operators?: Partial<BindingOperators> | undefined
}

/**
 * The CHECKs an Entity implies, as Drizzle `check()`s for its table's own
 * definition, so `drizzle-kit` writes them into the migration that makes it:
 *
 * ```ts
 * const posts = sqliteTable(
 *   'posts',
 *   { id: text('id').primaryKey(), body: text('body').notNull() },
 *   t => entityChecks(Post, t),
 * )
 * ```
 *
 * It takes the Entity, not a binding: Drizzle reads the callback lazily, and the
 * binding is made from the table. `bind` refuses a table whose checks disagree.
 */
export function entityChecks<E extends Domain.AnyEntity>(
  entity: E,
  columns: Readonly<Record<string, PgColumn>>,
  options?: EntityCheckOptions<E>,
): Array<PgCheckBuilder>
export function entityChecks<E extends Domain.AnyEntity>(
  entity: E,
  columns: Readonly<Record<string, SQLiteColumn>>,
  options?: EntityCheckOptions<E>,
): Array<SQLiteCheckBuilder>
// The Postgres overload is first: its columns are SQLite's too, structurally, and not the
// other way round.
export function entityChecks(
  entity: Domain.AnyEntity,
  columns: Readonly<Record<string, AnyColumn>>,
  options: EntityCheckOptions<Domain.AnyEntity> = {},
): Array<SQLiteCheckBuilder> | Array<PgCheckBuilder> {
  const stored = fieldsOf(entity, columns, options.fields ?? {})
  const id = stored.columns.id ?? fail(`entity "${entity.name}" has no id field`)
  const table = getColumnTable(id)
  const { checks } = derive(entity.name, stored.fields, Domain.Entity.invariants(entity), {
    table,
    columns: stored.columns,
    given: stored.given,
    relations: linksOf(options.relations ?? {}),
    operators: operatorsFrom(options.operators),
  })
  return isPostgresTable(table)
    ? checks.map(({ name, condition }) => postgresOperations().check(name, sql.raw(condition)))
    : checks.map(({ name, condition }) => sqliteCheck(name, sql.raw(condition)))
}

/**
 * The CHECKs a binding's Entity implies, as clauses for a migration written in
 * SQL, and the rules no CHECK holds, which only the server's writes do:
 *
 * ```ts
 * const { constraints, serverOnly } = checkConstraints(Db.Post)
 * sqlite.exec(`create table posts (…, ${constraints.map(c => c.constraint).join(', ')})`)
 * // Postgres adds them to a table: alter table posts add <constraint>
 * ```
 *
 * Each clause is `constraint "<name>" check (…)`. Refuses, by name, an invariant
 * the dialect cannot compile.
 */
export const checkConstraints = (
  binding: AnyEntityBinding,
): {
  readonly constraints: ReadonlyArray<{ readonly name: string; readonly constraint: string }>
  readonly serverOnly: ReadonlyArray<string>
} => {
  const fields: Readonly<Record<string, Schema.Top>> = binding.fields
  const { checks, serverOnly } = derive(
    binding.name,
    Object.keys(binding.columns).flatMap(field =>
      Object.hasOwn(fields, field) ? [[field, fields[field]!.ast] as const] : [],
    ),
    binding.invariants,
    {
      table: binding.table,
      columns: binding.columns,
      given: binding.given,
      relations: binding.relations,
      operators: binding.operators,
    },
  )
  return {
    constraints: checks.map(({ name, condition }) => ({
      name,
      constraint: `constraint ${quoted(name)} check (${condition})`,
    })),
    serverOnly,
  }
}

/**
 * A condition without its own table's qualifier on a column, outside string
 * literals, so `length("body")` (as `drizzle-kit pull` writes it) reads as the
 * `length("posts"."body")` that `entityChecks` writes. Splitting at every quote
 * leaves the literals at odd places, a doubled quote included.
 */
const unqualified = (condition: string, table: string): string =>
  condition
    .split("'")
    .map((part, index) => (index % 2 === 0 ? part.replaceAll(`${quoted(table)}.`, '') : part))
    .join("'")

/**
 * Refuses a table whose own Drizzle CHECKs say something other than the
 * Entity's rules: a derived check that differs, a column's check whose rules are
 * gone, or a derived check missing beside the others. It reads the table's
 * definition, never the database: a migration not yet run, or a constraint
 * changed by hand, goes unseen. A table holding none of them is not checked: its
 * database holds the rules some other way, or not at all. Not exported from the
 * package.
 */
export const holdsChecks = (
  entity: Domain.AnyEntity,
  table: Table,
  columns: Readonly<Record<string, AnyColumn>>,
  relations: Readonly<Record<string, RelationBinding>>,
  operators: BindingOperators,
): void => {
  const tableName = getTableName(table)
  const config = isPostgresTable(table)
    ? postgresOperations().tableConfig(table)
    : isSqliteTable(table)
      ? sqliteTableConfig(table)
      : fail(`table "${tableName}" is neither SQLite's nor Postgres'`)
  const declared = config.checks.map(({ name, value }) => ({
    name,
    condition: render(table, value, `table "${tableName}"'s check "${name}"`),
  }))
  if (!declared.some(({ name }) => name.startsWith(`${tableName}_`))) return
  const stored = fieldsOf(entity, columns, {})
  const { checks } = derive(entity.name, stored.fields, Domain.Entity.invariants(entity), {
    table,
    columns,
    given: stored.given,
    relations,
    operators,
  })
  const derived = new Map(checks.map(({ name, condition }) => [name, condition]))
  const columnChecks = new Set(
    Object.values(columns).map(column => `${tableName}_${column.name}_check`),
  )
  const held = declared.filter(({ name }) => derived.has(name) || columnChecks.has(name))
  for (const { name, condition } of held) {
    const wanted = derived.get(name)
    if (wanted === undefined)
      fail(
        `table "${tableName}" holds the CHECK "${name}", but ${entity.name} declares no rule a CHECK holds there; drop it, or write the table's checks with entityChecks(${entity.name}, t)`,
      )
    else if (unqualified(wanted, tableName) !== unqualified(condition, tableName))
      fail(
        `table "${tableName}"'s CHECK "${name}" says ${condition}, but ${entity.name}'s rules say ${wanted}; write the table's checks with entityChecks(${entity.name}, t)`,
      )
  }
  if (held.length === 0) return
  for (const name of derived.keys())
    if (!held.some(check => check.name === name))
      fail(
        `table "${tableName}" lacks the CHECK "${name}" that ${entity.name}'s rules imply; write the table's checks with entityChecks(${entity.name}, t)`,
      )
}
