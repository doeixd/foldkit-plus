/**
 * The facts an artifact or a bundle carries, checked against the receiver
 * (a fact the sender wrote is a claim until the receiver checks it):
 * each path's `read` against the interface of the Schema the receiver reads
 * there, and each foreign call's `calls` against what the receiver's
 * registered operation of that name means.
 */
import { Effect, Option, type SchemaAST } from 'effect'
import { callsOf } from './artifactCalls.js'
import { resolveAstSegments } from './artifactKinds.js'
import { ArtifactClaimError, type PortableLiteral } from './artifactSchema.js'
import { canonical, type Hashable } from './hash.js'
import * as Node from './node.js'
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
 * The first of `candidates`, the Schemas the receiver may read at `at`, whose
 * interface is `carried`; refuses, naming the first, where none is. A
 * carried `null`, a path written with no Schema (`Path.of`), claims nothing:
 * the first candidate is read, the receiver's own Schema there.
 */
export const chooseRead = (
  carried: PortableLiteral,
  candidates: ReadonlyArray<Option.Option<SchemaAST.AST>>,
  at: string,
): Effect.Effect<Option.Option<SchemaAST.AST>, ArtifactClaimError> =>
  Effect.gen(function* () {
    if (carried === null) return candidates[0] ?? Option.none()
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
