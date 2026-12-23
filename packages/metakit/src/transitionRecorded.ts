/**
 * A `Transition` from parts whose records are already worked out: the check
 * of its input and supplied values (`accepts`), the whole checks its Schemas
 * owe (`keeps`) and what the state must hold for each write to go (`variant`). `assemble` (`transitionAssemble.ts`)
 * works the records out from the Schemas and builds through this; a trusted
 * loader (`Interpreter.load`) builds through it from a definition's records,
 * so the page that loads holds no Schema reader.
 */
import { Option, Pipeable, Result, type Schema } from 'effect'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import { descriptorOf, facts, freeze, marks, ownKeys } from './platform.js'
import { type Node, ownNode } from './nodeTree.js'
import { nodeOf } from './term.js'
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
  VariantWrite,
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
  toString(this: { readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }> }) {
    return `Transition(${this.writes.map(w => Path.format(w.target)).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
  }) {
    return `Transition(${this.writes.map(w => Path.format(w.target)).join(', ')})`
  },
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

/** `value`, plain data MetaKit made, frozen to its leaves; a function in it is a leaf. */
const frozenData = <A>(value: A): A => {
  // Effect's one `none` holds nothing to change, and is not ours to freeze.
  if (typeof value !== 'object' || value === null || Object.is(value, nothing)) return value
  if (frozenWhole.has(value)) return value
  frozenWhole.add(value)
  freeze(value)
  for (const key of ownKeys(value)) frozenData(descriptorOf(value, key)?.value)
  return value
}

/** A part of a transition that carries an obligation, by what it is. */
type Obligation = 'keeps' | 'recorded' | 'value' | 'stage' | 'accepts' | 'variant' | 'holds'

/**
 * The obligations this module made, each frozen to its leaves when it was
 * sealed: an object found here is one a trusted producer built and is as it
 * built it, which neither a copy, a spread, a proxy nor a prototype gives.
 */
const sealedAs = /*#__PURE__*/ facts<object, Obligation>() // state: which objects are obligations sealed here; dies with the object

const seal = <A extends object>(value: A, as: Obligation): A => {
  sealedAs.set(value, as)
  return freeze(value)
}

const isSealed = (value: unknown, as: Obligation): boolean =>
  typeof value === 'object' && value !== null && sealedAs.get(value) === as

const sealStage = (stage: WrittenStage): WrittenStage => {
  if (isSealed(stage, 'stage')) return stage
  const { copy, check, under } = stage
  return seal<WrittenStage>({ copy, check, under: path => sealStage(under(path)) }, 'stage')
}

const sealOwners = (owners: Keeps['owners']): Keeps['owners'] =>
  freeze(
    Array.from(owners, ({ at, check }) =>
      freeze({ at: snapshotStrings(at), check: frozenData(check) }),
    ),
  )

const sealValue = (admission: RecordedValueAdmission): RecordedValueAdmission =>
  isSealed(admission, 'value')
    ? admission
    : seal(
        { accepts: frozenData(admission.accepts), keeps: frozenOption(admission.keeps) },
        'value',
      )

/**
 * `admission` sealed. It believes what it is given, so only a transform
 * that took it from a source it checked, or a producer, calls it.
 */
export const sealRecorded = (admission: RecordedAdmission): RecordedAdmission => {
  if (isSealed(admission, 'recorded')) return admission
  return seal(
    {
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
    },
    'recorded',
  )
}

const sealKeeps = (keeps: Keeps): Keeps =>
  isSealed(keeps, 'keeps')
    ? keeps
    : seal(
        {
          input: frozenOption(keeps.input),
          supplied: frozenOption(keeps.supplied),
          written: frozenOption(Option.map(keeps.written, sealStage)),
          owners: sealOwners(keeps.owners),
          recorded: sealRecorded(keeps.recorded),
        },
        'keeps',
      )

const sealAccepts = (accepts: Accepts): Accepts =>
  isSealed(accepts, 'accepts')
    ? accepts
    : seal({ input: frozenData(accepts.input), supplied: frozenData(accepts.supplied) }, 'accepts')

type Variant = Result.Result<VariantWrite, string>

const sealVariant = (variant: Variant): Variant =>
  isSealed(variant, 'variant')
    ? variant
    : seal(
        Result.isFailure(variant)
          ? Result.fail(variant.failure)
          : Result.succeed(frozenData(variant.success)),
        'variant',
      )

/** What a write carries beside its target and value: what it must find in the state, and how its value is held. */
type WriteDuties = Pick<TransitionWrite<never, never>, 'variant' | 'holds' | 'optionHold'>

const sealDuties = ({ variant, holds, optionHold }: WriteDuties): WriteDuties => ({
  variant: sealVariant(variant),
  ...(holds === undefined ? {} : { holds: seal(holds, 'holds') }),
  ...(optionHold === undefined ? {} : { optionHold: seal(optionHold, 'holds') }),
})

const isSealedWrite = ({ variant, holds, optionHold }: WriteDuties): boolean =>
  isSealed(variant, 'variant') &&
  (holds === undefined || isSealed(holds, 'holds')) &&
  (optionHold === undefined || isSealed(optionHold, 'holds'))

/** `write` with what it carries sealed; as `sealRecorded`, it believes what it is given. */
export const sealWrite = <W extends WriteDuties>(write: W): W => ({
  ...write,
  ...sealDuties(write),
})

/** What `write` carried on the transition it was taken from; none for a new equation, or where it is not what this module sealed. */
export const dutiesOf = (write: object): Option.Option<WriteDuties> => {
  // cast: read as duties only where each is an object sealed here
  const { variant, holds, optionHold } = write as WriteDuties
  const duties = { variant, holds, optionHold }
  return isSealedWrite(duties) ? Option.some(duties) : Option.none()
}

const FORGED =
  'must come from a Transition or transform of this copy of MetaKit, and these were built or changed outside one; if you changed nothing, install one version of @doeixd/metakit and load every entry from one build'

/** The recorded admission of `keeps`, refused unless this module sealed it; the empty one where a caller gives no `keeps`. */
export const authenticRecorded = (
  keeps: Pick<Keeps, 'recorded'> | undefined,
): RecordedAdmission => {
  if (keeps === undefined) return keepsNone.recorded
  if (keeps === null || typeof keeps !== 'object') {
    throw new Error(`[metakit] Transition.assemble: invalid keeps; recorded admission ${FORGED}`)
  }
  const admission: unknown = keeps.recorded
  if (!isSealed(admission, 'recorded')) {
    throw new Error(
      `[metakit] Transition.assemble: untrusted or forged keeps.recorded; recorded admission ${FORGED}`,
    )
  }
  // cast: only `sealRecorded` seals an object as 'recorded'
  return admission as RecordedAdmission
}

/** `admission`, refused where it holds a value admission this module did not seal. */
export const authenticValue = (
  admission: RecordedAdmission['input'],
): RecordedAdmission['input'] => {
  if (Option.isSome(admission) && !isSealed(admission.value, 'value')) {
    throw new Error(`[metakit] Transition: a forged recorded admission; it ${FORGED}`)
  }
  return frozenOption(admission)
}

declare const Authentic: unique symbol

/** A transition's parts, read once, its obligations checked to be ones this module sealed: only `authentic` gives one. */
export type Authentic<T> = T & { readonly [Authentic]: true }

/** What a transition's obligations are read from. */
interface Carrier {
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly writes: ReadonlyArray<WriteDuties>
}

/**
 * The parts of `source`, whose obligations a transform is about to read or
 * run, each read once; refused where one is not an obligation a trusted
 * producer sealed. A transform asks this first and reads only what it gives,
 * so a carrier a caller wrote can neither be run by it nor come out of it
 * sealed, nor answer the check with one value and the transform with another.
 */
export const authentic = <T extends Carrier>(source: T): Authentic<T> => {
  const parts = { ...source, writes: Array.from(source.writes, write => ({ ...write })) }
  if (
    !isSealed(parts.keeps, 'keeps') ||
    !isSealed(parts.accepts, 'accepts') ||
    !parts.writes.every(isSealedWrite)
  ) {
    throw new Error(
      `[metakit] Transition: untrusted or forged keeps, accepts or writes; they ${FORGED}`,
    )
  }
  // cast: the brand states the check just made of a copy of `source`
  return parts as typeof parts & Authentic<T>
}

/** The whole checks of a transition built from records alone, which holds no Schema to check by. */
export const keepsNone: Keeps = /*#__PURE__*/ sealKeeps({
  input: nothing,
  supplied: nothing,
  written: nothing,
  owners: [],
  recorded: { input: nothing, supplied: nothing, state: nothing },
})

const dataAt = (value: object, key: string): unknown => descriptorOf(value, key)?.value

/**
 * Whether `u` is a `Transition` MetaKit built (through `Transition.make`,
 * `assemble` or `Interpreter.load`; a machine's arm is a copy of one), not a
 * value of the same shape such as a transition bundle, whose `_tag` is also
 * `'Transition'`, nor one whose obligations were swapped for others.
 */
export const isTransition = (
  u: unknown,
): u is Transition<unknown, unknown, unknown, unknown, unknown> => {
  if (typeof u !== 'object' || u === null || Object.getPrototypeOf(u) !== transitionProto)
    return false
  const writes = dataAt(u, 'writes')
  return (
    isSealed(dataAt(u, 'keeps'), 'keeps') &&
    isSealed(dataAt(u, 'accepts'), 'accepts') &&
    Array.isArray(writes) &&
    writes.every(isSealedWrite)
  )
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
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const stateSchema = frozenOption(parts.stateSchema)
  const inputSchema = frozenOption(parts.inputSchema)
  const suppliedSchema = frozenOption(parts.suppliedSchema)
  const carried = freeze(
    Array.from(parts.carried, ({ schema, at }) => freeze({ schema, at: snapshotStrings(at) })),
  )
  const accepts = sealAccepts(parts.accepts)
  const keeps = sealKeeps(parts.keeps)
  const when = ownTerm(parts.when)
  const writes = Object.freeze(
    Array.from(parts.writes, write => {
      const target = snapshotStrings(write.target)
      const value = ownTerm(write.value)
      return Object.freeze({
        _tag: 'WriteEquation' as const,
        target,
        value,
        ...sealDuties(write),
      })
    }),
  )
  const emits = Object.freeze(
    Array.from(parts.emits, entry => {
      const tag = entry.tag
      const fields = Object.freeze(
        Array.from(entry.fields, pair => Object.freeze([pair[0], ownNode(pair[1])] as const)),
      )
      const emitWhen = frozenOption(Option.map(entry.when, ownNode))
      return Object.freeze({ tag, fields, when: emitWhen })
    }),
  )
  const ensures = frozenOption(Option.map(parts.ensures, ownTerm))
  return Object.assign(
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
  )
}
