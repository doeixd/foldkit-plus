/**
 * Live nodes written as a node table (`docs/semantics.md`, "Content hashes"):
 * each distinct encoding once, every entry after its children, each with its
 * hash. An artifact, a bundle and every definition hash are read off it.
 */
import { wireForms } from './wireRead.js'
import { Effect, Match, Option } from 'effect'
import { entryHash, entryKey, literalSize } from './artifactEntry.js'
import { resolveLimits } from './artifactLimits.js'
import {
  ArtifactLimitError,
  UnsupportedNodeError,
  type ArtifactEntry,
  type ArtifactLimits,
  type EncodeError,
  type PortableLiteral,
  type PortableOpRef,
} from './artifactSchema.js'
import { checkArity, checkCaseLabels, copyLiteral } from './artifactWire.js'
import { canonical, type Digest, type Hashable, Unhashable } from './hash.js'
import * as Node from './node.js'
import { ownerOf } from './foldMade.js'
import { ownNode } from './nodeTree.js'
import { MOST_NESTED } from './termLimits.js'
import { format as formatPath } from './path.js'

/** The table of some roots: entries, each entry's hash, and the index of each root in the order given. */
export interface NodeTable {
  readonly entries: ReadonlyArray<ArtifactEntry>
  readonly hashes: ReadonlyArray<Digest<'expr'>>
  readonly roots: ReadonlyArray<number>
}

/**
 * What an entry holds beyond its node: a path's `read` (the interface of its
 * Schema, or `null`), a foreign call's `calls` and a related fold's relation
 * by its digest. `artifactCalls.ts` gives
 * the ones every hash uses; a refine rule's artifact holds none (`noReads`).
 */
export interface Readers {
  readonly read: (path: Node.PathNode) => Effect.Effect<Hashable, EncodeError>
  readonly calls: (
    op: Node.ForeignOp,
    chain: ReadonlyArray<Node.ForeignOp>,
  ) => Effect.Effect<string | null, EncodeError>
  readonly relation: (relation: Node.RelationRef) => Effect.Effect<string, EncodeError>
}

/**
 * Readers that hold nothing, for the rule an `Expr.refine` check carries: it
 * reads the value it refines, whose interface is the one that holds the rule.
 * A rule is asked of a decoded value, which holds no related rows, so one that
 * folds them has no reading to hash.
 */
export const noReads: Readers = {
  read: () => Effect.succeed(null),
  calls: () => Effect.succeed(null),
  relation: ({ name }) =>
    Effect.fail(
      new Unhashable({
        reason: 'unidentified',
        detail: `an Expr.refine rule folds the rows of "${name}", and the value a Schema checks holds no related rows`,
      }),
    ),
}

export interface TableOptions {
  readonly limits?: Partial<ArtifactLimits> | undefined
  /** The derived operations whose definitions are being hashed around these roots, outermost first. */
  readonly chain?: ReadonlyArray<Node.ForeignOp> | undefined
}

// state: the binders a node reads that no fold inside it binds, kept per node (a node is immutable).
const freeCache = new WeakMap<Node.Node, ReadonlySet<Node.Binder>>()
const none: ReadonlySet<Node.Binder> = new Set()

const unionOf = (sets: ReadonlyArray<ReadonlySet<Node.Binder>>): ReadonlySet<Node.Binder> => {
  const nonEmpty = sets.filter(set => set.size > 0)
  if (nonEmpty.length === 0) return none
  if (nonEmpty.length === 1) return nonEmpty[0]!
  return new Set(nonEmpty.flatMap(set => [...set]))
}

/** Free binders of `node` once every child of `node` is already in `freeCache`. */
const cacheFreeBinders = (node: Node.Node): ReadonlySet<Node.Binder> => {
  const known = freeCache.get(node)
  if (known !== undefined) return known
  const of = (child: Node.Node) => freeCache.get(child) ?? none
  const free = Node.$match(node, {
    Lit: () => none,
    Opaque: () => none,
    Path: ({ bound }) => (bound === undefined ? none : new Set([bound])),
    Call: ({ args }) => unionOf(args.map(of)),
    If: ({ cond, then: t, otherwise }) => unionOf([cond, t, otherwise].map(of)),
    Match: ({ on, cases, otherwise }) =>
      unionOf([on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].map(of)),
    Rows: rows => {
      const body = unionOf(Node.rowsBody(rows).map(of))
      return unionOf([
        of(Node.rowsSource(rows.over)),
        body.has(rows.binder) ? new Set([...body].filter(b => b !== rows.binder)) : body,
      ])
    },
  })
  freeCache.set(node, free)
  return free
}

/** What a node's encoding depends on besides the node: the distance to each fold it reads outside itself. */
const scopeKey = (free: ReadonlySet<Node.Binder>, scope: ReadonlyArray<Node.Binder>): string => {
  if (free.size === 0) return ''
  return [...free]
    .map(binder => scope.length - 1 - scope.lastIndexOf(binder))
    .sort((a, b) => a - b)
    .join(',')
}

// A read's interface as JSON: `canonical` drops keys holding undefined, which the wire cannot carry.
// cast: `JSON.parse` of canonical JSON gives finite numbers, strings, booleans, null, lists and records.
export const jsonOf = (read: Hashable): Effect.Effect<PortableLiteral, Unhashable> =>
  Effect.map(Effect.fromResult(canonical(read)), text => JSON.parse(text) as PortableLiteral)

/** An entry before it joins the table: its children's indices give its height. */
interface Described {
  readonly entry: ArtifactEntry
  readonly kids: ReadonlyArray<number>
  /** For a literal: its size and nesting. */
  readonly literal?: { readonly size: number; readonly height: number }
}

/**
 * The table of `roots`. The bound counts entries, a literal's values each
 * once, and refuses as soon as the count passes `maxNodes`, so a term too
 * large costs no more than the bound's worth of work; a depth is a height in
 * the tree the table stands for. Fails as `encodeExpr` does.
 */
export const tableWith = (
  roots: ReadonlyArray<Node.Node>,
  readers: Readers,
  options: TableOptions = {},
): Effect.Effect<NodeTable, EncodeError> =>
  Effect.suspend(() => {
    // An entry names an operator by its id alone, which a node made elsewhere can carry.
    roots.forEach(ownNode)
    const limits = resolveLimits(options.limits)
    const chain = options.chain ?? []
    const entries: Array<ArtifactEntry> = []
    const hashes: Array<Digest<'expr'>> = []
    const heights: Array<number> = []
    const byKey = new Map<string, number>()
    const memo = new Map<Node.Node, Map<string, number>>()
    let size = 0

    const limit = (kind: ArtifactLimitError['kind'], max: number, actual: number) =>
      actual > max ? Effect.fail(new ArtifactLimitError({ kind, limit: max, actual })) : Effect.void
    const string = (value: string) => limit('string', limits.maxStringLength, value.length)
    const literalBudget = {
      node: (depth: number) => limit('depth', Math.min(limits.maxDepth, MOST_NESTED), depth),
      string,
    }

    const add = ({ entry, kids, literal }: Described): Effect.Effect<number, EncodeError> =>
      Effect.suspend(() => {
        const key = entryKey(entry)
        const known = byKey.get(key)
        if (known !== undefined) return Effect.succeed(known)
        const height =
          literal?.height ?? kids.reduce((most, kid) => Math.max(most, heights[kid]! + 1), 0)
        size += literal?.size ?? 1
        return limit('nodes', limits.maxNodes, size).pipe(
          Effect.andThen(limit('depth', limits.maxDepth, height)),
          Effect.andThen(Effect.fromResult(entryHash(entry, hashes))),
          Effect.map(hash => {
            const index = entries.length
            entries.push(entry)
            hashes.push(hash)
            heights.push(height)
            byKey.set(key, index)
            return index
          }),
        )
      })

    const visit = (
      node: Node.Node,
      scope: ReadonlyArray<Node.Binder>,
      depth: number,
    ): Effect.Effect<number, EncodeError> =>
      Effect.suspend(() => {
        if (depth + 1 > limits.maxNodes) {
          return Effect.fail(
            new ArtifactLimitError({ kind: 'nodes', limit: limits.maxNodes, actual: depth + 1 }),
          )
        }
        if (depth > limits.maxDepth) {
          return Effect.fail(
            new ArtifactLimitError({ kind: 'depth', limit: limits.maxDepth, actual: depth }),
          )
        }
        const seen = memo.get(node)
        if (seen !== undefined) {
          const known = seen.get(scopeKey(freeCache.get(node)!, scope))
          if (known !== undefined) return Effect.succeed(known)
        }
        return describe(node, scope, depth).pipe(
          Effect.flatMap(add),
          Effect.tap(index =>
            Effect.sync(() => {
              const key = scopeKey(cacheFreeBinders(node), scope)
              let at = memo.get(node)
              if (at === undefined) memo.set(node, (at = new Map()))
              at.set(key, index)
            }),
          ),
        )
      })

    const describe = (
      node: Node.Node,
      scope: ReadonlyArray<Node.Binder>,
      depth: number,
    ): Effect.Effect<Described, EncodeError> =>
      Effect.gen(function* () {
        const kids: Array<number> = []
        const child = (of: Node.Node, within: ReadonlyArray<Node.Binder> = scope) =>
          Effect.map(visit(of, within, depth + 1), index => {
            kids.push(index)
            return index
          })
        const entry: ArtifactEntry = yield* Node.$match(node, {
          Lit: ({ value }) =>
            Effect.map(copyLiteral(value, 0, literalBudget), (copied): ArtifactEntry => ({
              _tag: 'Lit',
              value: copied,
            })),
          Path: path =>
            Effect.gen(function* () {
              const { segments, bound } = path
              yield* limit('depth', limits.maxDepth, segments.length)
              yield* Effect.forEach(segments, string, { discard: true })
              const distance =
                bound === undefined ? undefined : scope.length - 1 - scope.lastIndexOf(bound)
              if (distance === scope.length) {
                return yield* new UnsupportedNodeError({
                  nodeTag: 'Path',
                  detail: `path "${formatPath(segments)}" reads the element of a fold it is not inside`,
                })
              }
              const read = yield* Effect.flatMap(readers.read(path), jsonOf)
              return {
                _tag: 'Path',
                segments: [...segments],
                ...(distance === undefined ? {} : { bound: distance }),
                read,
                ...wireForms(path.forms),
              } satisfies ArtifactEntry
            }),
          Call: ({ op, args }) =>
            Effect.gen(function* () {
              yield* checkArity(op, args)
              const ref: PortableOpRef = Node.isForeign(op)
                ? { _tag: 'Foreign', id: op.id, version: op.version }
                : { _tag: 'Core', id: op.id }
              const indices = yield* Effect.forEach(args, arg => child(arg))
              if (!Node.isForeign(op))
                return { _tag: 'Call', op: ref, args: indices } satisfies ArtifactEntry
              const calls = yield* readers.calls(op, chain)
              return { _tag: 'Call', op: ref, args: indices, calls } satisfies ArtifactEntry
            }),
          If: ({ cond, then: t, otherwise }) =>
            Effect.gen(function* () {
              return {
                _tag: 'If',
                cond: yield* child(cond),
                then: yield* child(t),
                otherwise: yield* child(otherwise),
              } satisfies ArtifactEntry
            }),
          Match: ({ on, cases, otherwise }) =>
            Effect.gen(function* () {
              yield* checkCaseLabels(
                on,
                cases.map(([label]) => label),
              )
              const onIndex = yield* child(on)
              const caseIndices = yield* Effect.forEach(cases, ([label, arm]) =>
                Effect.andThen(
                  string(label),
                  Effect.map(child(arm), index => [label, index] as const),
                ),
              )
              const otherwiseIndex = Option.isSome(otherwise)
                ? yield* child(otherwise.value)
                : undefined
              return {
                _tag: 'Match',
                on: onIndex,
                cases: caseIndices,
                ...(otherwiseIndex === undefined ? {} : { otherwise: otherwiseIndex }),
              } satisfies ArtifactEntry
            }),
          Opaque: ({ name }) =>
            Effect.fail(
              new UnsupportedNodeError({
                nodeTag: 'Opaque',
                detail: `opaque node "${name}" cannot be serialized as a portable artifact`,
              }),
            ),
          Rows: rows =>
            Effect.gen(function* () {
              const owner = ownerOf(rows.fold)
              if (Option.isSome(owner)) {
                // Its name would decode to the kernel fold, which reads differently: as an `Opaque` node, it has no artifact.
                return yield* new UnsupportedNodeError({
                  nodeTag: 'Opaque',
                  detail: `the fold "${rows.fold.id}" of ${owner.value} reads by a function of its own, which no artifact can carry`,
                })
              }
              const inner = [...scope, rows.binder]
              const over = yield* Node.RowsOver.$match(rows.over, {
                List: ({ list }) =>
                  Effect.map(child(list), index => ({ _tag: 'List' as const, list: index })),
                Related: ({ of, relation }) =>
                  Effect.gen(function* () {
                    yield* string(relation.name)
                    return {
                      _tag: 'Related' as const,
                      of: yield* child(of),
                      relation: relation.name,
                      id: yield* readers.relation(relation),
                    }
                  }),
              })
              const where = Option.isSome(rows.where)
                ? yield* child(rows.where.value, inner)
                : undefined
              const value = Option.isSome(rows.value)
                ? yield* child(rows.value.value, inner)
                : undefined
              const set = yield* Effect.forEach(rows.set, ([field, v]) =>
                Effect.andThen(
                  string(field),
                  Effect.map(child(v, inner), index => [field, index] as const),
                ),
              )
              const op =
                rows.op === undefined
                  ? {}
                  : {
                      op: { id: rows.op.id, version: rows.op.version },
                      calls: yield* readers.calls(rows.op, chain),
                    }
              return {
                _tag: 'Rows',
                fold: rows.fold.id,
                over,
                ...(where === undefined ? {} : { where }),
                ...(value === undefined ? {} : { value }),
                set,
                ...op,
              } satisfies ArtifactEntry
            }),
        })
        return Match.value(entry).pipe(
          Match.tag('Lit', lit => ({ entry, kids, literal: literalSize(lit.value) })),
          Match.orElse(() => ({ entry, kids })),
        )
      })

    return Effect.map(
      Effect.forEach(roots, root => visit(root, [], 0)),
      (indices): NodeTable => ({ entries, hashes, roots: indices }),
    )
  })

/** The encoder's refusals that mean "no hash", as `Unhashable`; a bound read outside its fold stays an error. */
export const noHash = (error: UnsupportedNodeError): Unhashable | UnsupportedNodeError =>
  Match.value(error).pipe(
    Match.discriminatorsExhaustive('nodeTag')({
      Opaque: ({ detail }) => new Unhashable({ reason: 'opaque', detail }),
      Lit: ({ detail }) => new Unhashable({ reason: 'leaf', detail }),
      Path: () => error,
    }),
  )
