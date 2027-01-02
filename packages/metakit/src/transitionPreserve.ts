/**
 * The closed internal transform algebra for `Transition` values: every
 * change to one that exists goes through here, so its obligations (the
 * checks of its input, supplied values and state, and what each write must
 * find) are carried by construction. Each transform checks its source's
 * obligations are ones a trusted producer sealed (`ownTransition`,
 * `authenticRecorded`) before it reads or runs one, so none can turn a
 * carrier a caller wrote into a sealed one.
 */
import { Option, type Schema } from 'effect'
import type { Expr as ExprType } from './path.js'
import type { Authentic } from './made.js'
import { ownTransition } from './transitionMade.js'
import {
  authenticValue,
  produced,
  type RecordedAdmission,
  type RecordedParts,
  type RecordedValueAdmission,
  sealRecorded,
  sealWrite,
  type TransitionParts,
} from './transitionRecorded.js'
import { ownSchema } from './schemaOwn.js'
import { assemble } from './transitionReassemble.js'
import type {
  EmitSpec,
  Keeps,
  Owner,
  Transition,
  TransitionEnv,
  TransitionPostEnv,
  TransitionWrite,
  WriteEquation,
  WrittenStage,
} from './transitionShape.js'

/**
 * `source` with the parts `changes` names replaced and every other kept, its
 * admission always. Only `ownTransition` gives a source, so a transform that does
 * not ask it does not compile.
 */
export const remade = <State, Input, Emit, Supplied, InputServices>(
  source: Authentic<Transition<State, Input, Emit, Supplied, InputServices>>,
  changes: Partial<Omit<RecordedParts<State, Input, Supplied, InputServices>, 'accepts'>>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  produced<State, Input, Emit, Supplied, InputServices>({
    stateSchema: changes.stateSchema ?? source.stateSchema,
    inputSchema: changes.inputSchema ?? source.inputSchema,
    suppliedSchema: changes.suppliedSchema ?? source.suppliedSchema,
    carried: changes.carried ?? source.carried,
    accepts: source.accepts,
    keeps: changes.keeps ?? source.keeps,
    when: changes.when ?? source.when,
    writes: changes.writes ?? source.writes,
    emits: changes.emits ?? source.emits,
    ensures: changes.ensures ?? source.ensures,
  })

const keepsWith = (keeps: Keeps, written: Keeps['written']): Keeps => ({
  input: keeps.input,
  supplied: keeps.supplied,
  written,
  owners: keeps.owners,
  recorded: keeps.recorded,
})

/** `transition` with a new guard `when`; its admission, writes, emits and postcondition are kept. */
export const withGuard = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  remade(ownTransition(transition), { when })

/** `transition` as a proof reads it: another postcondition and, where given, a narrower guard over a contract's own Schemas. */
export const withProofView = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  view: Pick<RecordedParts<State, Input, Supplied, InputServices>, 'ensures'> &
    Partial<
      Pick<
        RecordedParts<State, Input, Supplied, InputServices>,
        'inputSchema' | 'suppliedSchema' | 'when'
      >
    >,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  remade(ownTransition(transition), {
    ...view,
    ...(view.inputSchema && { inputSchema: Option.map(view.inputSchema, ownSchema) }),
    ...(view.suppliedSchema && { suppliedSchema: Option.map(view.suppliedSchema, ownSchema) }),
  })

/** `transition` whose step keeps no Schema of its state after the writes, for a witness of the state its `Written` stage refused. */
export const withoutStateChecks = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const source = ownTransition(transition)
  return remade(source, {
    stateSchema: Option.none(),
    carried: [],
    keeps: keepsWith(source.keeps, Option.none()),
  })
}

/** `transition` whose `Written` stage tells `seen` each candidate it checked and what it answered. */
export const watchingWritten = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  seen: (candidate: unknown, answer: ReturnType<WrittenStage['check']>) => void,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const source = ownTransition(transition)
  const written = Option.map(source.keeps.written, stage => ({
    copy: stage.copy,
    under: stage.under,
    check: (...given: Parameters<WrittenStage['check']>) => {
      const answer = stage.check(...given)
      seen(given[1], answer)
      return answer
    },
  }))
  return remade(source, { keeps: keepsWith(source.keeps, written) })
}

/** Reassemble `transition` with a new root `stateSchema` and `carried` owners, keeping its recorded admission. */
export const rebindStateSchema = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  stateSchema: Option.Option<Schema.Codec<State, unknown, unknown, unknown>>,
  carried: ReadonlyArray<Owner>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const source = ownTransition(transition)
  return assemble<State, Input, Emit, Supplied, InputServices>({
    stateSchema,
    inputSchema: source.inputSchema,
    suppliedSchema: source.suppliedSchema,
    carried,
    when: source.when,
    writes: source.writes,
    emits: source.emits,
    ensures: source.ensures,
    keeps: source.keeps,
  })
}

const ownersUnder = (owners: Keeps['owners'], path: ReadonlyArray<string>): Keeps['owners'] =>
  owners.map(({ at, check }) => ({ at: [...path, ...at], check }))

/** The recorded admission of a child lifted to `path`: its state's moves there, its input's and supplied values' stay. */
const recordedUnder = (
  admission: RecordedAdmission,
  path: ReadonlyArray<string>,
): RecordedAdmission => ({
  input: admission.input,
  supplied: admission.supplied,
  state: Option.map(admission.state, ({ written, owners }) => ({
    written: written.under(path),
    owners: ownersUnder(owners, path),
  })),
})

/**
 * The child `source` lifted to `path`, from its rewritten `parts`. Where an
 * outer state Schema is present it is assembled, with the child's recorded
 * admission moved under `path`; where none is, the child's own checks,
 * owners, variant checks and hold plans are moved there.
 */
export const liftTransitionParts = <Outer, Inner, Input, Emit, Supplied, InputServices>(
  source: Authentic<Transition<Inner, Input, Emit, Supplied, InputServices>>,
  path: ReadonlyArray<string>,
  parts: Omit<TransitionParts<Outer, Input, Supplied, InputServices>, 'keeps'>,
  shiftedWrites: ReadonlyArray<TransitionWrite<Outer, Input, unknown, Supplied>>,
): Transition<Outer, Input, Emit, Supplied, InputServices> => {
  const { stateSchema, inputSchema, suppliedSchema, carried, when, emits, ensures } = parts
  const moved = sealRecorded(recordedUnder(source.keeps.recorded, path))
  if (Option.isSome(stateSchema)) {
    return assemble<Outer, Input, Emit, Supplied, InputServices>({
      stateSchema,
      inputSchema,
      suppliedSchema,
      carried,
      when,
      emits,
      ensures,
      writes: shiftedWrites.map(write => sealWrite(write, moved)),
      keeps: { recorded: moved },
    })
  }
  return produced<Outer, Input, Emit, Supplied, InputServices>({
    stateSchema,
    inputSchema,
    suppliedSchema,
    carried,
    when,
    emits,
    ensures,
    writes: shiftedWrites,
    accepts: source.accepts,
    keeps: {
      input: source.keeps.input,
      supplied: source.keeps.supplied,
      written: Option.map(source.keeps.written, written => written.under(path)),
      owners: ownersUnder(source.keeps.owners, path),
      recorded: moved,
    },
  })
}

/** Assemble a `Machine.each`-placed transition with its projected input and authenticated supplied admission. */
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
    supplied: authenticValue(parts.recordedSupplied),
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
