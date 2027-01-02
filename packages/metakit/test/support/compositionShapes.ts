/**
 * The composition shapes (row 270 I, rule 44): each a pair of features and
 * the value that crosses between them, starting from every crossing a W11
 * cold build broke (the triage table of `docs/design/metakit-DOGFOOD.md`).
 * Row 78's shapes (`src/conformanceShapes.ts`) are single inputs to one
 * reader; these are one feature's output handed to another with no
 * annotation, which single-feature fixtures did not reach. A generated test
 * takes a row by its key, draws it from the row's literal values, and counts
 * it (`shapeCounts`), so it fails on a row drawn zero times. A crossing a
 * build or a review breaks is added here before it is fixed (rule 42).
 *
 * Nothing in `src` reads this table, so it lives beside the tests.
 */
import { BigDecimal, DateTime } from 'effect'

export const compositionShapes = {
  /**
   * A row keyed by a composite `Key.by` key, written by a step whose observed
   * writes keep a derived view (`Visible`'s kept fold) up to date. Build 7:
   * `Kept.deltasFromObserved` matched the decoded key, not the encoded one,
   * and the view went stale (`ce7be63ef`).
   */
  compositeKeyObservedKept: {
    label: 'a composite Key.by key through observed writes into a kept view',
    features: ['Arr.keyed with Key.by', 'Machine.stepObserved into Kept'],
    tenants: ['acme', 'beta'],
    numbers: [1, 2, 3],
    cents: [0, 5, 7, -3],
  },
  /**
   * A `Schema.Redacted` input written into a redacted state field, kept from
   * one version of a machine to the next. Build 12: `Migration.keep` called the
   * identical redacted places a flow into a plain target (`820527c64`).
   */
  redactedMigration: {
    label: 'a redacted field on both sides of a migration',
    features: ['Schema.Redacted', 'Migration.keep'],
    memos: ['memo', 'SECRET_5519'],
  },
  /**
   * A redacted input read by a step, then a journal checkpoint, then more
   * steps, verified. Build 12: `Journal.verify` reported a checkpoint
   * mismatch after a step it skipped as redacted (`88df18fd1`).
   */
  redactedCheckpoint: {
    label: 'a redacted field across a journal checkpoint',
    features: ['Schema.Redacted', 'Journal.checkpoint and Journal.verify'],
    memos: ['memo', 'SECRET_5519'],
    amounts: [1, 250, 60_000],
  },
  /**
   * A record expression chosen by `Expr.when`, `Opt.getOrElse` or `Opt.map`,
   * then written into by `Rec.with`. Build 2: the record's Schema was lost
   * through the combinator and `Rec.with` threw at definition (`28f84197c`;
   * row 270 J1 moved the Schema onto the expression, `6e6ae4a2e`).
   */
  recordThroughCombinator: {
    label: 'a record through Expr.when, Opt.getOrElse and Opt.map into Rec.with',
    features: ['Rec.with', 'Expr.when / Opt.getOrElse / Opt.map'],
    addresses: [
      { city: 'Portland', zip: ' 97201 ' },
      { city: 'Seattle', zip: '98101' },
      { city: '', zip: '' },
    ],
  },
  /**
   * `DateTime.Utc` and `BigDecimal` held in a state a step writes and copies.
   * Build 13: `Transition.step` refused `Schema.DateTimeUtc` as unreadable
   * while evaluation read it (`bdbcf0663`).
   */
  effectDataInStep: {
    label: 'DateTime.Utc and BigDecimal in a stepped state',
    features: ['Schema.DateTimeUtc and Schema.BigDecimal', 'Transition.step'],
    times: [
      DateTime.makeUnsafe('1970-01-01T00:00:00.000Z'),
      DateTime.makeUnsafe('2026-06-15T12:30:00.000Z'),
      DateTime.makeUnsafe('9999-12-31T23:59:59.999Z'),
    ],
    amounts: [
      BigDecimal.make(0n, 0),
      BigDecimal.make(150n, 2),
      BigDecimal.make(-1n, 30),
      BigDecimal.make(123456789012345678901234567890n, 4),
    ],
  },
  /**
   * A state Schema with a root `Expr.refine` invariant handed to the step,
   * `Compile.machine` and `Pairs.commutes`. Builds 4 and 13: `Compile.machine`
   * refused the machine and `Pairs.commutes` answered `Unknown` on disjoint
   * writes.
   */
  refinedRootSchema: {
    label: 'a refined root Schema into Compile.machine and Pairs.commutes',
    features: ['Expr.refine at the root', 'Compile.machine and Pairs.commutes'],
    states: [
      { lo: 0, hi: 0, note: '' },
      { lo: 1, hi: 5, note: 'x' },
      { lo: -3, hi: 9, note: 'n' },
    ],
  },
  /**
   * A keyed list handed to `Machine.each` by its Path, keyed by a composite
   * `Key.by` key and by one field. Build 12: the Schema form took a composite
   * key the Path form refused; `Machine.each` refuses a composite key by name
   * in both, and lifts a one-field key's child step.
   */
  compositeKeyEach: {
    label: 'a composite-key list into Machine.each by Path',
    features: ['Arr.keyed with Key.by', 'Machine.each'],
    ids: ['a', 'b', 'c'],
    counts: [0, 1, 41],
  },
} as const
