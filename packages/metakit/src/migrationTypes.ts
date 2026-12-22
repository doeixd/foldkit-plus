/**
 * Core value shapes and refusal types for `@doeixd/metakit/migration`.
 *
 * A leaf `'value'` module importing zero readers (no `eval`, `prove`, `sql`,
 * `compile`, `hash`, or `history*`).
 */
import { Data, type Option, type Pipeable, type Schema } from 'effect'
import type { InputOf, Machine, SuppliedOf } from './machineTypes.js'
import type { CarriedPlaces } from './migrationCarried.js'
import type * as Node from './node.js'
import type { Expr, PathAccessor } from './path.js'
import type { NoSupplied } from './transitionShape.js'
import type { WholeCheck } from './wholeCheck.js'
import type { WriteHolds } from './writeHoldRun.js'

/** One step in a scrubbed migration failure path (structurally identical to `SegmentWire`). */
export type MigrationSegment = Data.TaggedEnum<{
  Field: { readonly name: string }
  SymbolField: { readonly key: string }
  Index: { readonly index: number }
  Key: { readonly key: unknown }
}>

export const MigrationSegment = /* @__PURE__ */ Data.taggedEnum<MigrationSegment>()

/** Stage at which a `WholeCheck` encountered an unreadable or unavailable value. */
export type MigrationStage = 'From' | 'Supplied' | 'To'

/**
 * Structured refusal aligned with `WholeFailure`: failure paths stop at the
 * first redacted ancestor and carry zero raw `detail: string` prose.
 */
export type MigrationWhy = Data.TaggedEnum<{
  State: { readonly at: ReadonlyArray<MigrationSegment> }
  Supplied: { readonly at: ReadonlyArray<MigrationSegment> }
  Guard: { readonly answer: false | null }
  GuardRefused: { readonly refusal: Node.Refusal }
  Evaluation: { readonly refusal: Node.Refusal }
  Invalid: { readonly at: ReadonlyArray<MigrationSegment> }
  Unreadable: {
    readonly stage: MigrationStage
    readonly at: ReadonlyArray<MigrationSegment>
  }
  Unavailable: {
    readonly stage: MigrationStage
    readonly at: ReadonlyArray<MigrationSegment>
  }
}>

export const MigrationWhy = /* @__PURE__ */ Data.taggedEnum<MigrationWhy>()

const formatMigrationPath = (at: ReadonlyArray<MigrationSegment>): string => {
  if (at.length === 0) return 'root'
  return at
    .map(seg =>
      MigrationSegment.$match(seg, {
        Field: ({ name }) => name,
        SymbolField: ({ key }) => key,
        Index: ({ index }) => String(index),
        Key: () => '*',
      }),
    )
    .join('.')
}

const stageLabel: Readonly<Record<MigrationStage, string>> = {
  From: 'source value',
  Supplied: 'supplied values',
  To: 'migrated value',
}

/** A failed migration run. Match on `why` for the structured cause. */
export class MigrationRefused extends Data.TaggedError('MigrationRefused')<{
  readonly why: MigrationWhy
}> {
  get reason(): string {
    return MigrationWhy.$match(this.why, {
      State: ({ at }) =>
        `the source value is not a value of its Schema at ${formatMigrationPath(at)}`,
      Supplied: ({ at }) =>
        `the supplied values are not a value of their Schema at ${formatMigrationPath(at)}`,
      Guard: () => 'migration guard evaluated to false',
      GuardRefused: () => 'migration guard was refused',
      Evaluation: ({ refusal }) => `migration evaluation refused: ${refusal.message}`,
      Invalid: ({ at }) =>
        `the migrated value is not a value of its target Schema at ${formatMigrationPath(at)}`,
      Unreadable: ({ stage, at }) =>
        `the ${stageLabel[stage]} holds an unreadable value at ${formatMigrationPath(at)}`,
      Unavailable: ({ stage, at }) =>
        `a check of the ${stageLabel[stage]} could not finish synchronously at ${formatMigrationPath(at)}`,
    })
  }

  override get message(): string {
    return this.reason
  }
}

/** Environment seen by a migration's `when` guard and `transform` expression. */
export interface MigrationEnv<From, Supplied = NoSupplied> {
  readonly from: From
  readonly supplied: Supplied
}

/** Environment seen by a migration's optional `ensures` postcondition. */
export interface MigrationPostEnv<From, To, Supplied = NoSupplied> {
  readonly from: From
  readonly supplied: Supplied
  readonly to: To
}

/** Path accessors passed to `when` and `transform`. */
export interface MigrationPaths<From, Supplied> {
  readonly from: PathAccessor<MigrationEnv<From, Supplied>, From>
  readonly supplied: PathAccessor<MigrationEnv<From, Supplied>, Supplied>
}

/** Path accessors passed to `ensures`. */
export interface MigrationPostPaths<From, To, Supplied> {
  readonly from: PathAccessor<MigrationPostEnv<From, To, Supplied>, From>
  readonly supplied: PathAccessor<MigrationPostEnv<From, To, Supplied>, Supplied>
  readonly to: PathAccessor<MigrationPostEnv<From, To, Supplied>, To>
}

/**
 * Pre-assembled Schema checks and hold plan compiled once from `rebuilt(...)`
 * at definition time, so `Migration.run` validates and rebuilds held forms
 * with read-once isolation and without re-walking ASTs.
 */
export interface MigrationKeeps {
  readonly from: WholeCheck
  readonly supplied: Option.Option<WholeCheck>
  readonly to: WholeCheck
  readonly toHoldPlan: Option.Option<WriteHolds>
  /** The places `transform` carries from its source, whose form of absence `to` keeps where it admits it. */
  readonly carried: Option.Option<CarriedPlaces>
}

/**
 * A declarative, first-class migration from `From` to `To`.
 * Total when `isTotal` is true (`when` omitted); partial when `when` is given.
 */
export interface Migration<From, To, Supplied = NoSupplied> extends Pipeable.Pipeable {
  readonly _tag: 'Migration'
  readonly fromSchema: Schema.Codec<From, unknown, unknown, unknown>
  readonly toSchema: Schema.Codec<To, unknown, unknown, unknown>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly isTotal: boolean
  readonly when: Expr<MigrationEnv<From, Supplied>, boolean | null>
  readonly transform: Expr<MigrationEnv<From, Supplied>, To>
  readonly ensures: Option.Option<Expr<MigrationPostEnv<From, To, Supplied>, boolean | null>>
  readonly keeps: MigrationKeeps
}

/** An ordered sequence of migration hops executed step-by-step without AST substitution. */
export interface MigrationChain<From, To, Supplied = NoSupplied> extends Pipeable.Pipeable {
  readonly _tag: 'MigrationChain'
  readonly fromSchema: Schema.Codec<From, unknown, unknown, unknown>
  readonly toSchema: Schema.Codec<To, unknown, unknown, unknown>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly suppliedCheck: Option.Option<WholeCheck>
  readonly steps: ReadonlyArray<Migration<unknown, unknown, unknown>>
}

/** A paired forward (`up`) and rollback (`down`) migration with optional equivalence predicate. */
export interface ReversibleMigration<From, To, SupUp = NoSupplied, SupDown = NoSupplied>
  extends Pipeable.Pipeable {
  readonly _tag: 'ReversibleMigration'
  readonly up: Migration<From, To, SupUp>
  readonly down: Migration<To, From, SupDown>
  readonly equivalence: Option.Option<
    Expr<{ readonly before: From; readonly after: From }, boolean | null>
  >
}

/** Any `Machine` regardless of its state and transitions types. */
export type AnyMachine = Machine<any, Readonly<Record<string, any>>>

/** Extract the state type of a `Machine`. */
export type MachineStateOf<M> =
  M extends Machine<infer S, Readonly<Record<string, unknown>>> ? S : never

/** Extract the union of arms of a `Machine`. */
export type MachineArmOf<M> = M extends Machine<unknown, infer T> ? T[keyof T & string] : never

/** Origin classification of a machine arm (`client`, `answer`, or `internal`). */
export type ArmOriginKind = 'client' | 'answer' | 'internal'

/** Environment seen by an `upcast` arm's `when`, `input`, and `supplied` expressions. */
export interface UpcastEnv<FromState, FromArm> {
  readonly state: FromState
  readonly input: InputOf<FromArm>
  readonly supplied: SuppliedOf<FromArm>
}

/** Path accessors passed to an `upcast` arm's callbacks. */
export interface UpcastPaths<FromState, FromArm> {
  readonly state: PathAccessor<UpcastEnv<FromState, FromArm>, FromState>
  readonly input: PathAccessor<UpcastEnv<FromState, FromArm>, InputOf<FromArm>>
  readonly supplied: PathAccessor<UpcastEnv<FromState, FromArm>, SuppliedOf<FromArm>>
}

/** Uncompiled disposition for one arm of `M1` inside `Migration.machine`. */
export type ArmMigration<FromState, FromArm, ToArm> =
  | {
      readonly _tag: 'Keep'
      readonly fromArm: FromArm
      readonly toArm: ToArm
      readonly commutes: boolean
    }
  | {
      readonly _tag: 'Upcast'
      readonly fromArm: FromArm
      readonly toArm: ToArm
      readonly when: Expr<UpcastEnv<FromState, FromArm>, boolean | null>
      readonly input: Expr<UpcastEnv<FromState, FromArm>, InputOf<ToArm>>
      readonly supplied: Option.Option<Expr<UpcastEnv<FromState, FromArm>, SuppliedOf<ToArm>>>
      readonly commutes: boolean
    }
  | {
      readonly _tag: 'Retire'
      readonly fromArm: FromArm
      readonly reason: string
    }

/** Alias matching the design document's `ArmDisposition` name. */
export type ArmDisposition<FromState, FromArm, ToArm> = ArmMigration<FromState, FromArm, ToArm>

/** Pre-compiled arm disposition stored in `MachineMigration.dispositions` (`ReadonlyMap`). */
export type CompiledArmMigration =
  | {
      readonly _tag: 'Keep'
      readonly fromTag: string
      readonly toTag: string
      readonly origin: ArmOriginKind
      readonly commutes: boolean
      readonly toInputCheck: Option.Option<WholeCheck>
      readonly toInputHoldPlan: Option.Option<WriteHolds>
      readonly toSuppliedCheck: Option.Option<WholeCheck>
      readonly toSuppliedHoldPlan: Option.Option<WriteHolds>
    }
  | {
      readonly _tag: 'Upcast'
      readonly fromTag: string
      readonly toTag: string
      readonly origin: ArmOriginKind
      readonly when: Expr<UpcastEnv<unknown, unknown>, boolean | null>
      readonly input: Expr<UpcastEnv<unknown, unknown>, unknown>
      readonly supplied: Option.Option<Expr<UpcastEnv<unknown, unknown>, unknown>>
      readonly commutes: boolean
      readonly toInputCheck: Option.Option<WholeCheck>
      readonly toInputHoldPlan: Option.Option<WriteHolds>
      readonly inputCarried: Option.Option<CarriedPlaces>
      readonly toSuppliedCheck: Option.Option<WholeCheck>
      readonly toSuppliedHoldPlan: Option.Option<WriteHolds>
      readonly suppliedCarried: Option.Option<CarriedPlaces>
    }
  | {
      readonly _tag: 'Retire'
      readonly fromTag: string
      readonly origin: ArmOriginKind
      readonly reason: string
    }

/** A declarative migration from machine `M1` to machine `M2`, with exhaustive arm dispositions. */
export interface MachineMigration<
  M1 extends AnyMachine,
  M2 extends AnyMachine,
  Supplied = NoSupplied,
>
  extends Pipeable.Pipeable {
  readonly _tag: 'MachineMigration'
  readonly from: M1
  readonly to: M2
  readonly state: Migration<MachineStateOf<M1>, MachineStateOf<M2>, Supplied>
  readonly dispositions: ReadonlyMap<string, CompiledArmMigration>
}
