/**
 * Pass-law calibration helper (`calibrateLawRuns`) for MetaKit targets.
 *
 * Lowers each mutant through a `SyncPass` or `SyncPipeline` while running
 * `Law.runs` against the original definition's reference evaluator, verifying
 * that each reaching `MutantKind` is caught at least once.
 */
import { Match, Option, Result } from 'effect'
import { claimOf } from './comparedCases.js'
import type { PassMeta } from './passes/error.js'
import * as Law from './passes/laws.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import {
  CalibrationOutcome,
  GeneratedMutant,
  MUTANT_KINDS,
  type CalibrationEntry,
  type CalibrationKindSummary,
  type CalibrationReport,
  type GeneratedMutant as GeneratedMutantType,
  type Mutant,
  type MutantKind,
} from './mutantKinds.js'

const normalizePass = <In, Tree, E>(
  pass: Pass.SyncPass<In, Tree, E> | Pipeline.SyncPipeline<In, Tree, E>,
): Pass.SyncPass<In, Tree, E> =>
  Match.valueTags(pass, {
    SyncPass: p => p,
    SyncPipeline: pipeline => {
      const last = pipeline.passes[pipeline.passes.length - 1]
      const meta: PassMeta = last?.meta ?? { id: 'pipeline', version: 1 }
      return Pass.sync<In, Tree, E>({
        id: meta.id,
        version: meta.version,
        kind: last?.kind ?? 'lower',
        run: input => Pipeline.runSync(pipeline, input),
      })
    },
  })

/**
 * Calibrate `Law.runs` for `pass` by lowering each mutant in `mutants` and
 * comparing execution against `original`'s reference evaluator.
 */
export const calibrateLawRuns = <Def, In, Tree, E, Env, Answer>(spec: {
  readonly original: Def
  readonly mutants: ReadonlyArray<GeneratedMutantType<Def>>
  readonly pass: Pass.SyncPass<In, Tree, E> | Pipeline.SyncPipeline<In, Tree, E>
  readonly toCases: (def: Def) => ReadonlyArray<Law.Case<In, Env>>
  readonly reference: (original: Def, input: In, env: Env) => Answer
  readonly execute: (tree: Tree, env: Env) => Answer
  readonly equal?: (expected: Answer, actual: Answer) => boolean
  readonly notReaching?: (mutant: Mutant<Def>) => Option.Option<string>
}): CalibrationReport => {
  const basePass = normalizePass(spec.pass)
  const origCases = spec.toCases(spec.original)
  const indexedCases: ReadonlyArray<Law.Case<number, Env>> = origCases.map((c, index) => ({
    input: index,
    envs: c.envs,
  }))
  const entries: Array<CalibrationEntry> = []

  for (const m of spec.mutants) {
    const outcome: CalibrationOutcome = GeneratedMutant.$match(m, {
      InvalidMutant: invalid => CalibrationOutcome.Invalid({ reason: invalid.reason }),
      Mutant: valid => {
        const notReachingReason =
          spec.notReaching === undefined ? Option.none<string>() : spec.notReaching(valid)
        if (Option.isSome(notReachingReason)) {
          return CalibrationOutcome.NotReaching({ reason: notReachingReason.value })
        }
        const mutCases = spec.toCases(valid.definition)
        if (mutCases.length !== origCases.length) {
          throw new Error(
            `[metakit] calibrateLawRuns: toCases returned ${mutCases.length} cases for mutant "${valid.id}", expected ${origCases.length}`,
          )
        }
        const wrappedPass = Pass.sync<number, Tree, E>({
          id: basePass.meta.id,
          version: basePass.meta.version,
          kind: basePass.kind,
          run: index => basePass.run(mutCases[index]!.input),
        })
        const res = Law.runs({
          pass: wrappedPass,
          cases: indexedCases,
          reference: (index, env) => spec.reference(spec.original, origCases[index]!.input, env),
          execute: spec.execute,
          ...(spec.equal === undefined ? {} : { equal: spec.equal }),
        })
        return Result.match(res, {
          onFailure: problem =>
            Match.valueTags(problem, {
              LawFailure: failure => CalibrationOutcome.Caught({ failure }),
              UncheckedLaw: ({ declined }) =>
                declined > 0
                  ? CalibrationOutcome.Declined({ declined })
                  : CalibrationOutcome.Missed({ checked: 0 }),
            }),
          onSuccess: ({ checked }) => CalibrationOutcome.Missed({ checked }),
        })
      },
    })
    entries.push({
      id: m.id,
      kind: m.kind,
      location: m.location,
      description: m.description,
      outcome,
    })
  }

  const buckets = new Map<
    MutantKind,
    {
      caught: number
      declined: number
      notReaching: number
      invalid: number
      missed: number
      notReachingReason: Option.Option<string>
    }
  >()
  for (const entry of entries) {
    let b = buckets.get(entry.kind)
    if (b === undefined) {
      b = {
        caught: 0,
        declined: 0,
        notReaching: 0,
        invalid: 0,
        missed: 0,
        notReachingReason: Option.none(),
      }
      buckets.set(entry.kind, b)
    }
    CalibrationOutcome.$match(entry.outcome, {
      Caught: () => {
        b.caught++
      },
      Declined: () => {
        b.declined++
      },
      NotReaching: ({ reason }) => {
        b.notReaching++
        if (Option.isNone(b.notReachingReason)) b.notReachingReason = Option.some(reason)
      },
      Invalid: () => {
        b.invalid++
      },
      Missed: () => {
        b.missed++
      },
    })
  }

  const byKind: Array<CalibrationKindSummary> = []
  for (const kind of MUTANT_KINDS) {
    const b = buckets.get(kind)
    if (b !== undefined) byKind.push({ kind, ...b })
  }

  // Each kind is a part: caught at least once, or excused where no mutant of it reaches the pass.
  const claim = claimOf(byKind)
  for (const [at, k] of byKind.entries()) {
    for (let caught = 0; caught < k.caught; caught++) claim.compared(at)
    if (Option.isSome(k.notReachingReason) && k.declined + k.invalid + k.missed === 0) {
      claim.excuse(at, k.notReachingReason.value)
    }
  }
  const ok = Result.isSuccess(claim.settle())

  const format = (): string => {
    const lines: Array<string> = [
      `Calibration [${basePass.meta.id}@${basePass.meta.version}]: ${ok ? 'OK' : 'FAILED'} (${entries.length} mutants, ${byKind.length} kinds)`,
    ]
    for (const k of byKind) {
      const nr = Option.match(k.notReachingReason, {
        onNone: () => '',
        onSome: r => ` (${r})`,
      })
      lines.push(
        `  ${k.kind}: caught=${k.caught} declined=${k.declined} notReaching=${k.notReaching} invalid=${k.invalid} missed=${k.missed}${nr}`,
      )
    }
    if (byKind.every(k => k.caught === 0)) {
      lines.push('  no mutant was caught, so nothing of the law was calibrated')
    }
    return lines.join('\n')
  }

  return { pass: basePass.meta, entries, byKind, ok, format }
}
