/** The analysis `SemanticIndex` runs on each definition: its reads, readiness and fingerprint. */
import { Effect, Match, Option } from 'effect'
import * as Artifact from './artifact.js'
import * as Expr from './expr.js'
import {
  readiness,
  type ReadinessReport,
  type ReadinessTarget,
  type UnsupportedReason,
} from './languageReadiness.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath, type Expr as ExprType } from './path.js'
import { totalUnder, updateProblem } from './sqlStatements.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import type { DefinitionEntry, DefinitionInfo } from './toolingDefinitions.js'

export const uniqueSorted = (values: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(values)].sort()

export const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const readsOfExpr = (expr: ExprType<never, unknown>): ReadonlyArray<string> =>
  Option.match(Expr.reads(expr), {
    onNone: () => ['*'],
    onSome: paths => paths.map(formatPath),
  })

const entrySubExprs = (
  entry: DefinitionEntry,
): ReadonlyArray<{ readonly label: string; readonly expr: ExprType<never, unknown> }> =>
  Match.value(entry).pipe(
    Match.tags({
      Expr: ({ expr }) => [{ label: 'expr', expr }],
      Transition: ({ transition }) =>
        transitionParts(transition).map(({ label, node }) => ({
          label,
          expr: wrap<never, unknown>(node),
        })),
    }),
    Match.exhaustive,
  )

export const readinessForEntry = (
  entry: DefinitionEntry,
  target: ReadinessTarget,
): ReadinessReport => {
  const subs = entrySubExprs(entry)
  let portable = true
  const coreOps = new Set<Node.CoreOpId>()
  const foreignOps = new Set<string>()
  const unsupported: Array<UnsupportedReason> = []
  for (const { label, expr } of subs) {
    const r = readiness(expr, target)
    if (!r.portable) portable = false
    for (const op of r.requiredCoreOps) coreOps.add(op)
    for (const op of r.requiredForeignOps) foreignOps.add(op)
    for (const u of r.unsupportedNodes) {
      unsupported.push({
        ...u,
        path: subs.length === 1 ? u.path : `${label}:${u.path}`,
      })
    }
  }
  unsupported.push(...updateReadiness(entry, target))
  return {
    portable,
    supported: unsupported.length === 0,
    requiredCoreOps: [...coreOps].sort(),
    requiredForeignOps: [...foreignOps].sort(),
    unsupportedNodes: unsupported,
  }
}

/**
 * For a transition and a SQL target, the refusal `Sql.toUpdate` would give
 * its write for some input, from the same lowering (`updateProblem`), so a
 * report never calls supported what `toUpdate` refuses.
 */
const updateReadiness = (
  entry: DefinitionEntry,
  target: ReadinessTarget,
): ReadonlyArray<UnsupportedReason> =>
  Match.value(entry).pipe(
    Match.tag('Transition', ({ transition }) =>
      Match.value(target).pipe(
        Match.tag('sql', ({ dialect, rewritePolicy, implementations }) =>
          Option.match(
            updateProblem(transition, dialect, totalUnder(rewritePolicy, implementations)),
            {
              onNone: () => [],
              onSome: ({ reason }): ReadonlyArray<UnsupportedReason> => [
                { path: 'update', kind: 'unsupported-node', detail: reason },
              ],
            },
          ),
        ),
        Match.orElse(() => []),
      ),
    ),
    Match.orElse(() => []),
  )

/** `Option.none()` only where the definition has no hash; any other failure stays an error. */
const unlessUnhashable = <A>(
  hash: Effect.Effect<A, Artifact.Hash.Unhashable | Artifact.EncodeError>,
): Effect.Effect<Option.Option<A>, Artifact.EncodeError> =>
  hash.pipe(
    Effect.map(Option.some),
    Effect.catchTag('Unhashable', () => Effect.succeed(Option.none<A>())),
  )

export const analyzeEntry = (
  entry: DefinitionEntry,
): Effect.Effect<DefinitionInfo, Artifact.EncodeError> =>
  Effect.gen(function* () {
    const ready = readinessForEntry(entry, { _tag: 'portable' })
    const reads = uniqueSorted(entrySubExprs(entry).flatMap(s => readsOfExpr(s.expr)))
    return yield* Match.value(entry).pipe(
      Match.tags({
        Expr: ({ id, expr, dependsOn, origin, description }) =>
          unlessUnhashable(Artifact.fingerprint(expr)).pipe(
            Effect.map(fp => ({
              id,
              kind: 'expr' as const,
              fingerprint: fp,
              portable: ready.portable,
              reads,
              writes: [],
              requiredCoreOps: ready.requiredCoreOps,
              requiredForeignOps: ready.requiredForeignOps,
              dependsOn: uniqueSorted(dependsOn),
              origin,
              description,
            })),
          ),
        Transition: ({ id, transition, dependsOn, origin, description }) =>
          unlessUnhashable(transitionFingerprint(transition)).pipe(
            Effect.map(fp => ({
              id,
              kind: 'transition' as const,
              fingerprint: fp,
              portable: ready.portable,
              reads,
              writes: uniqueSorted(transition.writes.map(w => formatPath(['state', ...w.target]))),
              requiredCoreOps: ready.requiredCoreOps,
              requiredForeignOps: ready.requiredForeignOps,
              dependsOn: uniqueSorted(dependsOn),
              origin,
              description,
            })),
          ),
      }),
      Match.exhaustive,
    )
  })
