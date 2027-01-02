/**
 * The Schema of the records a transition emits (`Transition.emit`), derived
 * from each record's destination or, without one, the logical results of
 * its field expressions. A journal, a saga or an event store decodes a
 * record of unknown shape with it, with no handler written by hand.
 */
import { nodeOf } from './term.js'
import { Option, Schema } from 'effect'
import { absenceOf } from './absence.js'
import { caseNarrowings, narrowedRaw, readReach, type Narrowing } from './caseNarrowing.js'
import { resolveRawSegments } from './schemaAt.js'
import * as Node from './node.js'
import { elementAstOfArray } from './ops/termAst.js'
import { fieldPlace } from './placeParts.js'
import { optionInner, readerAst } from './path.js'
import { membersDroppingChecks } from './absenceShape.js'
import { oneOfAsts } from './pathSchema.js'
import { logicalFormOf } from './logicalForm.js'
import type { Transition } from './transition.js'
import { destinationOf } from './transitionEmit.js'
import { ownTransition } from './transitionMade.js'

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
  const absent = absenceOf(ast).declaresAbsence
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

/** What a term's reads start in: the Schema of a place, and what the step's own checks, its guard and the cases around the term say of one. */
interface Reads {
  readonly declaredAt: (segments: ReadonlyArray<string>) => Option.Option<SchemaAST>
  readonly narrowed: ReadonlyArray<Narrowing>
}

/** The tags a guard admits at one path: `is` of the path and a literal, or a disjunction of those. */
const tagsTested = (
  node: Node.Node,
): Option.Option<{ readonly on: Node.PathNode; readonly tags: ReadonlyArray<string> }> => {
  if (!Node.$is('Call')(node)) return Option.none()
  const { args, op } = node
  if (op.id === 'bool.or') {
    return Option.flatMap(Option.all(args.map(tagsTested)), ([first, ...others]) =>
      first !== undefined && others.every(({ on }) => Node.sameTerm(on, first.on))
        ? Option.some({ on: first.on, tags: [first, ...others].flatMap(({ tags }) => tags) })
        : Option.none(),
    )
  }
  const [on, tag] = args
  return op.id === 'eq.is' &&
    on !== undefined &&
    tag !== undefined &&
    Node.$is('Path')(on) &&
    Node.$is('Lit')(tag) &&
    typeof tag.value === 'string'
    ? Option.some({ on, tags: [tag.value] })
    : Option.none()
}

/** What `guard` says of the unions whose tags it tests, where it holds: a step emits only there. */
const saidBy = (guard: Node.Node, reads: Reads): ReadonlyArray<Narrowing> => {
  if (Node.$is('Call')(guard) && guard.op.id === 'bool.and')
    return guard.args.flatMap(part => saidBy(part, reads))
  if (Node.$is('If')(guard) && Node.$is('Lit')(guard.otherwise) && guard.otherwise.value === false)
    return [...saidBy(guard.cond, reads), ...saidBy(guard.then, reads)]
  return Option.toArray(
    Option.flatMap(tagsTested(guard), ({ on, tags }) => {
      const cases = caseNarrowings(
        on.bound,
        on.segments,
        reads.declaredAt(on.segments.slice(0, -1)),
      )
      return Option.map(
        Option.all(tags.map(tag => Option.fromUndefinedOr(cases.get(tag)))),
        (each): Narrowing => ({
          binder: on.bound,
          prefix: on.segments.slice(0, -1),
          member: oneOfAsts(each.map(({ member }) => member)),
        }),
      )
    }),
  )
}

const readsOf = <State, Input, Emit, Supplied>({
  stateSchema,
  inputSchema,
  suppliedSchema,
  carried,
  when,
}: Transition<State, Input, Emit, Supplied>): Reads => {
  const slices = new Map<string | undefined, Option.Option<Schema.Top>>([
    ['state', stateSchema],
    ['input', inputSchema],
    ['supplied', suppliedSchema],
  ])
  // A lifted step checks the place it was lifted to by the Schema it carries, and runs only where a value is there.
  const checked = carried.map(({ schema, at }): Narrowing => ({
    binder: undefined,
    prefix: ['state', ...at],
    member: schema.ast,
  }))
  const reads: Reads = {
    declaredAt: segments =>
      Option.orElse(narrowedRaw(checked, undefined, segments), () => {
        const [slice, ...rest] = segments
        return Option.flatMap(slices.get(slice) ?? Option.none(), ({ ast }) =>
          resolveRawSegments(ast, rest),
        )
      }),
    narrowed: checked,
  }
  return { ...reads, narrowed: [...checked, ...saidBy(nodeOf(when), reads)] }
}

const listMayBeAbsent = (node: Node.Node, reads: Reads): boolean => {
  if (Node.$is('Rows')(node) && (node.fold.id === 'keep' || node.fold.id === 'patch')) {
    return rowsMayBeAbsent(node.over, reads)
  }
  return !Option.exists(resultSchema(node, reads), schema => !acceptsNull(schema))
}

const rowsMayBeAbsent = (over: Node.RowsOver, reads: Reads): boolean =>
  Node.RowsOver.$match(over, {
    List: ({ list }) => listMayBeAbsent(list, reads),
    Related: () => true,
  })

/** The Schema of the element `arr.at` gives, or of the field `rec.get` does, of a value of `whole`. */
const partOf = (id: string, whole: SchemaAST, part: Node.Node): Option.Option<SchemaAST> => {
  const at = Node.$is('Lit')(part) ? part.value : undefined
  return id === 'arr.at'
    ? elementAstOfArray(whole, typeof at === 'number' ? at : undefined)
    : typeof at === 'string'
      ? fieldPlace(Option.some(whole), at)
      : Option.none()
}

/** The result Schema of `node`, or the reason it has none. */
const resultSchema = (node: Node.Node, reads: Reads): Option.Option<Schema.Top> => {
  const schemaOf = (each: Node.Node) => resultSchema(each, reads)
  const all = (nodes: ReadonlyArray<Node.Node>): Option.Option<ReadonlyArray<Schema.Top>> => {
    const schemas = nodes.map(schemaOf)
    return schemas.every(Option.isSome)
      ? Option.some(schemas.map(each => each.value))
      : Option.none()
  }
  const nullable = (nodes: ReadonlyArray<Node.Node>): boolean =>
    nodes.some(each => Option.exists(schemaOf(each), acceptsNull))
  return Node.$match(node, {
    Lit: ({ value }) =>
      value === null
        ? Option.some<Schema.Top>(Schema.Null)
        : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? Option.some<Schema.Top>(Schema.Literal(value))
          : Option.none(),
    Path: ({ ast, bound, segments }) => {
      // A slice is itself always there.
      const reach =
        bound === undefined && segments.length > 1
          ? readReach(reads.narrowed, undefined, segments, reads.declaredAt)
          : 'required'
      if (reach === 'open') return Option.none()
      return Option.map(ast, read => orNull(pathSchema(read), reach === 'optional'))
    },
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
      // A part of its operand: no other built-in gives a value of another Schema than an operand's.
      if (!Node.isForeign(op) && (op.id === 'arr.at' || op.id === 'rec.get'))
        return Option.flatMap(schemaOf(args[0]!), whole =>
          Option.map(partOf(op.id, whole.ast, args[1]!), part =>
            orNull(pathSchema(part), op.id === 'arr.at' || acceptsNull(whole)),
          ),
        )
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
    Match: ({ on, cases, otherwise }) => {
      const said = Node.$is('Path')(on)
        ? caseNarrowings(on.bound, on.segments, reads.declaredAt(on.segments.slice(0, -1)))
        : new Map<string, Narrowing>()
      const arms = cases.map(([label, branch]) => {
        const narrowing = said.get(label)
        return resultSchema(
          branch,
          narrowing === undefined ? reads : { ...reads, narrowed: [...reads.narrowed, narrowing] },
        )
      })
      return Option.map(
        Option.all([...arms, ...Option.toArray(otherwise).map(schemaOf)]),
        schemas => orNull(union(schemas), nullable([on]) || Option.isNone(otherwise)),
      )
    },
    Opaque: () => Option.none(),
    Rows: ({ over, fold }) => {
      const base: Option.Option<Schema.Top> =
        fold.id === 'any' || fold.id === 'every'
          ? Option.some<Schema.Top>(Schema.Boolean)
          : fold.id === 'count' || fold.id === 'sum'
            ? Option.some<Schema.Top>(Schema.Number)
            : Option.none()
      return Option.map(base, schema => orNull(schema, rowsMayBeAbsent(over, reads)))
    },
  })
}

/** How a record holds a value a term gives: as the term reads it, or as the state held it, which is how a log was written before records were logical. */
type Holds = 'read' | 'stored'

const built: Readonly<Record<Holds, WeakMap<object, Schema.Top>>> = {
  read: new WeakMap(),
  stored: new WeakMap(),
}

/** `schema` as a term reads it; itself where that is how it holds its values. */
const readForm = (schema: Schema.Top): Schema.Top => {
  const form = logicalFormOf(schema.ast)
  return form === schema.ast ? schema : Schema.make(form)
}

/**
 * The Schema of the records `transition` emits, derived once per transition:
 * the union of each declared destination or inferred tagged struct, and each by its tag
 * as `cases.<Tag>`. Multiple conditional emits sharing a tag are unioned
 * under that tag's case. A transition that emits nothing gives a Schema that
 * decodes nothing. Throws, naming the record and the field, for an undeclared record whose field
 * expression has no result Schema (an opaque term, or a fold that gives a row).
 */
export const records = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
): Records<Emit> => {
  ownTransition(transition)
  // cast: one Schema per emit, declared or inferred, covers the records `Emit` types
  return recordsOf(transition, 'read') as unknown as Records<Emit>
}

/** The Schema of the records a log holds of `transition` from before an emitted record held logical values. */
export const recordsBefore = (
  transition: Transition<unknown, unknown, unknown, unknown>,
): Schema.Top => recordsOf(transition, 'stored')

const recordsOf = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  holds: Holds,
): Schema.Top => {
  const known = built[holds].get(transition)
  if (known !== undefined) return known
  const reads = readsOf(transition)
  // Declared records never had a legacy spelling.
  const emits =
    holds === 'read'
      ? transition.emits
      : transition.emits.filter(entry => destinationOf(entry) === undefined)
  const schemas = emits.map(
    entry =>
      destinationOf(entry)?.schema ??
      Schema.TaggedStruct(
        entry.tag,
        Object.fromEntries(
          entry.fields.map(([name, node]) => [
            name,
            Option.getOrThrowWith(
              Option.map(resultSchema(node, reads), schema =>
                holds === 'read' ? readForm(schema) : schema,
              ),
              () =>
                new Error(
                  `[metakit] Machine.records: the field "${name}" of the record "${entry.tag}" is an expression with no result Schema (${node._tag}), so no Schema of the record can be derived`,
                ),
            ),
          ]),
        ),
      ),
  )
  // Steps emit decoded values. A transport codec could require a service or a different input.
  const members = holds === 'read' ? schemas.map(schema => Schema.toType(schema)) : schemas
  const byTag = new Map<string, Array<Schema.Top>>()
  for (const [index, { tag }] of emits.entries()) {
    const group = byTag.get(tag)
    if (group === undefined) byTag.set(tag, [members[index]!])
    else group.push(members[index]!)
  }
  const schema = Object.assign(Schema.Union(members), {
    cases: Object.fromEntries([...byTag].map(([tag, group]) => [tag, union(group)])),
  })
  built[holds].set(transition, schema)
  return schema
}
