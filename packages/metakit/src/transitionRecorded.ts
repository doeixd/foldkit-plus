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
} from './transitionShape.js'

/** Internal aliases for `Keeps['recorded']`, kept off `transitionShape.ts` so `transition.ts` does not add public root types. */
export type RecordedAdmission = Keeps['recorded']
export type RecordedValueAdmission = Option.Option.Value<RecordedAdmission['input']>
export type RecordedStateAdmission = Option.Option.Value<RecordedAdmission['state']>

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

/** Empty recorded admission: every admission obligation on the transition comes from live Schemas. */
export const recordedNone: RecordedAdmission = Object.freeze({
  input: Option.none(),
  supplied: Option.none(),
  state: Option.none(),
})

/** The whole checks of a transition built from records alone, which holds no Schema to check by. */
export const keepsNone: Keeps = {
  input: Option.none(),
  supplied: Option.none(),
  written: Option.none(),
  owners: [],
  recorded: recordedNone,
}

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
  const keeps = parts.keeps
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
