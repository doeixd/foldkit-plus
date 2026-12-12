/**
 * Staged builder (`Kit.staged`): accumulate dependency-ordered named members
 * where each stage reads `base` and all earlier stages with zero annotations,
 * cycles have no spelling, duplicate keys fail on the colliding key, and the
 * built value can carry its own reader via `Kit.carry`.
 */
import { Pipeable } from 'effect'
import { carry, type Carried, type ReaderSlot } from './kitCarrier.js'
import { refs, type Refs } from './kitRef.js'

const RESERVED_STAGE_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'then'])
type ReservedStageKey = '__proto__' | 'constructor' | 'prototype' | 'then'

/**
 * Reports any key of `Added` that already exists in `Existing` directly on
 * the colliding key line.
 */
export type NoCollisions<Existing, Added> = {
  readonly [K in keyof Added & keyof Existing]: {
    readonly 'duplicate key': K
  }
}

/**
 * Reports any key of `Given` outside `Allowed` as `never` on the offending key.
 */
export type ExactKeys<Allowed extends PropertyKey, Given> = {
  readonly [K in Exclude<keyof Given, Allowed>]: never
}

type StageCheck<Existing, Added> = NoCollisions<Existing, Added> & {
  readonly [K in keyof Added & ReservedStageKey]: {
    readonly 'reserved key': K
  }
}

type Merge<A, B> = {
  readonly [K in keyof A | keyof B]: K extends keyof B ? B[K] : K extends keyof A ? A[K] : never
}

/** Default output of `StagedBuilder.build()` when no `owner` was supplied. */
export interface StagedData<
  Base,
  Acc extends Readonly<Record<string, unknown>>,
  Constraint = unknown,
> {
  readonly base: Base
  readonly derived: Acc
  readonly stages: ReadonlyArray<Readonly<Record<string, Constraint>>>
}

/** Output of `StagedBuilder.build()` when `owner` was supplied: includes typed `Ref`s for every derived member. */
export interface StagedPlan<
  Owner extends string,
  Base,
  Acc extends Readonly<Record<string, unknown>>,
  Constraint = unknown,
> extends StagedData<Base, Acc, Constraint> {
  readonly owner: Owner
  readonly refs: Refs<Owner, Acc>
}

/** Options for `Kit.staged(base, options)`. */
export interface StagedOptions<
  Constraint,
  Owner extends string | undefined = undefined,
  SlotId extends string | undefined = undefined,
  R = never,
> {
  /** When set, `.build()` attaches typed `refs: Refs<Owner, Acc>` under this owner name. */
  readonly owner?: Owner
  /** When set, `.build()` attaches this `[slot, reader]` pair onto the built result via `Kit.carry`. */
  readonly carry?: readonly [ReaderSlot<Exclude<SlotId, undefined>, R>, R]
  /** Optional runtime check invoked on every member added in `.step(...)`. */
  readonly validate?: (value: Constraint, key: string) => void
}

type UncarriedResult<
  Base,
  Acc extends Readonly<Record<string, unknown>>,
  Constraint,
  Owner extends string | undefined,
> = Owner extends string
  ? StagedPlan<Owner, Base, Acc, Constraint>
  : StagedData<Base, Acc, Constraint>

type MaybeCarried<V, SlotId extends string | undefined, R> = SlotId extends string
  ? Carried<V, SlotId, R>
  : V

/**
 * Immutable staged builder. Each `.step(...)` receives `{ base, derived }` from
 * earlier stages, refuses collisions and reserved keys, and returns a new builder.
 * `.build()` seals the accumulated definitions (and attaches any configured `owner`
 * `refs` and `carry` reader); `.build(seal)` transforms them first.
 */
export interface StagedBuilder<
  Base,
  Acc extends Readonly<Record<string, Constraint>>,
  Constraint = unknown,
  Owner extends string | undefined = undefined,
  SlotId extends string | undefined = undefined,
  R = never,
>
  extends Pipeable.Pipeable {
  readonly step: <
    const Added extends Readonly<Record<string, Constraint>> & StageCheck<Acc, Added>,
  >(
    define: (env: { readonly base: NoInfer<Base>; readonly derived: NoInfer<Acc> }) => Added,
  ) => StagedBuilder<Base, Merge<Acc, Added>, Constraint, Owner, SlotId, R>
  readonly build: {
    (): MaybeCarried<UncarriedResult<Base, Acc, Constraint, Owner>, SlotId, R>
    <Sealed extends object>(
      seal: (built: UncarriedResult<Base, Acc, Constraint, Owner>) => Sealed,
    ): MaybeCarried<Sealed, SlotId, R>
  }
}

const copyClean = <T>(
  prev: Readonly<Record<string, T>>,
  added: Readonly<Record<string, T>>,
  validate?: (value: T, key: string) => void,
): {
  readonly merged: Readonly<Record<string, T>>
  readonly stage: Readonly<Record<string, T>>
} => {
  const merged = Object.create(null) as Record<string, T>
  for (const key of Object.keys(prev)) {
    Object.defineProperty(merged, key, {
      value: prev[key]!,
      enumerable: true,
      writable: false,
      configurable: false,
    })
  }
  const stage = Object.create(null) as Record<string, T>
  for (const key of Object.keys(added)) {
    if (RESERVED_STAGE_KEYS.has(key)) {
      throw new Error(`[metakit/kit] staged.step: reserved key "${key}"`)
    }
    if (Object.hasOwn(merged, key)) {
      throw new Error(
        `[metakit/kit] staged.step: duplicate key "${key}" was already defined in an earlier stage`,
      )
    }
    const value = added[key]!
    validate?.(value, key)
    const desc: PropertyDescriptor = {
      value,
      enumerable: true,
      writable: false,
      configurable: false,
    }
    Object.defineProperty(merged, key, desc)
    Object.defineProperty(stage, key, desc)
  }
  return { merged: Object.freeze(merged), stage: Object.freeze(stage) }
}

const makeBuilder = <
  Base,
  Acc extends Readonly<Record<string, Constraint>>,
  Constraint,
  Owner extends string | undefined,
  SlotId extends string | undefined,
  R,
>(
  base: Base,
  acc: Acc,
  stages: ReadonlyArray<Readonly<Record<string, Constraint>>>,
  options: StagedOptions<Constraint, Owner, SlotId, R> | undefined,
): StagedBuilder<Base, Acc, Constraint, Owner, SlotId, R> => {
  const step: StagedBuilder<Base, Acc, Constraint, Owner, SlotId, R>['step'] = define => {
    const added = define({ base, derived: acc })
    const { merged, stage } = copyClean(acc, added, options?.validate)
    return makeBuilder(
      base,
      merged as Merge<Acc, typeof added>,
      Object.freeze([...stages, stage]),
      options,
    )
  }

  const build = (seal?: (built: unknown) => object): unknown => {
    const data: Record<string, unknown> = {
      base,
      derived: acc,
      stages,
    }
    if (options?.owner !== undefined) {
      data['owner'] = options.owner
      data['refs'] = refs(options.owner, acc as Readonly<Record<string, unknown>>)
    }
    const frozenData = Object.freeze(data)
    const result = seal === undefined ? frozenData : seal(frozenData)
    if (options?.carry !== undefined) {
      const [slot, reader] = options.carry
      return carry(result, slot, reader)
    }
    return result
  }

  return Object.freeze({
    pipe() {
      return Pipeable.pipeArguments(this, arguments)
    },
    step,
    // cast: TypeScript cannot verify overloaded return against conditional MaybeCarried in one body.
    build: build as StagedBuilder<Base, Acc, Constraint, Owner, SlotId, R>['build'],
  })
}

const startStaged = <
  Constraint,
  Base,
  const Owner extends string | undefined = undefined,
  const SlotId extends string | undefined = undefined,
  R = never,
>(
  base: Base,
  options?: StagedOptions<Constraint, Owner, SlotId, R>,
): StagedBuilder<Base, {}, Constraint, Owner, SlotId, R> => {
  if (options?.owner !== undefined && options.owner.trim().length === 0) {
    throw new Error('[metakit/kit] staged: owner must be a non-empty string')
  }
  const empty = Object.freeze(Object.create(null)) as {}
  return makeBuilder(base, empty, Object.freeze([]), options)
}

/**
 * Start a staged builder over `base`:
 * - Unconstrained: `Kit.staged(base, options?)`
 * - Constrained per stage member: `Kit.staged<Expr<Order, unknown>>()(base, options?)`
 */
export function staged<Constraint>(): <
  Base,
  const Owner extends string | undefined = undefined,
  const SlotId extends string | undefined = undefined,
  R = never,
>(
  base: Base,
  options?: StagedOptions<Constraint, Owner, SlotId, R>,
) => StagedBuilder<Base, {}, Constraint, Owner, SlotId, R>
export function staged<
  Base,
  const Owner extends string | undefined = undefined,
  const SlotId extends string | undefined = undefined,
  R = never,
>(
  base: Base,
  options?: StagedOptions<unknown, Owner, SlotId, R>,
): StagedBuilder<Base, {}, unknown, Owner, SlotId, R>
export function staged(...args: ReadonlyArray<unknown>): unknown {
  if (args.length === 0) {
    return (base: unknown, opts?: StagedOptions<unknown, string | undefined>) =>
      startStaged(base, opts)
  }
  return startStaged(args[0], args[1] as StagedOptions<unknown, string | undefined> | undefined)
}
