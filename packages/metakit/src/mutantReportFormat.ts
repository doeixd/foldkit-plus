/**
 * Report aggregation and status formatting for `mutantReport.ts`.
 */
import { Option } from 'effect'
import { comparedAny } from './comparedCases.js'
import type * as History from './history.js'
import { safeJsonStringify } from './valueJson.js'
import * as Verdict from './verdict.js'
import {
  emptyByKind,
  MutantKiller,
  MutantStatus,
  type MutantBaseline,
  type MutantEntry,
  type MutantKind,
  type MutantKindCounts,
  type MutantReport,
  type MutantSet,
  type MutantSummary,
} from './mutantKinds.js'

const historyAt = (index: number, label: Option.Option<string>, entry: 'start' | number): string =>
  `history #${index}${Option.match(label, { onNone: () => '', onSome: l => ` "${l}"` })} @ ${String(entry)}`

const formatStatusLine = <M extends History.AnyMachine>(status: MutantStatus<M>): string =>
  MutantStatus.$match(status, {
    Killed: ({ killer }) =>
      MutantKiller.$match(killer, {
        History: ({ index, label, entry }) => `KILLED (${historyAt(index, label, entry)})`,
        Proof: ({ arm }) =>
          `KILLED (proof${Option.match(arm, { onNone: () => '', onSome: a => ` ${a}` })})`,
        Evaluation: ({ envIndex, env, original, mutated }) =>
          `KILLED (eval #${envIndex} env=${safeJsonStringify(env, 0)} orig=${safeJsonStringify(original, 0)} mut=${safeJsonStringify(mutated, 0)})`,
      }),
    Equivalent: () => 'EQUIVALENT',
    Invalid: ({ reason }) => `INVALID (${reason})`,
    Incomparable: ({ index, label, entry }) => `INCOMPARABLE (${historyAt(index, label, entry)})`,
    Survived: ({ distinguishingWitness, equivalenceUnknown }) => {
      const parts: Array<string> = ['SURVIVED']
      if (Option.isSome(distinguishingWitness)) {
        parts.push(`witness=${safeJsonStringify(distinguishingWitness.value, 0)}`)
      }
      if (Option.isSome(equivalenceUnknown)) {
        parts.push(`unknown=${equivalenceUnknown.value}`)
      }
      return parts.join(' ')
    },
  })

/** Assemble a `MutantReport` with counts, score, and redaction-safe `format()`. */
export const buildMutantReport = <Def, M extends History.AnyMachine = History.AnyMachine>(
  baseline: MutantBaseline,
  entries: ReadonlyArray<MutantEntry<Def, M>>,
  generated: Pick<MutantSet<unknown>, 'truncated' | 'skippedByCap' | 'seed'>,
): MutantReport<Def, M> => {
  const byKind = emptyByKind()
  let killed = 0
  let equivalent = 0
  let invalid = 0
  let incomparable = 0
  let survived = 0
  for (const entry of entries) {
    const bucket = byKind[entry.kind]
    MutantStatus.$match(entry.status, {
      Killed: () => {
        killed++
        bucket.killed++
      },
      Equivalent: () => {
        equivalent++
        bucket.equivalent++
      },
      Invalid: () => {
        invalid++
        bucket.invalid++
      },
      Incomparable: () => {
        incomparable++
        bucket.incomparable++
      },
      Survived: () => {
        survived++
        bucket.survived++
      },
    })
  }
  const judged = killed + survived
  const summary: MutantSummary = {
    total: entries.length,
    killed,
    equivalent,
    invalid,
    incomparable,
    survived,
    truncated: generated.truncated,
    skippedByCap: generated.skippedByCap,
    seed: generated.seed,
    score: comparedAny(judged) ? Option.some(killed / judged) : Option.none(),
  }
  const format = (): string => {
    const lines: Array<string> = [
      `Baseline: ${baseline.ok ? 'OK' : `FAILED (indices: ${baseline.failedIndices.join(', ')})`}`,
      ...baseline.warnings.map(w => `  warning: ${w}`),
      `Summary: total=${summary.total} killed=${summary.killed} equivalent=${summary.equivalent} invalid=${summary.invalid} incomparable=${summary.incomparable} survived=${summary.survived} score=${Option.match(summary.score, { onNone: () => 'none', onSome: score => `${(score * 100).toFixed(1)}%` })}${summary.truncated ? ` (capped: kept ${summary.total} of ${summary.total + summary.skippedByCap} mutants, a sample drawn with seed ${summary.seed})` : ''}`,
    ]
    for (const entry of entries) {
      lines.push(`  [${entry.id}] ${formatStatusLine(entry.status)} — ${entry.description}`)
    }
    return lines.join('\n')
  }
  return {
    baseline,
    entries,
    summary,
    byKind: byKind as Readonly<Record<MutantKind, MutantKindCounts>>,
    format,
  }
}

/** Map an equivalence prover verdict to `Equivalent` (`True`) or `Survived` (`False`/`Unknown`). */
export const classifyEquivalenceVerdict = <M extends History.AnyMachine>(
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
): MutantStatus<M> =>
  Verdict.isTrue(verdict)
    ? MutantStatus.Equivalent<M>({ proof: verdict })
    : Verdict.isFalse(verdict)
      ? MutantStatus.Survived<M>({
          distinguishingWitness: verdict.witness,
          equivalenceUnknown: Option.none(),
        })
      : MutantStatus.Survived<M>({
          distinguishingWitness: Option.none(),
          equivalenceUnknown: Option.some(verdict.reason),
        })
