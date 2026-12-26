/**
 * How a column of a declared type is read and written, for a library that knows
 * its columns' types (`SqlWriter`). One table says, of each declared type and
 * kind of value, what each use of a bare column makes of it otherwise than
 * evaluation (`columnFit`), and the SQL a term reads the column under where that
 * repairs it (`readsAs`). A declared type is read and never written.
 */
import { Data, Option, Result, type Schema, SchemaAST } from 'effect'
import { membersDroppingChecks } from './absenceShape.js'
import { LowerUnsupportedError } from './passes/error.js'
import { lengthsOf } from './passes/shapeSchema.js'
import * as Path from './path.js'
import { isInteger } from './schemaAdmits.js'
import { sqlLowerPass, sqlTargetId, type SqlDialect } from './sqlPieces.js'

/**
 * The declared type of one value: its SQL, and whether it is an enum of the
 * database's, which the SQL alone does not say (an enum's is its name).
 */
export interface SqlElementType {
  readonly sql: string
  readonly kind: 'scalar' | 'enum'
  /**
   * The JavaScript type of what the library gives for the value (`typeof`): a
   * `bigint` column may be read as a number, a bigint or text. Absent where the
   * library does not say.
   */
  readonly gives?: string | undefined
}

/** A column's declared type: of one value, or an array `of` them, of any number of dimensions. */
export type SqlColumnType = SqlElementType | { readonly kind: 'array'; readonly of: SqlElementType }

/** The type every value in a column has. */
const elementOf = (type: SqlColumnType): SqlElementType => (type.kind === 'array' ? type.of : type)

/** What is written after an element's type to name the column's. */
const brackets = (type: SqlColumnType): string => (type.kind === 'array' ? '[]' : '')

/**
 * A Postgres column type whose comparison of text is not the driver's read
 * of it: `char(n)` pads with spaces it then ignores, `citext` folds case, and
 * a declared collation may be nondeterministic. No collation on the
 * comparison repairs `char(n)`, so a column of these is refused where it is read.
 */
const inexactText = /^\s*(?:(?:char|character)\b(?!\s+varying)|bpchar\b|citext\b)|\bcollate\b/i
const text = /^\s*(?:text|varchar|character\s+varying)\b/i

/** What a value of a Schema is to a column; a kind with no row here is not asked about. */
type ValueKind = 'integer' | 'number' | 'text' | 'boolean'

const valueKind = (ast: SchemaAST.AST): ValueKind | undefined => {
  if (SchemaAST.isNumber(ast)) return isInteger(ast) ? 'integer' : 'number'
  if (SchemaAST.isString(ast) || SchemaAST.isTemplateLiteral(ast)) return 'text'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  const values = SchemaAST.isLiteral(ast)
    ? [ast.literal]
    : SchemaAST.isEnum(ast)
      ? ast.enums.map(([, value]) => value)
      : []
  if (values.length === 0) return undefined
  if (values.every(Number.isInteger)) return 'integer'
  if (values.every(value => typeof value === 'number')) return 'number'
  if (values.every(value => typeof value === 'string')) return 'text'
  return values.every(value => typeof value === 'boolean') ? 'boolean' : undefined
}

const givenAs = { integer: 'number', number: 'number', text: 'string', boolean: 'boolean' } as const

/**
 * What a statement does with a column. `read`: selects it, for the driver to
 * give. `compare`: compares it with a value or another column. `order`: sorts
 * rows by it. `compute`: gives it to any other operation. `write`: stores a
 * value in it.
 */
export type ColumnUse = 'read' | 'compare' | 'order' | 'compute' | 'write'

/**
 * Why a bare column of a type is not a kind of value, by use; a use with no
 * reason is right. A value the database refuses to store is said, and so is
 * none of these: a write is wrong where another value is stored with nothing said.
 */
type Misfit = Partial<Record<ColumnUse, string>>
const everywhere = (why: string): Misfit => ({
  read: why,
  compare: why,
  order: why,
  compute: why,
  write: why,
})

/** What a term writes before and after a column, to read the value the driver gives of it. */
export interface ColumnReading {
  readonly before: string
  readonly after: string
}

/**
 * Declared types that hold the same values: `holds` as themselves in every use,
 * and the rest with the misfit told. `as` is the type whose values are the ones
 * the driver reads, which a term casts the column to, or the SQL that reads them
 * of one column. A type that declares
 * `exactTo` digits at most compares and orders its numbers as they are read.
 */
interface Family {
  readonly named: RegExp
  readonly holds: ReadonlyArray<ValueKind>
  readonly but?: Partial<Record<ValueKind, Misfit>>
  readonly as?: Partial<Record<ValueKind, string | ColumnReading>>
  readonly exactTo?: number
  /** What to do, where another type of column is not the answer. */
  readonly fix?: string
}

/** A type whose text is one form of a value it compares, orders and stores by itself. */
const byValue = (one: string, other: string, after: string): Misfit => ({
  compare: `compares ${one} equal to ${other}`,
  order: after,
  compute: 'takes no operation of text',
  write: `stores ${one} as ${other}`,
})

/**
 * A date's text follows the session's DateStyle, and its JSON does not: that is
 * ISO, with `BC`, `infinity`, any year, and a second's digits with no zeros after
 * them. A driver gives the same text in a session whose DateStyle is ISO.
 */
const isoDate: ColumnReading = { before: '(to_json(', after: ") #>> '{}')" }
const isoTimestamp: ColumnReading = {
  before: 'replace(to_json(',
  after: ") #>> '{}', 'T', ' ')",
}
const ofTime = byValue(
  'text in another form',
  'the form it writes',
  'orders by time and not by text, which part in the year 10000',
)

/** The decimal digits a number always carries there and back. */
const exactDigits = 15

const declaredEnum: Family = {
  named: /^/,
  holds: [],
  but: {
    text: {
      compare: 'raises on text that is not one of its values',
      order: 'orders by its declaration',
      compute: 'takes no operation of text',
    },
  },
  as: { text: 'text' },
}

const families: Record<SqlDialect, ReadonlyArray<Family>> = {
  postgres: [
    {
      named: /^(?:smallint|integer|int|bigint|int[248]|(?:small|big)?serial|serial[248])$/,
      holds: ['integer'],
      but: { number: { write: 'stores 0.1 as 0' } },
    },
    {
      named: /^(?:double precision|float8|float)$/,
      holds: ['number'],
      but: {
        integer: {
          compute: 'adds 1 to 9007199254740991 and gives a number, where evaluation refuses',
        },
      },
      as: { integer: 'bigint' },
    },
    {
      named: /^(?:real|float4)$/,
      holds: [],
      but: {
        integer: everywhere('holds 16777217 as 16777216'),
        number: everywhere('holds 0.1 as 0.10000000149011612'),
      },
    },
    {
      named: /^(?:numeric|decimal)$/,
      holds: ['integer'],
      but: {
        number: {
          compare:
            'may hold more digits than a number, and compares two apart that are read as one',
          order: `may hold more digits than a number, so a page could begin where the last one began, unless it declares ${exactDigits} digits at most`,
          write: 'stores 0.30000000000000004 as 0.3',
        },
        text: byValue('"1.50"', '"1.5"', 'orders "10" after "9"'),
      },
      as: { number: 'double precision', text: 'text' },
      exactTo: exactDigits,
    },
    { named: /^(?:text|varchar|character varying)$/, holds: ['text'] },
    { named: /^bool(?:ean)?$/, holds: ['boolean'] },
    {
      named: /^uuid$/,
      holds: [],
      but: {
        text: {
          compare: 'compares "B0EE…" equal to "b0ee…", and raises on text that is no uuid',
          compute: 'takes no operation of text',
          write: 'stores "B0EE…" as "b0ee…"',
        },
      },
      as: { text: 'text' },
    },
    {
      named: /^(?:timetz|time(?: with(?:out)? time zone)?)$/,
      holds: [],
      but: { text: ofTime },
      as: { text: 'text' },
    },
    { named: /^date$/, holds: [], but: { text: ofTime }, as: { text: isoDate } },
    {
      named: /^timestamp(?: without time zone)?$/,
      holds: [],
      but: { text: ofTime },
      as: { text: isoTimestamp },
    },
    {
      named: /^(?:timestamptz|timestamp with time zone|interval\b.*)$/,
      holds: [],
      but: {
        text: {
          ...ofTime,
          compare:
            'is read as another text by a session of another TimeZone, DateStyle or IntervalStyle',
        },
      },
      fix: 'store UTC in a timestamp, or milliseconds in a bigint',
    },
    { named: /^(?:jsonb?|bytea|inet|cidr|macaddr8?|point|line)\b/, holds: [] },
  ],
  // SQLite's own rules for a declared type, in their order (https://sqlite.org/datatype3.html, 3.1).
  sqlite: [
    { named: /int/, holds: ['integer', 'number', 'boolean'] },
    { named: /char|clob|text/, holds: ['text'] },
    { named: /^$|blob/, holds: ['integer', 'number', 'text', 'boolean'] },
    { named: /^/, holds: ['integer', 'number', 'boolean'] },
  ],
}

const fits: Record<SqlDialect, Record<ValueKind, string>> = {
  postgres: {
    integer: 'integer or bigint',
    number: 'double precision',
    text: 'text or varchar',
    boolean: 'boolean',
  },
  sqlite: { integer: 'integer', number: 'real', text: 'text', boolean: 'integer' },
}

/** The most characters text of `ast` has: no more than its UTF-16 units. */
const longest = (ast: SchemaAST.AST): number =>
  SchemaAST.isEnum(ast)
    ? Math.max(...ast.enums.map(([, value]) => String(value).length))
    : Math.min(Infinity, ...lengthsOf(ast).map(({ max }) => max))

/** The Schemas of the values one column holds: an array column's are its elements'. */
const heldBy = (ast: SchemaAST.AST, type: SqlColumnType): ReadonlyArray<SchemaAST.AST> =>
  membersDroppingChecks(ast).flatMap(member =>
    type.kind === 'array' && SchemaAST.isArrays(member)
      ? [...member.elements, ...member.rest].flatMap(each => heldBy(each, type))
      : [member],
  )

/** One value of each kind, to say what a column does with it. */
const example: Record<ValueKind, string> = {
  integer: '7',
  number: '0.5',
  text: '"a"',
  boolean: 'true',
}

/** A member of a Schema: the kind of value it is, where there is a row for it, and the most characters of a text. */
interface Member {
  readonly kind: ValueKind | undefined
  readonly most: number
}

/** The members of every Schema a column is under. An integer beside any number is a number. */
const membersOf = (
  type: SqlColumnType,
  declared: ReadonlyArray<SchemaAST.AST>,
): ReadonlyArray<Member> => {
  const members = declared
    .flatMap(ast => heldBy(ast, type))
    .map(ast => {
      const kind = valueKind(ast)
      return { kind, most: kind === 'text' ? longest(ast) : 0 }
    })
  return members.some(({ kind }) => kind === 'number')
    ? members.map(({ kind, most }) => ({ kind: kind === 'integer' ? 'number' : kind, most }))
    : members
}

/** The family of a declared type and the size it states, or none that is known. */
const familyOf = (
  dialect: SqlDialect,
  type: SqlElementType,
): { readonly family: Family | undefined; readonly size: string } => {
  if (type.kind === 'enum') return { family: declaredEnum, size: '' }
  const declared = type.sql.toLowerCase()
  const size = /\(([^)]*)\)/.exec(declared)?.[1] ?? ''
  const named = declared.replace(/\([^)]*\)/, '').replace(/\s+/g, ' ')
  // Postgres's `float(p)` is `real` where 24 bits hold it.
  const base = named.trim() === 'float' && Number.parseInt(size, 10) < 25 ? 'real' : named.trim()
  return { family: families[dialect].find(each => each.named.test(base)), size }
}

/** The misfit of a value of `type` for one member of a Schema, or none where there is no saying. */
const misfit = (
  dialect: SqlDialect,
  type: SqlElementType,
  { kind, most }: Member,
): Misfit | undefined => {
  if (kind === undefined) return undefined
  if (type.gives !== undefined && type.gives !== givenAs[kind]) {
    return everywhere(`is read as ${type.gives}, so ${example[kind]} does not come back as itself`)
  }
  const { family, size } = familyOf(dialect, type)
  if (family === undefined) return undefined
  if (!family.holds.includes(kind)) {
    const but = family.but?.[kind] ?? everywhere(`does not hold ${example[kind]} as itself`)
    const { compare: _compared, order: _ordered, ...exact } = but
    return kind === 'number' && Number.parseInt(size, 10) <= (family.exactTo ?? 0) ? exact : but
  }
  if (dialect !== 'postgres') return {}
  if (kind === 'integer' && /,\s*-/.test(size)) {
    return { write: 'rounds 7 to its scale, which is 0' }
  }
  const room = Number.parseInt(size, 10)
  return kind === 'text' && room < most
    ? { write: `cuts the spaces a text ends with past ${room} characters` }
    : {}
}

/**
 * What one use of a bare column makes of the values of a Schema. `Holds`: what
 * evaluation does. `Misfit`: something else, `why` with a value it is wrong
 * for, and `fix` what to declare. `Unknown`: the declared type, or a value the
 * Schema admits, is none we have an answer for.
 */
export type ColumnFit = Data.TaggedEnum<{
  Holds: {}
  Unknown: {}
  Misfit: { readonly why: string; readonly fix: string }
}>
export const ColumnFit = Data.taggedEnum<ColumnFit>()

/** `columnFit` of every Schema the column is under, by the first of `uses` that is wrong. */
const fitOf = (
  dialect: SqlDialect,
  type: SqlColumnType,
  members: ReadonlyArray<Member>,
  uses: ReadonlyArray<ColumnUse>,
): ColumnFit => {
  const element = elementOf(type)
  if (
    dialect === 'postgres' &&
    element.kind !== 'enum' &&
    inexactText.test(element.sql) &&
    uses.some(use => use !== 'read')
  ) {
    return ColumnFit.Misfit({
      why: 'compares text otherwise than the driver reads it',
      fix: 'declare the column text or varchar, under a deterministic collation',
    })
  }
  const found = members.map(member => ({ ...member, but: misfit(dialect, element, member) }))
  for (const { kind, but } of found) {
    const why = uses.flatMap(use => but?.[use] ?? [])[0]
    if (why === undefined || kind === undefined) continue
    const gives = element.gives === undefined ? '' : `, read as ${givenAs[kind]}`
    const fix =
      familyOf(dialect, element).family?.fix ??
      `declare the column ${type.kind === 'array' ? 'an array of ' : ''}${fits[dialect][kind]}${gives}`
    return ColumnFit.Misfit({ why, fix })
  }
  return found.length > 0 && found.every(({ but }) => but !== undefined)
    ? ColumnFit.Holds()
    : ColumnFit.Unknown()
}

/** What a term reads a column under, whose members are known: SQL asks nothing of a value of no known kind. */
const readingOf = (
  dialect: SqlDialect,
  type: SqlColumnType,
  members: ReadonlyArray<Member>,
): Option.Option<ColumnReading> => {
  const element = elementOf(type)
  for (const member of members) {
    const as = member.kind && familyOf(dialect, element).family?.as?.[member.kind]
    const but = misfit(dialect, element, member)
    if (as && but?.read === undefined && (but?.compare ?? but?.compute) !== undefined) {
      if (typeof as !== 'string') return type.kind === 'array' ? Option.none() : Option.some(as)
      return Option.some({ before: '', after: `::${as}${brackets(type)}` })
    }
  }
  return Option.none()
}

/**
 * Whether `use` of a bare column of `type` is right for every value `schema`
 * admits: the worst answer of the members of a union. Ask it of what the column
 * stores: `Schema.toEncoded` of a Schema that transforms. A term MetaKit writes
 * reads the column under `readsAs`, so ask it of what you write yourself.
 */
export const columnFit = (
  dialect: SqlDialect,
  type: SqlColumnType,
  schema: Schema.Top,
  use: ColumnUse,
): ColumnFit => fitOf(dialect, type, membersOf(type, [schema.ast]), [use])

/**
 * What to write before and after a column of `type` where a term over `schema`
 * reads it: it is then the value the driver gives, so the term compares and
 * computes with that. A Postgres `uuid` is read as text (`::text`), a `numeric`
 * that may hold more digits than a number as `double precision`, and a `date` or
 * `timestamp` as its ISO text in every session. None where the column is right
 * as it stands, or where nothing repairs it (`columnFit`).
 */
export const readsAs = (
  dialect: SqlDialect,
  type: SqlColumnType,
  schema: Schema.Top,
): Option.Option<ColumnReading> => readingOf(dialect, type, membersOf(type, [schema.ast]))

/** Refuses the column `name` of `field` where one of `uses` is wrong for a value of the Schemas `declared`. */
const exactColumn = (
  dialect: SqlDialect,
  type: SqlColumnType,
  name: string,
  field: ReadonlyArray<string>,
  members: ReadonlyArray<Member>,
  uses: ReadonlyArray<ColumnUse>,
): Result.Result<void, LowerUnsupportedError> =>
  ColumnFit.$match(fitOf(dialect, type, members, uses), {
    Holds: () => Result.void,
    Unknown: () => Result.void,
    Misfit: ({ why, fix }) =>
      Result.fail(
        new LowerUnsupportedError({
          target: sqlTargetId,
          pass: sqlLowerPass,
          parts: [
            {
              at: field,
              node: Option.none(),
              detail: `the column "${name}" is ${elementOf(type).sql}${brackets(type)}, which ${why}, under the Schema of "${Path.format(field)}"`,
              fix,
            },
          ],
        }),
      ),
  })

/** Whether a join's key of this type holds text. */
const holdsText = (type: SqlColumnType): boolean => type.kind === 'scalar' && text.test(type.sql)

/** How a column of a declared type is read and written, under the Schemas `declared` of its field. */
export interface ColumnRead {
  /** The column's name in its table, unquoted. */
  readonly name: string
  /** What a term reads it under, or the refusal of a column nothing repairs. */
  readonly read: (
    field: ReadonlyArray<string>,
    declared: ReadonlyArray<SchemaAST.AST>,
  ) => Result.Result<Option.Option<ColumnReading>, LowerUnsupportedError>
  /** Refuses a column that may store another value than it is given. */
  readonly write: (
    field: ReadonlyArray<string>,
    declared: ReadonlyArray<SchemaAST.AST>,
  ) => Result.Result<void, LowerUnsupportedError>
  /** As a join's key, it holds text. */
  readonly holdsText: boolean
}

export const columnRead = (dialect: SqlDialect, name: string, type: SqlColumnType): ColumnRead => ({
  name,
  read: (field, declared) => {
    const members = membersOf(type, declared)
    const as = readingOf(dialect, type, members)
    const uses: ReadonlyArray<ColumnUse> = Option.isSome(as)
      ? ['read']
      : ['read', 'compare', 'compute']
    return Result.map(exactColumn(dialect, type, name, field, members, uses), () => as)
  },
  write: (field, declared) =>
    exactColumn(dialect, type, name, field, membersOf(type, declared), ['write']),
  holdsText: holdsText(type),
})
