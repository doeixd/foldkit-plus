/**
 * A `Transition` from parts whose records are already worked out: the check
 * of its input and supplied values (`accepts`), the whole checks its Schemas
 * owe (`keeps`) and what the state must hold for each write to go (`variant`). `assemble` (`transitionAssemble.ts`)
 * works the records out from the Schemas and builds through this; a trusted
 * loader (`Interpreter.load`) builds through it from a definition's records,
 * so the page that loads holds no Schema reader.
 */
import { Option, Pipeable, type Schema } from 'effect'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import { facts } from './platform.js'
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
type RecordedStateAdmission = Option.Option.Value<RecordedAdmission['state']>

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
interface RecordedParts<State, Input, Supplied = NoSupplied, InputServices = unknown> extends Omit<
  TransitionParts<State, Input, Supplied, InputServices>,
  'writes' | 'keeps'
> {
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>>
}

const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
  Object.freeze(Array.from(items, segment => segment))

const snapshotOption = <A>(opt: Option.Option<A>): Option.Option<A> =>
  Option.isSome(opt) ? Option.some(opt.value) : Option.none()

/** Snapshot a `WrittenStage` once by capturing its method references so no getter can flip after validation. */
const freezeWrittenStage = (stage: WrittenStage): WrittenStage => {
  const copy = stage.copy
  const check = stage.check
  const under = stage.under
  return Object.freeze<WrittenStage>({
    copy: given => copy(given),
    check: (before, candidate, writes, given) => check(before, candidate, writes, given),
    under: path => freezeWrittenStage(under(path)),
  })
}

const snapshotValueAdmission = (
  admission: Option.Option<RecordedValueAdmission>,
): Option.Option<RecordedValueAdmission> => {
  if (!Option.isSome(admission)) return Option.none()
  const raw = admission.value
  const accepts = raw.accepts
  const keeps = snapshotOption(raw.keeps)
  return Option.some(Object.freeze({ accepts, keeps }))
}

// Unforgeable seal tying each trusted `RecordedAdmission` (and frozen `Keeps`) to its frozen validated obligations.
const sealedAdmissions = /*#__PURE__*/ facts<object, RecordedAdmission>() // state: unforgeable seal mapping trusted RecordedAdmission and Keeps objects to their frozen validated obligations; dies with the object

/**
 * Seal a `RecordedAdmission` produced by MetaKit's own loader or closed
 * transform algebra into an immutable, unforgeable record. Internal only:
 * never exported from public entries.
 */
export const sealRecorded = (raw: RecordedAdmission): RecordedAdmission => {
  const existing = sealedAdmissions.get(raw)
  if (existing !== undefined) return existing
  const input = snapshotValueAdmission(raw.input)
  const supplied = snapshotValueAdmission(raw.supplied)
  const state: Option.Option<RecordedStateAdmission> = Option.isSome(raw.state)
    ? (() => {
        const entry = raw.state.value
        const written = freezeWrittenStage(entry.written)
        const owners = Object.freeze(
          Array.from(entry.owners, owner =>
            Object.freeze({
              at: snapshotStrings(owner.at),
              check: owner.check,
            }),
          ),
        )
        if (owners.length === 0) {
          throw new Error(
            '[metakit] Transition: recorded state admission requires at least one owner',
          )
        }
        return Option.some(Object.freeze({ written, owners }))
      })()
    : Option.none()
  const sealed: RecordedAdmission = Object.freeze({ input, supplied, state })
  sealedAdmissions.set(sealed, sealed)
  return sealed
}

/**
 * Extract the sealed `RecordedAdmission` from `parts.keeps` passed into
 * `Transition.assemble`. Rejects any unsealed, malformed, or caller-forged
 * `keeps` / `keeps.recorded` explicitly (fail-closed) rather than silently
 * trusting or discarding it.
 */
export const unsealRecorded = (
  rawKeeps: Pick<Keeps, 'recorded'> | undefined,
): RecordedAdmission => {
  if (rawKeeps === undefined) return recordedNone
  if (rawKeeps === null || typeof rawKeeps !== 'object') {
    throw new Error(
      '[metakit] Transition.assemble: invalid keeps; recorded admission must come from a MetaKit Transition or transform',
    )
  }
  const fromKeeps = sealedAdmissions.get(rawKeeps)
  if (fromKeeps !== undefined) return fromKeeps
  const raw = rawKeeps.recorded
  if (raw === null || typeof raw !== 'object') {
    throw new Error(
      '[metakit] Transition.assemble: untrusted or forged keeps.recorded; recorded admission must come from a MetaKit Transition or transform',
    )
  }
  const sealed = sealedAdmissions.get(raw)
  if (sealed === undefined) {
    throw new Error(
      '[metakit] Transition.assemble: untrusted or forged keeps.recorded; recorded admission must come from a MetaKit Transition or transform',
    )
  }
  return sealed
}

/** Empty recorded admission: every admission obligation on the transition comes from live Schemas. */
const recordedNone: RecordedAdmission = /*#__PURE__*/ sealRecorded({
  input: Option.none(),
  supplied: Option.none(),
  state: Option.none(),
})

/** The whole checks of a transition built from records alone, which holds no Schema to check by. */
export const keepsNone: Keeps = /*#__PURE__*/ (() => {
  const none: Keeps = Object.freeze({
    input: Option.none(),
    supplied: Option.none(),
    written: Option.none(),
    owners: Object.freeze([]),
    recorded: recordedNone,
  })
  sealedAdmissions.set(none, recordedNone)
  return none
})()

/**
 * Whether `u` is a `Transition` this module built (through `Transition.make`,
 * `assemble` or `Interpreter.load`), not a value of the same shape such as a
 * transition bundle, whose `_tag` is also `'Transition'`.
 */
export const isTransition = (
  u: unknown,
): u is Transition<unknown, unknown, unknown, unknown, unknown> =>
  typeof u === 'object' && u !== null && Object.getPrototypeOf(u) === transitionProto

/** The `Transition` of `parts`, its records taken as given and snapshotted once into owned frozen data. */
export const recorded = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: RecordedParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const stateSchema = parts.stateSchema
  const inputSchema = parts.inputSchema
  const suppliedSchema = parts.suppliedSchema
  const carried = Object.freeze(
    Array.from(parts.carried, owner =>
      Object.freeze({
        schema: owner.schema,
        at: Object.freeze(Array.from(owner.at, segment => segment)),
      }),
    ),
  )
  const rawAccepts = parts.accepts
  const accepts: Accepts = Object.freeze({
    input: rawAccepts.input,
    supplied: rawAccepts.supplied,
  })
  const rawKeeps = parts.keeps
  const sealedRec = sealRecorded(rawKeeps.recorded)
  const keeps: Keeps = Object.freeze({
    input: snapshotOption(rawKeeps.input),
    supplied: snapshotOption(rawKeeps.supplied),
    written: Option.map(snapshotOption(rawKeeps.written), freezeWrittenStage),
    owners: Object.freeze(
      Array.from(rawKeeps.owners, owner =>
        Object.freeze({
          at: snapshotStrings(owner.at),
          check: owner.check,
        }),
      ),
    ),
    recorded: sealedRec,
  })
  sealedAdmissions.set(keeps, sealedRec)
  const when = parts.when
  const writes = Object.freeze(
    Array.from(parts.writes, write => {
      const target = Object.freeze(Array.from(write.target, segment => segment))
      const value = write.value
      const variant = write.variant
      const holds = write.holds
      const optionHold = write.optionHold
      return Object.freeze({
        _tag: 'WriteEquation' as const,
        target,
        value,
        variant,
        ...(holds === undefined ? {} : { holds }),
        ...(optionHold === undefined ? {} : { optionHold }),
      })
    }),
  )
  const emits = Object.freeze(
    Array.from(parts.emits, entry => {
      const tag = entry.tag
      const fields = Object.freeze(
        Array.from(entry.fields, pair => Object.freeze([pair[0], pair[1]] as const)),
      )
      const emitWhen = entry.when
      return Object.freeze({ tag, fields, when: emitWhen })
    }),
  )
  const ensures = parts.ensures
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
