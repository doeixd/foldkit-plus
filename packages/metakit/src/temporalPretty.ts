/**
 * `Temporal.pretty`: an `explore` or `reach` answer as text. A witness prints
 * with `History.pretty`'s step printer, its values through the machine's
 * codecs or withheld; the walk's `stats` print as a summary (counts, whether
 * a bound cut the walk, inputs per arm, dead ends, phase coverage), never
 * dumped. It prints the answer the walk gave and judges nothing again.
 */
import { Match, Option } from 'effect'
import { show } from './exprShow.js'
import { runLines, showPlace, valuePrinter, type ValuePrinter } from './historyPretty.js'
import type { AnyMachine, WitnessClaim } from './historyTypes.js'
import type { ExploreResult, ExploreStats, ReachResult } from './temporalExploreTypes.js'

const claimText = (claim: WitnessClaim<AnyMachine>, values: ValuePrinter): string =>
  Match.valueTags(claim, {
    StateInvariant: ({ at }) => `the state Schema at ${showPlace(at, values)}`,
    Ensures: ({ arm }) => `${arm}'s ensures`,
    Predicate: ({ expr }) => `the invariant ${show(expr)}`,
  })

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

const summaryLines = (
  stats: ExploreStats<AnyMachine>,
  values: ValuePrinter,
  /** Where the walk stopped by itself (a defect, a target), so no bound is what ended it. */
  stoppedAt: Option.Option<string>,
): ReadonlyArray<string> => {
  const inputs = stats.inputs.map(arm =>
    Option.isSome(arm.arbitraryError)
      ? `no input of ${arm.tag} could be drawn`
      : arm.exhaustive
        ? `every input of ${arm.tag} was enumerated (${arm.candidates})`
        : `${plural(arm.candidates, 'input')} of ${arm.tag} drawn`,
  )
  const lines = [
    `  It visited ${plural(stats.statesVisited, 'state')} and evaluated ${plural(stats.stepsEvaluated, 'step')} to depth ${stats.maxDepthReached} (seed ${stats.seed}).`,
    Option.match(stoppedAt, {
      onSome: where => `  The walk stopped at ${where}.`,
      onNone: () =>
        stats.exhausted
          ? '  Nothing cut the walk: it ran out of states before any bound.'
          : '  A bound (maxDepth, maxStates or maxSteps) cut the walk: states lie beyond it.',
    }),
    ...(inputs.length === 0 ? [] : [`  Inputs: ${inputs.join('; ')}.`]),
  ]
  const first = stats.deadEnds[0]
  if (first !== undefined) {
    lines.push(
      `  ${plural(stats.deadEnds.length, 'dead end')} (states no arm leaves); the first:`,
      ...runLines(first.trace.start, first.trace.entries, values).map(line => `  ${line}`),
    )
  }
  if (Option.isSome(stats.phaseCoverage)) {
    const { covered, uncovered, total } = stats.phaseCoverage.value
    const missing = uncovered.map(edge => `${edge.phase.name} → ${edge.to.name} (${edge.message})`)
    lines.push(
      `  Phase edges: ${covered.length} of ${total} declared taken${missing.length === 0 ? '' : `; not taken: ${missing.join(', ')}`}.`,
    )
  }
  return lines
}

/**
 * An `explore` or `reach` answer as text. Given `machine`, values print
 * through its Schemas; without it, every value is withheld.
 */
export const pretty = (
  result: ExploreResult<AnyMachine> | ReachResult<AnyMachine>,
  machine?: AnyMachine,
): string => {
  const values = valuePrinter(Option.fromUndefinedOr(machine))
  return Match.valueTags(result, {
    Reached: ({ history, depth, stats }) => [
      `Temporal.reach reached the target in ${plural(depth, 'step')}.`,
      '',
      ...runLines(history.start, history.entries, values),
      '',
      ...summaryLines(stats, values, Option.some('the target')),
    ],
    Unreached: ({ stats }) => [
      'Temporal.reach did not reach the target.',
      '',
      ...summaryLines(stats, values, Option.none()),
    ],
    Defect: ({ witness, stats }) => {
      const claim = claimText(witness.claim, values)
      const steps = witness.entries.length
      return [
        `Temporal.explore found a defect: a run of ${plural(steps, 'step')} from ${witness.reached ? "the machine's start" : 'a start it was given'} breaks ${claim}.`,
        '',
        ...runLines(witness.start, witness.entries, values),
        `             ${claim} is broken after step ${steps}`,
        '',
        '  The walk is breadth first, so no shorter run among the inputs it tried breaks it.',
        ...summaryLines(stats, values, Option.some('this defect')),
      ]
    },
    StartDefect: ({ start, invariantIndex, stats }) => [
      `Temporal.explore found a defect at a start: invariant (${invariantIndex + 1}) is not true there.`,
      '',
      `  start      ${values.state(start)}`,
      '',
      ...summaryLines(stats, values, Option.some('this defect')),
    ],
    Unknown: ({ stats }) => [
      'Temporal.explore found no defect (Unknown: a walk states only what it visited).',
      '',
      ...summaryLines(stats, values, Option.none()),
    ],
  }).join('\n')
}
