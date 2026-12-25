/**
 * Conformance (`@doeixd/metakit/conformance`): every primitive operator, over the
 * values that trip readers up, held to one answer.
 *
 * `checkOpSoundness` takes an operator and, for each choice of awkward
 * operands and of Schemas that admit them, compares what evaluation gives
 * with what partial evaluation, `Expr.judge` and the Tier 3 checker say: the
 * residual must evaluate alike with nothing, one operand or everything known,
 * a `True` of the judge or the checker must be true, the judge's `False`
 * false or null, or refused for its witness's reason, and the checker's
 * `False` false, an interval must hold it, and assuming what is so must not
 * be a contradiction.
 * `checkOpLowerings` holds the SQL lowerings and the solver to the same
 * answers through runners the caller passes. The operators and their operand
 * kinds are tables over `CoreOpId`, so a new primitive fails to compile until
 * it is covered here.
 */
import { Arbitrary, Effect, Match, Option, Result, Schema, Struct } from 'effect'
import { AbstractState, abstractOps } from './abstract/readers.js'
import * as Interval from './abstract/interval.js'
import { claimOf, type Excused } from './comparedCases.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { coreOps, evalNode, residualizeNode } from './build.js'
import { judgeNode } from './ops/judge.js'
import { kindOf } from './ops/kind.js'
import { sameAnswer } from './ops/sameAnswer.js'
import { checkFoldProperties } from './foldChecks.js'
import { folds } from './ops/folds.js'
import { foldProperties, writeProperties } from './properties.js'
import { checkProperties, type PropertyReport } from './propertyChecks.js'
import { checkWriteProperties, type WriteReport } from './writeChecks.js'
import {
  cases,
  fieldKey,
  operands,
  tally,
  type Expect,
  type OpReport,
} from './conformanceSamples.js'
import * as Verdict from './verdict.js'
import { nodeOf } from './term.js'

export { checkProperties, type PropertyFailure, type PropertyReport } from './propertyChecks.js'
export { checkFoldProperties } from './foldChecks.js'
export { checkWriteProperties, type WriteReport } from './writeChecks.js'
export { residualSettled, residualVerdict } from './residualJudge.js'
export type { OpFailure, OpReport, Read, Reader, UncomparedRead } from './conformanceSamples.js'
export {
  checkAllLowerings,
  checkOpLowerings,
  type LoweringOptions,
  type LoweringReport,
  type SqlRunner,
  type SqlStatement,
} from './conformanceLowerings.js'

/** `checkFoldProperties` of every fold, against what `foldProperties` declares of it. */
export const checkAllFoldProperties = (): ReadonlyArray<PropertyReport> =>
  Struct.keys(foldProperties).map(fold => checkFoldProperties(folds[fold], foldProperties[fold]))

/** `checkWriteProperties` of every way of writing, against what `writeProperties` lists of it. */
export const checkAllWriteProperties = (): ReadonlyArray<WriteReport> =>
  Struct.keys(writeProperties).map(way => checkWriteProperties(way, writeProperties[way]))

/**
 * Hold one operator to one answer over every awkward operand: null, an absent
 * key, NaN, an infinity, the ends of the safe range, a float, the empty string,
 * an astral character and text with a NUL, the empty array and arrays holding
 * null, NaN or a NUL, each under Schemas that pin it, bound it loosely or say
 * only its type. Throws for an operator this copy of MetaKit did not make:
 * every reader refuses one in the same words, so there is no answer to compare.
 */
export const checkOpSoundness = (op: Node.Op): OpReport => {
  const id = op.id
  const unknown = Node.unknownOp(op)
  if (unknown !== undefined) throw new Error(`[metakit] checkOpSoundness: ${unknown.detail}`)
  const checks = tally(id)
  const all = cases(op)
  const none = () => 'no choice of operands asked it'
  const unasked: Expect = () => {
    throw new Error(`[metakit] checkOpSoundness: ${id} is held to a read it was not asked for`)
  }
  const reads = {
    residual: checks.ask({ reader: 'residual', reads: 'the value of a residual' }, none),
    tier3: checks.ask({ reader: 'tier3', reads: 'what a state says' }, none),
    evaluation: all.some(({ chosen }) => chosen.some(sample => sample.absent))
      ? checks.ask({ reader: 'evaluation', reads: 'an absent key as null' }, none)
      : unasked,
    judge:
      op.returns === 'boolean'
        ? checks.ask(
            { reader: 'judge', reads: 'a verdict' },
            () => 'it decided no choice of operands',
          )
        : unasked,
  }
  for (const { chosen, fields, env, args, call } of all) {
    const concrete = evalNode(call, env)
    const expect = (reader: keyof typeof reads, holds: boolean, claim: string): void =>
      reads[reader](chosen, holds, claim)

    // What partial evaluation and the judge are given: nothing, everything, each operand
    // alone, and an absent key given as null rather than left out.
    const partials: Array<readonly [partial: Readonly<Record<string, unknown>>, known: string]> = [
      [{}, 'over an unknown environment'],
      [env, 'over the whole environment'],
    ]
    if (chosen.length > 1) {
      chosen.forEach((sample, index) => {
        if (Option.isNone(sample.schema) || sample.absent) return
        const key = fieldKey(index)
        partials.push([{ [key]: env[key] }, `with ${key} alone known`])
      })
    }
    const absent = chosen.flatMap((sample, index) => (sample.absent ? [fieldKey(index)] : []))
    if (absent.length > 0) {
      const nulled = { ...env, ...Object.fromEntries(absent.map(key => [key, null])) }
      expect(
        'evaluation',
        sameAnswer(evalNode(call, nulled), concrete),
        'an absent key given as null evaluates as one left out',
      )
      partials.push([nulled, 'with an absent key known as null'])
    }
    for (const [partial, known] of partials) {
      expect(
        'residual',
        sameAnswer(evalNode(residualizeNode(call, partial), env), concrete),
        `the residual ${known} evaluates as the call does`,
      )
      if (op.returns !== 'boolean') continue
      const verdict = judgeNode(call, partial)
      // It claims nothing where it does not decide.
      if (Verdict.isUnknown(verdict)) continue
      expect(
        'judge',
        !Verdict.isTrue(verdict) || concrete === true,
        `judged True ${known}, it is true`,
      )
      expect(
        'judge',
        !Verdict.isFalse(verdict) ||
          Option.isSome(verdict.witness) ||
          concrete === false ||
          concrete === null,
        `judged False ${known}, it is false or null`,
      )
      expect(
        'judge',
        !Verdict.isFalse(verdict) ||
          Option.match(verdict.witness, {
            onNone: () => true,
            onSome: refusal => sameAnswer(refusal, concrete),
          }),
        `judged False with a refusal ${known}, evaluation refuses for that reason`,
      )
    }

    /** What a state says of the operands is so of the environment. */
    const facts = (state: AbstractState, when: string): void => {
      chosen.forEach((sample, index) => {
        const arg = args[index]!
        const value = sample.value
        if (!Node.$is('Path')(arg)) return
        const known = state.nullness(arg)
        expect(
          'tier3',
          !Option.contains(known, true) || value === null,
          `${when}, x${index} is null`,
        )
        expect(
          'tier3',
          !Option.contains(known, false) || value !== null,
          `${when}, x${index} is not null`,
        )
        expect(
          'tier3',
          !state.hasValue(arg) || (value !== null && !Number.isNaN(value)),
          `${when}, x${index} has a value`,
        )
        if (typeof value === 'number' && !Number.isNaN(value)) {
          expect(
            'tier3',
            Interval.contains(state.evalInterval(arg), value),
            `${when}, x${index} lies in its interval`,
          )
        }
      })
    }

    const state = new AbstractState([call], fields)
    expect('tier3', state.propagate(), 'the Schemas of a real environment are satisfiable')
    facts(state, 'under the Schemas')
    expect(
      'tier3',
      !state.hasValue(call) || (concrete !== null && !Node.isRefusal(concrete)),
      'a call said to have a value has one',
    )
    const assumed = (truth: boolean): void => {
      const next = state.clone()
      if (truth) next.assume(call)
      else next.refute(call)
      const reachable = next.propagate()
      expect('tier3', reachable, `assuming the call ${truth} is not a contradiction`)
      if (reachable) facts(next, `assuming the call ${truth}`)
    }
    Match.valueTags(abstractOps[id], {
      Predicate: () => {
        const verdict = state.decide(call)
        expect(
          'tier3',
          !Verdict.isTrue(verdict) || concrete === true,
          'a call decided True is true',
        )
        expect(
          'tier3',
          !Verdict.isFalse(verdict) || concrete === false,
          'a call decided False is false',
        )
        if (typeof concrete === 'boolean') assumed(concrete)
      },
      // Text or an operand: what is checked of it is that a value said to be one is.
      Value: () => {},
      Term: () => {
        if (typeof concrete !== 'number') return
        expect(
          'tier3',
          Interval.contains(state.evalInterval(call), concrete),
          'the result lies in its interval',
        )
        expect(
          'tier3',
          !state.isIntNode(call) || Number.isInteger(concrete),
          'an integer term is an integer',
        )
      },
    })
  }
  return checks.report()
}

/** `checkOpSoundness` of every primitive. */
export const checkAllOps = (): ReadonlyArray<OpReport> =>
  Object.values(coreOps).map(checkOpSoundness)

/** `checkProperties` of every primitive, against what its descriptor declares of it. */
export const checkAllProperties = (): ReadonlyArray<PropertyReport> =>
  Struct.keys(coreOps).map(id =>
    checkProperties(coreOps[id], coreOps[id].properties, {
      arity: operands[id].length,
      resolve: other => coreOps[other],
    }),
  )

/**
 * Property-test Tier 2 partial evaluation soundness against Tier 1 evaluation:
 *   ∀ env ~ schema:
 *     eval(residualize(expr, mask(env)), env) === eval(expr, env)
 * and, for a boolean `expr`, where `judge` returns True or False, that is
 * what `eval` gives. The environments are drawn by `seed` (default 1), which
 * the report gives back to reproduce a mismatch. With none drawn, `checked` is
 * 0 and it is not `ok`. A judge that decided none of them, as it may, is
 * named in `uncompared` with the reason: `ok` then says nothing of its answers.
 */
export const checkResidualizeSoundness = <S extends Schema.Top, A>(
  expr: Expr.Expr<S['Type'], A>,
  schema: S,
  mask: (env: S['Type']) => Expr.PartialEnv<S['Type']>,
  options?: { readonly samples?: number; readonly seed?: number },
): {
  readonly ok: boolean
  readonly checked: number
  readonly seed: number
  readonly uncompared: ReadonlyArray<Excused<'residual' | 'judge'>>
  readonly mismatch?: {
    readonly env: S['Type']
    readonly full: Outcome<A>
    readonly residual: Outcome<A>
  }
} => {
  const node = nodeOf(expr)
  const seed = options?.seed ?? 1
  const arb = Arbitrary.schema(schema)
  const envs = Effect.runSync(Arbitrary.sampleEffect(arb, { count: options?.samples ?? 60, seed }))
  const judged = Option.exists(kindOf(node), kind => kind === 'boolean')
  const claim = claimOf<'residual' | 'judge'>(judged ? ['residual', 'judge'] : ['residual'])
  if (judged) claim.excuse(1, 'the judge decided none of the environments')
  const differs = (mismatch: {
    readonly env: S['Type']
    readonly full: Outcome<A>
    readonly residual: Outcome<A>
  }) => ({ ok: false, checked: claim.casesOf(0), seed, uncompared: [], mismatch })
  for (const env of envs) {
    const partial = mask(env)
    const full = Expr.evalResult(expr, env)
    const residual = Expr.evalResult(Expr.residualize(expr, partial), env)
    claim.compared(0)
    if (!sameOutcome(full, residual)) return differs({ env, full, residual })
    if (!judged) continue
    const v = judgeNode(node, partial)
    if (Verdict.isUnknown(v)) continue
    claim.compared(1)
    const holds = Result.isSuccess(full) && full.success === true
    // `True` says it holds; `False` that it does not: false or null with no
    // witness, refused for the witness's reason with one.
    const falseAgrees = (witness: Option.Option<Node.Refusal>): boolean =>
      Option.match(witness, {
        onNone: () => Result.isSuccess(full) && !holds,
        onSome: refusal => Result.isFailure(full) && sameAnswer(refusal, full.failure),
      })
    if ((Verdict.isTrue(v) && !holds) || (Verdict.isFalse(v) && !falseAgrees(v.witness))) {
      return differs({ env, full, residual })
    }
  }
  return Result.match(claim.settle(), {
    onSuccess: ({ excused }) => ({
      ok: true,
      checked: claim.casesOf(0),
      seed,
      uncompared: excused,
    }),
    onFailure: untested => ({
      ok: false,
      checked: claim.casesOf(0),
      seed,
      uncompared: untested.map(({ part }) => ({ part, reason: 'no environment was drawn' })),
    }),
  })
}

/** What evaluation gave: a value, null, or the refusal. */
export type Outcome<A> = Result.Result<A | null, Node.Refusal>

/** Two outcomes that are one answer: equal values, or refusals for one reason. */
export const sameOutcome = <A>(left: Outcome<A>, right: Outcome<A>): boolean =>
  sameAnswer(
    Result.match(left, { onSuccess: value => value, onFailure: refusal => refusal }),
    Result.match(right, { onSuccess: value => value, onFailure: refusal => refusal }),
  )

export {
  bundleVectors,
  slotProblem,
  type BundleOutcome,
  type BundleVector,
  type EmittedRecord,
  type Scalar,
} from './conformanceVectors.js'

export {
  checkOperation,
  lawObligations,
  type OperationReport,
  type ParityRunner,
} from './operationChecks.js'

export { valuesForSchema, type ValuesOptions, type ValuesReport } from './conformanceValues.js'

export {
  CalibrationOutcome,
  EXPR_MUTANT_KINDS,
  GeneratedMutant,
  MUTANT_KINDS,
  MutantKiller,
  MutantLocation,
  MutantStatus,
  TRANSITION_MUTANT_KINDS,
  type CalibrationEntry,
  type CalibrationKindSummary,
  type CalibrationReport,
  type ExprMutantKind,
  type InvalidMutant,
  type Mutant,
  type MutantBaseline,
  type MutantEntry,
  type MutantGenerateOptions,
  type MutantKind,
  type MutantKindCounts,
  type MutantReport,
  type MutantSet,
  type MutantSummary,
  type TransitionMutantKind,
} from './mutantKinds.js'
export { mutantsOfExpr, mutantsOfNode, type NodeMutateOptions } from './mutantExpr.js'
export { mutantsOfTransition } from './mutantTransition.js'
export { mutantsOfMachine } from './mutantMachine.js'
export { proveExprEquivalent, proveTransitionEquivalent } from './mutantEquivalence.js'
export {
  checkExprMutants,
  checkMachineMutants,
  checkTransitionMutants,
  type CheckMachineMutantsOptions,
  type CheckTransitionMutantsOptions,
  type MutantProveOptions,
  type NamedHistory,
  type TransitionCase,
} from './mutantReport.js'
export { calibrateLawRuns } from './mutantCalibrate.js'
export {
  checkMachineMigration,
  type MachineMigrationCheckOptions,
  type MachineMigrationReport,
  type MigrationArmReport,
  type MigrationCounterexample,
  type MigrationRoute,
} from './conformanceMigration.js'
