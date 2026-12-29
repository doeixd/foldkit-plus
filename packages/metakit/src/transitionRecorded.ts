/**
 * A `Transition` from parts whose records are already worked out: the check
 * of its input and supplied values (`accepts`), the whole checks its Schemas
 * owe (`keeps`) and what the state must hold for each write to go (`variant`). `assemble` (`transitionAssemble.ts`)
 * works the records out from the Schemas and builds through this; a trusted
 * loader (`Interpreter.load`) builds through it from a definition's records,
 * so the page that loads holds no Schema reader.
 */
import { Option, Pipeable, Result, type Schema } from 'effect'
import { isEffectAst } from './effectValue.js'
import { isAuthentic, made, type Authentic } from './made.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import { descriptorOf, facts, freeze, marks, ownKeys } from './platform.js'
import { type Node, ownNode } from './nodeTree.js'
import { nodeOf } from './term.js'
import { FORGED } from './transitionMade.js'
import { bindDestination, destinationOf } from './transitionEmit.js'
import type {
  Accepts,
  EmitSpec,
  Keeps,
  NoSupplied,
  Owner,
  Transition,
  TransitionEnv,
  TransitionPostEnv,
  TransitionWrite,
  WriteEquation,
  WrittenStage,
} from './transitionShape.js'

/** Internal aliases for `Keeps['recorded']`, kept off `transitionShape.ts` so `transition.ts` does not add public root types. */
export type RecordedAdmission = Keeps['recorded']
export type RecordedValueAdmission = Option.Option.Value<RecordedAdmission['input']>

/** What a `Transition` is made of, before `assemble` records what its step reads of the Schemas. */
export interface TransitionParts<State, Input, Supplied = NoSupplied, InputServices = unknown> {
  readonly stateSchema: Option.Option<Schema.Codec<State, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<Input, unknown, InputServices, InputServices>>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly carried: ReadonlyArray<Owner>
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
  /** Recorded admission from an existing transition being reassembled or transformed. */
  readonly keeps?: Pick<Keeps, 'recorded'>
}

/** `term` itself, once it is found to be one this copy made; throws for any other value. */
const ownTerm = <T extends { readonly node: Node }>(term: T): T => {
  nodeOf(term)
  return term
}

/** What a transition prints as, with `String` and where Node inspects it. */
function printed(this: {
  readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
}): string {
  return `Transition(${this.writes.map(w => Path.format(w.target)).join(', ')})`
}

/** Shared prototype giving every `Transition` Effect `Pipeable` and `Inspectable` support. */
const transitionProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
    readonly emits: ReadonlyArray<{ readonly tag: string }>
  }) {
    return {
      _id: 'metakit/Transition',
      writes: this.writes.map(w => Path.format(w.target)),
      emits: this.emits.map(e => e.tag),
    }
  },
  toString: printed,
  [Symbol.for('nodejs.util.inspect.custom')]: printed,
}))()

/** `TransitionParts` with the records a step reads: `accepts`, and each write's `variant`. */
export interface RecordedParts<
  State,
  Input,
  Supplied = NoSupplied,
  InputServices = unknown,
> extends Omit<TransitionParts<State, Input, Supplied, InputServices>, 'writes' | 'keeps'> {
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>>
}

/** `items`, each read once, in a frozen array of its own. */
export const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
  freeze(Array.from(items, segment => segment))

/** `option` read once into one no caller can change: Effect's `Some` is an ordinary mutable object. */
export const frozenOption = <A>(option: Option.Option<A>): Option.Option<A> =>
  Option.isSome(option) ? freeze(Option.some(option.value)) : Option.none()

const nothing: Option.Option<never> = /*#__PURE__*/ Option.none()
const frozenWhole = /*#__PURE__*/ marks() // state: data already frozen to its leaves, so a check many transitions share is walked once; dies with the object

/** The part of a hold plan that is no plain data of its own: a list's key. */
const LIVE = 'structuredRef'

/**
 * `value`, plain data MetaKit made, frozen to its leaves: its functions, a list's key, and every
 * Schema it names, wherever it does. `schemaFreeze.ts` froze those, and knows which of their parts
 * are the program's.
 */
const frozenData = <A>(value: A): A => {
  // Effect's one `none` holds nothing to change, and is not ours to freeze.
  if (typeof value !== 'object' || value === null || Object.is(value, nothing)) return value
  if (isEffectAst(value) || frozenWhole.has(value)) return value
  frozenWhole.add(value)
  freeze(value)
  for (const key of ownKeys(value)) if (key !== LIVE) frozenData(descriptorOf(value, key)?.value)
  return value
}

const sealStage = (stage: WrittenStage): WrittenStage => {
  if (isAuthentic('stage', stage)) return stage
  const { copy, check, under } = stage
  return made<WrittenStage>('stage', { copy, check, under: path => sealStage(under(path)) })
}

const sealOwners = (owners: Keeps['owners']): Keeps['owners'] =>
  freeze(
    Array.from(owners, ({ at, check }) =>
      freeze({ at: snapshotStrings(at), check: frozenData(check) }),
    ),
  )

const sealValue = (admission: RecordedValueAdmission): RecordedValueAdmission =>
  isAuthentic('admission-value', admission)
    ? admission
    : made('admission-value', {
        accepts: frozenData(admission.accepts),
        keeps: frozenOption(admission.keeps),
      })

/**
 * `admission` sealed. It believes what it is given, so only a transform
 * that took it from a source it checked, or a producer, calls it.
 */
export const sealRecorded = (admission: RecordedAdmission): RecordedAdmission => {
  if (isAuthentic('admission', admission)) return admission
  return made('admission', {
    input: frozenOption(Option.map(admission.input, sealValue)),
    supplied: frozenOption(Option.map(admission.supplied, sealValue)),
    state: frozenOption(
      Option.map(admission.state, ({ written, owners }) => {
        if (owners.length === 0) {
          throw new Error(
            '[metakit] Transition: recorded state admission requires at least one owner',
          )
        }
        return freeze({ written: sealStage(written), owners: sealOwners(owners) })
      }),
    ),
  })
}

/** The admission of a transition that carries no recorded one. */
export const recordedNone: RecordedAdmission = /*#__PURE__*/ sealRecorded({
  input: nothing,
  supplied: nothing,
  state: nothing,
})

/** What a write carries beside its value: where it goes, what it must find in the state, and how its value is held. */
export type WriteDuties = Pick<
  TransitionWrite<never, never>,
  'target' | 'variant' | 'holds' | 'optionHold'
>

/** One write as it was sealed, and the recorded admission of the transition it was sealed for. */
interface SealedWrite {
  readonly under: RecordedAdmission
  readonly write: WriteDuties
}

/**
 * The sealed write each `variant` belongs to: one variant is made for each
 * write, so a write found by it is asked whether its place and its hold are
 * the ones sealed beside it, and no part of two writes makes a third. A write
 * of another definition was sealed under another admission, so it does not
 * stand for one of this.
 */
const sealedWrites = /*#__PURE__*/ facts<object, SealedWrite>() // state: the write sealed with a variant; dies with the variant

const samePlace = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && left.every((segment, at) => segment === right[at])

/** What `write` carried on a transition of the recorded admission `under`; none for a new equation, one of another definition, one moved to another place, or parts of several. */
export const dutiesOf = (
  write: Partial<WriteDuties>,
  under: RecordedAdmission,
): Option.Option<WriteDuties> =>
  Option.fromUndefinedOr(write.variant && sealedWrites.get(write.variant)).pipe(
    Option.filter(
      ({ under: sealedUnder, write: { target, holds, optionHold } }) =>
        sealedUnder === under &&
        holds === write.holds &&
        optionHold === write.optionHold &&
        write.target !== undefined &&
        samePlace(target, write.target),
    ),
    Option.map(sealed => sealed.write),
  )

/**
 * `given` read once and frozen to its leaves, for a transition of the
 * recorded admission `under`; as `sealRecorded`, it believes what it is given.
 */
export const sealWrite = <State, Input, V, Supplied>(
  given: Omit<TransitionWrite<State, Input, V, Supplied>, '_tag'>,
  under: RecordedAdmission,
): TransitionWrite<State, Input, V, Supplied> => {
  const { target, value, variant, holds, optionHold } = given
  const own: WriteDuties['variant'] = freeze(
    Result.isFailure(variant)
      ? Result.fail(variant.failure)
      : Result.succeed(frozenData(variant.success)),
  )
  const write = freeze({
    _tag: 'WriteEquation' as const,
    target: snapshotStrings(target),
    value: ownTerm(value),
    variant: own,
    ...(holds === undefined ? {} : { holds: frozenData(holds) }),
    ...(optionHold === undefined ? {} : { optionHold: frozenData(optionHold) }),
  })
  sealedWrites.set(own, { under, write })
  return write
}

/** The recorded admission of `keeps`, refused unless this module sealed it; the empty one where a caller gives no `keeps`. */
export const authenticRecorded = (
  keeps: Pick<Keeps, 'recorded'> | undefined,
): RecordedAdmission => {
  if (keeps === undefined) return recordedNone
  if (keeps === null || typeof keeps !== 'object') {
    throw new Error(`[metakit] Transition.assemble: invalid keeps; recorded admission ${FORGED}`)
  }
  const admission = keeps.recorded
  if (!isAuthentic('admission', admission)) {
    throw new Error(
      `[metakit] Transition.assemble: untrusted or forged keeps.recorded; recorded admission ${FORGED}`,
    )
  }
  return admission
}

/** `admission`, refused where it holds a value admission this module did not seal. */
export const authenticValue = (
  admission: RecordedAdmission['input'],
): RecordedAdmission['input'] => {
  if (Option.isSome(admission) && !isAuthentic('admission-value', admission.value)) {
    throw new Error(`[metakit] Transition: a forged recorded admission; it ${FORGED}`)
  }
  return frozenOption(admission)
}

/**
 * The `Transition` of `parts`, its records taken as given, sealed, and
 * snapshotted once into owned frozen data. It believes them, so only a
 * producer that worked them out itself calls it: `assemble` from live
 * Schemas, `Interpreter.load` from a definition the page trusts, and the
 * transforms (`transitionPreserve.ts`) from a source they checked. A term of
 * another maker is refused here, where every transition is made: a reader
 * that runs none of it (`Transition.footprint`) would answer for it.
 */
export const produced = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: RecordedParts<State, Input, Supplied, InputServices>,
): Authentic<Transition<State, Input, Emit, Supplied, InputServices>> => {
  const stateSchema = frozenOption(parts.stateSchema)
  const inputSchema = frozenOption(parts.inputSchema)
  const suppliedSchema = frozenOption(parts.suppliedSchema)
  const carried = freeze(
    Array.from(parts.carried, ({ schema, at }) => freeze({ schema, at: snapshotStrings(at) })),
  )
  const accepts = freeze({
    input: frozenData(parts.accepts.input),
    supplied: frozenData(parts.accepts.supplied),
  })
  const keeps = freeze({
    input: frozenOption(parts.keeps.input),
    supplied: frozenOption(parts.keeps.supplied),
    written: frozenOption(Option.map(parts.keeps.written, sealStage)),
    owners: sealOwners(parts.keeps.owners),
    recorded: sealRecorded(parts.keeps.recorded),
  })
  const when = ownTerm(parts.when)
  const writes = freeze(Array.from(parts.writes, write => sealWrite(write, keeps.recorded)))
  const emits = freeze(
    Array.from(parts.emits, entry => {
      const tag = entry.tag
      const fields = freeze(
        Array.from(entry.fields, pair => freeze([pair[0], ownNode(pair[1])] as const)),
      )
      const emitWhen = frozenOption(Option.map(entry.when, ownNode))
      const emit = { tag, fields, when: emitWhen }
      const destination = destinationOf(entry)
      if (destination === undefined) return freeze(emit)
      if (!isAuthentic('emit-destination', destination))
        throw new Error(`[metakit] Transition: a forged emit destination; it ${FORGED}`)
      frozenData(destination.hold)
      frozenData(destination.check)
      return freeze({ ...emit, destination: bindDestination(destination, emit) })
    }),
  )
  const ensures = frozenOption(Option.map(parts.ensures, ownTerm))
  return made(
    'transition',
    Object.assign(
      Object.create(transitionProto) as Transition<State, Input, Emit, Supplied, InputServices>,
      {
        _tag: 'Transition' as const,
        stateSchema,
        inputSchema,
        suppliedSchema,
        carried,
        accepts,
        keeps,
        when,
        writes,
        emits,
        ensures,
      },
    ),
  )
}
