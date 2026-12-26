/**
 * How many cases a bounded check really compared, for each part of the claim
 * it was asked about. A claim is named by its parts before anything runs: both
 * sides of an identity, each argument of a monotone operation, each reader
 * asked for, each send of a walk. A part no case compared is a claim nothing
 * was shown of, so it is not hidden by the parts beside it: the only way to a
 * `Counted`, which every answer that a claim holds is made from, is `settle`,
 * and it refuses while a part is empty.
 *
 * This is for a check that samples: its claim is about every case and it tries
 * some. A check that reads the whole of what it is given (`History.verify`,
 * `Journal.verify`) is not one. An empty history is complete, so it passes and
 * reports a count of 0; one that has steps, none of them compared, does not.
 */
import { Result } from 'effect'

/** Whether a count of cases is of any at all (NaN is not). */
export const comparedAny = (cases: number): boolean => cases > 0

/** A part of a claim that no case compared, and why that is no fault of the claim. */
export interface Excused<Part> {
  readonly part: Part
  readonly reason: string
}

/** A part of a claim that no case compared: its place among the parts, and what it is. */
export interface Untested<Part> {
  readonly at: number
  readonly part: Part
}

/**
 * The count of a claim no part of which is empty but the excused, and at least
 * one part of which was compared. Its class is not exported and its field is
 * private, so only `settle` makes one.
 */
class CountedCases<Part> {
  readonly #cases: ReadonlyArray<number>
  /** The parts no case compared, each with the reason it was excused for. */
  readonly excused: ReadonlyArray<Excused<Part>>
  constructor(cases: ReadonlyArray<number>, excused: ReadonlyArray<Excused<Part>>) {
    this.#cases = cases
    this.excused = excused
  }
  /** The cases compared, over every part. */
  get cases(): number {
    return this.#cases.reduce((sum, count) => sum + count, 0)
  }
}
export type Counted<Part> = CountedCases<Part>

/** The count of one claim. A part is named by its place: two parts of one name are two. */
export interface ClaimCount<Part> {
  /**
   * The parts as they were read when the claim was opened, to walk: reading the
   * caller's list again could walk others than the ones counted.
   */
  readonly parts: ReadonlyArray<Part>
  /** Count one case that compared the part at `at`. */
  readonly compared: (at: number) => void
  /** Say why the part at `at` may stay uncompared. It changes nothing where a case compares it. */
  readonly excuse: (at: number, reason: string) => void
  /** How many cases compared the part at `at`. */
  readonly casesOf: (at: number) => number
  /**
   * The count, where some part was compared and each other one is excused;
   * otherwise the parts no case compared. A claim of no parts compared nothing.
   */
  readonly settle: () => Result.Result<Counted<Part>, ReadonlyArray<Untested<Part>>>
}

/** Counts the cases compared for each of the parts one claim is made of. */
export const claimOf = <Part>(parts: ReadonlyArray<Part>): ClaimCount<Part> => {
  const named: ReadonlyArray<Part> = [...parts]
  const cases = named.map(() => 0)
  const reasons = new Map<number, string>()
  const known = (at: number): number => {
    const count = cases[at]
    if (count === undefined) {
      throw new Error(`[metakit] claimOf: the claim has ${named.length} parts, and none at ${at}`)
    }
    return count
  }
  return {
    parts: named,
    compared: at => {
      cases[at] = known(at) + 1
    },
    excuse: (at, reason) => {
      known(at)
      reasons.set(at, reason)
    },
    casesOf: known,
    settle: () => {
      const empty = named.flatMap((part, at) => (comparedAny(known(at)) ? [] : [{ at, part }]))
      const excused = empty.flatMap(({ at, part }) => {
        const reason = reasons.get(at)
        return reason === undefined ? [] : [{ part, reason }]
      })
      return empty.length < named.length && excused.length === empty.length
        ? Result.succeed(new CountedCases([...cases], excused))
        : Result.fail(empty)
    },
  }
}

/**
 * Whether a report over some claims passes: nothing failed and each claim was
 * compared in every part. A report asked of no claim has none to fail.
 */
export const passes = (
  failures: ReadonlyArray<unknown>,
  claims: ReadonlyArray<ClaimCount<unknown>>,
): boolean => failures.length === 0 && claims.every(claim => Result.isSuccess(claim.settle()))
