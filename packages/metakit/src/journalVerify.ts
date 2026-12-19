/**
 * Cross-segment journal verification (`Journal.verify`, `Journal.verifyDecoded`,
 * `Journal.passed`) with boundary integrity checks, taint threading, and exact
 * step/evaluation budget accounting.
 */
import { Effect, Match, Option, Redacted, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { astAtWritePath, hashAny } from './historyEncode.js'
import { childElementAst, childFieldAst, isNullOrRedacted, isRedactedAst } from './historyEscape.js'
import { isValidWritePlace } from './historyFlow.js'
import { buildHistoryValueCodec, WIRE_REDACTED_ID } from './historyRedact.js'
import { runner as referenceRunner } from './historyRunner.js'
import type {
  AnyMachine,
  Decoded,
  RecordedData,
  Runner,
  Skipped,
  StateOf,
  Verification,
  VerifyBudget,
} from './historyTypes.js'
import { verifySegment } from './historyVerify.js'
import { stopStringPathAtRedacted } from './historyWire.js'
import {
  clearTaintForWrites,
  encodeForCompare,
  findDiffPlaces,
  passed as historyPassed,
  pathKey,
  sameInMemoryRedacted,
  writeTargetPaths,
} from './historyWitness.js'
import type { DecodedJournalEnvelope } from './journalCodec.js'
import { routeOf } from './journalOps.js'
import { normalizeRedactedMarkers } from './journalRedactNormalize.js'
import { JournalStore } from './journalStore.js'
import type {
  JournalNotFoundError,
  JournalStoreError,
  SegmentBoundary,
  StreamId,
  StructuralRoute,
} from './journalTypes.js'
import { readerOf } from './loweredTable.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { rebuilt } from './schemaRebuild.js'
import { Segment } from './storedPath.js'
import { applyObserved, observedPlanOf } from './transitionObserve.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { checkerOf, WholeFailure } from './wholeCheck.js'
import { mapOf } from './wholeCheckForms.js'

/** Cross-segment boundary integrity failure detected during `Journal.verify`. */
export type BoundaryFailure =
  | { readonly _tag: 'InitialHasPrevious'; readonly segmentIndex: number }
  | {
      readonly _tag: 'IndexDiscontinuity'
      readonly segmentIndex: number
      readonly expected: number
    }
  | {
      readonly _tag: 'RevisionDiscontinuity'
      readonly segmentIndex: number
      readonly expected: number
      readonly actual: number
    }
  | { readonly _tag: 'PreviousHashMismatch'; readonly segmentIndex: number }
  | {
      readonly _tag: 'CheckpointStateMismatch'
      readonly segmentIndex: number
      readonly places: ReadonlyArray<ReadonlyArray<string>>
    }
  | {
      readonly _tag: 'InstallMismatch'
      readonly segmentIndex: number
      readonly reason: 'invalid-write-place' | 'write-failed' | 'invalid-state' | 'state-mismatch'
      readonly at: ReadonlyArray<string>
    }
  | {
      readonly _tag: 'UnverifiedMigration'
      readonly segmentIndex: number
      readonly reason: 'no-migration-proof' | 'schema-pin-mismatch'
    }

/** Per-segment verification result inside `JournalVerifyReport`. */
export interface SegmentVerifyReport<M extends AnyMachine> {
  readonly segmentIndex: number
  readonly baseRevision: number
  readonly verification: Verification<M>
  /** Recursive structural route of the first differing entry, when applicable. */
  readonly route: Option.Option<StructuralRoute>
}

/** Full cross-segment verification report for a journal stream or decoded envelope. */
export interface JournalVerifyReport<M extends AnyMachine> {
  readonly stream: StreamId
  readonly boundaryFailures: ReadonlyArray<BoundaryFailure>
  readonly segments: ReadonlyArray<SegmentVerifyReport<M>>
  readonly totalCompared: number
  readonly totalSkipped: Skipped
}

interface VerifiableSegment<M extends AnyMachine> {
  readonly index: number
  readonly baseRevision: number
  readonly endRevision: number
  readonly boundary: SegmentBoundary
  readonly recorded: RecordedData<M>
}

const isExactRedactedMarker = (value: unknown): boolean =>
  isPlainRecord(value) &&
  Object.keys(value).length === 1 &&
  Object.hasOwn(value, '_id') &&
  value._id === WIRE_REDACTED_ID

const containsRedactedValue = (value: unknown, ast: SchemaAST.AST | undefined): boolean => {
  if (Redacted.isRedacted(value)) return true
  if (value === null || typeof value !== 'object') return false
  const curAst = ast !== undefined && SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isExactRedactedMarker(value)) {
    return curAst === undefined || isRedactedAst(curAst) || Option.isSome(isNullOrRedacted(curAst))
  }
  if (Option.isOption(value)) {
    const innerAst = curAst !== undefined ? Option.getOrUndefined(optionInner(curAst)) : undefined
    return Option.isSome(value) && containsRedactedValue(value.value, innerAst)
  }
  if (Array.isArray(value)) {
    return value.some((item, i) =>
      containsRedactedValue(item, curAst !== undefined ? childElementAst(curAst, i) : undefined),
    )
  }
  if (value instanceof Map) {
    const mf = curAst !== undefined ? Option.getOrUndefined(mapOf(curAst)) : undefined
    for (const [k, v] of value.entries()) {
      if (containsRedactedValue(k, mf?.key) || containsRedactedValue(v, mf?.value)) return true
    }
    return false
  }
  if (value instanceof Set) {
    const elAst = curAst !== undefined ? childElementAst(curAst, 0) : undefined
    for (const item of value) {
      if (containsRedactedValue(item, elAst)) return true
    }
    return false
  }
  const reader = readerOf(value)
  if (reader !== undefined) {
    const rowAst = curAst !== undefined ? childElementAst(curAst, 0) : undefined
    // cast: `readerOf` returns a `TableReader` only for vouched `KeyedTable` / `Keyed` instances
    return reader.rows(value as never).some(row => containsRedactedValue(row, rowAst))
  }
  for (const key of Object.keys(value)) {
    const childAst = curAst !== undefined ? childFieldAst(curAst, key) : undefined
    if (containsRedactedValue((value as Record<string, unknown>)[key], childAst)) return true
  }
  return false
}

const writeContainsRedacted = (stateAst: SchemaAST.AST, w: ObservedWrite): boolean => {
  if (w.kind === 'path' || w.kind === 'membership') {
    return containsRedactedValue(w.value, astAtWritePath(stateAst, w.path))
  }
  if (w.kind === 'keyed-field') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    const fieldAst = rowAst !== undefined ? childFieldAst(rowAst, w.field) : undefined
    return containsRedactedValue(w.value, fieldAst)
  }
  if (w.kind === 'keyed-insert') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    return containsRedactedValue(w.value, rowAst)
  }
  return false
}

const toStringPath = (
  ast: import('effect').SchemaAST.AST,
  segments: ReadonlyArray<Segment>,
): ReadonlyArray<string> =>
  stopSegmentsAtRedacted(ast, segments).map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) =>
        typeof name === 'symbol' ? (Symbol.keyFor(name) ?? name.description ?? '') : name,
      Index: ({ index }) => String(index),
      Key: ({ key }) => String(key),
    }),
  )

const verifySegments = <M extends AnyMachine, R = never>(
  stream: StreamId,
  segments: ReadonlyArray<VerifiableSegment<M>>,
  machine: M,
  options: { readonly budget: VerifyBudget; readonly runner?: Runner<R> },
): Effect.Effect<JournalVerifyReport<M>, never, R> =>
  Effect.gen(function* () {
    const runner = (options.runner ?? referenceRunner) as Runner<R>
    const stateAst = machine.stateSchema.ast
    const stateCodecRes = buildHistoryValueCodec(machine.stateSchema, 'state')
    const stateCodec = Result.isSuccess(stateCodecRes) ? stateCodecRes.success : undefined
    const wholeCheck = checkerOf(rebuilt(machine.stateSchema))
    const obsPlan = observedPlanOf(machine.stateSchema)

    const foldRecordedState = (recorded: RecordedData<M>): Option.Option<StateOf<M>> => {
      let state = normalizeRedactedMarkers(recorded.start, stateAst)
      for (const entry of recorded.entries) {
        if (entry.outcome._tag !== 'Admitted') continue
        const { writes } = entry.outcome
        if (!writes.every(w => isValidWritePlace(stateAst, w))) return Option.none()
        try {
          state = normalizeRedactedMarkers(
            applyObserved(state, writes, { plan: obsPlan }),
            stateAst,
          )
        } catch {
          return Option.none()
        }
        if (Result.isFailure(wholeCheck(state))) return Option.none()
      }
      return Option.some(state)
    }

    const boundaryFailures: Array<BoundaryFailure> = []
    const reports: Array<SegmentVerifyReport<M>> = []
    let totalCompared = 0
    const totalSkipped = { rejected: 0, redacted: 0, tainted: 0 }

    let remainingSteps = options.budget.steps
    let remainingEvaluations = options.budget.evaluations
    let activeTaint = new Set<string>()
    let prevFinalState: StateOf<M> | undefined

    for (let k = 0; k < segments.length; k++) {
      const seg = segments[k]!
      const pushRevDisc = (expected: number, actual: number): void => {
        boundaryFailures.push({
          _tag: 'RevisionDiscontinuity',
          segmentIndex: seg.index,
          expected,
          actual,
        })
      }
      const expectedEnd = seg.baseRevision + seg.recorded.entries.length
      if (seg.endRevision !== expectedEnd) pushRevDisc(expectedEnd, seg.endRevision)

      if (k === 0) {
        Match.valueTags(seg.boundary, {
          Initial: () => {
            if (Option.isSome(seg.recorded.previous)) {
              boundaryFailures.push({ _tag: 'InitialHasPrevious', segmentIndex: seg.index })
            }
            if (seg.index !== 0) {
              boundaryFailures.push({
                _tag: 'IndexDiscontinuity',
                segmentIndex: seg.index,
                expected: 0,
              })
            }
            if (seg.baseRevision !== 0) pushRevDisc(0, seg.baseRevision)
          },
          Migration: b => {
            if (b.toStateSchema !== seg.recorded.pins.stateSchema) {
              boundaryFailures.push({
                _tag: 'UnverifiedMigration',
                segmentIndex: seg.index,
                reason: 'schema-pin-mismatch',
              })
            }
          },
          Checkpoint: () => {},
          Installed: () => {},
        })
      } else {
        const prev = segments[k - 1]!
        if (seg.index !== prev.index + 1) {
          boundaryFailures.push({
            _tag: 'IndexDiscontinuity',
            segmentIndex: seg.index,
            expected: prev.index + 1,
          })
        }

        Match.valueTags(seg.boundary, {
          Initial: () => pushRevDisc(0, seg.baseRevision),
          Checkpoint: () => {
            if (seg.baseRevision !== prev.endRevision)
              pushRevDisc(prev.endRevision, seg.baseRevision)
          },
          Installed: () => {
            if (seg.baseRevision !== prev.endRevision + 1) {
              pushRevDisc(prev.endRevision + 1, seg.baseRevision)
            }
          },
          Migration: b => {
            if (seg.baseRevision !== prev.endRevision + 1) {
              pushRevDisc(prev.endRevision + 1, seg.baseRevision)
            }
            const pinMismatch =
              b.fromStateSchema !== prev.recorded.pins.stateSchema ||
              b.toStateSchema !== seg.recorded.pins.stateSchema
            boundaryFailures.push({
              _tag: 'UnverifiedMigration',
              segmentIndex: seg.index,
              reason: pinMismatch ? 'schema-pin-mismatch' : 'no-migration-proof',
            })
          },
        })

        const prevHashRes = yield* hashAny(machine, prev.recorded as Decoded<M>).pipe(Effect.result)
        if (
          Result.isFailure(prevHashRes) ||
          Option.isNone(seg.recorded.previous) ||
          seg.recorded.previous.value !== prevHashRes.success
        ) {
          boundaryFailures.push({ _tag: 'PreviousHashMismatch', segmentIndex: seg.index })
        }

        if (prevFinalState !== undefined) {
          const prevState = prevFinalState
          Match.valueTags(seg.boundary, {
            Initial: () => {},
            Migration: () => {},
            Checkpoint: () => {
              const normPrev = normalizeRedactedMarkers(prevState, stateAst)
              const normStart = normalizeRedactedMarkers(seg.recorded.start, stateAst)
              const prevWire = encodeForCompare(stateCodec, normPrev)
              const startWire = encodeForCompare(stateCodec, normStart)
              if (prevWire !== startWire || !sameInMemoryRedacted(normPrev, normStart)) {
                boundaryFailures.push({
                  _tag: 'CheckpointStateMismatch',
                  segmentIndex: seg.index,
                  places: findDiffPlaces(normPrev, normStart, stateAst),
                })
              }
            },
            Installed: ({ writes }) => {
              let validPlaces = true
              for (const w of writes) {
                if (!isValidWritePlace(stateAst, w)) {
                  boundaryFailures.push({
                    _tag: 'InstallMismatch',
                    segmentIndex: seg.index,
                    reason: 'invalid-write-place',
                    at: stopStringPathAtRedacted(stateAst, w.path),
                  })
                  validPlaces = false
                  break
                }
              }
              if (!validPlaces) return

              let installedState: StateOf<M>
              try {
                installedState = applyObserved(prevState, writes, { plan: obsPlan })
              } catch {
                boundaryFailures.push({
                  _tag: 'InstallMismatch',
                  segmentIndex: seg.index,
                  reason: 'write-failed',
                  at: stopStringPathAtRedacted(stateAst, writes[0]?.path ?? []),
                })
                return
              }

              const normInstalled = normalizeRedactedMarkers(installedState, stateAst)
              const checked = wholeCheck(normInstalled)
              if (Result.isFailure(checked)) {
                const at = WholeFailure.$match(checked.failure, {
                  Invalid: ({ at: segs }) => toStringPath(stateAst, segs),
                  Unreadable: ({ at: segs }) => toStringPath(stateAst, segs),
                  Unavailable: () => [] as ReadonlyArray<string>,
                })
                boundaryFailures.push({
                  _tag: 'InstallMismatch',
                  segmentIndex: seg.index,
                  reason: 'invalid-state',
                  at,
                })
                return
              }

              const normStart = normalizeRedactedMarkers(seg.recorded.start, stateAst)
              const instWire = encodeForCompare(stateCodec, normInstalled)
              const startWire = encodeForCompare(stateCodec, normStart)
              if (instWire !== startWire || !sameInMemoryRedacted(normInstalled, normStart)) {
                const places = findDiffPlaces(normInstalled, normStart, stateAst)
                boundaryFailures.push({
                  _tag: 'InstallMismatch',
                  segmentIndex: seg.index,
                  reason: 'state-mismatch',
                  at: places[0] ?? [],
                })
              }

              clearTaintForWrites(activeTaint, writes)
              for (const w of writes) {
                if (writeContainsRedacted(stateAst, w)) {
                  for (const p of writeTargetPaths([w])) activeTaint.add(pathKey(p))
                }
              }
            },
          })
        }
      }

      const segRes = yield* verifySegment(machine, seg.recorded as Decoded<M>, runner, {
        budget: { steps: remainingSteps, evaluations: remainingEvaluations },
        initialTaint: activeTaint,
      })

      remainingSteps = Math.max(0, remainingSteps - segRes.stepsUsed)
      remainingEvaluations = Math.max(0, remainingEvaluations - segRes.evaluationsUsed)
      activeTaint = new Set(segRes.finalTaint)
      prevFinalState = segRes.finalState

      const { run } = segRes.verification
      let route: Option.Option<StructuralRoute> = Option.none()
      Match.valueTags(run, {
        Agreed: ({ compared }) => {
          totalCompared += compared
        },
        Partial: ({ compared, skipped }) => {
          totalCompared += compared
          totalSkipped.rejected += skipped.rejected
          totalSkipped.redacted += skipped.redacted
          totalSkipped.tainted += skipped.tainted
          if (skipped.redacted > 0 || skipped.tainted > 0) {
            const folded = foldRecordedState(seg.recorded)
            if (Option.isSome(folded)) prevFinalState = folded.value
          }
        },
        Differs: ({ entry }) => {
          if (typeof entry === 'number') {
            const recEntry = seg.recorded.entries[entry]
            if (recEntry !== undefined && recEntry.command._tag === 'Sent') {
              route = Option.some(routeOf(machine, recEntry.command))
            }
          }
        },
        Unsupported: () => {},
        Missing: () => {},
        Exceeded: () => {},
        Failed: () => {},
      })

      reports.push({
        segmentIndex: seg.index,
        baseRevision: seg.baseRevision,
        verification: segRes.verification,
        route,
      })
    }

    return {
      stream,
      boundaryFailures,
      segments: reports,
      totalCompared,
      totalSkipped,
    }
  })

/** Verify a persisted journal stream in `JournalStore` against `machine`. */
export const verify = <M extends AnyMachine, R = never>(
  stream: StreamId,
  machine: M,
  options: {
    readonly budget: VerifyBudget
    readonly runner?: Runner<R>
    readonly fromSegment?: number
  },
): Effect.Effect<
  JournalVerifyReport<M>,
  JournalNotFoundError | JournalStoreError,
  JournalStore | R
> =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const snapshot = yield* store.read(stream)
    const slice =
      options.fromSegment === undefined
        ? snapshot.segments
        : snapshot.segments.filter(seg => seg.index >= options.fromSegment!)
    return yield* verifySegments(
      stream,
      slice as ReadonlyArray<VerifiableSegment<M>>,
      machine,
      options,
    )
  })

/** Verify an unbranded `DecodedJournalEnvelope` without installing it into a store. */
export const verifyDecoded = <M extends AnyMachine, R = never>(
  envelope: DecodedJournalEnvelope<M>,
  machine: M,
  options: {
    readonly budget: VerifyBudget
    readonly runner?: Runner<R>
  },
): Effect.Effect<JournalVerifyReport<M>, never, R> =>
  verifySegments(envelope.stream, envelope.segments, machine, options)

/** Strict check: zero boundary failures AND every verified segment passed (`Pinned` + `Agreed` at `full` fidelity). */
export const passed = <M extends AnyMachine>(report: JournalVerifyReport<M>): boolean =>
  report.boundaryFailures.length === 0 &&
  report.segments.length > 0 &&
  report.segments.every(seg => historyPassed(seg.verification))
