/**
 * Classification engine for expression, transition, and machine mutants.
 *
 * Verifies the baseline suite on the original definition, classifies every
 * mutant into the closed four-way `MutantStatus` (`Killed | Equivalent | Invalid | Survived`),
 * enforces `Differs`/`Failed`-only kill semantics on `History.verify`, and
 * supports opt-in prover refutation and equivalence proving.
 */
import { Effect, Match, Option, Result, type Schema } from 'effect'
import { nodeOf } from './term.js'
import { givenBound, givenMillis } from './givenBound.js'
import type * as Expr from './expr.js'
import * as History from './history.js'
import { evalNode } from './ops/eval.js'
import { sameAnswer } from './ops/sameAnswer.js'
import type * as Front from './passes/front.js'
import { proveTransition, witnessReport } from './prove/readers.js'
import * as Transition from './transition.js'
import { isTransition } from './transitionMade.js'
import * as Verdict from './verdict.js'
import { proveExprEquivalent, proveTransitionEquivalent } from './mutantEquivalence.js'
import { mutantsOfExpr } from './mutantExpr.js'
import {
  GeneratedMutant,
  MutantKiller,
  MutantLocation,
  MutantStatus,
  type MutantBaseline,
  type MutantEntry,
  type MutantGenerateOptions,
  type MutantReport,
} from './mutantKinds.js'
import { mutantsOfMachine } from './mutantMachine.js'
import { sameStepOutcome } from './mutantOutcome.js'
import { buildMutantReport, classifyEquivalenceVerdict } from './mutantReportFormat.js'
import { mutantsOfTransition } from './mutantTransition.js'

const DEFAULT_TIMEOUT_MS = 2_000
const DEFAULT_MAX_PROOFS = 64

/** The proofs a report may still ask for, and how long each may take. */
interface ProofBudget {
  used: number
  readonly max: number
  readonly timeoutMs: number
}

const proofBudgetOf = (prove: MutantProveOptions | undefined): ProofBudget => ({
  used: 0,
  max: givenBound('prove.maxProofs', prove?.maxProofs ?? DEFAULT_MAX_PROOFS),
  timeoutMs: givenMillis('prove.timeoutMs', prove?.timeoutMs ?? DEFAULT_TIMEOUT_MS),
})

/** A history paired with an optional human-readable label. */
export interface NamedHistory<M extends History.AnyMachine> {
  readonly label?: string
  readonly history: History.History<M> | History.Decoded<M>
}

/** Optional prover settings for refuting invalid mutants and proving equivalence. */
export interface MutantProveOptions {
  /** Run `Prove.transition` on surviving mutated arms to kill mutants that break Schema/ensures. Default `true`. */
  readonly refuteInvalidTransitions?: boolean
  /** Run equivalence prover on still-surviving mutants to detect `Equivalent`. Default `true`. */
  readonly checkEquivalence?: boolean
  /** Equivalence fidelity for transitions: `'full'` (default) or `'state-only'`. */
  readonly fidelity?: 'full' | 'state-only'
  /** Per-proof timeout in ms. Default `2_000`. */
  readonly timeoutMs?: number
  /** Maximum total solver proofs across the entire report. Default `64`. */
  readonly maxProofs?: number
  /** Front rewrites for the prover (note: `facts` are excluded from equivalence proofs). */
  readonly front?: Front.Front
}

/** Options for `checkMachineMutants`. */
export interface CheckMachineMutantsOptions<
  M extends History.AnyMachine,
  R = never,
> extends MutantGenerateOptions {
  /** Arms to mutate, by typed reference (Rule 22). Default: all arms. */
  readonly arms?: ReadonlyArray<NoInfer<History.ArmOf<M>>>
  /** Histories to verify against each mutant. */
  readonly histories: ReadonlyArray<History.History<M> | History.Decoded<M> | NamedHistory<M>>
  /** Runner for `History.verify`. Default: `History.runner` (the reference interpreter). */
  readonly runner?: History.Runner<R>
  /** Budget forwarded to `History.verify` (default: `History.DEFAULT_BUDGET`). */
  readonly budget?: History.VerifyBudget
  /** When omitted, no solver is loaded (Rule 10); unkilled valid mutants are `Survived`. */
  readonly prove?: MutantProveOptions
}

/** Concrete input case for `checkTransitionMutants`. */
export type TransitionCase<State, Input, Supplied> = {
  readonly state: State
  readonly input: Input
} & ([keyof Supplied] extends [never] ? unknown : { readonly supplied: Supplied })

/** Options for `checkTransitionMutants`. */
export interface CheckTransitionMutantsOptions<
  State,
  Input,
  Supplied,
> extends MutantGenerateOptions {
  /** Concrete `(state, input[, supplied])` cases run via `Transition.step`. */
  readonly cases?: ReadonlyArray<TransitionCase<State, Input, Supplied>>
  readonly prove?: MutantProveOptions
}

const isNamedHistory = <M extends History.AnyMachine>(
  item: History.History<M> | History.Decoded<M> | NamedHistory<M>,
): item is NamedHistory<M> => 'history' in item

const survivedUnknown = <M extends History.AnyMachine>(reason: string): MutantStatus<M> =>
  MutantStatus.Survived<M>({
    distinguishingWitness: Option.none(),
    equivalenceUnknown: Option.some(reason),
  })

const survivedPlain = <M extends History.AnyMachine>(): MutantStatus<M> =>
  MutantStatus.Survived<M>({
    distinguishingWitness: Option.none(),
    equivalenceUnknown: Option.none(),
  })

/** Shared prover classification for a surviving transition or machine arm mutant. */
const proveSurvivingTransition = <State, Input, Emit, Supplied, M extends History.AnyMachine>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  origTr: Transition.Transition<State, Input, Emit, Supplied>,
  mutTr: Transition.Transition<State, Input, Emit, Supplied>,
  arm: Option.Option<string>,
  label: string,
  prove: MutantProveOptions,
  budget: ProofBudget,
): Effect.Effect<Option.Option<MutantStatus<M>>, never> =>
  Effect.gen(function* () {
    const proveOpts = {
      timeoutMs: budget.timeoutMs,
      ...(prove.front === undefined ? {} : { front: prove.front }),
    }
    if ((prove.refuteInvalidTransitions ?? true) && budget.used < budget.max) {
      budget.used++
      const refuted = yield* proveTransition(stateSchema, mutTr, proveOpts).pipe(Effect.result)
      if (Result.isSuccess(refuted) && Verdict.isFalse(refuted.success.verdict)) {
        const witness = Option.map(refuted.success.replay, replay =>
          witnessReport(label, stateSchema, replay),
        )
        return Option.some(
          MutantStatus.Killed<M>({
            killer: MutantKiller.Proof<M>({
              arm,
              verdict: refuted.success.verdict,
              witness,
            }),
          }),
        )
      }
    }
    if (prove.checkEquivalence ?? true) {
      if (budget.used >= budget.max) {
        return Option.some(survivedUnknown<M>('proof budget reached'))
      }
      budget.used++
      const eqRes = yield* proveTransitionEquivalent(stateSchema, origTr, mutTr, {
        ...proveOpts,
        fidelity: prove.fidelity ?? 'full',
      }).pipe(Effect.result)
      return Option.some(
        Result.match(eqRes, {
          onFailure: err => survivedUnknown<M>(err.message),
          onSuccess: verdict => classifyEquivalenceVerdict<M>(verdict),
        }),
      )
    }
    return Option.none()
  })

/** Generate and classify all mutants of an `Expr`. */
export const checkExprMutants = <S extends Schema.Top, A>(
  schema: S,
  expr: Expr.Expr<S['Type'], A>,
  options: MutantGenerateOptions & {
    readonly envs: ReadonlyArray<S['Type']>
    readonly prove?: Omit<MutantProveOptions, 'refuteInvalidTransitions' | 'fidelity'>
  },
): Effect.Effect<MutantReport<Expr.Expr<S['Type'], A>>, never> =>
  Effect.gen(function* () {
    const generated = mutantsOfExpr(expr, options)
    const warnings =
      options.envs.length === 0 ? ['no environments supplied for expression evaluation'] : []
    const baseline: MutantBaseline = { ok: true, failedIndices: [], warnings }
    const original = nodeOf(expr)
    const origAnswers = options.envs.map(env => evalNode(original, env))

    const proofBudget = proofBudgetOf(options.prove)
    const entries: Array<MutantEntry<Expr.Expr<S['Type'], A>>> = []

    for (const m of generated.mutants) {
      if (GeneratedMutant.$is('InvalidMutant')(m)) {
        entries.push({
          id: m.id,
          kind: m.kind,
          location: m.location,
          description: m.description,
          status: MutantStatus.Invalid({ reason: m.reason }),
          mutant: Option.none(),
        })
        continue
      }
      let status: Option.Option<MutantStatus> = Option.none()
      const mutated = nodeOf(m.definition)
      for (let i = 0; i < options.envs.length; i++) {
        const env = options.envs[i]!
        const mutAns = evalNode(mutated, env)
        if (!sameAnswer(origAnswers[i], mutAns)) {
          status = Option.some(
            MutantStatus.Killed({
              killer: MutantKiller.Evaluation({
                envIndex: i,
                env,
                original: origAnswers[i],
                mutated: mutAns,
              }),
            }),
          )
          break
        }
      }
      if (
        Option.isNone(status) &&
        options.prove !== undefined &&
        (options.prove.checkEquivalence ?? true)
      ) {
        if (proofBudget.used >= proofBudget.max) {
          status = Option.some(survivedUnknown('proof budget reached'))
        } else {
          proofBudget.used++
          const res = yield* proveExprEquivalent(schema, expr, m.definition, {
            timeoutMs: proofBudget.timeoutMs,
            ...(options.prove.front === undefined ? {} : { front: options.prove.front }),
          }).pipe(Effect.result)
          status = Option.some(
            Result.match(res, {
              onFailure: err => survivedUnknown(err.message),
              onSuccess: verdict => classifyEquivalenceVerdict(verdict),
            }),
          )
        }
      }
      entries.push({
        id: m.id,
        kind: m.kind,
        location: m.location,
        description: m.description,
        status: Option.getOrElse(status, survivedPlain),
        mutant: Option.some(m),
      })
    }

    return buildMutantReport(baseline, entries, generated)
  })

/** Generate and classify all mutants of a `Transition`. */
export const checkTransitionMutants = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  options?: CheckTransitionMutantsOptions<State, Input, Supplied>,
): Effect.Effect<MutantReport<Transition.Transition<State, Input, Emit, Supplied>>, never> =>
  Effect.gen(function* () {
    const generated = mutantsOfTransition(transition, options)
    const cases = options?.cases ?? []
    const fidelity = options?.prove?.fidelity ?? 'full'
    const warnings =
      cases.length === 0 && options?.prove === undefined
        ? ['no concrete cases or prover options supplied']
        : []
    const baseline: MutantBaseline = { ok: true, failedIndices: [], warnings }

    const runStep = (
      tr: Transition.Transition<State, Input, Emit, Supplied>,
      c: TransitionCase<State, Input, Supplied>,
    ) => {
      const supplied = 'supplied' in c ? c.supplied : ({} as Supplied)
      return Transition.step(
        tr as Transition.Transition<State, Input, Emit, unknown>,
        c.state,
        c.input,
        supplied,
      )
    }

    const origOutcomes = cases.map(c => runStep(transition, c))
    const proofBudget = proofBudgetOf(options?.prove)
    const entries: Array<MutantEntry<Transition.Transition<State, Input, Emit, Supplied>>> = []

    for (const m of generated.mutants) {
      if (GeneratedMutant.$is('InvalidMutant')(m)) {
        entries.push({
          id: m.id,
          kind: m.kind,
          location: m.location,
          description: m.description,
          status: MutantStatus.Invalid({ reason: m.reason }),
          mutant: Option.none(),
        })
        continue
      }
      let status: Option.Option<MutantStatus> = Option.none()
      for (let i = 0; i < cases.length; i++) {
        const mutOutcome = runStep(m.definition, cases[i]!)
        if (!sameStepOutcome(stateSchema.ast, origOutcomes[i]!, mutOutcome, fidelity)) {
          status = Option.some(
            MutantStatus.Killed({
              killer: MutantKiller.Evaluation({
                envIndex: i,
                env: cases[i],
                original: origOutcomes[i],
                mutated: mutOutcome,
              }),
            }),
          )
          break
        }
      }
      if (Option.isNone(status) && options?.prove !== undefined) {
        status = yield* proveSurvivingTransition(
          stateSchema,
          transition,
          m.definition,
          Option.none(),
          m.id,
          options.prove,
          proofBudget,
        )
      }
      entries.push({
        id: m.id,
        kind: m.kind,
        location: m.location,
        description: m.description,
        status: Option.getOrElse(status, survivedPlain),
        mutant: Option.some(m),
      })
    }

    return buildMutantReport(baseline, entries, generated)
  })

/** Generate and classify all mutants of a `Machine` against a suite of `History` values. */
export const checkMachineMutants = <M extends History.AnyMachine, R = never>(
  machine: M,
  options: CheckMachineMutantsOptions<M, R>,
): Effect.Effect<MutantReport<M, M>, never, R> =>
  Effect.gen(function* () {
    const generated = mutantsOfMachine(machine, options)
    const runner = (options.runner ?? History.runner) as History.Runner<R>
    const normalized = options.histories.map(item =>
      isNamedHistory(item)
        ? { label: Option.fromUndefinedOr(item.label), history: item.history }
        : { label: Option.none<string>(), history: item },
    )

    const failedIndices: Array<number> = []
    const failedSet = new Set<number>()
    const warnings: Array<string> = []
    for (let i = 0; i < normalized.length; i++) {
      const ver = yield* History.verify(machine, normalized[i]!.history, runner, options)
      Match.valueTags(ver.run, {
        Agreed: () => {},
        Partial: ({ compared }) => {
          if (compared === 0) {
            warnings.push(`history #${i} was Partial with compared === 0 on original`)
          }
        },
        Differs: ({ entry }) => {
          failedIndices.push(i)
          failedSet.add(i)
          warnings.push(`history #${i} differed on original at entry ${String(entry)}`)
        },
        Incomparable: ({ entry }) => {
          warnings.push(
            `history #${i} answered a value that cannot be compared on original at entry ${entry}`,
          )
        },
        // Every mutant finds the same record, so this history says nothing of any.
        SpelledOtherwise: ({ detail }) => {
          failedIndices.push(i)
          failedSet.add(i)
          warnings.push(`history #${i} was not compared on original: ${detail}`)
        },
        Failed: ({ entry, reason }) => {
          failedIndices.push(i)
          failedSet.add(i)
          warnings.push(`history #${i} failed on original at entry ${entry} (${reason})`)
        },
        Exceeded: ({ budget, entry, limit, defaulted }) => {
          const which = defaulted ? `the default ${budget}` : budget
          warnings.push(
            `history #${i} exceeded ${which} budget (${limit}) on original at entry ${entry}`,
          )
        },
        Unsupported: ({ refusal }) => {
          warnings.push(`history #${i} unsupported on original (${refusal.kind}: ${refusal.id})`)
        },
        Missing: ({ arm }) => {
          warnings.push(`history #${i} references missing arm "${arm}" on original`)
        },
        OtherDefinitions: ({ arms }) => {
          warnings.push(
            `history #${i} not run on original: the runner was made from other definitions (${arms.join(', ')})`,
          )
        },
      })
    }
    const baseline: MutantBaseline = { ok: failedIndices.length === 0, failedIndices, warnings }
    const proofBudget = proofBudgetOf(options.prove)
    const entries: Array<MutantEntry<M, M>> = []

    for (const m of generated.mutants) {
      if (GeneratedMutant.$is('InvalidMutant')(m)) {
        entries.push({
          id: m.id,
          kind: m.kind,
          location: m.location,
          description: m.description,
          status: MutantStatus.Invalid<M>({ reason: m.reason }),
          mutant: Option.none(),
        })
        continue
      }
      let status: Option.Option<MutantStatus<M>> = Option.none()
      let incomparable: Option.Option<MutantStatus<M>> = Option.none()
      for (let i = 0; i < normalized.length; i++) {
        if (failedSet.has(i)) continue
        const item = normalized[i]!
        const ver = yield* History.verify(m.definition, item.history, runner, options)
        if (ver.run._tag === 'Incomparable') {
          const { entry } = ver.run
          incomparable = Option.orElse(incomparable, () =>
            Option.some(MutantStatus.Incomparable<M>({ index: i, label: item.label, entry })),
          )
        }
        const killedEntry: Option.Option<'start' | number> = Match.valueTags(ver.run, {
          Differs: ({ entry }) => Option.some(entry),
          Failed: ({ entry }) => Option.some(entry),
          Agreed: () => Option.none(),
          SpelledOtherwise: () => Option.none(),
          Partial: () => Option.none(),
          Incomparable: () => Option.none(),
          Exceeded: () => Option.none(),
          Unsupported: () => Option.none(),
          Missing: () => Option.none(),
          OtherDefinitions: () => Option.none(),
        })
        if (Option.isSome(killedEntry)) {
          status = Option.some(
            MutantStatus.Killed<M>({
              killer: MutantKiller.History<M>({
                index: i,
                label: item.label,
                history: item.history,
                entry: killedEntry.value,
                verification: ver,
              }),
            }),
          )
          break
        }
      }

      if (Option.isNone(status) && options.prove !== undefined) {
        const armTag = MutantLocation.$is('MachineArm')(m.location)
          ? Option.some(m.location.arm)
          : Option.none<string>()
        const origArm = Option.isSome(armTag) ? machine.transitions[armTag.value] : undefined
        const mutArm = Option.isSome(armTag) ? m.definition.transitions[armTag.value] : undefined
        if (Option.isSome(armTag) && isTransition(origArm) && isTransition(mutArm)) {
          status = yield* proveSurvivingTransition<unknown, unknown, unknown, unknown, M>(
            machine.stateSchema,
            origArm,
            mutArm,
            armTag,
            armTag.value,
            options.prove,
            proofBudget,
          )
        }
      }

      entries.push({
        id: m.id,
        kind: m.kind,
        location: m.location,
        description: m.description,
        status: Option.getOrElse(
          // What a proof says of it stands; that nothing killed it does not where a history stopped short.
          Option.filter(status, ({ _tag }) => _tag !== 'Survived').pipe(
            Option.orElse(() => incomparable),
            Option.orElse(() => status),
          ),
          () => survivedPlain<M>(),
        ),
        mutant: Option.some(m),
      })
    }

    return buildMutantReport(baseline, entries, generated)
  })
