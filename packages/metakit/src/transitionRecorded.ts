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
> extends Omit<TransitionParts<State, Input, Supplied, InputServices>, 'writes'> {
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>>
}

/** The whole checks of a transition built from records alone, which holds no Schema to check by. */
export const keepsNone: Keeps = {
  input: Option.none(),
  supplied: Option.none(),
  written: Option.none(),
  owners: [],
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

/** The `Transition` of `parts`, its records taken as given. */
export const recorded = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: RecordedParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  Object.assign(
    Object.create(transitionProto) as Transition<State, Input, Emit, Supplied, InputServices>,
    { _tag: 'Transition' as const, ...parts, writes: Object.freeze([...parts.writes]) },
  )
