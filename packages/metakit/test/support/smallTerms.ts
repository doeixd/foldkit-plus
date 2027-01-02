/**
 * Every small term of three rows of the seam map, for the agreement on every
 * small input (W12 item 74 (e)): a value's read forms, refusal and its order,
 * and numeric and text portability. Each family is one environment Schema
 * and the terms over it; the environments are every value
 * `enumerateForSchema` gives up to a size, admitted and not.
 *
 * - **Read forms.** A field of every kind in every absence form and every
 *   pair of them (`fieldsUpTo`, the step slice's fields), at the top or in a
 *   record `p` held in each form, read by the path its Schema gives (forms
 *   `'option'`, `'value'`, `'exact'`) and by a path that carries none
 *   (`'storage'`). The kinds add the two a `'value'` read meets, a record
 *   with no required field and `Unknown`, and a keyed list. Each read is asked
 *   bare, as `null.isNull`, under `null.coalesce`, and compared or counted
 *   where its kind allows.
 * - **Refusal order.** Calls of two operands where each operand may refuse
 *   for a reason of its own (a literal out of the safe range, NaN, a NUL, a
 *   `Match` none of whose cases is met), so which refusal a reader gives
 *   first is seen; an `If` and `null.coalesce`, which pass a refused operand
 *   by only where it is not taken.
 * - **Portability.** The atoms (`leafCandidates`: NaN, `-0`, the infinities,
 *   the safe-range ends and past them, a NUL, a lone surrogate) at every
 *   position a value sits: a field, a literal, an `Option`'s value, a list's
 *   element and a record's entry, each read bare and under the operators
 *   that screen them (equality, order, arithmetic, text).
 *
 * A term's size is the number of calls in it plus the size of the field it
 * reads; the scope's sizes are the only knobs (item 74's Seams).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { Arr, Expr, Node, Path } from '@doeixd/metakit'
import { describedPath, coreOps } from '@doeixd/metakit/build'
import { leafCandidates } from '../../src/conformanceValues.js'
import { optionInner } from '../../src/path.js'
import { fieldsUpTo, parents, type Field, type Kind } from './smallMachines.js'

export type Row = 'read forms' | 'refusal order' | 'portability'

/** A term and what it is named by. */
export interface SmallTerm {
  readonly label: string
  readonly node: Node.Node
  /** The term the reference is asked of, where `node` came through a join a fault in would reach both. */
  readonly written?: Node.Node
  /** Whether it answers a boolean, so the judge and a `WHERE` are asked of it. */
  readonly predicate: boolean
}

/** An environment Schema and every term over it. */
export interface Family {
  readonly label: string
  readonly size: number
  readonly env: Schema.Struct<Readonly<Record<string, Schema.Top>>>
  readonly terms: ReadonlyArray<SmallTerm>
  /** The environments' size. */
  readonly valueSize: number
  /**
   * No term reads a place that may be missing, so evaluation never refuses at a
   * read, and outside the Schema's domain no reader is held to anything: the
   * agreement sweep draws only what the Schema admits.
   */
  readonly admittedOnly?: true
}

const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op: coreOps[id], args })

const lit = (value: unknown): Node.Node => Node.Lit({ value })

const shown = (value: unknown): string =>
  typeof value === 'number'
    ? Object.is(value, -0)
      ? '-0'
      : String(value)
    : typeof value === 'string'
      ? JSON.stringify(value).replace(/\\u0000/g, '\\0')
      : String(value)

const term = (label: string, node: Node.Node, predicate = false): SmallTerm => ({
  label,
  node,
  predicate,
})

type AnyRead = Path.Path<unknown, unknown>

/** Whether `at` is a path; a family's environments are of no type of their own. */
const isRead = (at: unknown): at is AnyRead => Path.isPath(at)

/** The path `segments` leads to from `start`. */
const pathAt = (start: unknown, segments: ReadonlyArray<string>): AnyRead => {
  let at = start
  for (const segment of segments)
    at = typeof at === 'object' && at !== null ? Reflect.get(at, segment) : undefined
  if (!isRead(at)) throw new Error(`no path at ${segments.join('.')}`)
  return at
}

/** The read the Schema gives at `segments`, its forms carried, as `Path.forSchema` builds it. */
const typedRead = (schema: Schema.Top, segments: ReadonlyArray<string>): Node.Node =>
  Path.nodeOf(pathAt(Path.forSchema(schema), segments))

/** A read of `segments` as a path with no Schema gives it: the place it starts at, where there are none. */
const freeRead = (segments: ReadonlyArray<string>): AnyRead =>
  segments.length === 0 ? Path.root<unknown>() : pathAt(Path.of(), segments)

/** What `placedRead` should build, its plan written out: the place as its Schema stores it, storage from there, converted. The whole of the place is read by its Schema. */
const writtenRead = (
  schema: Schema.Top,
  outer: ReadonlyArray<string>,
  inner: ReadonlyArray<string>,
): Node.Node => {
  const place = Path.nodeOf(pathAt(Path.forSchema(schema), outer))
  if (inner.length === 0) {
    const { ast, forms } = place
    return describedPath({ segments: outer, ast, forms })
  }
  return Node.Path({
    segments: [...outer, ...inner],
    ast: Option.none(),
    forms: {
      positions: [...place.forms.positions, ...inner.map(() => 'storage' as const)],
      terminal: 'logical',
    },
  })
}

/** `terms` over a placed read, each with its reference over the read written out; none where the place refuses the read (`lift-answers.test.ts` holds which do). */
const placedTerms = (
  schema: Schema.Top,
  outer: ReadonlyArray<string>,
  inner: ReadonlyArray<string>,
  terms: (read: Node.Node) => ReadonlyArray<SmallTerm>,
): ReadonlyArray<SmallTerm> => {
  const read = placedRead(schema, outer, inner)
  if (Option.isNone(read)) return []
  const written = terms(writtenRead(schema, outer, inner))
  return terms(read.value).map((each, at) => ({ ...each, written: written[at]!.node }))
}

/** A read of `inner` that carries no Schema, put under the place the Schema gives at `outer`; none where it is a read of the whole that the place's Schema reads otherwise. */
const placedRead = (
  schema: Schema.Top,
  outer: ReadonlyArray<string>,
  inner: ReadonlyArray<string>,
): Option.Option<Node.Node> => {
  try {
    return Option.some(
      Path.nodeOf(Expr.lift(pathAt(Path.forSchema(schema), outer), freeRead(inner))),
    )
  } catch (refusal) {
    if (inner.length === 0 && /the read of a whole value cannot be put at/.test(String(refusal)))
      return Option.none()
    throw refusal
  }
}

/** A read of `segments` carrying no Schema: every position storage. */
const storageRead = (segments: ReadonlyArray<string>): Node.Node =>
  Node.Path({ segments, ast: Option.none() })

// ---------------------------------------------------------------------------
// A value's read forms

const keyedRow = Schema.Struct({ k: Schema.String })

/** The kinds a read form meets beyond the step slice's: a `'value'` read's two, and a keyed list. */
const readKinds: ReadonlyArray<Kind> = [
  { label: 'Int', schema: Schema.Int, size: 1, literal: 1 },
  { label: 'String', schema: Schema.String, size: 1, literal: 'x' },
  { label: 'Unknown', schema: Schema.Unknown, size: 1, literal: 1 },
  {
    label: 'Struct({ b?: Int })',
    schema: Schema.Struct({ b: Schema.optionalKey(Schema.Int) }),
    size: 2,
    literal: {},
  },
  { label: 'Array(Int)', schema: Schema.Array(Schema.Int), size: 2, literal: [1] },
  {
    label: 'Keyed({ k: String })',
    schema: Arr.keyed(keyedRow, row => row.k),
    size: 2,
    literal: [],
  },
]

/** The terms over one read of a field of `field`'s kind. */
const readsOf = (field: Field, read: Node.Node, name: string): ReadonlyArray<SmallTerm> => {
  const kindTerms: ReadonlyArray<SmallTerm> =
    field.kind === 'Int' || field.kind === 'String'
      ? [
          term(
            `eq.is(${name}, ${shown(field.literal)})`,
            call('eq.is', read, lit(field.literal)),
            true,
          ),
          term(
            `null.coalesce(${name}, ${shown(field.literal)})`,
            call('null.coalesce', read, lit(field.literal)),
          ),
        ]
      : field.kind === 'Array(Int)' || field.kind.startsWith('Keyed')
        ? [term(`arr.count(${name})`, call('arr.count', read))]
        : []
  return [
    term(name, read),
    term(`null.isNull(${name})`, call('null.isNull', read), true),
    ...kindTerms,
  ]
}

/**
 * The family `make` gives, or none where a path refuses its Schema by name
 * (an `Option` of a value that may be null, which a path cannot tell from
 * none): no term over it can be built, so no reader is asked.
 */
const familyOf = (make: () => Family): ReadonlyArray<Family> => {
  try {
    return [make()]
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('[metakit')) return []
    throw error
  }
}

/** Every family of the read-forms row whose environment Schema is at most `size`. */
export const readFormFamilies = (size: number, valueSize: number): ReadonlyArray<Family> => {
  const flat = fieldsUpTo(size, readKinds).flatMap(field =>
    familyOf(() => readFamily(field, valueSize)),
  )
  const nested = fieldsUpTo(size - 1, readKinds).flatMap(field =>
    parents
      .filter(parent => field.size + 1 + parent.size <= size)
      .flatMap(parent => familyOf(() => nestedFamily(field, parent, valueSize))),
  )
  return [...flat, ...nested, ...undecided.map(each => undecidedFamily(each, valueSize))].sort(
    (left, right) => left.size - right.size,
  )
}

const Some = Schema.TaggedStruct('Some', { value: Schema.Int })

/** Places whose Schema does not say whether a plain `{ _tag: 'Some' }` is an Option: evaluation knows one by its class, and a page declines it. */
const undecided = [
  { label: 'Option(Int) | Some record', schema: Schema.Union([Schema.Option(Schema.Int), Some]) },
  {
    label: 'Option(Int) | Unknown',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.Unknown]),
  },
  {
    label: '{ v: Option(Int) } | { v: Some record }',
    schema: Schema.Union([
      Schema.Struct({ v: Schema.Option(Schema.Int) }),
      Schema.Struct({ v: Some }),
    ]),
  },
]

/** An undecided place `u` in a record `p`, read whole: a path of the Schema's may not reach into it. */
const undecidedFamily = (place: (typeof undecided)[number], valueSize: number): Family => {
  const env = Schema.Struct({ p: Schema.Struct({ u: place.schema }) })
  return {
    label: `{ p: { u: ${place.label} } }`,
    size: 3,
    env,
    valueSize,
    terms: placedTerms(env, ['p'], [], read => [
      term('placed p', read),
      term('null.isNull(placed p)', call('null.isNull', read), true),
    ]),
  }
}

/** A field `a` at the top, read by its Schema's path, by storage, and by storage under the Schema's place. */
const readFamily = (field: Field, valueSize: number): Family => {
  const env = Schema.Struct({ a: field.schema })
  return {
    label: `{ a: ${field.label} }`,
    size: field.size,
    env,
    valueSize,
    terms: [
      ...readsOf(field, typedRead(env, ['a']), 'a'),
      ...readsOf(field, storageRead(['a']), 'storage a'),
      ...placedTerms(env, ['a'], [], read => readsOf(field, read, 'placed a')),
    ],
  }
}

/** A field `a` in a record `p` held in `parent`'s form, read by its Schema's path, by storage, and by storage under the Schema's `p`. */
const nestedFamily = (
  field: Field,
  parent: (typeof parents)[number],
  valueSize: number,
): Family => {
  const env = Schema.Struct({ p: parent.wrap(Schema.Struct({ a: field.schema })) })
  return {
    label: `{ p: ${parent.label}({ a: ${field.label} }) }`,
    size: field.size + 1 + parent.size,
    env,
    valueSize,
    terms: [
      ...readsOf(field, typedRead(env, ['p', 'a']), 'p.a'),
      ...readsOf(field, storageRead(['p', 'a']), 'storage p.a'),
      ...placedTerms(env, ['p'], ['a'], read => readsOf(field, read, 'placed p.a')),
      ...placedTerms(env, ['p'], [], read => [term('placed p', read)]),
      term('null.isNull(p)', call('null.isNull', typedRead(env, ['p'])), true),
    ],
  }
}

// ---------------------------------------------------------------------------
// Refusal and its order

/** The atoms a Schema's leaf is asked about, as `enumerateForSchema` takes them: from the Schema, never a hand list. */
const atomsOf = (schema: Schema.Top): ReadonlyArray<unknown> =>
  Option.match(leafCandidates(schema.ast), {
    onNone: () => [],
    onSome: list => list.map(each => each.value),
  })

const numberAtoms = atomsOf(Schema.Number)
const textAtoms = atomsOf(Schema.String)
const MAX = Number.MAX_SAFE_INTEGER

/** The environment refusal order reads: a number, a text and a closed set of names. */
const RefusalEnv = Schema.Struct({
  x: Schema.Number,
  s: Schema.String,
  k: Schema.Literals(['a', 'b']),
})

interface Operand {
  readonly label: string
  readonly node: Node.Node
  /** The calls in it. */
  readonly size: number
}

const operand = (label: string, node: Node.Node, size = 0): Operand => ({ label, node, size })

/**
 * Operands of each type that refuse for a reason of their own: past the safe
 * range (`unsafe-integer`), NaN or an infinity (`non-finite`), a NUL
 * (`unportable`), a name no case meets (`unmatched`), an operand of another
 * type (`ill-typed`, from an environment outside the Schema), and null.
 */
const refusalOperands = (): {
  readonly numbers: ReadonlyArray<Operand>
  readonly booleans: ReadonlyArray<Operand>
  readonly texts: ReadonlyArray<Operand>
} => {
  const x = typedRead(RefusalEnv, ['x'])
  const s = typedRead(RefusalEnv, ['s'])
  const k = typedRead(RefusalEnv, ['k'])
  return {
    numbers: [
      operand('x', x),
      operand('null', lit(null)),
      operand(`${MAX} + 1`, call('num.add', lit(MAX), lit(1)), 1),
      operand('x + 1', call('num.add', x, lit(1)), 1),
      operand('1 / x', call('num.div', lit(1), x), 1),
    ],
    booleans: [
      operand('x < 0', call('ord.lt', x, lit(0)), 1),
      operand('s = "a"', call('eq.is', s, lit('a')), 1),
      operand('null', lit(null)),
      operand('true', lit(true)),
    ],
    texts: [
      operand('s', s),
      operand('"a\\0b" ++ s', call('str.concat', lit('a\u0000b'), s), 1),
      operand(
        'match k { a: "y" }',
        Node.Match({ on: k, cases: [['a', lit('y')]], otherwise: Option.none() }),
        1,
      ),
      operand('null', lit(null)),
    ],
  }
}

const pairs = <A>(list: ReadonlyArray<A>): ReadonlyArray<readonly [A, A]> =>
  list.flatMap(left => list.map(right => [left, right] as const))

/** Every family of the refusal-order row: one environment, its terms of at most `size` calls. */
export const refusalFamilies = (size: number, valueSize: number): ReadonlyArray<Family> => {
  const { numbers, booleans, texts } = refusalOperands()
  const within = (...operands: ReadonlyArray<Operand>) =>
    1 + operands.reduce((sum, each) => sum + each.size, 0) <= size
  const binary = (
    id: Node.CoreOpId,
    list: ReadonlyArray<Operand>,
    predicate: boolean,
  ): ReadonlyArray<SmallTerm> =>
    pairs(list)
      .filter(([left, right]) => within(left, right))
      .map(([left, right]) =>
        term(`${id}(${left.label}, ${right.label})`, call(id, left.node, right.node), predicate),
      )
  const terms: Array<SmallTerm> = [
    ...[...numbers, ...booleans, ...texts]
      .filter(each => each.size > 0)
      .map(each => term(each.label, each.node, booleans.includes(each))),
    ...binary('num.add', numbers, false),
    ...binary('ord.lt', numbers, true),
    ...binary('eq.is', numbers, true),
    ...binary('null.coalesce', numbers, false),
    ...binary('str.concat', texts, false),
    ...binary('eq.is', texts, true),
    ...binary('bool.and', booleans, true),
    ...binary('bool.or', booleans, true),
    ...booleans.flatMap(cond =>
      pairs(numbers)
        .filter(([then, otherwise]) => within(cond, then, otherwise))
        .map(([then, otherwise]) =>
          term(
            `if ${cond.label} then ${then.label} else ${otherwise.label}`,
            Node.If({ cond: cond.node, then: then.node, otherwise: otherwise.node }),
          ),
        ),
    ),
  ]
  return [
    {
      label: '{ x: Number, s: String, k: "a" | "b" }',
      size,
      env: RefusalEnv,
      valueSize,
      terms,
      admittedOnly: true,
    },
  ]
}

// ---------------------------------------------------------------------------
// Numeric and text portability

/** The terms that screen a number at `at`: bare, arithmetic, order and equality. */
const numberTerms = (at: Node.Node, name: string): ReadonlyArray<SmallTerm> => [
  term(name, at),
  term(`${name} + 0`, call('num.add', at, lit(0))),
  term(`-${name}`, call('num.neg', at)),
  term(`${name} * 2`, call('num.mul', at, lit(2))),
  term(`${name} < 0`, call('ord.lt', at, lit(0)), true),
  term(`${name} + 0 < 0`, call('ord.lt', call('num.add', at, lit(0)), lit(0)), true),
  term(`${name} = 0`, call('eq.is', at, lit(0)), true),
  // One candidate: what partial evaluation may rewrite into `eq.is` or `eq.equals` (#907).
  term(`${name} in [0]`, call('eq.in', at, lit([0])), true),
  term(`${name} among [0]`, call('eq.among', at, lit([0])), true),
]

/** The terms that screen a text at `at`: bare, equality, order, length, joining and a `Match`. */
const textTerms = (at: Node.Node, name: string): ReadonlyArray<SmallTerm> => [
  term(name, at),
  term(`${name} = ""`, call('eq.is', at, lit('')), true),
  term(`${name} = "\\uFFFD"`, call('eq.is', at, lit(String.fromCharCode(0xfffd))), true),
  term(`${name} < "a"`, call('str.lt', at, lit('a')), true),
  term(`${name} in [""]`, call('eq.in', at, lit([''])), true),
  term(`${name} among [""]`, call('eq.among', at, lit([''])), true),
  term(`len(${name})`, call('str.len', at)),
  term(`${name} ++ ""`, call('str.concat', at, lit(''))),
  term(
    `match ${name} { "": 1 } else 0`,
    Node.Match({ on: at, cases: [['', lit(1)]], otherwise: Option.some(lit(0)) }),
  ),
]

/** One family of the portability row: a Schema, and the terms over its field `v` read at `read`. */
const portable = (
  label: string,
  schema: Schema.Top,
  terms: (env: Schema.Top) => ReadonlyArray<SmallTerm>,
  valueSize: number,
): Family => {
  const env = Schema.Struct({ v: schema })
  return {
    label: `{ v: ${label} }`,
    size: 1,
    env,
    valueSize,
    terms: terms(env),
  }
}

/** Every family of the portability row: the atoms at a field, an `Option`, a list's element, a record's entry, and a literal. */
export const portabilityFamilies = (valueSize: number): ReadonlyArray<Family> => {
  const v = (env: Schema.Top) => typedRead(env, ['v'])
  const literals = (
    atoms: ReadonlyArray<unknown>,
    of: (at: Node.Node, name: string) => ReadonlyArray<SmallTerm>,
  ) => atoms.flatMap(atom => of(lit(atom), shown(atom)))
  return [
    portable('Number', Schema.Number, env => numberTerms(v(env), 'v'), valueSize),
    portable('Int', Schema.Int, env => numberTerms(v(env), 'v'), valueSize),
    portable('String', Schema.String, env => textTerms(v(env), 'v'), valueSize),
    portable(
      'Option(Number)',
      Schema.Option(Schema.Number),
      env => numberTerms(v(env), 'v'),
      valueSize,
    ),
    portable(
      'Option(String)',
      Schema.Option(Schema.String),
      env => textTerms(v(env), 'v'),
      valueSize,
    ),
    portable(
      'Array(Number)',
      Schema.Array(Schema.Number),
      env => [
        term('v', v(env)),
        term('count(v)', call('arr.count', v(env))),
        term('has(v, 0)', call('arr.has', v(env), lit(0)), true),
        ...numberTerms(call('arr.at', v(env), lit(0)), 'v[0]'),
      ],
      valueSize,
    ),
    portable(
      'Array(String)',
      Schema.Array(Schema.String),
      env => [
        term('v', v(env)),
        term('has(v, "")', call('arr.has', v(env), lit('')), true),
        ...textTerms(call('arr.at', v(env), lit(0)), 'v[0]'),
      ],
      valueSize,
    ),
    portable(
      'Record(String, Number)',
      Schema.Record(Schema.String, Schema.Number),
      env => [term('v', v(env)), ...numberTerms(call('rec.get', v(env), lit('k')), 'v.k')],
      valueSize,
    ),
    // A literal holds each atom: the term is the same at every environment.
    portable(
      // `v` is read by no term; it gives SQL a table to select the literals over.
      'Literal',
      Schema.Int,
      () => [...literals(numberAtoms, numberTerms), ...literals(textAtoms, textTerms)],
      0,
    ),
  ]
}

/** Whether a Schema is one a SQL column holds as a scalar, through any absence form. */
export const scalarColumn = (
  ast: SchemaAST.AST,
): Option.Option<'integer' | 'real' | 'text' | 'boolean'> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return scalarColumn(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    )
    return present.length === 1 ? scalarColumn(present[0]!) : Option.none()
  }
  if (SchemaAST.isNumber(ast))
    return Option.some(ast.checks !== undefined && ast.checks.length > 0 ? 'integer' : 'real')
  if (SchemaAST.isString(ast)) return Option.some('text')
  if (SchemaAST.isBoolean(ast)) return Option.some('boolean')
  return Option.none()
}
