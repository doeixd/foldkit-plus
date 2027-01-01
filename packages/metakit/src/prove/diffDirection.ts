/**
 * Manifest-level change direction (`Prove.diffDirection`): runs `Tooling.manifest`
 * and `Tooling.semanticDiff` over two sets of live `DefinitionEntry`s, then
 * classifies every changed entry (`Expr`, `Transition`, `TransitionContract`,
 * `Fn`, `Machine`, `Migration`, `Policy`, `Relation`, and unsupported kinds)
 * with `Prove.direction` / `Prove.schemaDirection` under a clamped total budget.
 *
 * Lives in `@doeixd/metakit/prove` so `@doeixd/metakit/tooling` stays Z3-free.
 */
import { Effect, Match, Option, Schema } from 'effect'
import { nodeOf } from '../term.js'
import { givenMillis } from '../givenBound.js'
import type { EncodeError } from '../artifactSchema.js'
import { wrap } from '../build.js'
import type { Unhashable } from '../hash.js'
import type { ProveOptions } from '../prove.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionKind,
  DuplicateDeclarationError,
} from '../toolingDefinitions.js'
import { semanticDiff, type ManifestDiff } from '../toolingDiff.js'
import { manifest } from '../toolingManifest.js'
import {
  byCodeUnits,
  diffFn,
  diffMachine,
  diffMigration,
  diffPolicy,
  diffRelation,
  diffTransition,
  diffTransitionContract,
  unknownDirection,
  unsupportedEntry,
  type DirectionBudget,
} from './diffDirectionKinds.js'
import { type ChangeDirection, direction } from './direction.js'
import { schemaDirection } from './schemaDirection.js'
import { timeoutOf, type SolverUnavailableError } from './solve.js'

const DEFAULT_TOTAL_TIMEOUT_MS = 60_000

/** Options for `Prove.diffDirection`. */
export interface DiffDirectionOptions extends ProveOptions {
  /** Total wall-clock budget for the entire diff run in ms (default: 60_000). */
  readonly totalTimeoutMs?: number
  /**
   * Schemas for `Definition.expr` entries and unattached `Transition`s whose
   * `stateSchema` is `Option.none()`. Entries needing a Schema that are absent
   * from this map report `ChangeDirection.Unknown({ ..., reason: 'no-schema' })`.
   */
  readonly schemas?: ReadonlyMap<DeclarationId, Schema.Top>
}

/** Per-entry direction verdict reported by `Prove.diffDirection`. */
export interface EntryDirection {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly direction: ChangeDirection
  /** Per-clause or per-arm breakdown (e.g. `when`/`ensures`, `state`/`arm:<tag>`). */
  readonly details: Readonly<Record<string, ChangeDirection>>
}

/** Result of `Prove.diffDirection`: the structural `ManifestDiff` plus semantic directions. */
export interface DiffDirectionReport {
  readonly diff: ManifestDiff
  readonly directions: ReadonlyArray<EntryDirection>
}

const makeBudget = (options: DiffDirectionOptions | undefined): DirectionBudget => {
  const totalTimeoutMs = givenMillis(
    'totalTimeoutMs',
    options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS,
  )
  const perCheck = Math.max(1, Math.min(timeoutOf(options), totalTimeoutMs))
  const deadline = Date.now() + totalTimeoutMs
  const nextOpts = (): Option.Option<DiffDirectionOptions> => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return Option.none()
    return Option.some({ ...options, timeoutMs: Math.min(perCheck, Math.max(1, remaining)) })
  }
  return {
    schemas: options?.schemas,
    direction: (shape, before, after) =>
      Option.match(nextOpts(), {
        onNone: () => Effect.succeed(unknownDirection('diff total timeout exhausted')),
        onSome: opts =>
          Schema.isSchema(shape)
            ? direction(shape, before, after, opts)
            : direction(shape, before, after, opts),
      }),
    schemaDirection: (before, after) =>
      Option.match(nextOpts(), {
        onNone: () => Effect.succeed(unknownDirection('diff total timeout exhausted')),
        onSome: opts => schemaDirection(before, after, opts),
      }),
  }
}

/**
 * Compare two live `DefinitionEntry` lists via `Tooling.manifest` +
 * `Tooling.semanticDiff` and compute semantic `ChangeDirection` verdicts for
 * every changed entry under a clamped `totalTimeoutMs` budget.
 */
export const diffDirection = (
  beforeEntries: ReadonlyArray<DefinitionEntry>,
  afterEntries: ReadonlyArray<DefinitionEntry>,
  options?: DiffDirectionOptions,
): Effect.Effect<
  DiffDirectionReport,
  DuplicateDeclarationError | EncodeError | SolverUnavailableError | Unhashable
> =>
  Effect.gen(function* () {
    const beforeManifest = yield* manifest(beforeEntries)
    const afterManifest = yield* manifest(afterEntries)
    const diff = semanticDiff(beforeManifest, afterManifest)
    const budget = makeBudget(options)

    const beforeById = new Map(beforeEntries.map(e => [e.id, e]))
    const afterById = new Map(afterEntries.map(e => [e.id, e]))
    const directions: Array<EntryDirection> = []

    const candidateIds = [...new Set([...diff.changed, ...diff.affected])].sort(byCodeUnits)
    for (const id of candidateIds) {
      const before = beforeById.get(id)
      const after = afterById.get(id)
      if (before === undefined || after === undefined) continue
      const entryDir: Option.Option<EntryDirection> = yield* Match.valueTags(before, {
        Expr: b =>
          Match.value(after).pipe(
            Match.tag('Expr', a => {
              const schema = budget.schemas?.get(id)
              if (schema === undefined) {
                return Effect.succeed(Option.some(unsupportedEntry(id, 'expr', 'no-schema')))
              }
              return Effect.map(
                budget.direction(
                  schema,
                  wrap<unknown, boolean | null>(nodeOf(b.expr)),
                  wrap<unknown, boolean | null>(nodeOf(a.expr)),
                ),
                dir =>
                  Option.some<EntryDirection>({
                    id,
                    kind: 'expr',
                    direction: dir,
                    details: { expr: dir },
                  }),
              )
            }),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Transition: b =>
          Match.value(after).pipe(
            Match.tag('Transition', a =>
              Effect.map(diffTransition(id, b.transition, a.transition, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        TransitionContract: b =>
          Match.value(after).pipe(
            Match.tag('TransitionContract', a =>
              Effect.map(diffTransitionContract(id, b.contract, a.contract, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Fn: b =>
          Match.value(after).pipe(
            Match.tag('Fn', a => Effect.map(diffFn(id, b.fn, a.fn, budget), Option.some)),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Machine: b =>
          Match.value(after).pipe(
            Match.tag('Machine', a =>
              Effect.map(diffMachine(id, b.machine, a.machine, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Migration: b =>
          Match.value(after).pipe(
            Match.tag('Migration', a =>
              Effect.map(diffMigration(id, b.migration, a.migration, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Policy: b =>
          Match.value(after).pipe(
            Match.tag('Policy', a =>
              Effect.map(diffPolicy(id, b.policy, a.policy, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Relation: b =>
          Match.value(after).pipe(
            Match.tag('Relation', a =>
              Effect.map(diffRelation(id, b.relation, a.relation, budget), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Operation: () =>
          Match.value(after).pipe(
            Match.tag('Operation', () =>
              Effect.succeed(
                Option.some(unsupportedEntry(id, 'operation', 'operation-direction-unsupported')),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Kept: () =>
          Match.value(after).pipe(
            Match.tag('Kept', () =>
              Effect.succeed(
                Option.some(unsupportedEntry(id, 'kept', 'kept-direction-unsupported')),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Language: () =>
          Match.value(after).pipe(
            Match.tag('Language', () =>
              Effect.succeed(
                Option.some(unsupportedEntry(id, 'language', 'language-direction-unsupported')),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
      })
      if (Option.isSome(entryDir)) directions.push(entryDir.value)
    }

    return { diff, directions }
  })
