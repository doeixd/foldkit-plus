/** The analysis `SemanticIndex` runs on each definition: its reads, readiness and fingerprint. */
import { Effect, Match, Option } from 'effect'
import * as Artifact from './artifact.js'
import { hashPayload, referencesOf } from './artifactCanonical.js'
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
import type * as Transition from './transition.js'
import { wayOf } from './transitionWay.js'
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
      Transition: ({ transition }) => {
        const list: Array<{ readonly label: string; readonly expr: ExprType<never, unknown> }> = [
          { label: 'when', expr: transition.when },
        ]
        for (const w of transition.writes) {
          list.push({ label: `write:${formatPath(w.target)}`, expr: w.value })
        }
        for (const e of transition.emits) {
          if (Option.isSome(e.when)) {
            list.push({ label: `emit:${e.tag}:when`, expr: wrap<never, unknown>(e.when.value) })
          }
          for (const [field, node] of e.fields) {
            list.push({ label: `emit:${e.tag}:${field}`, expr: wrap<never, unknown>(node) })
          }
        }
        if (Option.isSome(transition.ensures)) {
          list.push({ label: 'ensures', expr: transition.ensures.value })
        }
        return list
      },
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
  return {
    portable,
    supported: unsupported.length === 0,
    requiredCoreOps: [...coreOps].sort(),
    requiredForeignOps: [...foreignOps].sort(),
    unsupportedNodes: unsupported,
  }
}

const fingerprintTransition = (
  transition: Transition.Transition<never, never, unknown, unknown>,
): Effect.Effect<
  Artifact.Hash.Digest<'transition'>,
  Artifact.Hash.Unhashable | Artifact.EncodeError
> =>
  Effect.gen(function* () {
    const when = yield* hashPayload(transition.when)
    const writes = yield* Effect.forEach(transition.writes, w =>
      hashPayload(w.value).pipe(
        Effect.map(value => ({ target: w.target, way: wayOf(w)._tag, value })),
      ),
    )
    const emits = yield* Effect.forEach(transition.emits, e =>
      Effect.gen(function* () {
        const emitWhen = Option.isSome(e.when)
          ? yield* hashPayload(wrap<never, unknown>(e.when.value))
          : null
        const fields = yield* Effect.forEach(e.fields, ([field, node]) =>
          hashPayload(wrap<never, unknown>(node)).pipe(
            Effect.map(value => [field, value] as const),
          ),
        )
        return { tag: e.tag, when: emitWhen, fields }
      }),
    )
    const ensures = Option.isSome(transition.ensures)
      ? yield* hashPayload(transition.ensures.value)
      : null
    // In the payload's text order: emits (each one's fields, then its guard), ensures, when, writes.
    const { reads, calls } = yield* referencesOf([
      ...transition.emits.flatMap(e => [
        ...e.fields.map(([, node]) => node),
        ...Option.toArray(e.when),
      ]),
      ...Option.toArray(Option.map(transition.ensures, ensured => ensured.node)),
      transition.when.node,
      ...transition.writes.map(w => w.value.node),
    ])
    return yield* Artifact.Hash.digest(Artifact.Hash.domains.transition, {
      when,
      writes,
      emits,
      ensures,
      reads,
      calls,
    })
  })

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
          unlessUnhashable(fingerprintTransition(transition)).pipe(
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
