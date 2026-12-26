/**
 * How a column of a declared type is read and written, for a library that knows
 * its columns' types (`SqlWriter`). One question is asked of each column a
 * statement names: does a column of this type hold every value of the field's
 * Schema, and only as itself (`columnFit`). A declared type is read and
 * never written.
 */
import { Data, Option, Result, type Schema, SchemaAST } from 'effect'
import { membersDroppingChecks } from './absenceShape.js'
import { LowerUnsupportedError } from './passes/error.js'
import { lengthsOf } from './passes/shapeSchema.js'
import * as Path from './path.js'
import { isInteger } from './schemaAdmits.js'
import { sqlLowerPass, sqlTargetId, type SqlDialect } from './sqlPieces.js'

/**
 * A column's declared type: its SQL, and whether it is an enum of the
 * database's or an array, which the SQL alone does not say (an enum's is its name).
 */
export interface SqlColumnType {
  readonly sql: string
  readonly kind: 'scalar' | 'enum' | 'array'
  /**
   * The JavaScript type of what the library gives for the column (`typeof`, of an
   * array's elements): a `bigint` column may be read as a number, a bigint or
   * text. Absent where the library does not say.
   */
  readonly gives?: string | undefined
}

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
 * Why a column does not hold a kind of value as itself. On a `read`, it reads
 * or compares one otherwise than evaluation. On a `write` alone, what it holds
 * reads as itself, and the database may store another value than it is given,
 * with nothing said. (A value it refuses to store is said, so it is no misfit.)
 */
interface Misfit {
  readonly when: 'read' | 'write'
  readonly why: string
}

/** Declared types that hold the same values, `holds` as themselves and the rest with the misfit told. */
interface Family {
  readonly named: RegExp
  readonly holds: ReadonlyArray<ValueKind>
  readonly but?: Partial<Record<ValueKind, Misfit>>
}

const families: Record<SqlDialect, ReadonlyArray<Family>> = {
  postgres: [
    {
      named: /^(?:smallint|integer|int|bigint|int[248]|(?:small|big)?serial|serial[248])$/,
      holds: ['integer'],
      but: { number: { when: 'write', why: 'stores 0.1 as 0' } },
    },
    {
      named: /^(?:double precision|float8|float)$/,
      holds: ['number'],
      but: {
        integer: {
          when: 'read',
          why: 'adds 1 to 9007199254740991 and gives a number, where evaluation refuses',
        },
      },
    },
    {
      named: /^(?:real|float4)$/,
      holds: [],
      but: {
        integer: { when: 'read', why: 'holds 16777217 as 16777216' },
        number: { when: 'read', why: 'holds 0.1 as 0.10000000149011612' },
      },
    },
    {
      named: /^(?:numeric|decimal)$/,
      holds: ['integer'],
      but: { number: { when: 'write', why: 'stores 0.30000000000000004 as 0.3' } },
    },
    { named: /^(?:text|varchar|character varying)$/, holds: ['text'] },
    { named: /^bool(?:ean)?$/, holds: ['boolean'] },
    {
      named: /^uuid$/,
      holds: [],
      but: { text: { when: 'write', why: 'stores "B0EE…" as "b0ee…"' } },
    },
    {
      named:
        /^(?:date|time|timestamp|timestamptz|timetz|interval|jsonb?|bytea|inet|cidr|macaddr8?|point|line)\b/,
      holds: [],
    },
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

/** The misfit of a column of `type` for one member of a Schema, or why there is no saying. */
const misfit = (
  dialect: SqlDialect,
  type: SqlColumnType,
  member: SchemaAST.AST,
  kind: ValueKind,
): Misfit | 'holds' | 'unknown' => {
  const read = (why: string): Misfit => ({ when: 'read', why })
  if (type.gives !== undefined && type.gives !== givenAs[kind]) {
    return read(`is read as ${type.gives}, so ${example[kind]} does not come back as itself`)
  }
  if (type.kind === 'enum')
    return kind === 'text' ? 'holds' : read(`does not hold ${example[kind]}`)
  const [named = '', size = ''] = type.sql
    .toLowerCase()
    .replace(/(?:\[\d*\])+\s*$/, '')
    .split('(')
  const most = Number.parseInt(size, 10)
  // Postgres's `float(p)` is `real` where 24 bits hold it.
  const base = named.trim() === 'float' && most < 25 ? 'real' : named.trim()
  const family = families[dialect].find(each => each.named.test(base))
  if (family === undefined) return 'unknown'
  if (!family.holds.includes(kind)) {
    return family.but?.[kind] ?? read(`does not hold ${example[kind]} as itself`)
  }
  if (dialect !== 'postgres') return 'holds'
  if (kind === 'integer' && /,\s*-/.test(size)) return read('rounds 7 to its scale, which is 0')
  return kind === 'text' && most < longest(member)
    ? { when: 'write', why: `cuts the spaces a text ends with past ${most} characters` }
    : 'holds'
}

/**
 * What a column makes of the values of a Schema. `Misread`: it reads or
 * compares one otherwise than evaluation. `Changed`: what it holds reads as
 * itself, and a write may store another value than it is given, with nothing
 * said. `Unknown`: the declared type, or a value the Schema admits, is none we
 * have an answer for. `why` says what is lost, with a value, and `fix` what to
 * declare.
 */
export type ColumnFit = Data.TaggedEnum<{
  Holds: {}
  Unknown: {}
  Changed: { readonly why: string; readonly fix: string }
  Misread: { readonly why: string; readonly fix: string }
}>
export const ColumnFit = Data.taggedEnum<ColumnFit>()

/** `columnFit`, asked of the type alone where no Schema is known. */
const fitOf = (
  dialect: SqlDialect,
  type: SqlColumnType,
  ast: Option.Option<SchemaAST.AST>,
): ColumnFit => {
  if (dialect === 'postgres' && type.kind !== 'enum' && inexactText.test(type.sql)) {
    return ColumnFit.Misread({
      why: 'compares text otherwise than the driver reads it',
      fix: 'declare the column text or varchar, under a deterministic collation',
    })
  }
  const members = Option.match(ast, { onNone: () => [], onSome: each => heldBy(each, type) })
  let known = members.length > 0
  let changed: ColumnFit | undefined
  for (const member of members) {
    const kind = valueKind(member)
    const found = kind === undefined ? 'unknown' : misfit(dialect, type, member, kind)
    if (found === 'unknown' || kind === undefined) known = false
    else if (found !== 'holds') {
      const gives = type.gives === undefined ? '' : `, read as ${givenAs[kind]}`
      const said = { why: found.why, fix: `declare the column ${fits[dialect][kind]}${gives}` }
      if (found.when === 'read') return ColumnFit.Misread(said)
      changed ??= ColumnFit.Changed(said)
    }
  }
  return changed ?? (known ? ColumnFit.Holds() : ColumnFit.Unknown())
}

/**
 * Whether a column of `type` holds every value `schema` admits, and only as
 * itself: the worst answer of the members of a union. Ask it of what the column
 * stores: `Schema.toEncoded` of a Schema that transforms.
 */
export const columnFit = (
  dialect: SqlDialect,
  type: SqlColumnType,
  schema: Schema.Top,
): ColumnFit => fitOf(dialect, type, Option.some(schema.ast))

/**
 * Refuses the column `name` of `field` where it misreads a value of one of the
 * Schemas `declared`, and for a write where it may store another.
 */
const exactColumn = (
  dialect: SqlDialect,
  type: SqlColumnType,
  name: string,
  field: ReadonlyArray<string>,
  declared: ReadonlyArray<SchemaAST.AST>,
  use: 'read' | 'write',
): Result.Result<void, LowerUnsupportedError> => {
  const refused = ({ why, fix }: { readonly why: string; readonly fix: string }) =>
    Result.fail(
      new LowerUnsupportedError({
        target: sqlTargetId,
        pass: sqlLowerPass,
        parts: [
          {
            at: field,
            node: Option.none(),
            detail: `the column "${name}" is ${type.sql}, which ${why}, under the Schema of "${Path.format(field)}"`,
            fix,
          },
        ],
      }),
    )
  const asts = declared.length === 0 ? [Option.none()] : declared.map(Option.some)
  for (const ast of asts) {
    const said = ColumnFit.$match(fitOf(dialect, type, ast), {
      Holds: () => Result.void,
      Unknown: () => Result.void,
      Changed: each => (use === 'write' ? refused(each) : Result.void),
      Misread: refused,
    })
    if (Result.isFailure(said)) return said
  }
  return Result.void
}

/**
 * Whether a term reads the column as its text (`"u"::text`), which is what the
 * driver reads: a Postgres `uuid` or enum. A `uuid` compares case-blind and an
 * enum orders by its declaration, and either raises on text it cannot hold or
 * a text function, where evaluation compares the text by code point.
 */
const readAsText = (dialect: SqlDialect, type: SqlColumnType): boolean =>
  dialect === 'postgres' &&
  (type.kind === 'enum' || (type.kind === 'scalar' && /^\s*uuid\s*$/i.test(type.sql)))

/** Whether a join's key of this type holds text. */
const holdsText = (type: SqlColumnType): boolean => type.kind === 'scalar' && text.test(type.sql)

/** How a column of a declared type is read. */
export interface ColumnRead {
  /** The column's name in its table, unquoted. */
  readonly name: string
  /** Refuses the column of `field` where it does not hold a value of `declared` as itself. */
  readonly exact: (
    field: ReadonlyArray<string>,
    declared: ReadonlyArray<SchemaAST.AST>,
    use: 'read' | 'write',
  ) => Result.Result<void, LowerUnsupportedError>
  /** A term reads it as its text. */
  readonly asText: boolean
  /** As a join's key, it holds text. */
  readonly holdsText: boolean
}

export const columnRead = (dialect: SqlDialect, name: string, type: SqlColumnType): ColumnRead => ({
  name,
  exact: (field, declared, use) => exactColumn(dialect, type, name, field, declared, use),
  asText: readAsText(dialect, type),
  holdsText: holdsText(type),
})
