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
import { descriptorFingerprint } from './artifactCalls.js'
import { armsOf, fnExecutable, machineExecutable } from './definitionHash.js'
import { migrationExecutable, migrationParts } from './migrationHash.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath, type Expr as ExprType } from './path.js'
import {
  transitionFingerprint,
  transitionParts,
  type TransitionPart,
  type TransitionTerms,
} from './transitionHash.js'
import { transitionSpecFingerprint } from './transitionSpecHash.js'
import type {
  DefinitionEntry,
  DefinitionFingerprint,
  DefinitionInfo,
  DefinitionKind,
} from './toolingDefinitions.js'

export const uniqueSorted = (values: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(values)].sort()

export const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const readsOfExpr = (expr: ExprType<never, unknown>): ReadonlyArray<string> =>
  Option.match(Expr.reads(expr), {
    onNone: () => ['*'],
    onSome: paths => paths.map(formatPath),
  })

/** A function's or derived operation's expressions, labelled: `where:0`, `check:0:when`, `check:0`, `check:0:ensures:0`, `body`, `ensures:0`. */
export const callParts = (terms: {
  readonly where: ReadonlyArray<Node.Node>
  readonly obligations: ReadonlyArray<{
    readonly when: Option.Option<Node.Node>
    readonly expr: Node.Node
    readonly ensures: ReadonlyArray<Node.Node>
  }>
  readonly body: Node.Node
  readonly ensures: ReadonlyArray<Node.Node>
}): ReadonlyArray<TransitionPart> => [
  ...terms.where.map((node, i) => ({ label: `where:${i}`, node })),
  ...terms.obligations.flatMap(({ when, expr, ensures }, i) => [
    ...Option.toArray(when).map(node => ({ label: `check:${i}:when`, node })),
    { label: `check:${i}`, node: expr },
    ...ensures.map((node, j) => ({ label: `check:${i}:ensures:${j}`, node })),
  ]),
  { label: 'body', node: terms.body },
  ...terms.ensures.map((node, i) => ({ label: `ensures:${i}`, node })),
]

const nodesOf = (clauses: ReadonlyArray<{ readonly node: Node.Node }>) => clauses.map(c => c.node)

/** Each expression of a definition, labelled as a report names it. */
export const entryParts = (entry: DefinitionEntry): ReadonlyArray<TransitionPart> =>
  Match.value(entry).pipe(
    Match.tags({
      Expr: ({ expr }) => [{ label: 'expr', node: expr.node }],
      Transition: ({ transition }) => transitionParts(transition),
      TransitionContract: ({ contract }) => [
        ...contract.requiresClauses.map((clause, i) => ({
          label: `requires:${i}`,
          node: clause.node,
        })),
        ...contract.ensuresClauses.map((clause, i) => ({
          label: `ensures:${i}`,
          node: clause.node,
        })),
      ],
      Fn: ({ fn }) =>
        callParts({
          where: nodesOf(fn.whereClauses),
          obligations: fn.obligations.map(({ when, expr, ensures }) => ({
            when: Option.map(when, guard => guard.node),
            expr: expr.node,
            ensures: nodesOf(ensures),
          })),
          body: fn.body.node,
          ensures: nodesOf(fn.ensuresClauses),
        }),
      Operation: ({ operation }) => callParts(operation.definition),
      Machine: ({ machine }) =>
        armsOf(machine).flatMap(([tag, transition]) =>
          transitionParts(transition).map(({ label, node }) => ({
            label: `${tag}:${label}`,
            node,
          })),
        ),
      Migration: ({ migration }) => migrationParts(migration),
    }),
    Match.exhaustive,
  )

const entrySubExprs = (
  entry: DefinitionEntry,
): ReadonlyArray<{ readonly label: string; readonly expr: ExprType<never, unknown> }> =>
  entryParts(entry).map(({ label, node }) => ({ label, expr: wrap<never, unknown>(node) }))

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
 * For a transition and a SQL target built by `Sql.readiness`, the refusal
 * `Sql.toUpdate` would give its `UPDATE` for some input, from the same
 * lowering, so a report never calls supported what `toUpdate` refuses.
 */
const updateReadiness = (
  entry: DefinitionEntry,
  target: ReadinessTarget,
): ReadonlyArray<UnsupportedReason> =>
  Match.value(entry).pipe(
    Match.tag('Transition', ({ transition }) =>
      Match.value(target).pipe(
        Match.tag('sql', ({ update }) =>
          Option.match(
            Option.flatMap(Option.fromUndefinedOr(update), ask => ask(transition)),
            {
              onNone: () => [],
              onSome: (detail): ReadonlyArray<UnsupportedReason> => [
                { path: 'update', kind: 'unsupported-node', detail },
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

const writesOf = (transition: TransitionTerms): ReadonlyArray<string> =>
  transition.writes.map(w => formatPath(['state', ...w.target]))

/** A definition's kind, executable hash and the state paths it writes. */
const describeEntry = (
  entry: DefinitionEntry,
): {
  readonly kind: DefinitionKind
  readonly fingerprint: Effect.Effect<
    DefinitionFingerprint,
    Artifact.Hash.Unhashable | Artifact.EncodeError
  >
  readonly writes: ReadonlyArray<string>
} =>
  Match.value(entry).pipe(
    Match.tags({
      Expr: ({ expr }) => ({
        kind: 'expr' as const,
        fingerprint: Artifact.fingerprint(expr),
        writes: [],
      }),
      Transition: ({ transition }) => ({
        kind: 'transition' as const,
        fingerprint: transitionFingerprint(transition),
        writes: writesOf(transition),
      }),
      TransitionContract: ({ contract }) => ({
        kind: 'transition-spec' as const,
        fingerprint: transitionSpecFingerprint(contract),
        writes: [],
      }),
      Fn: ({ fn }) => ({
        kind: 'fn' as const,
        fingerprint: Effect.map(fnExecutable(fn), ({ hash }) => hash),
        writes: [],
      }),
      Operation: ({ operation }) => ({
        kind: 'operation' as const,
        fingerprint: descriptorFingerprint(operation),
        writes: [],
      }),
      Machine: ({ machine }) => ({
        kind: 'machine' as const,
        fingerprint: Effect.map(machineExecutable(machine), ({ hash }) => hash),
        writes: armsOf(machine).flatMap(([, transition]) => writesOf(transition)),
      }),
      Migration: ({ migration }) => ({
        kind: 'migration' as const,
        fingerprint: Effect.map(migrationExecutable(migration), ({ hash }) => hash),
        writes: [],
      }),
    }),
    Match.exhaustive,
  )

export const analyzeEntry = (
  entry: DefinitionEntry,
): Effect.Effect<DefinitionInfo, Artifact.EncodeError> =>
  Effect.gen(function* () {
    const ready = readinessForEntry(entry, { _tag: 'portable' })
    const { kind, fingerprint, writes } = describeEntry(entry)
    return {
      id: entry.id,
      kind,
      fingerprint: yield* unlessUnhashable(fingerprint),
      portable: ready.portable,
      reads: uniqueSorted(entrySubExprs(entry).flatMap(s => readsOfExpr(s.expr))),
      writes: uniqueSorted(writes),
      requiredCoreOps: ready.requiredCoreOps,
      requiredForeignOps: ready.requiredForeignOps,
      dependsOn: uniqueSorted(entry.dependsOn),
      origin: entry.origin,
      description: entry.description,
    }
  })
