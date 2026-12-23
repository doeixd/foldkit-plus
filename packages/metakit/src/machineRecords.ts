/**
 * The Schema of the records a transition emits (`Transition.emit`), derived
 * from its emit declarations: a tagged struct of the record's tag and one
 * field per declared field, each typed by the result Schema of the
 * expression that gives it. A journal, a saga or an event store decodes a
 * record of unknown shape with it, with no handler written by hand.
 */
import { Option, Schema } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import { optionInner, readerAst } from './path.js'
import { membersDroppingChecks } from './absenceShape.js'
import type { Transition } from './transition.js'

/** A record Schema per emitted tag, and the union of them. */
export type Records<Emit> = Schema.Codec<Emit, unknown, never, never> & {
  readonly cases: {
    readonly [
      Tag in Emit extends { readonly _tag: infer T extends string } ? T : never
    ]: Schema.Codec<Extract<Emit, { readonly _tag: Tag }>, unknown, never, never>
  }
}

const acceptsNull = (schema: Schema.Top): boolean =>
  Schema.is(schema as Schema.Schema<unknown>)(null)

const orNull = (schema: Schema.Top, nullable: boolean): Schema.Top =>
  nullable && !acceptsNull(schema) ? Schema.NullOr(schema) : schema

const union = (members: ReadonlyArray<Schema.Top>): Schema.Top =>
  members.length === 1 ? members[0]! : Schema.Union(members)

/** The non-null Schema members of `schema`, or none when `schema` accepts only null/absent values. */
const nonNullSchema = (schema: Schema.Top): Option.Option<Schema.Top> => {
  const members = membersDroppingChecks(schema.ast)
  return members.length === 0
    ? Option.none()
    : Option.some(union(members.map(ast => Schema.make(ast))))
}

/** Whether a `num.div` or `num.rem` call returns `null` when its divisor is zero. */
const divZeroIsNull = (id: string, args: ReadonlyArray<Node.Node>): boolean => {
  const policy = id === 'num.div' ? args[3] : id === 'num.rem' ? args[2] : undefined
  return policy !== undefined && Node.$is('Lit')(policy) && policy.value === 'null'
}

/** The Schema a path reads as: an `Option` or optional field as its value or null, a keyed list as its rows. */
const pathSchema = (ast: SchemaAST): Schema.Top => {
  const reader = readerAst(ast)
  const absent = absenceOf(ast).mayBeAbsent
  return Option.match(optionInner(reader), {
    onNone: () => orNull(Schema.make(reader), absent),
    onSome: inner => Schema.NullOr(Schema.make(readerAst(inner))),
  })
}
type SchemaAST = Parameters<typeof readerAst>[0]

const kindSchemas = {
  boolean: Schema.Boolean,
  number: Schema.Number,
  text: Schema.String,
} as const

const listMayBeAbsent = (node: Node.Node): boolean => {
  if (Node.$is('Rows')(node) && (node.fold.id === 'keep' || node.fold.id === 'patch')) {
    return rowsMayBeAbsent(node.over)
  }
  return !Option.exists(resultSchema(node), schema => !acceptsNull(schema))
}

const rowsMayBeAbsent = (over: Node.RowsOver): boolean =>
  Node.RowsOver.$match(over, { List: ({ list }) => listMayBeAbsent(list), Related: () => true })

/** The result Schema of `node`, or the reason it has none. */
const resultSchema = (node: Node.Node): Option.Option<Schema.Top> => {
  const all = (nodes: ReadonlyArray<Node.Node>): Option.Option<ReadonlyArray<Schema.Top>> => {
    const schemas = nodes.map(resultSchema)
    return schemas.every(Option.isSome)
      ? Option.some(schemas.map(each => each.value))
      : Option.none()
  }
  const nullable = (nodes: ReadonlyArray<Node.Node>): boolean =>
    nodes.some(each => Option.exists(resultSchema(each), acceptsNull))
  return Node.$match(node, {
    Lit: ({ value }) =>
      value === null
        ? Option.some<Schema.Top>(Schema.Null)
        : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? Option.some<Schema.Top>(Schema.Literal(value))
          : Option.none(),
    Path: ({ ast }) => Option.map(ast, pathSchema),
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && op.id === 'null.coalesce') {
        return Option.map(all(args), schemas => {
          const presentMembers = schemas.flatMap(s => Option.toArray(nonNullSchema(s)))
          const allNullable = schemas.every(acceptsNull)
          return presentMembers.length === 0
            ? Schema.Null
            : orNull(union(presentMembers), allNullable)
        })
      }
      const given = Node.isForeign(op) ? Option.fromUndefinedOr(op.result) : Option.none()
      const base = Option.isSome(given)
        ? given
        : Node.isForeign(op)
          ? Option.none()
          : op.returns === 'operand'
            ? Option.flatMap(all(args), schemas =>
                Option.fromUndefinedOr(schemas.find(s => !acceptsNull(s))),
              )
            : op.returns in kindSchemas
              ? Option.some<Schema.Top>(kindSchemas[op.returns as keyof typeof kindSchemas])
              : Option.none()
      const mayBeNull = nullable(args) || (!Node.isForeign(op) && divZeroIsNull(op.id, args))
      return Option.map(base, schema => orNull(schema, mayBeNull))
    },
    If: ({ cond, then, otherwise }) =>
      Option.map(all([then, otherwise]), schemas => orNull(union(schemas), nullable([cond]))),
    Match: ({ on, cases, otherwise }) =>
      Option.map(
        all([...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)]),
        schemas => orNull(union(schemas), nullable([on]) || Option.isNone(otherwise)),
      ),
    Opaque: () => Option.none(),
    Rows: ({ over, fold }) => {
      const base: Option.Option<Schema.Top> =
        fold.id === 'any' || fold.id === 'every'
          ? Option.some<Schema.Top>(Schema.Boolean)
          : fold.id === 'count' || fold.id === 'sum'
            ? Option.some<Schema.Top>(Schema.Number)
            : Option.none()
      return Option.map(base, schema => orNull(schema, rowsMayBeAbsent(over)))
    },
  })
}

const built = new WeakMap<object, Schema.Top>()

/**
 * The Schema of the records `transition` emits, derived once per transition:
 * the union of one tagged struct per `Transition.emit`, and each by its tag
 * as `cases.<Tag>`. Multiple conditional emits sharing a tag are unioned
 * under that tag's case. A transition that emits nothing gives a Schema that
 * decodes nothing. Throws, naming the record and the field, for a field whose
 * expression has no result Schema (an opaque term, or a fold that gives a row).
 */
export const records = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
): Records<Emit> => {
  const known = built.get(transition)
  if (known !== undefined) return known as Records<Emit>
  const members = transition.emits.map(({ tag, fields }) =>
    Schema.TaggedStruct(
      tag,
      Object.fromEntries(
        fields.map(([name, node]) => [
          name,
          Option.getOrThrowWith(
            resultSchema(node),
            () =>
              new Error(
                `[metakit] Machine.records: the field "${name}" of the record "${tag}" is an expression with no result Schema (${node._tag}), so no Schema of the record can be derived`,
              ),
          ),
        ]),
      ),
    ),
  )
  const byTag = new Map<string, Array<Schema.Top>>()
  for (const [index, { tag }] of transition.emits.entries()) {
    const group = byTag.get(tag)
    if (group === undefined) byTag.set(tag, [members[index]!])
    else group.push(members[index]!)
  }
  const hasSharedTag = [...byTag.values()].some(group => group.length > 1)
  const schema: Schema.Top = !hasSharedTag
    ? Schema.Union(members).pipe(Schema.toTaggedUnion('_tag'))
    : Object.assign(Schema.Union(members), {
        cases: Object.fromEntries([...byTag.entries()].map(([tag, group]) => [tag, union(group)])),
      })
  built.set(transition, schema)
  // cast: one tagged struct per emit, each field typed by its expression's result Schema, is the records `Emit` types
  return schema as unknown as Records<Emit>
}
