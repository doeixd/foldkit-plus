/**
 * How many cases a bounded check really compared, for each claim it was asked
 * about. A check that compared none has shown nothing, so none of them answers
 * that its claim holds: every walk, law, probe and property check reads its
 * count here (`Temporal.WalkResult.Held` refuses a count of none).
 *
 * This is for a check that samples: its claim is about every case and it tries
 * some. A check that reads the whole of what it is given (`History.verify`,
 * `Journal.verify`) is not one. An empty history is complete, so it passes and
 * reports a count of 0; one that has steps, none of them compared, does not.
 */

/** Whether a claim compared over `cases` cases was tested at all. */
export const comparedAny = (cases: number): boolean => cases > 0

/** The cases compared for each claim of one check. */
export interface ComparedCases<Claim> {
  /** Count one case that compared `claim`. */
  readonly compared: (claim: Claim) => void
  /** The claims no case compared, in the order they were given. */
  readonly untested: () => ReadonlyArray<Claim>
}

/** Counts the cases compared for each of `claims`. */
export const comparedCases = <Claim>(claims: Iterable<Claim>): ComparedCases<Claim> => {
  const cases = new Map<Claim, number>(Array.from(claims, claim => [claim, 0]))
  return {
    compared: claim => cases.set(claim, (cases.get(claim) ?? 0) + 1),
    untested: () => [...cases].flatMap(([claim, count]) => (comparedAny(count) ? [] : [claim])),
  }
}
