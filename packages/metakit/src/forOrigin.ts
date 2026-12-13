/**
 * Where a term `For` expanded came from: the iteration, held as a note beside
 * the term (`notes` of `nodePaths.ts`). It is documentation only, outside
 * `Node.key`, every hash, the codec and a bundle, so a `For` and the same
 * term written by hand stay one term. `For`
 * writes it; `rewriteReads` moves it to the node it returns, and any other
 * pass that rebuilds a term drops it, so the printer then shows the
 * expansion, which is still true. `Expr.show` prints a noted term as the
 * iteration: its body once, with what differs between the positions named as
 * the position's `each`, index or field name. The printing is here, handed
 * the printer's view of a node, so a page that builds no `For` ships none of it.
 */
import { Data, Option } from 'effect'
import {
  $is,
  foreignName,
  key,
  notes,
  type ForeignOp,
  type Node,
  type NodePrinter,
  type Note,
  type PathNode,
} from './node.js'

/** The combinations `For` expands. */
export type ForCombination = 'every' | 'any' | 'count' | 'sum' | 'first' | 'tuple' | 'fold'

/** What a `For` iterated: each variant but a range holds the source as a term (`of`). */
export type ForOriginSource = Data.TaggedEnum<{
  /** A constant table, `of` its literal, named where the author gave `For.table` a name. */
  Table: { readonly name: Option.Option<string>; readonly of: Node }
  /** A fixed `Schema.Tuple` read through `of`. */
  Tuple: { readonly of: Node }
  /** `For.range(start, end)`, both ends included. */
  Range: { readonly start: number; readonly end: number }
  /** `For.fields(of)`, the declared fields of a struct. */
  Fields: { readonly of: Node }
}>

export const ForOriginSource = /* @__PURE__ */ Data.taggedEnum<ForOriginSource>()

/** One position of an expansion. */
export interface ForOriginEntry {
  /** The position: an index, or a field's name. */
  readonly key: string | number
  /** The `each` the body was given there, as a term. */
  readonly each: Node
  /** The body's term there. */
  readonly node: Node
}

/** How a term `For` built came about. */
export interface ForOrigin {
  readonly combination: ForCombination
  /** The operation `For.fold` combines with; none for the other combinations. */
  readonly operation: Option.Option<ForeignOp>
  readonly source: ForOriginSource
  readonly entries: ReadonlyArray<ForOriginEntry>
}

/** The note a `For` leaves on the node it returns. */
class ForNote implements Note {
  constructor(readonly origin: ForOrigin) {}

  moved(rewrite: (node: Node) => Node): Note {
    const { combination, operation, source, entries } = this.origin
    return new ForNote({
      combination,
      operation,
      source: ForOriginSource.$match(source, {
        Table: ({ name, of }) => ForOriginSource.Table({ name, of: rewrite(of) }),
        Tuple: ({ of }) => ForOriginSource.Tuple({ of: rewrite(of) }),
        Range: range => range,
        Fields: ({ of }) => ForOriginSource.Fields({ of: rewrite(of) }),
      }),
      entries: entries.map(entry => ({
        key: entry.key,
        each: rewrite(entry.each),
        node: rewrite(entry.node),
      })),
    })
  }

  show(node: Node, printer: NodePrinter): string {
    return iterationPrinter(printer)(node, [], new Set())
  }
}

/** The `For` origin recorded for `node`, if a `For` combination built it. */
export const originOf = (node: Node): Option.Option<ForOrigin> => {
  const note = notes.get(node)
  return note instanceof ForNote ? Option.some(note.origin) : Option.none()
}

/** Record `origin` for `root`, the node a `For` combination returns. */
export const recordOrigin = (root: Node, origin: ForOrigin): void => {
  notes.set(root, new ForNote(origin))
}

/**
 * A subterm at one place of each position of the enclosing `For`s, with the
 * entry each of them is at, outermost first.
 */
interface Instance {
  readonly node: Node
  readonly scope: ReadonlyArray<ForOriginEntry>
}

type Binding = 'each' | 'index' | 'name'

/** The name a position's binding takes `depth` `For`s in, 0 the outermost. */
const nameAt = (binding: Binding, depth: number): string =>
  depth === 0 ? binding : `${binding}${depth + 1}`

/** What a position's key names: a field's name, or an index. */
const keyBinding = (entry: ForOriginEntry): Binding =>
  typeof entry.key === 'string' ? 'name' : 'index'

const sameTerm = (left: Node, right: Node): boolean => left === right || key(left) === key(right)

/** The source's term to compare, where it is one: a tuple's, a struct's, an unnamed table's. */
const sourceTerm = (origin: ForOrigin): Option.Option<Node> =>
  ForOriginSource.$match(origin.source, {
    Table: ({ name, of }) => (Option.isSome(name) ? Option.none() : Option.some(of)),
    Tuple: ({ of }) => Option.some(of),
    Range: () => Option.none(),
    Fields: ({ of }) => Option.some(of),
  })

/** The source's text where it prints alike for every term: a table's name or size, a range. */
const sourceLabel = (origin: ForOrigin): Option.Option<string> =>
  ForOriginSource.$match(origin.source, {
    Table: ({ name }) => Option.orElse(name, () => Option.some(`table(${origin.entries.length})`)),
    Tuple: () => Option.none(),
    Range: ({ start, end }) => Option.some(`range(${start}..${end})`),
    Fields: () => Option.none(),
  })

const showFor = (
  origin: ForOrigin,
  source: Option.Option<string>,
  rest: ReadonlyArray<string>,
): string =>
  `For.${origin.combination}(${[
    Option.getOrElse(source, () => '?'),
    ...Option.toArray(Option.map(origin.operation, foreignName)),
    ...rest,
  ].join(', ')})`

/** What makes two origins one iteration apart from their sources and bodies. */
const iterationKey = (origin: ForOrigin): string =>
  [
    origin.combination,
    ForOriginSource.$match(origin.source, {
      Table: () => 'table',
      Tuple: () => 'tuple',
      Range: () => 'range',
      Fields: () => 'fields',
    }),
    origin.entries.length,
    Option.getOrElse(Option.map(origin.operation, foreignName), () => ''),
  ].join(' ')

/**
 * Where `instances` are all reads of one place but for one segment, the first
 * of them and that segment's index: `board.0`, `board.1`, … vary at 1.
 */
const varyingSegment = (
  instances: ReadonlyArray<Instance>,
): Option.Option<{ readonly read: PathNode; readonly at: number }> => {
  const [first] = instances
  if (first === undefined || !$is('Path')(first.node)) return Option.none()
  const read = first.node
  let at: number | undefined
  for (const { node } of instances) {
    if (
      !$is('Path')(node) ||
      node.bound !== read.bound ||
      node.segments.length !== read.segments.length
    ) {
      return Option.none()
    }
    for (const [j, segment] of node.segments.entries()) {
      if (segment === read.segments[j]) continue
      if (at !== undefined && at !== j) return Option.none()
      at = j
    }
  }
  return at === undefined ? Option.none() : Option.some({ read, at })
}

/** The text of a term inside the positions `scope` names, printed through `printer`. */
const iterationPrinter = ({ parts, showWith, showRead }: NodePrinter) => {
  /**
   * One text for all of `instances`, what differs between them printed as the
   * name of the enclosing position it is; none where a difference is no such
   * name. Each name the text holds is added to `used`.
   */
  const showInstances = (
    instances: ReadonlyArray<Instance>,
    used: Set<string>,
  ): Option.Option<string> => {
    const first = instances[0]!
    // Alike in every position, so printed once and nothing in it is a difference.
    if (instances.every(({ node }) => sameTerm(node, first.node))) {
      return Option.some(showOne(first.node, first.scope, used))
    }
    const varies = varyingSegment(instances)
    for (let depth = first.scope.length - 1; depth >= 0; depth--) {
      const nameOf = (binding: Binding) => {
        const name = nameAt(binding, depth)
        used.add(name)
        return name
      }
      if (instances.every(({ node, scope }) => sameTerm(node, scope[depth]!.each))) {
        return Option.some(nameOf('each'))
      }
      if (
        instances.every(({ node, scope }) => $is('Lit')(node) && node.value === scope[depth]!.key)
      ) {
        return Option.some(nameOf(keyBinding(first.scope[depth]!)))
      }
      // A tuple's position read at each index, which `Arr.at` builds as the position's path: `board[each]`.
      if (Option.isSome(varies)) {
        const { read, at } = varies.value
        const position = (value: (entry: ForOriginEntry) => number | undefined): boolean =>
          instances.every(({ node, scope }) => {
            const index = value(scope[depth]!)
            return $is('Path')(node) && index !== undefined && node.segments[at] === String(index)
          })
        const bindings: ReadonlyArray<
          readonly [Binding, (entry: ForOriginEntry) => number | undefined]
        > = [
          [
            'each',
            ({ each }) =>
              $is('Lit')(each) && typeof each.value === 'number' ? each.value : undefined,
          ],
          [
            keyBinding(first.scope[depth]!),
            ({ key }) => (typeof key === 'number' ? key : undefined),
          ],
        ]
        const found = bindings.find(([, value]) => position(value))
        if (found !== undefined) {
          const name = nameOf(found[0])
          return Option.some(showRead(read, j => (j === at ? name : undefined)))
        }
      }
    }
    const origins = Option.all(instances.map(({ node }) => originOf(node)))
    if (Option.isSome(origins)) return showIteration(instances, origins.value, used)
    const skeleton = (node: Node) => showWith(node, k => `\u0000${k}`)
    const shape = skeleton(first.node)
    if (!instances.every(({ node }) => skeleton(node) === shape)) return Option.none()
    const texts = Option.all(
      parts(first.node).map((_, k) =>
        showInstances(
          instances.map(({ node, scope }) => ({ node: parts(node)[k]!, scope })),
          used,
        ),
      ),
    )
    return Option.map(texts, each => showWith(first.node, k => each[k]!))
  }

  const showOne = (node: Node, scope: ReadonlyArray<ForOriginEntry>, used: Set<string>): string =>
    Option.match(originOf(node), {
      onNone: () => {
        const shown = parts(node)
        return showWith(node, k => showOne(shown[k]!, scope, used))
      },
      onSome: origin =>
        Option.getOrElse(showIteration([{ node, scope }], [origin], used), () =>
          // The positions differ in ways no name explains: each position's own term.
          showFor(origin, showSource([{ node, scope }], [origin], used), [
            `[${origin.entries.map(entry => showOne(entry.node, [...scope, entry], used)).join(', ')}]`,
          ]),
        ),
    })

  /** One text for the sources of `origins`, each at its instance, or none where they differ by no name. */
  const showSource = (
    instances: ReadonlyArray<Instance>,
    origins: ReadonlyArray<ForOrigin>,
    used: Set<string>,
  ): Option.Option<string> => {
    const head = origins[0]!
    const label = sourceLabel(head)
    const terms = Option.all(origins.map(sourceTerm))
    // A named table or a range: no term to compare, so the text must agree.
    if (Option.isNone(terms)) {
      const text = Option.getOrElse(label, () => '')
      return origins.every(origin => Option.getOrElse(sourceLabel(origin), () => '') === text)
        ? label
        : Option.none()
    }
    const [term] = terms.value
    if (Option.isSome(label) && terms.value.every(other => sameTerm(other, term!))) return label
    const text = showInstances(
      terms.value.map((node, i) => ({ node, scope: instances[i]!.scope })),
      used,
    )
    return ForOriginSource.$is('Fields')(head.source)
      ? Option.map(text, inner => `fields(${inner})`)
      : text
  }

  /**
   * `instances`, each a term `For` built (`origins`), as one iteration: alike in
   * combination, kind of source, number of positions and operation, with
   * sources and bodies that differ only by the enclosing positions' names.
   */
  const showIteration = (
    instances: ReadonlyArray<Instance>,
    origins: ReadonlyArray<ForOrigin>,
    used: Set<string>,
  ): Option.Option<string> => {
    const head = origins[0]!
    const iteration = iterationKey(head)
    if (!origins.every(origin => iterationKey(origin) === iteration)) return Option.none()
    // Names are kept only once the whole iteration prints: a failed part adds none.
    const inner = new Set<string>()
    const source = showSource(instances, origins, inner)
    if (Option.isNone(source)) return Option.none()
    if (head.entries.length === 0) return Option.some(showFor(head, source, ['[]']))
    const depth = instances[0]!.scope.length
    const body = showInstances(
      instances.flatMap(({ scope }, i) =>
        origins[i]!.entries.map(entry => ({ node: entry.node, scope: [...scope, entry] })),
      ),
      inner,
    )
    if (Option.isNone(body)) return Option.none()
    for (const name of inner) used.add(name)
    const bound = (['each', keyBinding(head.entries[0]!)] as const).flatMap(binding =>
      inner.has(nameAt(binding, depth))
        ? [depth === 0 ? binding : `${binding}: ${nameAt(binding, depth)}`]
        : [],
    )
    const parameter = bound.length === 0 ? '()' : `({ ${bound.join(', ')} })`
    return Option.some(showFor(head, source, [`${parameter} => ${body.value}`]))
  }

  return showOne
}
