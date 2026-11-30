/**
 * The shapes a transition is made of: its environment, writes, emitted
 * records and the `Transition` itself. A leaf module, so the list, lift and
 * opaque writers can build a `Transition` without importing `transition.ts`.
 */
import { Option, Pipeable, Schema } from 'effect'
import type * as Node from './node.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'

/** A transition that takes no supplied input. */
export type NoSupplied = { readonly [K in never]: never }

/**
 * Environment shape seen by a `Transition`'s `when`, `writes`, and `emits`.
 * `supplied` holds what no caller passes and no state holds (the time, a new
 * id, who asks): whoever runs the step reads or makes each value once and
 * passes it, so the step stays a function of its arguments.
 */
export interface TransitionEnv<State, Input, Supplied = NoSupplied> {
  readonly state: State
  readonly input: Input
  readonly supplied: Supplied
}

/** A single typed write `target := value`. */
export interface WriteEquation<State, Input, V = unknown, Supplied = NoSupplied> {
  readonly _tag: 'WriteEquation'
  /** Target path relative to `State` (without the leading `'state'` segment). */
  readonly target: ReadonlyArray<string>
  /** Next-value expression over `{ state, input, supplied }`. */
  readonly value: ExprType<TransitionEnv<State, Input, Supplied>, V>
}

/** One record a step emits: a tag, a field per name, and a condition (none: always). */
export interface EmitSpec {
  readonly tag: string
  readonly fields: ReadonlyArray<readonly [string, Node.Node]>
  readonly when: Option.Option<Node.Node>
}

/** A record a transition emits, built by `Transition.emit`: `E` is what a step gives for it. */
export interface Emitted<in Env, out E> extends EmitSpec {
  readonly _tag: 'Emitted'
  readonly _types?: { readonly env: (env: Env) => void; readonly out: () => E }
}

/** What a list of `Transition.emit` entries gives: the union of their records. */
export type EmitOfEntries<Entries> =
  Entries extends ReadonlyArray<infer Entry>
    ? Entry extends Emitted<never, infer E>
      ? E
      : never
    : never

/** Environment available inside `Transition.make`'s optional `ensures` postcondition. */
export interface TransitionPostEnv<State, Input, Supplied = NoSupplied> {
  readonly state: State
  readonly input: Input
  readonly supplied: Supplied
  readonly next: State
}

/** Path accessors passed to `Transition.make`'s optional `ensures` postcondition. */
export interface TransitionPostPaths<State, Input, Supplied> {
  readonly state: PathAccessor<TransitionPostEnv<State, Input, Supplied>, State>
  readonly input: PathAccessor<TransitionPostEnv<State, Input, Supplied>, Input>
  readonly supplied: PathAccessor<TransitionPostEnv<State, Input, Supplied>, Supplied>
  readonly next: PathAccessor<TransitionPostEnv<State, Input, Supplied>, State>
}

/** Shared prototype giving every `Transition` Effect `Pipeable` and `Inspectable` support. */
export const transitionProto = /*#__PURE__*/ (() => ({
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

/**
 * A guarded, single-step transition over `State`, `Input` and the `Supplied`
 * values. `InputServices` bounds the services decoding or encoding its input
 * Schema needs: `never` for one that needs none, `unknown` where nothing
 * recorded it.
 */
export interface Transition<
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>
  extends Pipeable.Pipeable {
  readonly _tag: 'Transition'
  readonly stateSchema: Option.Option<Schema.Codec<State, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<Input, unknown, InputServices, InputServices>>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  /** Relational postcondition over `{ state, input, supplied, next }` (`Option.none()` when absent). */
  readonly ensures: Option.Option<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
  readonly _emit?: () => Emit
  readonly _supplied?: () => Supplied
}

/** The paths a transition's functions are given: one accessor per slice. */
export interface TransitionPaths<State, Input, Supplied> {
  readonly state: PathAccessor<TransitionEnv<State, Input, Supplied>, State, true>
  readonly input: PathAccessor<TransitionEnv<State, Input, Supplied>, Input>
  readonly supplied: PathAccessor<TransitionEnv<State, Input, Supplied>, Supplied>
}

/** The accessors of `{ state, input, supplied }`, each typed by its Schema. */
export const pathsOf = <S extends Schema.Top, I extends Schema.Top, Sup extends SuppliedShape>(
  state: S,
  input: I,
  supplied: Sup,
): TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>> => {
  type Env = TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>
  return {
    state: Path.accessor<Env, S['Type']>(['state'], Option.some(state.ast)) as PathAccessor<
      Env,
      S['Type'],
      true
    >,
    input: Path.accessor(['input'], Option.some(input.ast)),
    supplied: Path.accessor(['supplied'], Option.some(Schema.Struct(supplied).ast)),
  }
}

/** The Schema of each supplied value, by name: `{ now: Schema.Int, id: Schema.String }`. */
export type SuppliedShape = Readonly<Record<string, Schema.Top>>

/** A write's target, checked to lie under `state`, without the leading segment. */
export const targetOf = (target: unknown, name: string): ReadonlyArray<string> => {
  if (!Path.isPath(target)) {
    throw new Error(`[metakit] Transition.${name} target must be a path under "state"`)
  }
  if (target.node.bound !== undefined || target.segments[0] !== 'state') {
    throw new Error(
      `[metakit] Transition.${name} target must be a path under "state", got "${Path.format(target.segments)}"`,
    )
  }
  return Object.freeze(target.segments.slice(1))
}
