/** What `Journal.verify` reports of a log, and whether a report is a pass. */
import type { Option } from 'effect'
import type { Skipped, VerificationRun } from './historyVerdict.js'
import type { SegmentIdentity } from './journalChoose.js'
import type {
  BoundaryFailure,
  JournalFoldError,
  SegmentBoundary,
  StreamId,
  StructuralRoute,
} from './journalTypes.js'

/** What running a segment's commands again gave. */
export type SegmentRun =
  | VerificationRun
  /** No one machine to run it with (`SegmentIdentity`). */
  | { readonly _tag: 'NotRun' }
  /** The runner says it was made from other definitions of these arms than the machine's, or does not say. */
  | { readonly _tag: 'OtherDefinitions'; readonly arms: ReadonlyArray<string> }
  /** The state Schema refuses the start the segment holds. */
  | { readonly _tag: 'StartRefused'; readonly at: ReadonlyArray<string> }
  /** An entry whose command its arm's Schemas refuse, or whose writes give no state. */
  | {
      readonly _tag: 'NotDecodable'
      readonly entry: number
      readonly reason: 'invalid-command' | JournalFoldError['reason']
      readonly at: ReadonlyArray<string>
    }

/** What was found of one segment. */
export interface SegmentVerifyReport {
  readonly segmentIndex: number
  readonly baseRevision: number
  readonly verification: { readonly identity: SegmentIdentity; readonly run: SegmentRun }
  /** Where in the machine the first differing entry ran. */
  readonly route: Option.Option<StructuralRoute>
}

/** A start nothing before it in the log could be compared with. */
export interface GivenStart {
  readonly segmentIndex: number
  readonly boundary: SegmentBoundary['_tag']
}

/** What was found of a whole log. */
export interface JournalVerifyReport {
  readonly stream: StreamId
  readonly boundaryFailures: ReadonlyArray<BoundaryFailure>
  /** The first retained segment's start, and each migration's: the log's own word is all there is for them. */
  readonly givenStarts: ReadonlyArray<GivenStart>
  readonly segments: ReadonlyArray<SegmentVerifyReport>
  readonly totalCompared: number
  readonly totalSkipped: Skipped
}

/**
 * Whether a log is, throughout, what its machine gives: no boundary failed, no
 * start is a migration's, and in every segment each entry was run again, by
 * the definitions it pins, and agreed at `full` fidelity. A segment with a
 * skipped entry does not pass.
 *
 * A stream with no entries passes with `totalCompared: 0`: there is nothing to
 * run, and its start was held to the state Schema, its boundaries and hashes
 * to the segments before them, and its pins to the machine.
 */
export const passed = (report: JournalVerifyReport): boolean =>
  report.boundaryFailures.length === 0 &&
  report.segments.length > 0 &&
  report.givenStarts.every(({ boundary }) => boundary !== 'Migration') &&
  report.segments.every(
    ({ verification: { identity, run } }) =>
      identity._tag === 'Pinned' && run._tag === 'Agreed' && run.fidelity === 'full',
  )
