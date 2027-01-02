/**
 * The shapes a transition is made of: its environment, writes, emitted
 * records and the `Transition` itself. A leaf module, so the list, lift and
 * opaque writers can name these shapes without importing `transition.ts`;
 * `transitionAssemble.ts` builds the value.
 */
import { Option, type Pipeable, type Result, Schema } from 'effect'
import type * as Node from './node.js'
import type { EmitDestination } from './transitionDestination.js'
import type { Refused } from './transitionStep.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import type { Check } from './valueCheck.js'
import type { WholeCheck } from './wholeCheck.js'
import type { WriteHolds } from './writeHolds.js'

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
  /** A declared record is placed by its own Schema, including after a rewrite. */
  readonly destination?: EmitDestination | undefined
  readonly tag: string
  readonly fields: ReadonlyArray<readonly [string, Node.Node]>
  readonly when: Option.Option<Node.Node>
}

/** `Fields` keeps the literal or term given for each field. `E` is the record a step gives. */
export interface Emitted<in Env, out E, out Fields = unknown> extends EmitSpec {
  readonly _tag: 'Emitted'
  readonly _types?: {
    readonly env: (env: Env) => void
    readonly out: () => E
    readonly fields: () => Fields
  }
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

/** A tag value: the literal a member of a union declares for the field that tells the members apart. */
export type VariantTag = string | number | boolean

/** One union a write passes through, and the tags it may hold there for the write to go. */
export interface VariantCheck {
  /** Where the union is, from the state's root. */
  readonly at: ReadonlyArray<string>
  /** The field that tells its members apart. */
  readonly tag: string
  /** The field of a member the write goes into. */
  readonly field: string
  /** The tags of the members that declare `field`; the step refuses on any other. */
  readonly allowed: ReadonlyArray<VariantTag>
}

/**
 * A write of the tag of the union at `at`: the step refuses it unless it
 * writes the tag the union holds, since another tag would leave the old
 * variant's fields under the new one (changing the variant is a write of the
 * whole union).
 */
export interface TagWrite {
  readonly at: ReadonlyArray<string>
  readonly tag: string
}

/** What a write under unions must find in the state before the step for the step to take it. */
export interface VariantWrite {
  readonly checks: ReadonlyArray<VariantCheck>
  readonly tagWrite: Option.Option<TagWrite>
}

/**
 * A write as a `Transition` holds it: the `WriteEquation`, and what the state
 * must hold for it to go (`variant`), read from the state Schema when the
 * transition was assembled; a failure says why no state can take it.
 */
export interface TransitionWrite<
  State,
  Input,
  V = unknown,
  Supplied = NoSupplied,
> extends WriteEquation<State, Input, V, Supplied> {
  readonly variant: Result.Result<VariantWrite, string>
  /**
   * Where the written value holds a keyed list, the step holds it by its key
   * through this, which the list's declaration carries, and a lowering
   * prints its plan; none where the Schema declares none.
   */
  readonly holds?: WriteHolds | undefined
  /**
   * The plan of a write that holds no keyed list or declared set. A place the Schema
   * declares has one whether or not an `Option` is there, as it also says what a `null`
   * stores, so that it is present says nothing of an `Option` (`compileHoldPlan` does):
   * kept separate from `holds` so `Compile` only treats `holds` without a keyed
   * `plan` as an unlowerable set/nested-keyed write.
   */
  readonly optionHold?: WriteHolds | undefined
}

/**
 * A Schema a step keeps at a place of its state besides the one it is bound
 * to: a lifted child's own Schema at the place it was lifted to, or an arm's
 * own Schema under a machine that binds a looser one. A step checks the
 * value at `at` against `schema` after its writes, as it checks its state
 * against its bound Schema.
 */
export interface Owner {
  readonly schema: Schema.Top
  readonly at: ReadonlyArray<string>
}

/**
 * A step's `State` and `Written` stages, made where the transition was
 * assembled (`writtenStage.ts`): `copy` reads the state a step is given once,
 * into the copy every later stage reads; `check` checks the state a step's
 * `writes` leave from `before` (the copy `copy` made of `given`) and gives
 * the copy it checked, which is the step's next state, or `given` itself
 * where no write changed `before` and `given` may be trusted. Each makes copies of its own: an opaque term run
 * between them may change a part of the first copy in place, which the
 * second reads again. `under` is the same stages for a transition lifted to
 * `path`.
 */
export interface WrittenStage {
  readonly copy: (given: unknown) => Result.Result<unknown, Refused>
  readonly check: (
    before: unknown,
    candidate: unknown,
    writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>,
    given?: unknown,
  ) => Result.Result<unknown, Refused>
  readonly under: (path: ReadonlyArray<string>) => WrittenStage
}

/**
 * The whole checks a step runs, made from the Schemas where the
 * transition was assembled, so the step itself imports no Schema: its input's
 * and supplied values', and the `Written` stage, which checks each Schema it
 * keeps at its place after the writes, the bound one at the root first, then
 * the carried ones in placement order. A transition loaded from a
 * definition's records keeps its recorded checks in `recorded` alongside the
 * live stages, so reassembly and transforms preserve them without live Schemas.
 */
export interface Keeps {
  readonly input: Option.Option<WholeCheck>
  readonly supplied: Option.Option<WholeCheck>
  readonly written: Option.Option<WrittenStage>
  /**
   * Each Schema the `Written` stage checks, as the plain check `checkOf`
   * reads of it, at its place and in its order: what a reader that runs the
   * stage without Effect's Schema lowers (`Compile`), so it loads no Schema reader.
   */
  readonly owners: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly check: Check }>
  /** Recorded admission obligations not backed by a live Schema on this transition. */
  readonly recorded: {
    readonly input: Option.Option<{
      readonly accepts: Checks
      readonly keeps: Option.Option<WholeCheck>
    }>
    readonly supplied: Option.Option<{
      readonly accepts: Checks
      readonly keeps: Option.Option<WholeCheck>
    }>
    readonly state: Option.Option<{
      readonly written: WrittenStage
      readonly owners: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly check: Check }>
    }>
  }
}

/** Every check a value must pass, in the order they are asked; none where nothing says what it must be. */
export type Checks = ReadonlyArray<Check>

/**
 * What a step requires of its input and supplied values when the transition
 * was assembled: the check read from the live Schema, then those a loaded
 * definition recorded. A list, as `keeps.owners` is, so a reader cannot take
 * one check for all of them.
 */
export interface Accepts {
  readonly input: Checks
  readonly supplied: Checks
}

/**
 * A guarded, single-step transition over `State`, `Input` and the `Supplied`
 * values. `InputServices` bounds the services decoding or encoding its input
 * Schema needs: `never` for one that needs none, `unknown` where nothing
 * recorded it. Built by `Transition.assemble` (which `make`, `lift` and
 * `opaque` call), which records what the step reads of the Schemas in
 * `accepts` and each write's `variant`: a step reads those, never a Schema.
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
  /** The Schemas it carries, in placement order, each checked at its place after the writes as `stateSchema` is at the root. */
  readonly carried: ReadonlyArray<Owner>
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>>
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

/** `pathsOf`, where the supplied values are of one Schema already. */
export const pathsOfSchemas = <
  S extends Schema.Top,
  I extends Schema.Top,
  Sup extends SuppliedShape,
>(
  state: S,
  input: I,
  supplied: Schema.Codec<Path.EnvOf<Sup>, unknown, unknown, unknown>,
): TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>> => {
  type Env = TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>
  return {
    state: Path.accessor<Env, S['Type']>(['state'], Option.some(state.ast)) as PathAccessor<
      Env,
      S['Type'],
      true
    >,
    input: Path.accessor(['input'], Option.some(input.ast)),
    supplied: Path.accessor(['supplied'], Option.some(supplied.ast)),
  }
}

/** The accessors of `{ state, input, supplied }`, each typed by its Schema. */
export const pathsOf = <S extends Schema.Top, I extends Schema.Top, Sup extends SuppliedShape>(
  state: S,
  input: I,
  supplied: Sup,
): TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>> =>
  pathsOfSchemas<S, I, Sup>(state, input, suppliedStruct(supplied))

/** The Schema of each supplied value, by name: `{ now: Schema.Int, id: Schema.String }`. */
export type SuppliedShape = Readonly<Record<string, Schema.Top>>

/** The Schema of the values `supplied` names. */
export const suppliedStruct = <Sup extends SuppliedShape>(
  supplied: Sup | undefined,
): Schema.Codec<Path.EnvOf<Sup>, unknown, unknown, unknown> =>
  // cast: Path.EnvOf<Sup> is a conditional over the unresolved Sup, which no value of Struct({}) is comparable to
  Schema.Struct(supplied ?? {}) as unknown as Schema.Codec<
    Path.EnvOf<Sup>,
    unknown,
    unknown,
    unknown
  >

/** A write's target, checked to lie under `state`, without the leading segment. */
export const targetOf = (target: unknown, name: string): ReadonlyArray<string> => {
  if (!Path.isPath(target)) {
    throw new Error(`[metakit] Transition.${name} target must be a path under "state"`)
  }
  const segments = Path.segmentsOf(target)
  if (Path.nodeOf(target).bound !== undefined || segments[0] !== 'state') {
    throw new Error(
      `[metakit] Transition.${name} target must be a path under "state", got "${Path.format(segments)}"`,
    )
  }
  return Object.freeze(segments.slice(1))
}
