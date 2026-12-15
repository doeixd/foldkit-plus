/**
 * Verification runner (`@doeixd/metakit/tooling/verify`): executes formal
 * provers (`Prove.*`), history verification (`History.verify*`), and temporal
 * walk discharge (`Temporal.obligations` + `Temporal.discharge`) over a
 * `SemanticIndex` under clamped per-proof and total wall-clock timeouts.
 *
 * Imports ONLY `./prove.js` (Row 64) and keeps zero SQL or Node dependencies.
 * Scrubs all counterexample witnesses through `redactedJson(schema)` at
 * construction time and rebuilds `reproducer` from the scrubbed JSON values.
 */
import { Duration, Effect, Match, Option, Schema } from 'effect'
import type * as Fn from './fn.js'
import * as History from './history.js'
import type { AnyRef } from './kitRef.js'
import type { ReadinessTarget } from './languageReadiness.js'
import type { Machine } from './machine.js'
import { make as makeMachine } from './machineMake.js'
import type * as Policy from './policy.js'
import * as Prove from './prove.js'
import * as Temporal from './temporal.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionKind,
  IndexedHistory,
  SemanticIndexService,
  ToolingDiagnostic,
  UnknownDeclarationError,
} from './toolingDefinitions.js'
import {
  ClaimStatus,
  type ClaimStatusCounts,
  type ObligationClaim,
  type ObligationsReport,
  type VerifyReport as BaseVerifyReport,
} from './toolingObligations.js'
import {
  claimFails,
  dischargeWalkObligations,
  historyModeLabel,
  proofToClaimStatus,
  scrubWitnessReport,
  timeoutClaimStatus,
  verifyAttachedHistories,
  type VerifyBudgetState,
} from './toolingVerifyWitness.js'
import type * as Transition from './transition.js'

export {
  diffDirection,
  type DiffDirectionOptions,
  type DiffDirectionReport,
  type EntryDirection,
} from './prove.js'

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000
const DEFAULT_HISTORY_BUDGET: History.VerifyBudget = {
  steps: 10_000,
  evaluations: 100_000,
}

/** Options for `verify` and `verifyById`. */
export interface VerifyOptions {
  readonly ref?: AnyRef
  readonly id?: DeclarationId
  readonly targets?: ReadonlyArray<ReadinessTarget>
  /** Per-proof timeout in ms (default: 10_000, clamped to <= remaining total budget). */
  readonly timeoutMs?: number
  /** Total wall-clock budget for the entire verify run in ms (default: 60_000). */
  readonly totalTimeoutMs?: number
  /** History verification budget (default: `{ steps: 10_000, evaluations: 100_000 }`). */
  readonly historyBudget?: History.VerifyBudget
  /** Strict mode (default: true): fail on Refuted, failed Tested, Unsupported, Unimplemented, or disallowed Unknown. */
  readonly strict?: boolean
  /** When true (default: false), undischarged `Temporal.obligations` fail `ok` (otherwise marked `allowedReason: 'walk-obligation'`). */
  readonly strictWalks?: boolean
  /** Optional schemas for unattached `Expr` or `Transition` entries. */
  readonly schemas?: ReadonlyMap<DeclarationId, Schema.Top>
}

/** Structured verification report produced by `verify` / `verifyById`. */
export interface VerifyReport extends BaseVerifyReport {
  readonly exitCode: 0 | 1
  readonly claims: ReadonlyArray<ObligationClaim>
  readonly counts: ClaimStatusCounts
  readonly obligations: ObligationsReport
}

const makeBudgetState = (options: VerifyOptions | undefined): VerifyBudgetState => {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const totalTimeoutMs = options?.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS
  const effectivePerCheck = Math.max(1, Math.min(timeoutMs, totalTimeoutMs))
  const deadline = Date.now() + Math.max(0, totalTimeoutMs)
  const state: VerifyBudgetState = {
    timedOut: false,
    nextTimeout: () => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        state.timedOut = true
        return Option.none()
      }
      return Option.some(Math.min(effectivePerCheck, Math.max(1, remaining)))
    },
    historyBudget: options?.historyBudget ?? DEFAULT_HISTORY_BUDGET,
  }
  return state
}

const verifyEntry = (
  entry: DefinitionEntry,
  allEntries: ReadonlyArray<DefinitionEntry>,
  budget: VerifyBudgetState,
  options: VerifyOptions | undefined,
): Effect.Effect<ReadonlyArray<ObligationClaim>, Prove.SolverUnavailableError> =>
  Effect.gen(function* () {
    const strict = options?.strict ?? true
    const strictWalks = options?.strictWalks ?? false
    const out: Array<ObligationClaim> = []
    const push = (kind: DefinitionKind, claim: string, status: ClaimStatus): void => {
      out.push({ id: entry.id, kind, claim, status, origin: entry.origin })
    }

    yield* Match.valueTags(entry, {
      TransitionContract: ({ contract }) =>
        Effect.gen(function* () {
          const implementors = allEntries.filter(
            (e): e is Extract<DefinitionEntry, { readonly _tag: 'Transition' }> =>
              e._tag === 'Transition' &&
              Option.isSome(e.implements) &&
              e.implements.value.address === entry.id,
          )
          if (implementors.length === 0) return

          const sliceSchemas: Record<string, Schema.Top> = {
            state: contract.stateSchema,
            input: contract.inputSchema,
            supplied: contract.suppliedSchema,
          }

          for (let idx = 0; idx < implementors.length; idx++) {
            const impl = implementors[idx]!
            const claimName =
              implementors.length === 1 ? 'contract:implements' : `contract:implements:${impl.id}`
            const stepTimeout = budget.nextTimeout()
            if (Option.isNone(stepTimeout)) {
              push('transition-spec', claimName, timeoutClaimStatus(claimName))
            } else {
              const verdict = yield* Prove.implements(contract, impl.transition, {
                timeoutMs: stepTimeout.value,
              })
              push('transition-spec', claimName, proofToClaimStatus(verdict, sliceSchemas))
            }

            for (let hi = 0; hi < contract.histories.length; hi++) {
              const h = contract.histories[hi]!
              const hClaim =
                implementors.length === 1
                  ? `contract:history:${hi}`
                  : `contract:history:${impl.id}:${hi}`
              const hLabel = `contract:${historyModeLabel(h as unknown as IndexedHistory)}:${hi}`
              const hTimeout = budget.nextTimeout()
              if (Option.isNone(hTimeout)) {
                push('transition-spec', hClaim, timeoutClaimStatus(hClaim))
                continue
              }
              const timed = yield* History.verifyContract(contract, impl.transition, h, {
                budget: budget.historyBudget,
              }).pipe(Effect.timeoutOption(Duration.millis(hTimeout.value)))
              if (Option.isNone(timed)) {
                budget.timedOut = true
                push('transition-spec', hClaim, timeoutClaimStatus(hClaim))
                continue
              }
              const verification = timed.value
              const ok = History.passed(verification)
              push(
                'transition-spec',
                hClaim,
                ClaimStatus.Tested({
                  histories: [hLabel],
                  seeds: [],
                  passed: ok,
                  detail: ok ? Option.none() : Option.some(verification.run._tag),
                }),
              )
            }
          }

          if (implementors.length > 1) {
            const implStatuses = out
              .filter(c => c.claim.startsWith('contract:implements:'))
              .map(c => c.status)
            const failed = implStatuses.find(s => claimFails(s, strict))
            push('transition-spec', 'contract:implements', failed ?? implStatuses[0]!)
          }
        }),

      Transition: ({ transition, histories }) =>
        Effect.gen(function* () {
          const stateSchema = Option.orElse(transition.stateSchema, () =>
            Option.fromUndefinedOr(options?.schemas?.get(entry.id)),
          )
          if (Option.isNone(stateSchema)) {
            push(
              'transition',
              'transition:prove',
              ClaimStatus.Unknown({
                reason: 'no-schema',
                obligation: Option.some({ kind: 'prove', detail: 'transition:prove' }),
                allowedReason: Option.none(),
              }),
            )
            return
          }
          const sliceSchemas: Record<string, Schema.Top> = { state: stateSchema.value }
          if (Option.isSome(transition.inputSchema)) {
            sliceSchemas['input'] = transition.inputSchema.value
          }
          if (Option.isSome(transition.suppliedSchema)) {
            sliceSchemas['supplied'] = transition.suppliedSchema.value
          }
          const stepTimeout = budget.nextTimeout()
          if (Option.isNone(stepTimeout)) {
            push('transition', 'transition:prove', timeoutClaimStatus('transition:prove'))
          } else {
            // cast: DefinitionEntry erases transition State/Input/Supplied parameters
            const verdict = yield* Prove.transition(
              stateSchema.value,
              transition as unknown as Transition.Transition<unknown, unknown, unknown, unknown>,
              { timeoutMs: stepTimeout.value },
            )
            push('transition', 'transition:prove', proofToClaimStatus(verdict, sliceSchemas))
          }

          if (histories.length > 0) {
            // cast: DefinitionEntry erases transition State/Input/Supplied parameters
            const singleArm = makeMachine({
              state: stateSchema.value,
              transitions: {
                Step: transition as unknown as Transition.Transition<
                  unknown,
                  unknown,
                  unknown,
                  unknown
                >,
              },
            })
            const { claims } = yield* verifyAttachedHistories(singleArm, histories, budget)
            for (const { claim, status } of claims) push('transition', claim, status)
          }
        }),

      Machine: ({ machine, histories }) =>
        Effect.gen(function* () {
          // cast: DefinitionEntry stores Artifact.MachineDefinition (structural subset of Machine)
          const liveMachine = machine as unknown as Machine<
            unknown,
            Readonly<Record<string, unknown>>
          >
          const stepTimeout = budget.nextTimeout()
          let walkObligations: ReadonlyArray<Temporal.WalkObligation> =
            Temporal.obligations(liveMachine)
          if (Option.isNone(stepTimeout)) {
            push('machine', 'machine:prove', timeoutClaimStatus('machine:prove'))
          } else {
            const report = yield* Prove.machine(liveMachine, {
              timeoutMs: stepTimeout.value,
              strict,
            })
            walkObligations = report.obligations
            for (const armEntry of report.entries) {
              const arm = machine.transitions[armEntry.tag] as
                | Transition.Transition<unknown, unknown, unknown, unknown>
                | undefined
              const inputSchema = arm !== undefined ? arm.inputSchema : Option.none()
              const sliceSchemas: Record<string, Schema.Top> = { state: machine.stateSchema }
              if (Option.isSome(inputSchema)) sliceSchemas['input'] = inputSchema.value
              if (arm !== undefined && Option.isSome(arm.suppliedSchema)) {
                sliceSchemas['supplied'] = arm.suppliedSchema.value
              }

              const status: ClaimStatus =
                armEntry.status === 'refuted' && Option.isSome(armEntry.witness)
                  ? (() => {
                      const scrubbed = scrubWitnessReport(
                        armEntry.tag,
                        armEntry.witness.value,
                        machine.stateSchema,
                        inputSchema,
                      )
                      return ClaimStatus.Refuted({
                        witness: Option.some(scrubbed.witness),
                        reproducer: Option.some(scrubbed.reproducer),
                        violated: scrubbed.violated,
                      })
                    })()
                  : proofToClaimStatus(
                      armEntry.verdict,
                      sliceSchemas,
                      armEntry.reused,
                      armEntry.allowedReason,
                    )
              push('machine', `arm:${armEntry.tag}`, status)
            }
          }

          const { claims: historyClaims, verified: verifiedHistories } =
            yield* verifyAttachedHistories(machine, histories, budget)
          for (const { claim, status } of historyClaims) push('machine', claim, status)

          if (walkObligations.length > 0) {
            const walkClaims = dischargeWalkObligations(
              machine,
              walkObligations,
              verifiedHistories,
              strictWalks,
            )
            for (const { claim, status } of walkClaims) {
              push('machine', claim, status)
            }
          }
        }),

      Fn: ({ fn }) =>
        Effect.gen(function* () {
          const stepTimeout = budget.nextTimeout()
          if (Option.isNone(stepTimeout)) {
            push('fn', 'fn:prove', timeoutClaimStatus('fn:prove'))
            return
          }
          // cast: DefinitionEntry stores Artifact.FnDefinition (structural subset of Fn)
          const liveFn = fn as unknown as Fn.Fn<Fn.ParamSchemas, unknown>
          const verdict = yield* Prove.fn(liveFn, { timeoutMs: stepTimeout.value })
          push('fn', 'fn:prove', proofToClaimStatus(verdict, { params: Schema.Struct(fn.params) }))
        }),

      Migration: ({ migration }) =>
        Effect.gen(function* () {
          const stepTimeout = budget.nextTimeout()
          if (Option.isNone(stepTimeout)) {
            push('migration', 'migration:prove', timeoutClaimStatus('migration:prove'))
            return
          }
          const sliceSchemas: Record<string, Schema.Top> = { from: migration.fromSchema }
          if (Option.isSome(migration.suppliedSchema)) {
            sliceSchemas['supplied'] = migration.suppliedSchema.value
          }
          const verdict = yield* Prove.migration(migration, { timeoutMs: stepTimeout.value })
          push('migration', 'migration:prove', proofToClaimStatus(verdict, sliceSchemas))
        }),

      Policy: ({ policy }) =>
        Effect.gen(function* () {
          const stepTimeout = budget.nextTimeout()
          if (Option.isNone(stepTimeout)) {
            push('policy', 'policy:consistent', timeoutClaimStatus('policy:consistent'))
            return
          }
          const sliceSchemas: Record<string, Schema.Top> = {
            row: policy.rowSchema,
            principal: policy.principalSchema,
            next: policy.rowSchema,
          }
          if (policy.inputSchema !== undefined) sliceSchemas['input'] = policy.inputSchema
          // cast: DefinitionEntry stores PolicyDefinition (structural subset of Policy.Definition)
          const livePolicy = policy as unknown as Policy.Definition<
            unknown,
            unknown,
            Readonly<Record<string, never>>,
            unknown,
            Readonly<Record<string, never>>
          >
          const report = yield* Prove.policyAllConsistent(livePolicy, {
            timeoutMs: stepTimeout.value,
          })
          for (const [ruleName, verdict] of Object.entries(report.verdicts)) {
            push('policy', `policy:rule:${ruleName}`, proofToClaimStatus(verdict, sliceSchemas))
          }
        }),

      Operation: () => Effect.void,
      Expr: () => Effect.void,
      Relation: () => Effect.void,
      Kept: () => Effect.void,
      Language: () => Effect.void,
    })

    return out
  })

/**
 * Verify all definitions in `index` (or one definition filtered by `options.ref`
 * / `options.id`) using formal provers, history verification, and temporal walk
 * discharge under clamped timeouts and witness redaction scrubbing.
 */
export const verify = (
  index: SemanticIndexService,
  options?: VerifyOptions,
): Effect.Effect<VerifyReport, UnknownDeclarationError | Prove.SolverUnavailableError, never> =>
  Effect.gen(function* () {
    const startMs = Date.now()
    const strict = options?.strict ?? true
    const filterId = options?.ref !== undefined ? options.ref.address : options?.id
    const allEntries = yield* index.entries()
    const selectedEntries: ReadonlyArray<DefinitionEntry> =
      filterId !== undefined ? [yield* index.entryById(filterId)] : allEntries

    const budget = makeBudgetState(options)
    const evidence: Array<ObligationClaim> = []
    for (const entry of selectedEntries) {
      const entryClaims = yield* verifyEntry(entry, allEntries, budget, options)
      evidence.push(...entryClaims)
    }

    const obligations = yield* index.obligations({
      ...(filterId !== undefined ? { id: filterId } : {}),
      ...(options?.targets !== undefined ? { targets: options.targets } : {}),
      evidence,
    })

    const allDiagnostics: Array<ToolingDiagnostic> = []
    if (options?.targets !== undefined && options.targets.length > 0) {
      for (const target of options.targets) {
        allDiagnostics.push(...(yield* index.diagnostics(target)))
      }
    } else {
      allDiagnostics.push(...(yield* index.diagnostics()))
    }
    const selectedIds = new Set(selectedEntries.map(e => e.id))
    const diagnostics = allDiagnostics.filter(d => selectedIds.has(d.id))

    const failed = obligations.claims.some(c => claimFails(c.status, strict))
    const ok = !failed && !(budget.timedOut && strict)

    return {
      ok,
      exitCode: ok ? 0 : 1,
      timedOut: budget.timedOut,
      durationMs: Math.max(0, Date.now() - startMs),
      diagnostics,
      obligations,
      claims: obligations.claims,
      counts: obligations.counts,
    }
  })

/** Verify one indexed definition by its canonical `DeclarationId`. */
export const verifyById = (
  index: SemanticIndexService,
  id: DeclarationId,
  options?: Omit<VerifyOptions, 'ref' | 'id'>,
): Effect.Effect<VerifyReport, UnknownDeclarationError | Prove.SolverUnavailableError, never> =>
  verify(index, { ...options, id })
