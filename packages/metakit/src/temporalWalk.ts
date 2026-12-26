/** Walks: run a scenario's steps in seeded orders and check a property after each (`@doeixd/metakit/temporal`). */
import { Cause, Data, Effect, Exit, Option, Result, type Scope } from 'effect'
import { claimOf, comparedAny, type ClaimCount, type Untested } from './comparedCases.js'

/** One step of a scenario: a send, an answer, a reconnect. */
export interface Step<State, Name extends string, Of extends string = never> {
  readonly name: Name
  /** The Message or transition this step is an instance of: what an obligation's `over` names. */
  readonly of?: Of
  /** The steps of the scenario that must have run before this one (an answer after its send). */
  readonly after?: ReadonlyArray<Step<State, NoInfer<Name>, string>>
  readonly run: (state: State) => State
}

/** Steps a walk orders, and what must hold after each. */
export interface Scenario<State, Name extends string, Of extends string = never> {
  readonly initial: () => State
  readonly steps: ReadonlyArray<Step<State, Name, Of>>
  /** Asked after every step, with the steps run so far: a reason when the property is broken. */
  readonly holds: (state: State, ran: ReadonlyArray<Name>) => Option.Option<string>
}

/**
 * What a walk found. `Broken` carries the `seed` whose order broke the
 * property (`walk(scenario, { seed, runs: 1 })` runs it again), that order up
 * to the failing step, and the fewest of its steps that still break it.
 * `Held` says how many `runs` compared something, always one or more.
 * `Unwitnessed` is the walk that compared nothing, and why: it shows neither
 * that the property holds nor that it breaks, and discharges no obligation.
 */
export type WalkResult<Name = string> = Data.TaggedEnum<{
  Held: { readonly seed: number; readonly runs: number }
  Unwitnessed: { readonly seed: number; readonly reason: string }
  Broken: {
    readonly seed: number
    readonly interleaving: ReadonlyArray<Name>
    readonly minimal: ReadonlyArray<Name>
    readonly reason: string
  }
}>

interface WalkResultDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: WalkResult<this['A']>
}

const made = /* @__PURE__ */ Data.taggedEnum<WalkResultDefinition>()

/** Constructors, `$is` and `$match` for a walk's result. `Held` throws when `runs` is not positive. */
export const WalkResult: Data.TaggedEnum.GenericConstructor<WalkResultDefinition> = {
  Held: args => {
    if (!comparedAny(args.runs)) {
      throw new Error(
        `[metakit] WalkResult.Held: a walk that compared no run holds nothing, got runs ${args.runs}; answer WalkResult.Unwitnessed`,
      )
    }
    return made.Held(args)
  },
  Unwitnessed: made.Unwitnessed,
  Broken: made.Broken,
  $is: made.$is,
  $match: made.$match,
}

/**
 * `Held` over the `runs` of a walk whose `claim` was compared in every part,
 * or `Unwitnessed`, for what `reason` says of the parts that were not.
 */
export const heldOver = <Part>(
  seed: number,
  runs: number,
  claim: ClaimCount<Part>,
  reason: (untested: ReadonlyArray<Untested<Part>>) => string,
): Exclude<WalkResult<never>, { readonly _tag: 'Broken' }> =>
  Result.match(claim.settle(), {
    onSuccess: () => WalkResult.Held({ seed, runs }),
    onFailure: untested => WalkResult.Unwitnessed({ seed, reason: reason(untested) }),
  })

/** A walk's property, asked after each step of an order: an order of no steps never asks it. */
const property = () => claimOf(['the property'])
const noSteps = () => 'the scenario has no steps, so its property was never asked'

export interface WalkOptions {
  /** The first order's seed; each further run adds one. `1` unless given. */
  readonly seed?: number
  /** How many orders to try. `200` unless given. */
  readonly runs?: number
}

/**
 * A small seeded generator (mulberry32): the same seed gives the same orders everywhere.
 * Not Effect's `Random.withSeed`: it works only inside an Effect, and Effect does not
 * promise its sequence across versions, while a walk's printed seed must replay outside
 * an Effect and after an upgrade.
 */
export const generator = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Run `scenario`'s steps in `runs` seeded orders, each respecting every
 * step's `after`, asking `holds` after every step. The first broken order
 * stops the walk. A scenario with no steps asks nothing: `Unwitnessed`.
 *
 * Throws for a scenario no order can run: two steps of one name, an `after`
 * naming no step, or steps waiting on each other.
 */
export const walk = <State, Name extends string, Of extends string = never>(
  scenario: Scenario<State, Name, Of>,
  options?: WalkOptions,
): WalkResult<Name> => {
  type S = Step<State, Name, Of>
  const { steps } = scenario
  const names = new Set<Name>()
  for (const step of steps) {
    if (names.has(step.name)) {
      throw new Error(`[metakit] Temporal.walk: two steps are named "${step.name}"`)
    }
    names.add(step.name)
  }
  const own = new Set<object>(steps)
  for (const step of steps) {
    const unknown = (step.after ?? []).find(dependency => !own.has(dependency))
    if (unknown !== undefined) {
      throw new Error(
        `[metakit] Temporal.walk: step "${step.name}" runs after "${unknown.name}", which is no step of this scenario`,
      )
    }
  }

  /** One seeded order of every step, each after the steps it waits on. */
  const orderOf = (seed: number): ReadonlyArray<S> => {
    const next = generator(seed)
    const ran = new Set<object>()
    const waiting = [...steps]
    const order: Array<S> = []
    while (waiting.length > 0) {
      const ready = waiting.filter(step =>
        (step.after ?? []).every(dependency => ran.has(dependency)),
      )
      if (ready.length === 0) {
        throw new Error(
          `[metakit] Temporal.walk: steps ${waiting.map(step => `"${step.name}"`).join(', ')} wait on each other`,
        )
      }
      const step = ready[Math.floor(next() * ready.length)]!
      waiting.splice(waiting.indexOf(step), 1)
      ran.add(step)
      order.push(step)
    }
    return order
  }

  const asked = property()

  /** The steps of `order` up to the first after which the property is broken, and why. */
  const broken = (
    order: ReadonlyArray<S>,
  ): Option.Option<{ readonly ran: ReadonlyArray<S>; readonly reason: string }> => {
    let state = scenario.initial()
    const ran: Array<Name> = []
    for (const [at, step] of order.entries()) {
      state = step.run(state)
      ran.push(step.name)
      asked.compared(0)
      const reason = scenario.holds(state, ran)
      if (Option.isSome(reason)) {
        return Option.some({ ran: order.slice(0, at + 1), reason: reason.value })
      }
    }
    return Option.none()
  }

  /** `failing` without each step that nothing left waits on and the break does not need. */
  const shrunk = (failing: {
    readonly ran: ReadonlyArray<S>
    readonly reason: string
  }): { readonly ran: ReadonlyArray<S>; readonly reason: string } => {
    for (const step of failing.ran) {
      const rest = failing.ran.filter(other => other !== step)
      if (rest.some(other => (other.after ?? []).includes(step))) continue
      const still = broken(rest)
      if (Option.isSome(still)) return shrunk(still.value)
    }
    return failing
  }

  const first = options?.seed ?? 1
  const runs = options?.runs ?? 200
  if (!Number.isInteger(runs) || runs <= 0) {
    throw new Error(`[metakit] Temporal.walk: runs must be a positive integer, got ${runs}`)
  }
  for (let run = 0; run < runs; run++) {
    const seed = first + run
    const failing = broken(orderOf(seed))
    if (Option.isSome(failing)) {
      const least = shrunk(failing.value)
      return WalkResult.Broken({
        seed,
        interleaving: failing.value.ran.map(step => step.name),
        minimal: least.ran.map(step => step.name),
        reason: least.reason,
      })
    }
  }
  return heldOver(first, runs, asked, noSteps)
}

/** One step of an `EffectScenario`: an effectful send, exchange, or transaction. */
export interface EffectStep<World, Name extends string, E = unknown, R = never> {
  readonly name: Name
  /** The steps of the scenario that must have run before this one. */
  readonly after?: ReadonlyArray<EffectStep<World, NoInfer<Name>, E, R>>
  readonly run: (world: World) => Effect.Effect<void, E, R>
}

/** `Scenario` for Effect-native steps: each order runs inside its own `Scope` for automatic teardown. */
export interface EffectScenario<World, Name extends string, E = unknown, R = never> {
  readonly initial: Effect.Effect<World, E, Scope.Scope | R>
  readonly steps: ReadonlyArray<EffectStep<World, Name, E, R>>
  /** Asked after every step, with the steps run so far: a reason when the property is broken. */
  readonly holds: (
    world: World,
    ran: ReadonlyArray<Name>,
  ) => Effect.Effect<Option.Option<string>, E, R>
}

/**
 * Effect-native `walk`: runs seeded valid interleavings inside `Effect.scoped`,
 * checks `holds` after every step, and shrinks any failing interleaving to a
 * minimal witness. A step or check that fails or dies breaks the property with
 * its rendered `Cause`.
 */
export const walkEffect = <World, Name extends string, E, R>(
  scenario: EffectScenario<World, Name, E, R>,
  options?: WalkOptions,
): Effect.Effect<WalkResult<Name>, never, R> =>
  Effect.suspend(() => {
    type S = EffectStep<World, Name, E, R>
    const { steps } = scenario
    const names = new Set<Name>()
    for (const step of steps) {
      if (names.has(step.name)) {
        return Effect.die(
          new Error(`[metakit] Temporal.walkEffect: two steps are named "${step.name}"`),
        )
      }
      names.add(step.name)
    }
    const own = new Set<object>(steps)
    for (const step of steps) {
      const unknown = (step.after ?? []).find(dependency => !own.has(dependency))
      if (unknown !== undefined) {
        return Effect.die(
          new Error(
            `[metakit] Temporal.walkEffect: step "${step.name}" runs after "${unknown.name}", which is no step of this scenario`,
          ),
        )
      }
    }

    const first = options?.seed ?? 1
    const runs = options?.runs ?? 30
    if (!Number.isInteger(runs) || runs <= 0) {
      return Effect.die(
        new Error(`[metakit] Temporal.walkEffect: runs must be a positive integer, got ${runs}`),
      )
    }

    const orderOf = (seed: number): ReadonlyArray<S> => {
      const next = generator(seed)
      const ran = new Set<object>()
      const waiting = [...steps]
      const order: Array<S> = []
      while (waiting.length > 0) {
        const ready = waiting.filter(step =>
          (step.after ?? []).every(dependency => ran.has(dependency)),
        )
        const step = ready[Math.floor(next() * ready.length)]
        if (step === undefined) {
          throw new Error(
            '[metakit] Temporal.walkEffect: steps wait on each other, or on one that is no step',
          )
        }
        waiting.splice(waiting.indexOf(step), 1)
        ran.add(step)
        order.push(step)
      }
      return order
    }

    const asked = property()

    const formatCause = (cause: Cause.Cause<unknown>): string => {
      const squashed = Cause.squash(cause)
      return squashed instanceof Error ? squashed.message : String(squashed)
    }

    const broken = (
      order: ReadonlyArray<S>,
    ): Effect.Effect<
      Option.Option<{ readonly ran: ReadonlyArray<S>; readonly reason: string }>,
      never,
      R
    > =>
      Effect.scoped(
        Effect.gen(function* () {
          const worldExit = yield* Effect.exit(scenario.initial)
          if (Exit.isFailure(worldExit)) {
            return Option.some({
              ran: [] as ReadonlyArray<S>,
              reason: `initial failed: ${formatCause(worldExit.cause)}`,
            })
          }
          const world = worldExit.value
          const ran: Array<Name> = []
          for (const [at, step] of order.entries()) {
            const stepExit = yield* Effect.exit(step.run(world))
            const nextRan = [...ran, step.name]
            asked.compared(0)
            const reason = Exit.isFailure(stepExit)
              ? Option.some(`${step.name} threw: ${formatCause(stepExit.cause)}`)
              : yield* Effect.exit(scenario.holds(world, nextRan)).pipe(
                  Effect.map(holdsExit =>
                    Exit.isFailure(holdsExit)
                      ? Option.some(`${step.name} holds failed: ${formatCause(holdsExit.cause)}`)
                      : holdsExit.value,
                  ),
                )
            ran.push(step.name)
            if (Option.isSome(reason)) {
              return Option.some({ ran: order.slice(0, at + 1), reason: reason.value })
            }
          }
          return Option.none()
        }),
      )

    const shrunk = (failing: {
      readonly ran: ReadonlyArray<S>
      readonly reason: string
    }): Effect.Effect<{ readonly ran: ReadonlyArray<S>; readonly reason: string }, never, R> =>
      Effect.gen(function* () {
        for (const step of failing.ran) {
          const rest = failing.ran.filter(other => other !== step)
          if (rest.some(other => (other.after ?? []).includes(step))) continue
          const still = yield* broken(rest)
          if (Option.isSome(still)) return yield* shrunk(still.value)
        }
        return failing
      })

    return Effect.gen(function* () {
      for (let run = 0; run < runs; run++) {
        const seed = first + run
        const failing = yield* broken(orderOf(seed))
        if (Option.isSome(failing)) {
          const least = yield* shrunk(failing.value)
          return WalkResult.Broken({
            seed,
            interleaving: failing.value.ran.map(step => step.name),
            minimal: least.ran.map(step => step.name),
            reason: least.reason,
          })
        }
      }
      return heldOver(first, runs, asked, noSteps)
    })
  })

/** One step of an `AsyncScenario`: a send, an exchange, a transaction, awaited. */
export interface AsyncStep<World, Name extends string> {
  readonly name: Name
  /** The steps of the scenario that must have run before this one. */
  readonly after?: ReadonlyArray<AsyncStep<World, NoInfer<Name>>>
  readonly run: (world: World) => Promise<void>
}

/** `Scenario` for steps that must be awaited: each order runs on a world of its own. */
export interface AsyncScenario<World, Name extends string> {
  readonly initial: () => Promise<World>
  readonly steps: ReadonlyArray<AsyncStep<World, Name>>
  /** Asked after every step, with the steps run so far: a reason when the property is broken. */
  readonly holds: (world: World, ran: ReadonlyArray<Name>) => Promise<Option.Option<string>>
  /** Closes the world an order ran on, whether or not it broke the property. */
  readonly finish?: (world: World) => Promise<void>
}

/**
 * `walk` for steps that must be awaited (an exchange, an IndexedDB
 * transaction): the same seeded orders, each step after the ones it waits on,
 * the property asked after every step, the same `WalkResult` with the seed and
 * the shortest order that still breaks it. A step that throws breaks the
 * property with its message. `runs` is `30` unless given.
 *
 * Throws for steps that wait on each other, or on one that is no step.
 */
export const walkAsync = async <World, Name extends string>(
  scenario: AsyncScenario<World, Name>,
  options?: WalkOptions,
): Promise<WalkResult<Name>> => {
  type Converted = EffectStep<World, Name, unknown, never>
  const converted = new Map<AsyncStep<World, Name>, Converted>()
  /** One effectful step per async step, so `after` keeps pointing at the same step. */
  const convert = (step: AsyncStep<World, Name>): Converted => {
    const found = converted.get(step)
    if (found !== undefined) return found
    const after: Array<Converted> = []
    const made: Converted = {
      name: step.name,
      after,
      run: world => Effect.tryPromise({ try: () => step.run(world), catch: cause => cause }),
    }
    converted.set(step, made)
    for (const dependency of step.after ?? []) after.push(convert(dependency))
    return made
  }
  return Effect.runPromise(
    walkEffect<World, Name, unknown, never>(
      {
        initial: Effect.acquireRelease(
          Effect.tryPromise({ try: () => scenario.initial(), catch: cause => cause }),
          world =>
            scenario.finish === undefined
              ? Effect.void
              : Effect.promise(() => scenario.finish!(world)).pipe(Effect.ignore),
        ),
        steps: scenario.steps.map(convert),
        holds: (world, ran) =>
          Effect.tryPromise({ try: () => scenario.holds(world, ran), catch: cause => cause }),
      },
      options,
    ),
  )
}
