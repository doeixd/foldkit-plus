/**
 * The facts an artifact or a bundle carries, checked against the receiver
 * (a fact the sender wrote is a claim until the receiver checks it):
 * each path's `read` against the interface of the Schema the receiver reads
 * there, and each foreign call's `calls` against what the receiver's
 * registered operation of that name means.
 */
import { Effect, Option, type SchemaAST } from 'effect'
import { callsOf } from './artifactCalls.js'
import { childrenOf } from './artifactEntry.js'
import { resolveAstSegments } from './artifactKinds.js'
import {
  ArtifactClaimError,
  ArtifactDecodeError,
  CODEC_VERSION,
  type ArtifactEntry,
  type PortableLiteral,
} from './artifactSchema.js'
import { canonical, type Hashable } from './hash.js'
import { formAt, type HeldRead } from './heldRead.js'
import * as Node from './node.js'
import { formOf } from './pathSchema.js'
import { interfaceOfRead } from './schemaInterface.js'
import { discriminantOf } from './unionDiscriminant.js'

const MAX_DETAIL_TEXT = 256

const bounded = (text: string): string =>
  text.length <= MAX_DETAIL_TEXT
    ? text
    : `${text.slice(0, MAX_DETAIL_TEXT)}… (${text.length} chars)`

const canonicalText = (
  value: Hashable,
  at: string,
  whose: string,
): Effect.Effect<string, ArtifactClaimError> =>
  Effect.fromResult(canonical(value)).pipe(
    Effect.mapError(error =>
      refusedRead(at, `${whose} at ${at} is not canonical JSON: ${why(error)}`),
    ),
  )

const why = (error: { readonly _tag: string }): string =>
  'detail' in error && typeof error.detail === 'string' ? error.detail : error._tag

/**
 * A `Match` case on a union's tag: inside it, a path under `prefix` (read
 * from the root where `binder` is undefined, else from that fold's element)
 * may read the member the case selects, as `Expr.matchTags` builds it.
 */
export interface Narrowing {
  readonly binder: Node.Binder | undefined
  readonly prefix: ReadonlyArray<string>
  readonly member: SchemaAST.AST
}

/**
 * The Schema the innermost case around a path narrows it to (`narrowed`,
 * innermost last), or none where no case narrows it: the variant's field a
 * case's path reads, where the whole input's field may be of another variant.
 */
export const narrowedRead = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  for (let i = narrowed.length - 1; i >= 0; i--) {
    const { binder: of, prefix, member } = narrowed[i]!
    if (
      of === binder &&
      prefix.length <= segments.length &&
      prefix.every((segment, j) => segments[j] === segment)
    ) {
      return resolveAstSegments(member, segments.slice(prefix.length))
    }
  }
  return Option.none()
}

/**
 * Each case's narrowing, by label, of a `Match` on the path `on` where `on`
 * reads the tag of the union `prefix` reads (its `on` without the last
 * segment); none where `on` is no union's tag.
 */
export const caseNarrowings = (
  binder: Node.Binder | undefined,
  on: ReadonlyArray<string>,
  prefix: Option.Option<SchemaAST.AST>,
): ReadonlyMap<string, Narrowing> => {
  const tag = on[on.length - 1]
  const found = Option.flatMap(prefix, discriminantOf)
  if (tag === undefined || Option.isNone(found) || found.value.discriminant !== tag) {
    return new Map()
  }
  const at = on.slice(0, -1)
  return new Map(
    found.value.variants.map(({ tag: label, ast }) => [
      label,
      { binder, prefix: at, member: ast } satisfies Narrowing,
    ]),
  )
}

const refusedRead = (at: string, detail: string) =>
  new ArtifactClaimError({ fact: 'read', at, detail })

/**
 * Reads `raw.codecVersion` without crashing on null-prototype objects or throwing
 * getters/coercions; returns a version `ArtifactDecodeError` when present and unsupported.
 */
export const codecVersionError = (raw: unknown): ArtifactDecodeError | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined
  let present: boolean
  let version: unknown
  try {
    present = 'codecVersion' in raw
    if (!present) return undefined
    version = (raw as { readonly codecVersion?: unknown }).codecVersion
  } catch {
    return new ArtifactDecodeError({
      phase: 'version',
      path: '$.codecVersion',
      detail: `unreadable codecVersion; expected ${CODEC_VERSION}`,
    })
  }
  if (version === CODEC_VERSION) return undefined
  const shown =
    typeof version === 'string' || typeof version === 'number' || typeof version === 'boolean'
      ? String(version)
      : version === null
        ? 'null'
        : typeof version
  return new ArtifactDecodeError({
    phase: 'version',
    path: '$.codecVersion',
    detail: `unsupported codecVersion ${shown}; expected ${CODEC_VERSION}`,
  })
}

const isPrefixOf = (prefix: ReadonlyArray<string>, segments: ReadonlyArray<string>): boolean =>
  prefix.length <= segments.length && prefix.every((segment, i) => segments[i] === segment)

/**
 * Builds a structural key function for the `narrowed` scope at each postorder node index,
 * projecting away narrowings whose prefix cannot match any `Path` reachable from that node.
 * Keeps `Match` DAG decoding linear when outer narrowings do not affect shared subgraphs.
 */
export const narrowingProjector = (
  nodes: ReadonlyArray<ArtifactEntry>,
): ((index: number, narrowed: ReadonlyArray<Narrowing>) => string) => {
  const prefixByKey = new Map<string, number>()
  const prefixes: Array<ReadonlyArray<string>> = []
  for (const entry of nodes) {
    if (entry._tag !== 'Match') continue
    const on = nodes[entry.on]
    if (on === undefined || on._tag !== 'Path' || on.segments.length === 0) continue
    const prefix = on.segments.slice(0, -1)
    const key = JSON.stringify(prefix)
    if (!prefixByKey.has(key)) {
      prefixByKey.set(key, prefixes.length)
      prefixes.push(prefix)
    }
  }
  if (prefixes.length === 0) return () => ''
  const words = Math.ceil(prefixes.length / 32)
  const reachable: Array<Uint32Array> = []
  for (const entry of nodes) {
    const bits = new Uint32Array(words)
    if (entry._tag === 'Path') {
      for (let k = 0; k < prefixes.length; k++) {
        if (isPrefixOf(prefixes[k]!, entry.segments)) bits[k >>> 5]! |= 1 << (k & 31)
      }
      reachable.push(bits)
      continue
    }
    for (const child of childrenOf(entry)) {
      const childBits = reachable[child]
      if (childBits === undefined) continue
      for (let w = 0; w < words; w++) bits[w]! |= childBits[w]!
    }
    reachable.push(bits)
  }
  const binderIds = new Map<Node.Binder, number>()
  const astIds = new Map<SchemaAST.AST, number>()
  const binderId = (binder: Node.Binder | undefined): number => {
    if (binder === undefined) return -1
    let id = binderIds.get(binder)
    if (id === undefined) binderIds.set(binder, (id = binderIds.size))
    return id
  }
  const astId = (ast: SchemaAST.AST): number => {
    let id = astIds.get(ast)
    if (id === undefined) astIds.set(ast, (id = astIds.size))
    return id
  }
  return (index, narrowed) => {
    if (narrowed.length === 0) return ''
    const bits = reachable[index]
    if (bits === undefined) return ''
    const parts: Array<string> = []
    for (const { binder, prefix, member } of narrowed) {
      const bit = prefixByKey.get(JSON.stringify(prefix))
      if (bit === undefined || (bits[bit >>> 5]! & (1 << (bit & 31))) === 0) continue
      parts.push(`${binderId(binder)}:${bit}:${astId(member)}`)
    }
    return parts.join('|')
  }
}

/**
 * The first of `candidates`, the Schemas the receiver may read at `at`, whose
 * interface is `carried`; refuses, naming the first, where none is. A
 * carried `null` is refused whenever any candidate carries a Schema, so
 * stripping `read` to `null` cannot bypass interface verification.
 */
export const chooseRead = (
  carried: PortableLiteral,
  candidates: ReadonlyArray<Option.Option<SchemaAST.AST>>,
  at: string,
): Effect.Effect<Option.Option<SchemaAST.AST>, ArtifactClaimError> =>
  Effect.gen(function* () {
    if (carried === null) {
      if (candidates.some(Option.isSome)) {
        return yield* refusedRead(
          at,
          `path "${at}" carries a null read interface where the receiver resolves a Schema`,
        )
      }
      return Option.none()
    }
    const claimed = yield* canonicalText(carried, at, 'the carried interface')
    let first: string | undefined
    for (const candidate of candidates) {
      const own = yield* interfaceOfRead(candidate, at).pipe(
        Effect.mapError(error =>
          refusedRead(
            at,
            `the receiver's Schema at ${at} has no interface to check the carried one against: ${why(error)}`,
          ),
        ),
      )
      const text = yield* canonicalText(own, at, "the receiver's interface")
      if (text === claimed) return candidate
      first ??= text
    }
    return yield* refusedRead(
      at,
      `the artifact carries the interface ${bounded(claimed)}; the receiver's Schema there gives ${first ?? 'none'}`,
    )
  })

/**
 * Refuses a path whose carried `forms` (`Node.PathNode.forms`, absent: all
 * storage) read some position otherwise than the receiver's Schema there
 * does. `schemasAt(i)` gives the Schemas the receiver may read at position
 * `i` (the environment or element first); a form is the receiver's where it
 * is that of one of them (`formOf`), or any form where that Schema admits no
 * Option ('exact'), since every form reads such a value alike. Where the
 * receiver has no Schema the form is storage.
 */
export const checkForms = (
  carried: ReadonlyArray<HeldRead> | undefined,
  positions: number,
  schemasAt: (position: number) => ReadonlyArray<Option.Option<SchemaAST.AST>>,
  at: string,
): Effect.Effect<void, ArtifactClaimError> => {
  for (let position = 0; position < positions; position++) {
    const claimed = formAt(carried, position)
    const own = schemasAt(position)
      .filter(Option.isSome)
      .map(ast => formOf(ast.value))
    const agrees =
      own.length === 0
        ? claimed === 'storage'
        : own.some(form => form === claimed || form === 'exact')
    if (!agrees) {
      return Effect.fail(
        refusedRead(
          at,
          `path "${at}" carries the form ${claimed} at position ${position}, ${own.length === 0 ? 'where a read with no Schema reads storage' : `where the receiver's Schema reads ${own.join(' or ')}`}`,
        ),
      )
    }
  }
  return Effect.void
}

/** Refuses unless `carried` is the interface of `ast`, the one Schema the receiver reads at `at`. */
export const checkRead = (
  carried: PortableLiteral,
  ast: Option.Option<SchemaAST.AST>,
  at: string,
): Effect.Effect<void, ArtifactClaimError> => Effect.asVoid(chooseRead(carried, [ast], at))

/**
 * Refuses unless `carried` is what a call of `op`, the receiver's registered
 * operation of that name, holds as `calls`: its definition hash or its
 * signature's hash, or `null` where it declares neither.
 */
export const checkCalls = (
  carried: string | null | undefined,
  op: Node.ForeignOp,
): Effect.Effect<void, ArtifactClaimError> => {
  const at = Node.foreignName(op)
  return callsOf(op, []).pipe(
    Effect.mapError(
      error =>
        new ArtifactClaimError({
          fact: 'calls',
          at,
          detail: `the receiver's ${at} has no meaning to check the carried one against: ${why(error)}`,
        }),
    ),
    Effect.flatMap(own =>
      own === (carried ?? null)
        ? Effect.void
        : Effect.fail(
            new ArtifactClaimError({
              fact: 'calls',
              at,
              detail: `the artifact's call of ${at} means ${bounded(String(carried ?? null))}; the receiver's registered ${at} means ${String(own)}`,
            }),
          ),
    ),
  )
}
