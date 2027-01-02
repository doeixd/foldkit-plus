/** A sender and receiver check the same read and its forms under every narrowing. */
import { Effect, Option, type SchemaAST } from 'effect'
import {
  bundleBranches,
  choosePathClaim,
  FROM_SLICES,
  narrowingProjector,
  pathCandidates,
} from './artifactClaims.js'
import { caseNarrowings, narrowedRead, type Narrowing } from './caseNarrowing.js'
import { childrenOf } from './artifactEntry.js'
import { resolveAstSegments, resolveRawSegments } from './schemaAt.js'
import {
  type ArtifactClaimError,
  ArtifactLimitError,
  type ArtifactEntry,
} from './artifactSchema.js'
import { format as formatPath } from './path.js'

// Labels are checked before profile refusals and reads afterwards. Both must
// visit the same scoped nodes, even where a guarded arm shares a subtree.
export const walkBundle = <E>(
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  root: SchemaAST.AST,
  check: (entry: ArtifactEntry, narrowed: ReadonlyArray<Narrowing>) => Effect.Effect<void, E>,
): Effect.Effect<void, E | ArtifactLimitError> => {
  const done = new Set<string>()
  const branches = bundleBranches(nodes, root)
  const narrowingKey = narrowingProjector(nodes)
  const maxVisits = Math.max(nodes.length * 16, 64)
  let visits = 0
  const visit = (
    index: number,
    narrowed: ReadonlyArray<Narrowing>,
  ): Effect.Effect<void, E | ArtifactLimitError> =>
    Effect.suspend(() => {
      if (++visits > maxVisits) {
        return Effect.fail(
          new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),
        )
      }
      const key = `${index},${narrowingKey(index, narrowed)}`
      if (done.has(key)) return Effect.void
      done.add(key)
      const entry = nodes[index]!
      return Effect.andThen(check(entry, narrowed), () => {
        if (entry._tag === 'If') return branches(entry, narrowed, visit)
        if (entry._tag !== 'Match') {
          return Effect.forEach(childrenOf(entry), child => visit(child, narrowed), {
            discard: true,
          })
        }
        const on = nodes[entry.on]!
        let narrowings: ReadonlyMap<string, Narrowing> = new Map()
        if (on._tag === 'Path' && on.segments.length > 0) {
          const prefix = on.segments.slice(0, -1)
          const prefixAst = Option.orElse(narrowedRead(narrowed, undefined, prefix), () =>
            resolveAstSegments(root, prefix),
          )
          narrowings = caseNarrowings(undefined, on.segments, prefixAst)
        }
        return Effect.gen(function* () {
          yield* visit(entry.on, narrowed)
          for (const [label, arm] of entry.cases) {
            const narrowing = narrowings.get(label)
            yield* visit(arm, narrowing === undefined ? narrowed : [...narrowed, narrowing])
          }
          if (entry.otherwise !== undefined) yield* visit(entry.otherwise, narrowed)
        })
      })
    })
  return Effect.forEach(roots, index => visit(index, []), { discard: true })
}

export const checkReads = (
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  root: SchemaAST.AST,
): Effect.Effect<void, ArtifactClaimError | ArtifactLimitError> =>
  walkBundle(nodes, roots, root, (entry, narrowed) => {
    if (entry._tag !== 'Path') return Effect.void
    const at = formatPath(entry.segments)
    const candidates = pathCandidates(
      narrowed,
      undefined,
      entry.segments,
      resolveRawSegments(root, entry.segments),
      prefix => resolveRawSegments(root, prefix),
      FROM_SLICES,
    )
    return Effect.asVoid(
      choosePathClaim(entry.read, entry.forms, entry.segments.length + 1, candidates, at),
    )
  })
