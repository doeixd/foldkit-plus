/**
 * Counts what a reader declines (plan §9.3 row 80): goals the reference
 * shows false on a generated environment that the reader left `Unknown`, by
 * the kind of its obligation, so a test can hold the count on its seed to a
 * ceiling written beside the reason for each kind. To measure a ceiling,
 * run the test with `MEASURE_DECLINED=1`: each count is printed and passes.
 */
import { Option } from 'effect'
import { Verdict } from '@doeixd/metakit'

/** Why a reader left a goal `Unknown`: its obligation's kind, or `unnamed` where it gave none. */
export type DeclinedKind = Verdict.Obligation['kind'] | 'unnamed'

export const kindOf = (verdict: Verdict.Verdict<unknown>): Option.Option<DeclinedKind> =>
  Verdict.match(verdict, {
    True: () => Option.none(),
    False: () => Option.none(),
    Unknown: ({ obligation }) =>
      Option.some(
        Option.match(obligation, {
          onNone: (): DeclinedKind => 'unnamed',
          onSome: ({ kind }): DeclinedKind => kind,
        }),
      ),
  })

export const declined = () => {
  const counts: Partial<Record<DeclinedKind, number>> = {}
  const examples: Array<string> = []
  return {
    /** The reference shows the goal false; `verdict` is the reader's answer about it. */
    saw: (verdict: Verdict.Verdict<unknown>, label: string): void =>
      Option.match(kindOf(verdict), {
        onNone: () => {},
        onSome: kind => {
          counts[kind] = (counts[kind] ?? 0) + 1
          if (examples.length < 3) examples.push(`${kind}: ${label}`)
        },
      }),
    counts: (): Readonly<Partial<Record<DeclinedKind, number>>> => counts,
    /** Each kind whose count passes its ceiling (a kind left out of `ceilings` has a ceiling of 0), with examples. */
    over: (ceilings: Readonly<Partial<Record<DeclinedKind, number>>>): ReadonlyArray<string> => {
      if (process.env['MEASURE_DECLINED']) {
        console.log('MEASURED', JSON.stringify(counts), JSON.stringify(ceilings))
        return []
      }
      const passed = Object.entries(counts).flatMap(([kind, count]) => {
        const ceiling = Object.entries(ceilings).find(([each]) => each === kind)?.[1] ?? 0
        return count > ceiling ? [`${kind}: ${count} > ${ceiling}`] : []
      })
      return passed.length === 0 ? [] : [...passed, ...examples]
    },
  }
}
