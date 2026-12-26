/**
 * Counts what a reader declines (plan §9.3 row 80): goals the reference
 * shows false on a generated environment that the reader left `Unknown`, by
 * the kind of its obligation, so a test can hold the count on its seed to a
 * ceiling written beside the reason for its kind. To measure, run the test
 * with `MEASURE_DECLINED=1`: each count is printed and passes.
 */
import { Option } from 'effect'
import { expect } from 'vitest'
import { Verdict } from '@doeixd/metakit'

/**
 * A kind of decline a ceiling holds. `budget`, the reader's time, is not one:
 * it moves with the machine (row 80), so it is counted apart.
 */
export type DeclinedKind = Exclude<Verdict.Obligation['kind'], 'budget'>

/** For each kind a test expects, its ceiling and why the reader cannot decide those goals. */
export type Ceilings = { readonly [K in DeclinedKind]?: readonly [ceiling: number, why: string] }

/**
 * Kinds that which counterexample the solver picks, or how long it took to
 * pick it, can move on the same seed (Z3 may pick another on another run or
 * Node; a second ask cut short leaves the first one standing). Their count is
 * held only from above, by the most any run has given.
 */
const pickedBySolver: ReadonlySet<string> = new Set<DeclinedKind>([
  'opaque',
  'unreplayed',
  'nonlinear',
])

export const declined = () => {
  const counts: Partial<Record<DeclinedKind, number>> = {}
  const unnamed: Array<string> = []
  // The first goal declined of each kind, to show beside its count.
  const firsts = new Map<string, string>()
  let outOfTime = 0
  const seen: Array<readonly [verdict: Verdict.Verdict<unknown>, label: string]> = []
  return {
    /** Each answer it saw, in order. */
    seen: (): ReadonlyArray<readonly [verdict: Verdict.Verdict<unknown>, label: string]> => seen,
    /** The reference shows the goal false; `verdict` is the reader's answer about it. */
    saw: (verdict: Verdict.Verdict<unknown>, label: string): void => {
      seen.push([verdict, label])
      Verdict.match(verdict, {
        True: () => {},
        False: () => {},
        Unknown: ({ reason, obligation }) =>
          Option.match(obligation, {
            onNone: () => {
              unnamed.push(`a decline of no named kind (${reason}): ${label}`)
            },
            onSome: ({ kind }) => {
              if (kind === 'budget') {
                outOfTime++
                return
              }
              counts[kind] = (counts[kind] ?? 0) + 1
              if (!firsts.has(kind)) firsts.set(kind, `${reason}\n${label}`)
            },
          }),
      })
    },
    counts: (): Readonly<Record<string, number>> => ({
      ...counts,
      ...(unnamed.length > 0 ? { unnamed: unnamed.length } : {}),
      ...(outOfTime > 0 ? { budget: outOfTime } : {}),
    }),
    /**
     * What breaks row 80: each decline of no named kind, whatever the ceilings;
     * each kind past its ceiling (a kind left out has a ceiling of 0); and each
     * kind below its ceiling, which must come down in the same commit, unless
     * the solver's pick moves it. An ask that ran out of time hides one decline
     * at most, of any kind, so each lets a count be one lower and no more.
     */
    against: (ceilings: Ceilings): ReadonlyArray<string> => {
      if (process.env['MEASURE_DECLINED']) {
        console.log(
          'MEASURED',
          expect.getState().currentTestName,
          JSON.stringify({ ...counts, unnamed, budget: outOfTime }),
          JSON.stringify(Object.fromEntries(firsts)),
        )
        return []
      }
      const ceilingOf = (kind: string) => Object.entries(ceilings).find(([each]) => each === kind)
      const countOf = (kind: string) =>
        Object.entries(counts).find(([each]) => each === kind)?.[1] ?? 0
      const over = Object.entries(counts).flatMap(([kind, count]) => {
        const [ceiling, why] = ceilingOf(kind)?.[1] ?? [0, 'none expected']
        return count > ceiling
          ? [`${kind}: ${count} > ${ceiling} (${why}); the first: ${firsts.get(kind)}`]
          : []
      })
      const under = Object.entries(ceilings).flatMap(([kind, [ceiling]]) => {
        const most = countOf(kind) + outOfTime
        return !pickedBySolver.has(kind) && most < ceiling
          ? [`${kind}: ${most} < ${ceiling}: lower the ceiling to ${most}`]
          : []
      })
      return [...unnamed.slice(0, 5), ...over, ...under]
    },
  }
}

/** One count over a sweep run in parts, as if it had seen what each of `parts` saw. */
export const declinedInAll = (parts: ReadonlyArray<ReturnType<typeof declined>>) => {
  const all = declined()
  for (const part of parts) for (const [verdict, label] of part.seen()) all.saw(verdict, label)
  return all
}
