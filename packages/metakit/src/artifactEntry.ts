/**
 * The node table that an artifact, a bundle and a hash share: an entry's
 * children, its hash, and the check that a table is the one its roots give.
 */
import { Effect, Match, Option, Result } from 'effect'
import {
  ArtifactLimitError,
  type ArtifactEntry,
  type ArtifactLimits,
  type PortableLiteral,
} from './artifactSchema.js'
import { MOST_NESTED } from './termLimits.js'
import { canonical, digestResult, domains, type Digest, type Unhashable } from './hash.js'

/** An entry's children, in the order the encoder visits them. */
export const childrenOf = (entry: ArtifactEntry): ReadonlyArray<number> =>
  Match.valueTags(entry, {
    Lit: () => [],
    Path: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then: t, otherwise }) => [cond, t, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, index]) => index),
      ...(otherwise === undefined ? [] : [otherwise]),
    ],
    Rows: ({ over, where, value, set }) => [
      Match.valueTags(over, { List: ({ list }) => list, Related: ({ of }) => of }),
      ...(where === undefined ? [] : [where]),
      ...(value === undefined ? [] : [value]),
      ...set.map(([, index]) => index),
    ],
  })

/** `entry` with each child index replaced by `child(index)`. */
export const mapChildren = <C extends number | string>(
  entry: ArtifactEntry,
  child: (index: number) => C,
) =>
  Match.valueTags(entry, {
    Lit: lit => lit,
    Path: path => path,
    Call: call => ({ ...call, args: call.args.map(child) }),
    If: ({ cond, then: t, otherwise }) => ({
      _tag: 'If' as const,
      cond: child(cond),
      then: child(t),
      otherwise: child(otherwise),
    }),
    Match: ({ on, cases, otherwise }) => ({
      _tag: 'Match' as const,
      on: child(on),
      cases: cases.map(([label, index]) => [label, child(index)] as const),
      ...(otherwise === undefined ? {} : { otherwise: child(otherwise) }),
    }),
    Rows: ({ over, where, value, set, ...rest }) => ({
      ...rest,
      over: Match.valueTags(over, {
        List: ({ list }) => ({ _tag: 'List' as const, list: child(list) }),
        Related: ({ of, ...related }) => ({ ...related, of: child(of) }),
      }),
      ...(where === undefined ? {} : { where: child(where) }),
      ...(value === undefined ? {} : { value: child(value) }),
      set: set.map(([field, index]) => [field, child(index)] as const),
    }),
  })

/** The hash of `entry`, whose children's hashes are `hashes`: the entry with each index replaced by its child's hash. */
export const entryHash = (
  entry: ArtifactEntry,
  hashes: ReadonlyArray<Digest<'expr'>>,
): Result.Result<Digest<'expr'>, Unhashable> =>
  digestResult(
    domains.expr,
    mapChildren(entry, index => hashes[index]!),
  )

/** Every entry's hash, in table order. Fails only for a hand-built entry holding what canonical JSON cannot write. */
export const tableHashes = (
  entries: ReadonlyArray<ArtifactEntry>,
): Result.Result<ReadonlyArray<Digest<'expr'>>, Unhashable> => {
  const hashes: Array<Digest<'expr'>> = []
  for (const entry of entries) {
    const hash = entryHash(entry, hashes)
    if (Result.isFailure(hash)) return Result.fail(hash.failure)
    hashes.push(hash.success)
  }
  return Result.succeed(hashes)
}

/** An entry's identity: its canonical JSON, so key order inside a literal or a read does not split one entry in two. */
export const entryKey = (entry: ArtifactEntry): string =>
  Result.getOrElse(canonical(entry), () => JSON.stringify(entry))

/**
 * Why `entries` is not the table `roots` give, or none: a child that does not
 * come before its parent, a root past the end, or an entry repeated, unused or
 * out of the order a left-to-right walk of the roots first finishes them.
 */
export const tableProblem = (
  entries: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
): string | undefined => {
  for (const [index, entry] of entries.entries()) {
    if (childrenOf(entry).some(kid => kid >= index)) {
      return `node ${index} refers to a node that does not come before it`
    }
  }
  if (roots.some(root => root >= entries.length)) return 'a root refers to no node'
  const rebuilt: Array<string> = []
  const byKey = new Map<string, number>()
  const renamed = new Map<number, number>()
  // A loop and not a recursion: the depth limit is asked of a table in order, so a table is walked here first, however deep.
  const visit = (root: number): number => {
    const opened = (index: number) => ({ index, kids: childrenOf(entries[index]!).values() })
    const open = [opened(root)]
    for (let here = open.at(-1); here !== undefined; here = open.at(-1)) {
      const { index, kids } = here
      const next = kids.next()
      if (!next.done) {
        if (!renamed.has(next.value)) open.push(opened(next.value))
        continue
      }
      const key = entryKey(mapChildren(entries[index]!, kid => renamed.get(kid)!))
      const at = byKey.get(key) ?? rebuilt.length
      if (at === rebuilt.length) {
        rebuilt.push(key)
        byKey.set(key, at)
      }
      renamed.set(index, at)
      open.pop()
    }
    return renamed.get(root)!
  }
  const rebuiltRoots = roots.map(visit)
  const same =
    rebuilt.length === entries.length &&
    rebuilt.every((key, index) => key === entryKey(entries[index]!)) &&
    rebuiltRoots.every((root, i) => root === roots[i])
  return same
    ? undefined
    : 'nodes are not the table their roots give: an entry is repeated, unused or out of order'
}

/** A literal's size as the bound counts it (the literal once, and each value inside it) and its nesting. */
export const literalSize = (
  value: PortableLiteral,
): { readonly size: number; readonly height: number } => {
  if (value === null || typeof value !== 'object') return { size: 1, height: 0 }
  const items: ReadonlyArray<PortableLiteral> = Array.isArray(value)
    ? value
    : Object.values(value as Readonly<Record<string, PortableLiteral>>)
  let size = 1
  let height = 0
  for (const item of items) {
    const inner = literalSize(item)
    size += inner.size
    height = Math.max(height, inner.height + 1)
  }
  return { size, height }
}

/** Each entry's height in the tree the table stands for, and the count the bound reads, against `limits`: the bound `nodeTable` applies, read again from a table. */
export const measureTable = (
  nodes: ReadonlyArray<ArtifactEntry>,
  limits: ArtifactLimits,
): Effect.Effect<void, ArtifactLimitError> => {
  const heights: Array<number> = []
  const maxFanout = Math.max(limits.maxNodes * 4, 16)
  const maxReadSize = Math.max(limits.maxNodes * 32, 256)
  let size = 0
  let fanout = 0
  let readSize = 0
  for (const entry of nodes) {
    let literal: { readonly size: number; readonly height: number } | undefined
    const entryError = Match.valueTags(entry, {
      Lit: ({ value }) => {
        literal = literalSize(value)
        return undefined
      },
      Path: ({ segments, read }) => {
        if (segments.length > limits.maxDepth) {
          return new ArtifactLimitError({
            kind: 'depth',
            limit: limits.maxDepth,
            actual: segments.length,
          })
        }
        if (read !== null) {
          readSize += literalSize(read).size
          if (readSize > maxReadSize) {
            return new ArtifactLimitError({ kind: 'nodes', limit: maxReadSize, actual: readSize })
          }
        }
        return undefined
      },
      Call: ({ args }) => {
        fanout += args.length
        return undefined
      },
      If: () => undefined,
      Match: ({ cases }) => {
        fanout += cases.length
        return undefined
      },
      Rows: ({ set }) => {
        fanout += set.length
        return undefined
      },
    })
    if (entryError !== undefined) return Effect.fail(entryError)
    size += literal?.size ?? 1
    if (fanout > maxFanout) {
      return Effect.fail(
        new ArtifactLimitError({ kind: 'nodes', limit: maxFanout, actual: fanout }),
      )
    }
    const height =
      literal?.height ??
      childrenOf(entry).reduce((most, kid) => Math.max(most, heights[kid]! + 1), 0)
    const deepest = literal === undefined ? limits.maxDepth : Math.min(limits.maxDepth, MOST_NESTED)
    if (height > deepest) {
      return Effect.fail(new ArtifactLimitError({ kind: 'depth', limit: deepest, actual: height }))
    }
    heights.push(height)
  }
  return size > limits.maxNodes
    ? Effect.fail(new ArtifactLimitError({ kind: 'nodes', limit: limits.maxNodes, actual: size }))
    : Effect.void
}

/** Each string an entry states (a literal's strings and keys, a segment, a label, a relation, a field) within `max`. */
export const boundStrings = (
  nodes: ReadonlyArray<ArtifactEntry>,
  max: number,
): Effect.Effect<void, ArtifactLimitError> => {
  const literal = (value: unknown): ReadonlyArray<string> =>
    typeof value === 'string'
      ? [value]
      : Array.isArray(value)
        ? value.flatMap(literal)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, field]) => [key, ...literal(field)])
          : []
  for (const entry of nodes) {
    const strings = Match.valueTags(entry, {
      Lit: ({ value }) => literal(value),
      Path: ({ segments, read }) => [...segments, ...literal(read)],
      Match: ({ cases }) => cases.map(([label]) => label),
      Rows: ({ over, set, op, calls }) => [
        ...Match.valueTags(over, { List: () => [], Related: ({ relation, id }) => [relation, id] }),
        ...set.map(([field]) => field),
        ...(op === undefined ? [] : [op.id]),
        ...(typeof calls === 'string' ? [calls] : []),
      ],
      Call: ({ op, calls }) => [op.id, ...(typeof calls === 'string' ? [calls] : [])],
      If: () => [],
    })
    const long = strings.find(text => text.length > max)
    if (long !== undefined) {
      return Effect.fail(
        new ArtifactLimitError({ kind: 'string', limit: max, actual: long.length }),
      )
    }
  }
  return Effect.void
}

/** The distances, from an entry, of the folds it reads outside itself, each entry's from its children's. */
export const freeDistances = (
  nodes: ReadonlyArray<ArtifactEntry>,
): ReadonlyArray<ReadonlyArray<number>> => {
  const free: Array<ReadonlyArray<number>> = []
  for (const entry of nodes) {
    const of = (index: number) => free[index]!
    const distances = Match.valueTags(entry, {
      Path: ({ bound }) => (bound === undefined ? [] : [bound]),
      Rows: ({ over, where, value, set }) => [
        ...of(
          Match.valueTags(over, { List: ({ list }) => list, Related: ({ of: source }) => source }),
        ),
        ...[
          ...Option.toArray(Option.fromUndefinedOr(where)),
          ...Option.toArray(Option.fromUndefinedOr(value)),
          ...set.map(([, i]) => i),
        ]
          .flatMap(of)
          .filter(distance => distance > 0)
          .map(distance => distance - 1),
      ],
      Lit: () => [],
      Call: call => childrenOf(call).flatMap(of),
      If: node => childrenOf(node).flatMap(of),
      Match: node => childrenOf(node).flatMap(of),
    })
    free.push([...new Set(distances)].sort((a, b) => a - b))
  }
  return free
}

/** A call of a foreign operation, and a fold with an operation, hold `calls`; nothing else does. */
export const callsProblem = (entry: ArtifactEntry): string | undefined =>
  Match.valueTags(entry, {
    Call: call =>
      (call.op._tag === 'Foreign') === 'calls' in call
        ? undefined
        : 'a call holds `calls` exactly when its operation is foreign',
    Rows: rows =>
      (rows.op !== undefined) === 'calls' in rows
        ? undefined
        : 'a fold holds `calls` exactly when it holds `op`',
    Lit: () => undefined,
    Path: () => undefined,
    If: () => undefined,
    Match: () => undefined,
  })
