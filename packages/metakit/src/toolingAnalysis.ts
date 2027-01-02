import { askRead } from './keptMakePipeline.js'
/** The analysis `SemanticIndex` runs on each definition: its parts, readiness, and fingerprint. */
import { nodeOf } from './term.js'
import { Effect, Match, Option } from 'effect'
import * as Artifact from './artifact.js'
import { descriptorFingerprint, signatureDigest } from './artifactCalls.js'
import {
  armsOf,
  claimsPayload,
  fnContract,
  fnExecutable,
  machineContract,
  machineExecutable,
  operationContract,
} from './definitionHash.js'
import { domains, Unhashable } from './hash.js'
import { keptFingerprint, normalizeRowTerm, type KeptDefinition } from './keptHash.js'
import type { CollectionOpTop } from './keptMake.js'
import type { FoldSpecTop, RowTerm } from './keptMakeFolds.js'
import { languageFingerprint } from './languageHash.js'
import {
  readiness,
  type ReadinessReport,
  type ReadinessTarget,
  type UnsupportedReason,
} from './languageReadiness.js'
import { migrationContract, migrationExecutable, migrationParts } from './migrationHash.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath, type Expr as ExprType } from './path.js'
import { policyFingerprint } from './policyHash.js'
import { isTypedRelation, relationFingerprint } from './relationHash.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionFingerprint,
  DefinitionInfo,
  DefinitionKind,
} from './toolingDefinitions.js'
import { FactKind, type DerivedFact } from './toolingRelations.js'
import {
  hashed,
  transitionContract,
  transitionFingerprint,
  transitionParts,
  type TransitionPart,
  type TransitionTerms,
} from './transitionHash.js'
import { transitionSpecFingerprint } from './transitionSpecHash.js'

export const uniqueSorted = (values: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(values)].sort(cmpId)

export const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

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

const nodesOf = (clauses: ReadonlyArray<ExprType<never, unknown>>) => clauses.map(nodeOf)

const foldParts = (prefix: string, fold: FoldSpecTop): ReadonlyArray<TransitionPart> => {
  const push = (
    label: string,
    term: RowTerm<never, unknown> | undefined,
  ): ReadonlyArray<TransitionPart> =>
    term === undefined ? [] : [{ label, node: normalizeRowTerm(term) }]
  return Match.valueTags(fold, {
    Sum: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
    Count: f => push(`${prefix}:where`, f.where),
    CountDistinct: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
    Min: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
    Max: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
    Every: f => push(`${prefix}:where`, f.where),
    Any: f => push(`${prefix}:where`, f.where),
    The: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
    Reduce: f => [...push(`${prefix}:value`, f.value), ...push(`${prefix}:where`, f.where)],
  })
}

const keptOpParts = (operators: ReadonlyArray<CollectionOpTop>): ReadonlyArray<TransitionPart> =>
  operators.flatMap((op, i) =>
    Match.valueTags(op, {
      Filter: f => [{ label: `op:${i}:predicate`, node: normalizeRowTerm(f.predicate) }],
      Read: op => {
        const { plan } = askRead(op)
        return plan.kind === 'each'
          ? []
          : [{ label: `op:${i}:selection`, node: normalizeRowTerm(plan.selection) }]
      },
      Map: m => [{ label: `op:${i}:transform`, node: normalizeRowTerm(m.transform) }],
      Sort: s =>
        s.orderBy.map((c, j) => ({
          label: `op:${i}:orderBy:${j}`,
          node: normalizeRowTerm(c.term),
        })),
      Group: g => [
        { label: `op:${i}:key`, node: normalizeRowTerm(g.key) },
        ...(g.fold === undefined ? [] : foldParts(`op:${i}:fold`, g.fold)),
      ],
      Distinct: d => [{ label: `op:${i}:project`, node: normalizeRowTerm(d.project) }],
      Fallback: () => [],
    }),
  )

const keptParts = (kept: KeptDefinition): ReadonlyArray<TransitionPart> =>
  Match.valueTags(kept, {
    CollectionPipeline: p => keptOpParts(p.operators),
    FoldPipeline: p => [...keptOpParts(p.operators), ...foldParts('fold', p.fold)],
    Join: j => (j.fold === undefined ? [] : foldParts('fold', j.fold)),
  })

const fallbackReasonsOf = (
  operators: ReadonlyArray<CollectionOpTop>,
): ReadonlyArray<UnsupportedReason> =>
  operators.flatMap((op, i) =>
    Match.value(op).pipe(
      Match.tag('Fallback', ({ name, reason }): ReadonlyArray<UnsupportedReason> => [
        {
          path: `op:${i}`,
          kind: 'opaque',
          detail: `fallback operator "${name}": ${reason}`,
        },
      ]),
      Match.orElse((): ReadonlyArray<UnsupportedReason> => []),
    ),
  )

const keptFallbackReasons = (kept: KeptDefinition): ReadonlyArray<UnsupportedReason> =>
  Match.valueTags(kept, {
    CollectionPipeline: p => fallbackReasonsOf(p.operators),
    FoldPipeline: p => fallbackReasonsOf(p.operators),
    Join: () => [],
  })

/** Each expression of a definition, labelled as a report names it. */
export const entryParts = (entry: DefinitionEntry): ReadonlyArray<TransitionPart> =>
  Match.valueTags(entry, {
    Expr: ({ expr }) => [{ label: 'expr', node: nodeOf(expr) }],
    Transition: ({ transition }) => transitionParts(transition),
    TransitionContract: ({ contract }) => [
      ...contract.requiresClauses.map((clause, i) => ({
        label: `requires:${i}`,
        node: nodeOf(clause),
      })),
      ...contract.ensuresClauses.map((clause, i) => ({
        label: `ensures:${i}`,
        node: nodeOf(clause),
      })),
    ],
    Fn: ({ fn }) =>
      callParts({
        where: nodesOf(fn.whereClauses),
        obligations: fn.obligations.map(({ when, expr, ensures }) => ({
          when: Option.map(when, nodeOf),
          expr: nodeOf(expr),
          ensures: nodesOf(ensures),
        })),
        body: nodeOf(fn.body),
        ensures: nodesOf(fn.ensuresClauses),
      }),
    Operation: ({ operation }) =>
      operation.definition === undefined ? [] : callParts(operation.definition),
    Machine: ({ machine }) =>
      armsOf(machine).flatMap(([tag, transition]) =>
        transitionParts(transition).map(({ label, node }) => ({
          label: `${tag}:${label}`,
          node,
        })),
      ),
    Migration: ({ migration }) => migrationParts(migration),
    Relation: () => [],
    Policy: ({ policy }) => [
      ...Object.entries(policy.always)
        .sort(([a], [b]) => cmpId(a, b))
        .map(([name, expr]) => ({ label: `always:${name}`, node: nodeOf(expr) })),
      ...Object.entries(policy.rules)
        .sort(([a], [b]) => cmpId(a, b))
        .map(([name, expr]) => ({ label: `rule:${name}`, node: nodeOf(expr) })),
    ],
    Kept: ({ kept }) => keptParts(kept),
    Language: () => [],
  })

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
  if (entry._tag === 'Kept') {
    const fallbacks = keptFallbackReasons(entry.kept)
    if (fallbacks.length > 0) {
      portable = false
      unsupported.push(...fallbacks)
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

/** A definition's kind, executable hash, contract hash, and the state paths it writes. */
const describeEntry = (
  entry: DefinitionEntry,
): {
  readonly kind: DefinitionKind
  readonly fingerprint: Effect.Effect<
    DefinitionFingerprint,
    Artifact.Hash.Unhashable | Artifact.EncodeError
  >
  readonly contractHash: (
    fp: DefinitionFingerprint,
  ) => Effect.Effect<Artifact.Hash.Digest, Artifact.Hash.Unhashable | Artifact.EncodeError>
  readonly writes: ReadonlyArray<string>
} =>
  Match.valueTags(entry, {
    Expr: ({ expr }) => ({
      kind: 'expr' as const,
      fingerprint: Artifact.fingerprint(expr),
      contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
      writes: [],
    }),
    Transition: ({ transition }) => ({
      kind: 'transition' as const,
      fingerprint: transitionFingerprint(transition),
      contractHash: (fp: DefinitionFingerprint) =>
        Effect.map(
          transitionContract(transition, fp as Artifact.Hash.Digest<'transition'>),
          h => h.hash,
        ),
      writes: writesOf(transition),
    }),
    TransitionContract: ({ contract }) => ({
      kind: 'transition-spec' as const,
      fingerprint: transitionSpecFingerprint(contract),
      contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
      writes: [],
    }),
    Fn: ({ fn }) => ({
      kind: 'fn' as const,
      fingerprint: Effect.map(fnExecutable(fn), ({ hash }) => hash),
      contractHash: (fp: DefinitionFingerprint) =>
        Effect.map(fnContract(fn, fp as Artifact.Hash.Digest<'fn'>), h => h.hash),
      writes: [],
    }),
    Operation: ({ operation }) => ({
      kind: 'operation' as const,
      fingerprint:
        operation.definition !== undefined
          ? descriptorFingerprint({ ...operation, definition: operation.definition })
          : operation.args !== undefined
            ? signatureDigest(operation, operation.args)
            : Effect.fail(
                new Unhashable({
                  reason: 'opaque',
                  detail: `primitive operation "${operation.id}@${operation.version}" has no argument schemas`,
                }),
              ),
      contractHash: (fp: DefinitionFingerprint) =>
        operation.definition !== undefined
          ? Effect.map(
              operationContract(
                { ...operation, definition: operation.definition },
                fp as Artifact.Hash.Digest<'operation'>,
              ),
              h => h.hash,
            )
          : Effect.map(
              hashed(domains.operationContract, {
                executable: fp,
                ensures: [],
                obligations: [],
                nulls: operation.nulls,
                claims: claimsPayload(operation.claims),
              }),
              h => h.hash,
            ),
      writes: [],
    }),
    Machine: ({ machine }) => ({
      kind: 'machine' as const,
      fingerprint: Effect.map(machineExecutable(machine), ({ hash }) => hash),
      contractHash: (fp: DefinitionFingerprint) =>
        Effect.map(machineContract(machine, fp as Artifact.Hash.Digest<'machine'>), h => h.hash),
      writes: armsOf(machine).flatMap(([, transition]) => writesOf(transition)),
    }),
    Migration: ({ migration }) => ({
      kind: 'migration' as const,
      fingerprint: Effect.map(migrationExecutable(migration), ({ hash }) => hash),
      contractHash: (fp: DefinitionFingerprint) =>
        Effect.map(
          migrationContract(migration, fp as Artifact.Hash.Digest<'migration'>),
          h => h.hash,
        ),
      writes: [],
    }),
    Relation: ({ relation }) => {
      const name = relation.name
      return {
        kind: 'relation' as const,
        fingerprint: isTypedRelation(relation as unknown)
          ? relationFingerprint(relation)
          : Effect.fail(
              new Unhashable({
                reason: 'opaque',
                detail: `legacy relation "${name}" has no endpoint schemas`,
              }),
            ),
        contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
        writes: [],
      }
    },
    Policy: ({ policy }) => ({
      kind: 'policy' as const,
      fingerprint: policyFingerprint(policy),
      contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
      writes: [],
    }),
    Kept: ({ kept }) => ({
      kind: 'kept' as const,
      fingerprint: keptFingerprint(kept),
      contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
      writes: [],
    }),
    Language: ({ language }) => ({
      kind: 'language' as const,
      fingerprint: languageFingerprint(language),
      contractHash: (fp: DefinitionFingerprint) => Effect.succeed(fp),
      writes: [],
    }),
  })

export const analyzeEntry = (
  entry: DefinitionEntry,
  dependsOn: ReadonlyArray<DeclarationId>,
  facts: ReadonlyArray<DerivedFact>,
): Effect.Effect<DefinitionInfo, Artifact.EncodeError> =>
  Effect.gen(function* () {
    const ready = readinessForEntry(entry, { _tag: 'portable' })
    const { kind, fingerprint, contractHash, writes } = describeEntry(entry)
    const fp = yield* unlessUnhashable(fingerprint)
    const ch = Option.isSome(fp)
      ? yield* unlessUnhashable(contractHash(fp.value))
      : Option.none<Artifact.Hash.Digest>()
    const readTargets = facts.filter(f => f.relation === FactKind.ReadsPath).map(f => f.target)
    return {
      id: entry.id,
      ref: entry.ref,
      kind,
      fingerprint: fp,
      contractHash: ch,
      portable: ready.portable,
      reads: uniqueSorted(readTargets),
      writes: uniqueSorted(writes),
      requiredCoreOps: ready.requiredCoreOps,
      requiredForeignOps: ready.requiredForeignOps,
      dependsOn: uniqueSorted(dependsOn),
      facts,
      origin: entry.origin,
      description: entry.description,
    }
  })
