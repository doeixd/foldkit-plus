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
import { sha256Hex } from './sha256.js'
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
): Effect.Effect<Option.Option<Artifact.ArtifactFingerprint>> =>
  Effect.gen(function* () {
    const whenEncoded = yield* Artifact.encodeExpr(transition.when)
    const writesEncoded = yield* Effect.forEach(transition.writes, w =>
      Artifact.encodeExpr(w.value).pipe(
        Effect.map(art => ({
          target: w.target,
          way: wayOf(w)._tag,
          value: Artifact.canonicalJson(art),
        })),
      ),
    )
    const emitsEncoded = yield* Effect.forEach(transition.emits, e =>
      Effect.gen(function* () {
        const whenArt = Option.isSome(e.when)
          ? Artifact.canonicalJson(yield* Artifact.encodeExpr(wrap<never, unknown>(e.when.value)))
          : null
        const fields = yield* Effect.forEach(e.fields, ([field, node]) =>
          Artifact.encodeExpr(wrap<never, unknown>(node)).pipe(
            Effect.map(art => [field, Artifact.canonicalJson(art)] as const),
          ),
        )
        return { tag: e.tag, when: whenArt, fields }
      }),
    )
    const ensuresEncoded = Option.isSome(transition.ensures)
      ? Artifact.canonicalJson(yield* Artifact.encodeExpr(transition.ensures.value))
      : null

    const canonicalPayload = JSON.stringify({
      kind: 'transition',
      codecVersion: Artifact.CODEC_VERSION,
      when: Artifact.canonicalJson(whenEncoded),
      writes: writesEncoded,
      emits: emitsEncoded,
      ensures: ensuresEncoded,
    })
    const hex = yield* sha256Hex(canonicalPayload)
    return Option.some(`sha256:${hex}` as Artifact.ArtifactFingerprint)
  }).pipe(Effect.catch(() => Effect.succeed(Option.none())))

export const analyzeEntry = (entry: DefinitionEntry): Effect.Effect<DefinitionInfo> =>
  Effect.gen(function* () {
    const ready = readinessForEntry(entry, { _tag: 'portable' })
    const reads = uniqueSorted(entrySubExprs(entry).flatMap(s => readsOfExpr(s.expr)))
    return yield* Match.value(entry).pipe(
      Match.tags({
        Expr: ({ id, expr, dependsOn, origin, description }) =>
          (ready.portable
            ? Artifact.fingerprint(expr).pipe(
                Effect.map(Option.some),
                Effect.catch(() => Effect.succeed(Option.none())),
              )
            : Effect.succeed(Option.none())
          ).pipe(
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
          (ready.portable ? fingerprintTransition(transition) : Effect.succeed(Option.none())).pipe(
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
