/** The seven node kinds, a `Rows` node's folds, and the walks over a node's parts. */
import { Data, Option, type SchemaAST } from 'effect'
import { Refusal, type AnyOp, type ForeignOp } from './nodeOps.js'

/** Optional author-declared public label carried for `Transition.refusal` (ignored by all other readers). */
interface LabeledNode {
  readonly label?: string | undefined
}

/** A constant. */
export interface Lit extends LabeledNode {
  readonly _tag: 'Lit'
  readonly value: unknown
}

/**
 * The identity a fold or a list write gives the element it binds. A bound
 * `Path` names it, so no field name of the environment is reserved and
 * nothing is renamed when terms compose; a reader holds the element under
 * `slot`, which no path a Schema field spells can reach.
 */
export interface Binder {
  readonly slot: symbol
}

/** A new binder, distinct from every other. */
export const binder = (): Binder => ({ slot: Symbol('element') })

/** Reading and writing hooks carried on a `PathNode` by a `Sets.of` declaration so generic modules import no set code. */
export interface HeldSetAccess {
  readonly read: (value: unknown) => unknown
  readonly write: (
    segments: ReadonlyArray<string>,
    env: unknown,
    value: unknown,
    option: boolean,
  ) => unknown
}

/** Root Schema AST an unbound path descends from, anchored at `at`. */
export interface PathRoot {
  readonly at: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
}

/**
 * How a read takes the value at one position of a path, as the Schema the
 * path was built from declares it: `'option'` where it declares an
 * `Option`, so the read takes what it holds and a none as null; `'value'`
 * where it declares none but admits a value an Effect `Option` could be (a
 * record with no required field of its own, `Unknown`), so an `Option` there
 * contradicts the Schema and is refused by name; `'exact'` where it admits no
 * `Option` (a number, text, a list); `'storage'` where no Schema is carried,
 * read by its runtime shape.
 */
export type HeldRead = 'option' | 'value' | 'exact' | 'storage'

/**
 * A read at `segments`, typed by the Schema it was built from: of the
 * environment, or, where `bound` is set, of the element that binder holds.
 * `forms` says how each position is read, the environment first and the
 * value read last (`segments.length + 1` of them); absent, every position is
 * storage. It is part of what the path means, so its key and its hash hold it.
 */
export interface PathNode extends LabeledNode {
  readonly _tag: 'Path'
  readonly segments: ReadonlyArray<string>
  readonly ast: Option.Option<SchemaAST.AST>
  readonly bound?: Binder | undefined
  readonly set?: HeldSetAccess | undefined
  readonly root?: PathRoot | undefined
  readonly forms?: ReadonlyArray<HeldRead> | undefined
}

/**
 * The `forms` of `path` with `inserted` segments put before its segment `at`
 * (a prefix at 0, a lift's outer place after its root): the positions they
 * add carry no Schema, so they are storage, and every position `path` read
 * keeps its form. Undefined where `path` carries none.
 */
export const formsInserted = (
  path: PathNode,
  at: number,
  inserted: number,
): ReadonlyArray<HeldRead> | undefined =>
  path.forms === undefined
    ? undefined
    : [
        ...path.forms.slice(0, at),
        ...Array.from({ length: inserted }, (): HeldRead => 'storage'),
        ...path.forms.slice(at),
      ]

/**
 * The forms of a read that reaches a place along `outer` and reads `inner`'s
 * positions from there (each `segments.length + 1` long): the place is read
 * as `outer` says, which knows how it is stored, and as `inner` says only
 * where `outer` carries no Schema for it; `outer`'s positions before it and
 * `inner`'s after it keep their forms. `Path.compose` and `Node.prefix` join
 * by it.
 */
export const formsJoined = (
  outer: ReadonlyArray<HeldRead>,
  inner: ReadonlyArray<HeldRead>,
): ReadonlyArray<HeldRead> => {
  const place = outer[outer.length - 1]!
  return [...outer.slice(0, -1), place === 'storage' ? inner[0]! : place, ...inner.slice(1)]
}

/** An operator applied to arguments. */
export interface Call extends LabeledNode {
  readonly _tag: 'Call'
  readonly op: AnyOp
  readonly args: ReadonlyArray<Node>
}

/** A two-way choice on a boolean; a null condition gives null. */
export interface If extends LabeledNode {
  readonly _tag: 'If'
  readonly cond: Node
  readonly then: Node
  readonly otherwise: Node
}

/**
 * A choice on a value among literal cases. With no `otherwise`, the cases
 * cover every value the Schema of `on` allows and a null `on` gives null;
 * with one, it takes null and every value no case names. A subject holding
 * a NUL is refused (`unportable`).
 */
export interface Match extends LabeledNode {
  readonly _tag: 'Match'
  readonly on: Node
  readonly cases: ReadonlyArray<readonly [value: string, then: Node]>
  readonly otherwise: Option.Option<Node>
}

/** One implementation of a foreign operation. */
export interface ForeignImplementation {
  /**
   * The operation on argument values, after its null rule. It returns a
   * value, null, or a `Node.Refusal`; a throw is refused as `failed`.
   */
  readonly run: (args: ReadonlyArray<unknown>, foreign?: ForeignImplementations) => unknown
  /**
   * How a call of `op` differs from the operation this implementation was
   * bound to, or none where it is that operation. A reader refuses a call it
   * names (`unsupported`), so an implementation bound to one operation never
   * answers for another of the same `id@version`. Absent, the entry serves
   * every call under its name.
   */
  readonly mismatch?: (op: ForeignOp) => Option.Option<string>
}

/**
 * The implementations a reader is given, by `id@version` (`Node.foreignName`),
 * so two versions of one operation each have theirs.
 */
export type ForeignImplementations = Readonly<Record<string, ForeignImplementation>>

/**
 * Arbitrary code no reader can see into. It declares what it reads (none:
 * everything), runs in evaluation with the caller's foreign implementations,
 * and leaves every static reader undecided. The reader that runs it hands
 * `run` its own `evaluate`, so code that reads a term (a lifted child's
 * guard, its step) is walked by that reader, as a fold's body is, and the
 * term imports none.
 */
export interface Opaque extends LabeledNode {
  readonly _tag: 'Opaque'
  readonly name: string
  readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  readonly run: (env: unknown, foreign: ForeignImplementations, evaluate: Evaluate) => unknown
}

/** A reader's evaluation of `node` against a concrete `env`: a value, null, or a `Refusal`. */
export type Evaluate = (node: Node, env: unknown) => unknown

/** The folds there are: the set a `Rows` node's fold is named from is closed. */
export const rowsFolds = [
  'any',
  'every',
  'count',
  'countDistinct',
  'sum',
  'min',
  'max',
  'reduce',
  'find',
  'the',
  'keep',
  'patch',
] as const

/** The question a `Rows` node asks of each element. */
export type RowsFold = (typeof rowsFolds)[number]

/**
 * What a `Rows` node asks its question of: the elements of a list the
 * environment holds (`List`), or the rows of another kind pointing at the row
 * `of` reads through `relation` (`Related`), held under that row at the
 * segment `<relation>` as `{ rows, whole }`, where `whole` says whether these
 * are all of them.
 */
export type RowsOver = Data.TaggedEnum<{
  List: { readonly list: Node }
  Related: {
    readonly of: Node
    readonly relation: string
    /** Live in-process relation reference (carries the unique Symbol slot); absent on wire-decoded nodes. */
    readonly ref?: { readonly slot: symbol } | undefined
    /** Full 256-bit `metakit/relation@1` digest carried by wire-decoded nodes. */
    readonly id?: string | undefined
    /** The relation's declared cardinality, kept through rewrites and artifacts; no reader bounds the rows by it, since nothing checks the rows held against it. */
    readonly cardinality?: 'one' | 'optional' | 'many'
  }
}>

export const RowsOver = Data.taggedEnum<RowsOver>()

/** The segment under a row at which the rows pointing at it through `relation` are held. */
export const relatedSegment = (relation: string): string => `<${relation}`

/** How a reader evaluates a body, shows a value, and keeps a `Rows` node it cannot decide. */
export interface RowsReader<T> {
  readonly judge: (node: Node, env: unknown) => T
  readonly known: (judged: T) => Option.Option<unknown>
  readonly value: (value: unknown) => T
  readonly kept: (rows: Rows, source: T, outer: unknown, lowerBound?: number) => T
}

/**
 * The question a `Rows` node asks, as a `Call` holds its `Op`: its name, by
 * which every static reader's table is keyed, and the reference reading of
 * it, concrete evaluation and partial judgement. A page carries only the
 * folds it builds. Partial judgement's `lookup` gives what the partial
 * environment holds where a read reads, whole or not, through the read's
 * forms and the walk that reads the caller's value once.
 */
export interface Fold {
  readonly id: RowsFold
  readonly evaluate: (
    rows: Rows,
    source: unknown,
    env: unknown,
    at: (node: Node, env: unknown) => unknown,
    foreign?: ForeignImplementations,
  ) => unknown
  readonly judge: <T>(
    rows: Rows,
    partialEnv: unknown,
    reader: RowsReader<T>,
    lookup: (path: PathNode) => Option.Option<unknown>,
    foreign?: ForeignImplementations,
  ) => T
}

/**
 * One question asked of each element of a list, or each related row: whether
 * any or every one passes `where`, how many do, the sum, least or greatest of
 * `value` over those that do, the first that does (`find`), the ones that do
 * (`keep`), or each that does changed by `set` (`patch`). `where`, `value`
 * and `set` read the element through paths bound to `binder`; an element
 * passes only where `where` is true.
 */
export interface Rows extends LabeledNode {
  readonly _tag: 'Rows'
  readonly fold: Fold
  readonly over: RowsOver
  readonly where: Option.Option<Node>
  readonly value: Option.Option<Node>
  readonly set: ReadonlyArray<readonly [field: string, value: Node]>
  /** The custom operation a `reduce` fold combines its elements' values with. */
  readonly op?: ForeignOp | undefined
  /** The binder the body's reads of the element name. */
  readonly binder: Binder
}

export type Node = Lit | PathNode | Call | If | Match | Opaque | Rows

const constructors = Data.taggedEnum<Node>()
export const { Lit, Path, Call, If, Match, Opaque, $match, $is } = constructors

const known: ReadonlySet<string> = new Set(rowsFolds) // state: `rowsFolds` as a set, built once and never written

const BuiltKey: unique symbol = Symbol.for('@doeixd/metakit/Fold.built') // global: a fold one copy of the package built is accepted by another, as when a page bundles two

/**
 * `fold`, recorded as one the kernel built, with the owner of a reading of
 * its own (none for a kernel fold). The record is kept on the fold itself,
 * under a key every copy of the package shares, so a term built by one copy
 * is answered by another. The property is not enumerable, writable or
 * configurable: a spread or `Object.assign` of a kernel fold with another
 * reading does not carry it, and recording a recorded fold under another
 * owner throws.
 */
const record = <F extends Fold>(fold: F, owner: Option.Option<string>): F =>
  Object.defineProperty(fold, BuiltKey, { value: owner })

/** Whether the kernel recorded `fold` itself, not a fold it inherits from. */
const recorded = (fold: Fold): boolean => Object.hasOwn(fold, BuiltKey)

/**
 * `fold`, recorded as one the kernel built, so `unknownFold` accepts it.
 * Only the kernel's own fold constructors call it; it is not exported from
 * `node.ts`. The record travels with each fold, so no reader imports the
 * table of folds.
 */
export const kernelFold = <F extends Fold>(fold: F): F => record(fold, Option.none())

/**
 * `fold`, recorded as one `owner` built under a kernel name with a reading
 * of its own (`Machine.each`'s guard and patch), so `unknownFold` accepts
 * it. Its name does not say its reading, so the node key names it by its
 * identity, no artifact carries it and SQL refuses it (`ownerOf`). The
 * prover and the other readers that read a fold by its id still read its
 * `where` and its writes as the kernel fold's: its own reading must agree
 * with the kernel's there. `@doeixd/metakit/build` exports it for a layer
 * that builds such a fold; a fold already recorded throws.
 */
export const ownFold = <F extends Fold>(owner: string, fold: F): F =>
  record(fold, Option.some(owner))

/** Who built `fold` with a reading of its own (`ownFold`); none for the kernel's folds. */
export const ownerOf = (fold: Fold): Option.Option<string> =>
  recorded(fold)
    ? (fold as Fold & { readonly [BuiltKey]: Option.Option<string> })[BuiltKey]
    : Option.none()

/**
 * What every reader answers for a `Rows` node whose fold is not one the
 * kernel built: a fold named outside `rowsFolds`, or one that carries a
 * kernel name but was made elsewhere (a spread of a kernel fold with
 * another reading), so its reading need not be the one its name stands
 * for. It is a refusal naming the fold, never the fold's own reading. The
 * key, the artifact and so the hash, and SQL name a kernel fold by its id
 * alone, so a second reading under one id would give two terms one key; a
 * fold recorded by `ownFold` is keyed by its identity and has no artifact.
 * Only a cast or a hand-built fold reaches it. The same decision is
 * the constructor's throw and, for a node built around the constructor,
 * evaluation's refusal, the artifact's and the key's failure and SQL's.
 */
export const unknownFold = (rows: Rows): Option.Option<Refusal> => {
  const id = String(rows.fold.id)
  if (!known.has(id)) {
    return Option.some(
      new Refusal({
        reason: 'unsupported',
        at: `rows.${id}`,
        detail: `the fold "${id}" is not one of the kernel's folds (${rowsFolds.join(', ')}), and the set is closed; build the node from one of them`,
      }),
    )
  }
  return recorded(rows.fold)
    ? Option.none()
    : Option.some(
        new Refusal({
          reason: 'unsupported',
          at: `rows.${id}`,
          detail: `the fold "${id}" was not built by the kernel, so its reading need not be the kernel's "${id}"; build the node from the kernel's fold`,
        }),
      )
}

/** A `Rows` node, refused at once where its fold is not one of the kernel's. */
export const Rows = (args: Parameters<typeof constructors.Rows>[0]): Rows => {
  const rows = constructors.Rows(args)
  const unknown = unknownFold(rows)
  if (Option.isSome(unknown)) throw new Error(`[metakit] Node.Rows: ${unknown.value.detail}`)
  return rows
}

/** The node a `Rows` node asks its question of: the list, or the row the related rows point at. */
export const rowsSource = (over: RowsOver): Node =>
  RowsOver.$match(over, { List: ({ list }) => list, Related: ({ of }) => of })

/** `rows` with its source passed through `source` and each node of its body through `body`. */
export const mapRows = (
  rows: Rows,
  source: (node: Node) => Node,
  body: (node: Node) => Node,
): Rows =>
  Rows({
    fold: rows.fold,
    over: RowsOver.$match(rows.over, {
      List: ({ list }) => RowsOver.List({ list: source(list) }),
      Related: ({ of, relation, ref, id, cardinality }) =>
        RowsOver.Related({
          of: source(of),
          relation,
          ...(ref === undefined ? {} : { ref }),
          ...(id === undefined ? {} : { id }),
          ...(cardinality === undefined ? {} : { cardinality }),
        }),
    }),
    where: Option.map(rows.where, body),
    value: Option.map(rows.value, body),
    set: rows.set.map(([field, value]) => [field, body(value)] as const),
    ...(rows.op === undefined ? {} : { op: rows.op }),
    binder: rows.binder,
  })

/** The nodes of a `Rows` body: its test, its value and what `set` writes. */
export const rowsBody = (rows: Rows): ReadonlyArray<Node> => [
  ...Option.toArray(rows.where),
  ...Option.toArray(rows.value),
  ...rows.set.map(([, value]) => value),
]

/** The element a reader holds in `env` for `binder`, where it holds one. */
export const held = (env: unknown, binder: Binder): Option.Option<unknown> =>
  env !== null && typeof env === 'object' && Object.hasOwn(env, binder.slot)
    ? Option.some((env as Readonly<Record<symbol, unknown>>)[binder.slot])
    : Option.none()

/**
 * The element `binder` holds in `env`, which a bound path reads; throws where
 * the environment holds none, as for a reference outside every fold that
 * binds it (a malformed term).
 */
export const element = (env: unknown, binder: Binder): unknown =>
  Option.getOrThrowWith(held(env, binder), escaped)

/** The key a fold's scope holds the environment its outermost fold was given under. */
const ROOT: unique symbol = Symbol('metakit/foldRoot') // local: a fold scope's own key, never stored or sent

/**
 * The environment `env` reads at its root: the one the outermost fold was
 * given where `env` is a fold's scope, so a body's unbound read reads that
 * environment whatever its shape (a list, a scalar), never the scope.
 */
export const rootOf = (env: unknown): unknown =>
  env !== null && typeof env === 'object' && Object.hasOwn(env, ROOT)
    ? (env as Readonly<Record<typeof ROOT, unknown>>)[ROOT]
    : env

/**
 * The environment a fold's body reads for one element: `env`'s fields and
 * the elements of the folds around it, the element under `binder`'s slot,
 * and the environment its unbound reads read (`rootOf`).
 */
export const withEach = (
  env: unknown,
  element: unknown,
  binder: Binder,
): Readonly<Record<PropertyKey, unknown>> => ({
  ...(env !== null && typeof env === 'object' && !Array.isArray(env) ? env : {}),
  [ROOT]: rootOf(env),
  [binder.slot]: element,
})

/** The error of a bound read outside every fold or write that binds it. */
export const escaped = (): Error =>
  new Error('[metakit] a path bound to an element was read outside the fold or write that binds it')

/** The binder of a read in `node` that no fold or write inside `node` holds: none where `node` is closed. */
export const unbound = (node: Node): Option.Option<Binder> =>
  firstRead(node, ({ bound }, scope) =>
    bound !== undefined && !scope.includes(bound) ? Option.some(bound) : Option.none(),
  )

/** The first read of the environment in `node` whose first segment is not one of `roots`. */
export const outsideRoots = (node: Node, roots: ReadonlyArray<string>): Option.Option<PathNode> =>
  firstRead(node, path => {
    const [root] = path.segments
    return path.bound === undefined && root !== undefined && !roots.includes(root)
      ? Option.some(path)
      : Option.none()
  })

/** What `pick` answers for the first read in `node` it picks, given the binders around the read. */
const firstRead = <A>(
  node: Node,
  pick: (path: PathNode, scope: ReadonlyArray<Binder>) => Option.Option<A>,
): Option.Option<A> => {
  // The answer depends on the binders around a node, so a node shared in two scopes is
  // asked once in each: keyed by scope, then node. A scope is made once per fold visited.
  const memo = new WeakMap<ReadonlyArray<Binder>, WeakMap<Node, Option.Option<A>>>()
  const visit = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<A> => {
    let inScope = memo.get(scope)
    if (inScope === undefined) {
      inScope = new WeakMap()
      memo.set(scope, inScope)
    }
    const known = inScope.get(current)
    if (known !== undefined) return known
    const found = ask(current, scope)
    inScope.set(current, found)
    return found
  }
  const ask = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<A> =>
    $match(current, {
      Lit: () => Option.none(),
      Path: path => pick(path, scope),
      Call: ({ args }) => first(args, arg => visit(arg, scope)),
      If: ({ cond, then, otherwise }) => first([cond, then, otherwise], part => visit(part, scope)),
      Match: ({ on, cases, otherwise }) =>
        first([on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)], part =>
          visit(part, scope),
        ),
      Opaque: () => Option.none(),
      Rows: rows =>
        Option.orElse(visit(rowsSource(rows.over), scope), () =>
          first(rowsBody(rows), part => visit(part, [...scope, rows.binder])),
        ),
    })
  return visit(node, [])
}

const first = <Item, A>(
  items: ReadonlyArray<Item>,
  find: (item: Item) => Option.Option<A>,
): Option.Option<A> => {
  for (const item of items) {
    const found = find(item)
    if (Option.isSome(found)) return found
  }
  return Option.none()
}
