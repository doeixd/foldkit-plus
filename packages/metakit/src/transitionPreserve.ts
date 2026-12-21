/**
 * The closed internal transform algebra for `Transition` values: guard updates
 * (`withGuard`), root state-Schema rebinding (`rebindStateSchema`), lifting
 * (`liftTransitionParts`), and keyed-row placement (`assemblePlacedEach`).
 *
 * Every transform preserves live Schemas and sealed recorded admission by
 * construction through explicit fields, with no object spreads over existing
 * transitions and no unsealed `keeps.recorded` literals outside this boundary.
 */
import { Option, type Schema } from 'effect'
import type { Expr as ExprType } from './path.js'
import { assemble } from './transitionAssemble.js'
import {
  recorded,
  sealRecorded,
  type RecordedAdmission,
  type RecordedValueAdmission,
  type TransitionParts,
} from './transitionRecorded.js'
import type {
  EmitSpec,
  Owner,
  Transition,
  TransitionEnv,
  TransitionPostEnv,
  TransitionWrite,
  WriteEquation,
} from './transitionShape.js'

/** A copy of `transition` with a new guard `when`, preserving its admission, writes, emits and postcondition. */
export const withGuard = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  recorded<State, Input, Emit, Supplied, InputServices>({
    stateSchema: transition.stateSchema,
    inputSchema: transition.inputSchema,
    suppliedSchema: transition.suppliedSchema,
    carried: transition.carried,
    accepts: transition.accepts,
    keeps: transition.keeps,
    when,
    writes: transition.writes,
    emits: transition.emits,
    ensures: transition.ensures,
  })

/** Relocate sealed recorded state admission under `at`, keeping recorded input and supplied admission unchanged. */
export const shiftRecorded = (
  recordedAdmission: RecordedAdmission,
  at: ReadonlyArray<string>,
): RecordedAdmission => {
  if (at.length === 0 || Option.isNone(recordedAdmission.state)) return recordedAdmission
  const state = recordedAdmission.state.value
  return sealRecorded({
    input: recordedAdmission.input,
    supplied: recordedAdmission.supplied,
    state: Option.some({
      written: state.written.under(at),
      owners: state.owners.map(({ at: ownerAt, check }) => ({
        at: [...at, ...ownerAt],
        check,
      })),
    }),
  })
}

/** Reassemble `transition` with a new root `stateSchema` and `carried` owners, preserving sealed recorded obligations. */
export const rebindStateSchema = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  stateSchema: Option.Option<Schema.Codec<State, unknown, unknown, unknown>>,
  carried: ReadonlyArray<Owner>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  assemble<State, Input, Emit, Supplied, InputServices>({
    stateSchema,
    inputSchema: transition.inputSchema,
    suppliedSchema: transition.suppliedSchema,
    carried,
    when: transition.when,
    writes: transition.writes,
    emits: transition.emits,
    ensures: transition.ensures,
    keeps: transition.keeps,
  })

/**
 * Assemble a lifted transition from rewritten `parts`: where an outer state
 * Schema is present, re-assemble through `assemble` with shifted sealed
 * recorded admission; where none is present, shift the child's whole checks,
 * owners, variant checks and hold plans through `recorded`.
 */
export const liftTransitionParts = <Outer, Inner, Input, Emit, Supplied, InputServices>(
  transition: Transition<Inner, Input, Emit, Supplied, InputServices>,
  pathSegments: ReadonlyArray<string>,
  parts: Omit<TransitionParts<Outer, Input, Supplied, InputServices>, 'keeps'>,
  shiftedWrites: ReadonlyArray<TransitionWrite<Outer, Input, unknown, Supplied>>,
): Transition<Outer, Input, Emit, Supplied, InputServices> => {
  const shiftedRecorded = shiftRecorded(transition.keeps.recorded, pathSegments)
  if (Option.isNone(parts.stateSchema)) {
    return recorded<Outer, Input, Emit, Supplied, InputServices>({
      stateSchema: parts.stateSchema,
      inputSchema: parts.inputSchema,
      suppliedSchema: parts.suppliedSchema,
      carried: parts.carried,
      when: parts.when,
      emits: parts.emits,
      ensures: parts.ensures,
      accepts: transition.accepts,
      keeps: {
        input: transition.keeps.input,
        supplied: transition.keeps.supplied,
        written: Option.map(transition.keeps.written, written => written.under(pathSegments)),
        owners: transition.keeps.owners.map(({ at, check }) => ({
          at: [...pathSegments, ...at],
          check,
        })),
        recorded: shiftedRecorded,
      },
      writes: shiftedWrites,
    })
  }
  return assemble<Outer, Input, Emit, Supplied, InputServices>({
    stateSchema: parts.stateSchema,
    inputSchema: parts.inputSchema,
    suppliedSchema: parts.suppliedSchema,
    carried: parts.carried,
    when: parts.when,
    writes: parts.writes,
    emits: parts.emits,
    ensures: parts.ensures,
    keeps: { recorded: shiftedRecorded },
  })
}

/** Assemble a `Machine.each`-placed transition with its sealed projected input and supplied admission. */
export const assemblePlacedEach = <Outer>(parts: {
  readonly stateSchema: Option.Option<Schema.Codec<Outer, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly suppliedSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly carried: ReadonlyArray<Owner>
  readonly when: ExprType<TransitionEnv<Outer, unknown, unknown>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<Outer, unknown, unknown, unknown>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<
    ExprType<TransitionPostEnv<Outer, unknown, unknown>, boolean | null>
  >
  readonly recordedInput: Option.Option<RecordedValueAdmission>
  readonly recordedSupplied: Option.Option<RecordedValueAdmission>
}): Transition<Outer, unknown, unknown, unknown> => {
  const sealed = sealRecorded({
    input: parts.recordedInput,
    supplied: parts.recordedSupplied,
    state: Option.none(),
  })
  return assemble<Outer, unknown, unknown, unknown>({
    stateSchema: parts.stateSchema,
    inputSchema: parts.inputSchema,
    suppliedSchema: parts.suppliedSchema,
    carried: parts.carried,
    when: parts.when,
    writes: parts.writes,
    emits: parts.emits,
    ensures: parts.ensures,
    keeps: { recorded: sealed },
  })
}
