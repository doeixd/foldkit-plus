/**
 * What a single-step proof cannot cover (`@doeixd/metakit/temporal`).
 *
 * `Prove.transition` shows one step keeps a rule, from any valid state. Two
 * things lie outside it:
 *
 * 1. **What the store must do.** A rule holds across concurrent writers only
 *    if the store runs them as the proof assumes. `requirements` reads which
 *    capability each declared rule needs, and `@doeixd/metakit/store`'s `mount` throws
 *    where a store that cannot give one is asked to hold the rule.
 * 2. **What the order of events must not change.** Two transitions that touch
 *    the same state can be answered in either order. `obligations` names each
 *    such pair as an obligation of kind `walk`, `walk` runs a scenario's steps
 *    in seeded orders and checks a property after every step, and
 *    `undischarged` lists the obligations no passing walk covers.
 */
import { Cause, Data, Effect, Exit, Option, type Scope } from 'effect'
import type { Aggregate } from './aggregates.js'
import * as Expr from './expr.js'
import type { Machine } from './machine.js'
import * as Path from './path.js'
import type { Requirement } from './store.js'
import * as Transition from './transition.js'
import type * as Verdict from './verdict.js'

type Tagged = Pick<Aggregate<unknown>, '_tag'>

/**
 * The capability each declared rule needs, by the rule's key.
 *
 * - An aggregate (`Rows.sum`, `Rows.count`, …) reads every row under one
 *   parent, so two writers that each read a value admitting them can together
 *   break a rule over it: it needs `parent-serialized`.
 * - A transition that reads the state it writes, or writes a state whose
 *   Schema carries rules, needs `row-atomic`: its proof assumes the state the
 *   guard read is the state the writes land on. A transition that writes
 *   nothing needs nothing.
 *
 * Throws for a key declared as both a transition and an aggregate.
 */
export const requirements = <
  State = never,
  Transitions extends Readonly<Record<string, unknown>> = {},
  Aggregates extends Readonly<Record<string, Tagged>> = {},
>(declared: {
  readonly machine?: Machine<State, Transitions>
  readonly aggregates?: Aggregates
}): ReadonlyArray<Requirement<(keyof Transitions & string) | (keyof Aggregates & string)>> => {
  type Rule = (keyof Transitions & string) | (keyof Aggregates & string)
  const out: Array<Requirement<Rule>> = []
  const machine = declared.machine
  if (machine !== undefined) {
    const ruled = Expr.rulesOf(machine.stateSchema).length > 0
    for (const [tag, { reads, writes }] of Object.entries(footprintsOf(machine))) {
      if (writes.length === 0) continue
      const readsState = Option.match(reads, { onNone: () => true, onSome: r => r.length > 0 })
      if (!readsState && !ruled) continue
      out.push({
        rule: tag as Rule,
        needs: 'row-atomic',
        because: readsState
          ? 'it writes from the state it read'
          : "it writes a state whose Schema's rules it must keep",
      })
    }
  }
  for (const key of Object.keys(declared.aggregates ?? {})) {
    if (machine !== undefined && Object.hasOwn(machine.transitions, key)) {
      throw new Error(
        `[metakit] Temporal.requirements: "${key}" names both a transition and an aggregate`,
      )
    }
    out.push({
      rule: key as Rule,
      needs: 'parent-serialized',
      because: 'it reads every row under one parent',
    })
  }
  return out
}

/**
 * Something to show by running steps in several orders: `detail` says what,
 * `over` names the Messages or transitions whose order is in question.
 */
export interface WalkObligation<Name extends string = string, Over extends string = string>
  extends Verdict.Obligation {
  readonly kind: 'walk'
  readonly name: Name
  readonly over: ReadonlyArray<Over>
  /** Require a sample of each order of the two named transition occurrences. */
  readonly eitherOrder?: true
}

/** A walk obligation a check of your own emits. */
export const obligation = <const Name extends string, const Over extends string>(declared: {
  readonly name: Name
  readonly shows: string
  readonly over: ReadonlyArray<Over>
}): WalkObligation<Name, Over> => ({
  kind: 'walk',
  name: declared.name,
  detail: declared.shows,
  over: declared.over,
})

type Paths = ReadonlyArray<ReadonlyArray<string>>

interface Footprint {
  readonly reads: Option.Option<Paths>
  readonly writes: Paths
}

/** Each transition's reads of the state and its writes, from the state. */
const footprintsOf = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): Readonly<Record<string, Footprint>> =>
  Object.fromEntries(
    Object.entries(machine.transitions).map(([tag, transition]) => {
      const { stateReads, writes } = Transition.footprint(
        transition as Transition.Transition<State, unknown, unknown>,
      )
      return [tag, { reads: stateReads, writes }]
    }),
  )

/** Whether one path is the other or lies inside it (respecting `*` wildcards). */
const overlaps = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  Path.meets(left, right)

/** Whether what `writer` writes is something `other` reads or writes. */
const disturbs = (writer: Footprint, other: Footprint): boolean =>
  writer.writes.some(
    written =>
      other.writes.some(path => overlaps(written, path)) ||
      Option.match(other.reads, {
        onNone: () => true,
        onSome: reads => reads.some(path => overlaps(written, path)),
      }),
  )

/**
 * One walk obligation for each pair of `machine`'s transitions whose order
 * matters: one writes what the other reads or writes (a transition that writes
 * pairs with itself). Each step is proved alone, so every order keeps the
 * state's rules; what no step proves is that answers arriving in another order
 * than the steps were sent leave the same state. Transitions that touch
 * disjoint state commute and get none.
 */
export const obligations = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): ReadonlyArray<
  WalkObligation<
    `${keyof Transitions & string}/${keyof Transitions & string}`,
    keyof Transitions & string
  >
> => {
  type Tag = keyof Transitions & string
  const prints = Object.entries(footprintsOf(machine)) as ReadonlyArray<readonly [Tag, Footprint]>
  return prints.flatMap(([first, a], at) =>
    prints
      .slice(at)
      .filter(([, b]) => disturbs(a, b) || disturbs(b, a))
      .map(([second]) => ({
        kind: 'walk' as const,
        name: `${first}/${second}` as const,
        detail: `answers to ${first} and ${second} arriving in either order leave the state their sending order leaves`,
        over: [first, second],
        eitherOrder: true as const,
      })),
  )
}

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
 */
export type WalkResult<Name = string> = Data.TaggedEnum<{
  Held: { readonly seed: number; readonly runs: number }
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

export const WalkResult = Data.taggedEnum<WalkResultDefinition>()

export interface WalkOptions {
  /** The first order's seed; each further run adds one. `1` unless given. */
  readonly seed?: number
  /** How many orders to try. `200` unless given. */
  readonly runs?: number
}

/** A small seeded generator (mulberry32): the same seed gives the same orders everywhere. */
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
 * stops the walk.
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

  /** The steps of `order` up to the first after which the property is broken, and why. */
  const broken = (
    order: ReadonlyArray<S>,
  ): Option.Option<{ readonly ran: ReadonlyArray<S>; readonly reason: string }> => {
    let state = scenario.initial()
    const ran: Array<Name> = []
    for (const [at, step] of order.entries()) {
      state = step.run(state)
      ran.push(step.name)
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
  return WalkResult.Held({ seed: first, runs })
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
      return WalkResult.Held({ seed: first, runs })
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

/**
 * A walk run for one obligation, and what it found. `answer` is set only by a
 * walk that was asked what the order does rather than to show it never
 * matters (`@doeixd/metakit/pairs`): its `Broken` result is the answer, an order that
 * gives another state, and the obligation is discharged by it.
 */
export interface Discharge<Name extends string = string> {
  readonly obligation: Name
  readonly result: WalkResult
  readonly answer?: 'order-matters'
  readonly coverage?: PairCoverage
}

export type OrderCoverage = 'observed' | 'causally-forbidden' | 'unsampled'

/** The matched scenario occurrences and which directions the walk exercised. */
export interface PairCoverage {
  readonly steps: readonly [string, string]
  readonly forward: OrderCoverage
  readonly reverse: OrderCoverage
}

const closes = (obligation: WalkObligation, { result, answer, coverage }: Discharge): boolean =>
  obligation.eitherOrder
    ? WalkResult.$is('Held')(result) &&
      coverage?.forward === 'observed' &&
      coverage.reverse === 'observed'
    : WalkResult.$is('Held')(result) || answer !== undefined

/** A recorded walk that broke the ordinary question; an exploratory pair's answer is not one. */
const broke = (walks: ReadonlyArray<Discharge>): Discharge | undefined =>
  walks.find(({ result, answer }) => WalkResult.$is('Broken')(result) && answer === undefined)

/**
 * Walk `scenario` for `obligation`. Throws when the scenario has no step for
 * one of the obligation's `over` (a pair of one transition needs two steps of
 * it). An either-order obligation matches the first distinct occurrences in
 * scenario order and runs each feasible direction before the seeded walk.
 * Replay a forced order with the same scenario and
 * discharge options, or use the step names in the failing interleaving.
 */
export const discharge = <Name extends string, Over extends string, State, StepName extends string>(
  obligation: WalkObligation<Name, Over>,
  scenario: Scenario<State, StepName, NoInfer<Over>>,
  options?: WalkOptions,
): Discharge<Name> => {
  type S = Step<State, StepName, NoInfer<Over>>
  const available = [...scenario.steps]
  const matched: Array<S> = []
  for (const needed of obligation.over) {
    const at = available.findIndex(step => step.of === needed)
    if (at < 0) {
      throw new Error(
        `[metakit] Temporal.discharge: obligation "${obligation.name}" is over ${obligation.over.join(', ')}, but the scenario has too few steps of "${needed}"`,
      )
    }
    matched.push(available[at]!)
    available.splice(at, 1)
  }
  if (!obligation.eitherOrder)
    return { obligation: obligation.name, result: walk(scenario, options) }

  const [first, second] = matched
  if (first === undefined || second === undefined || matched.length !== 2) {
    throw new Error(`[metakit] Temporal.discharge: "${obligation.name}" must name two occurrences`)
  }
  const canPrecede = (before: S, after: S): boolean => {
    const seen = new Set<object>()
    const pending: Array<Step<State, StepName, string>> = [before]
    for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
      if (step === after) return false
      if (seen.has(step)) continue
      seen.add(step)
      pending.push(...(step.after ?? []))
    }
    return true
  }
  const coverage: {
    steps: readonly [StepName, StepName]
    forward: OrderCoverage
    reverse: OrderCoverage
  } = {
    steps: [first.name, second.name],
    forward: canPrecede(first, second) ? 'unsampled' : 'causally-forbidden',
    reverse: canPrecede(second, first) ? 'unsampled' : 'causally-forbidden',
  }
  const seed = options?.seed ?? 1
  const runs = options?.runs ?? 200
  if (!Number.isInteger(runs) || runs <= 0) {
    throw new Error(`[metakit] Temporal.walk: runs must be a positive integer, got ${runs}`)
  }
  let sampled = 0
  for (const [direction, before, after] of [
    ['forward', first, second],
    ['reverse', second, first],
  ] as const) {
    if (coverage[direction] === 'causally-forbidden') continue
    // Each step is copied so `after` can point at the copies; the one forced to wait gains `before`.
    const copies = new Map<
      Step<State, StepName, string>,
      S & { readonly after: Array<Step<State, StepName, string>> }
    >(scenario.steps.map(step => [step, { ...step, after: [] }]))
    for (const [step, copy] of copies) {
      for (const dependency of step.after ?? []) {
        copy.after.push(copies.get(dependency) ?? dependency)
      }
      if (step === after) copy.after.push(copies.get(before)!)
    }
    const steps = [...copies.values()]
    const result = walk({ ...scenario, steps }, { seed, runs: 1 })
    if (WalkResult.$is('Broken')(result)) {
      if (result.interleaving.includes(after.name)) coverage[direction] = 'observed'
      return { obligation: obligation.name, result, coverage }
    }
    coverage[direction] = 'observed'
    sampled++
  }
  const result = walk(scenario, options)
  return {
    obligation: obligation.name,
    coverage,
    result: WalkResult.$match(result, {
      Held: () => WalkResult.Held({ seed, runs: runs + sampled }),
      Broken: () => result,
    }),
  }
}

/**
 * The obligations no walk that held covers: assert it is empty in a test. A
 * discharge naming no obligation of the list is a type error.
 */
export const undischarged = <Name extends string, Over extends string>(
  owed: ReadonlyArray<WalkObligation<Name, Over>>,
  discharges: ReadonlyArray<Discharge<NoInfer<Name>>>,
): ReadonlyArray<WalkObligation<Name, Over>> => {
  const byName = new Map<string, Array<Discharge<NoInfer<Name>>>>()
  for (const discharge of discharges) {
    const walks = byName.get(discharge.obligation) ?? []
    walks.push(discharge)
    byName.set(discharge.obligation, walks)
  }
  return owed.filter(owned => {
    const walks = byName.get(owned.name) ?? []
    return broke(walks) !== undefined || !walks.some(walk => closes(owned, walk))
  })
}

/** Where an obligation belongs: `owner` names the machine or protocol, `where` the place that declared it. */
export interface Scope {
  readonly owner: string
  /** `file:line` of the declaring code; read from the call stack when left out. */
  readonly where?: string
}

/** An obligation no walk that held covers, and why it is open. */
export interface OpenObligation {
  readonly owner: string
  readonly where: string
  readonly obligation: WalkObligation
  readonly why: string
}

/** An obligation a walk covers, and what the walk found. */
export interface DischargedObligation {
  readonly owner: string
  readonly where: string
  readonly obligation: WalkObligation
  readonly discharge: Discharge
}

/** A pair decided without a test, why, and the walk that checked the decision, if one ran. */
export interface DecidedPair {
  readonly owner: string
  readonly where: string
  readonly name: string
  readonly reason: string
  readonly checked: Option.Option<WalkResult>
}

/** What some evidence shows: open and discharged obligations, and the pairs decided without a test. */
export interface ObligationReport {
  readonly open: ReadonlyArray<OpenObligation>
  readonly discharged: ReadonlyArray<DischargedObligation>
  readonly decided: ReadonlyArray<DecidedPair>
  /** The decided pairs a walk showed to give another state in one order: each is a wrong decision. */
  readonly refuted: ReadonlyArray<DecidedPair>
  /** No obligation is open and no decision is refuted. */
  readonly ok: boolean
  /** The report as text: open first, then discharged, then decided with the reason. */
  readonly format: () => string
}

/**
 * One owner's account of its obligations, as plain data: what it owes, the
 * walks that ran for them, and the pairs it decided without a test. Made by
 * `evidence`; `report` reads any number of them.
 */
export interface Evidence {
  readonly owner: string
  /** `file:line` of the code that made it. */
  readonly where: string
  readonly owed: ReadonlyArray<WalkObligation>
  readonly discharges: ReadonlyArray<Discharge>
  /** The pairs decided without a test: the rule that decided each, and the walk that checked it if one ran. */
  readonly decided: ReadonlyArray<{
    readonly name: string
    readonly reason: string
    readonly checked: Option.Option<WalkResult>
  }>
}

/** The first frame of the call stack outside metakit itself, as `file:line`. */
const callerOf = (): string => {
  const frame = (new Error().stack ?? '')
    .split('\n')
    .slice(1)
    .find(
      line => !/[\\/]metakit[\\/](?:src|dist)[\\/]/.test(line) && !line.includes('node:internal'),
    )
  return /([^\s()]+:\d+):\d+\)?\s*$/.exec(frame ?? '')?.[1]?.replace(/^file:\/+/, '') ?? 'unknown'
}

const describeResult = (result: WalkResult): string =>
  WalkResult.$match(result, {
    Held: ({ seed, runs }) => `held over ${runs} runs from seed ${seed}`,
    Broken: ({ seed, minimal, reason }) =>
      `broke at seed ${seed} in the order ${minimal.join(', ')}: ${reason}`,
  })

const describeDischarge = ({ result, coverage }: Discharge): string => {
  if (coverage === undefined) return describeResult(result)
  const [first, second] = coverage.steps
  return `${describeResult(result)} (sampled orders: ${first} before ${second}: ${coverage.forward}; ${second} before ${first}: ${coverage.reverse})`
}

/** The case a walk found where the order matters: its seed, and what differed. */
const describeAnswer = (result: WalkResult): string =>
  WalkResult.$match(result, {
    Held: () => 'the walk held',
    Broken: ({ seed, reason }) => `seed ${seed}: ${reason}`,
  })

/**
 * The walks of `account` by the obligation each names. Throws, naming `by`, for
 * a name the account lists twice (owed or decided) and for a walk of a name it
 * does not owe.
 */
const walksOf = (account: Evidence, by: string): ReadonlyMap<string, ReadonlyArray<Discharge>> => {
  const listed = new Set<string>()
  for (const { name } of [...account.owed, ...account.decided]) {
    if (listed.has(name)) {
      throw new Error(`[metakit] Temporal.${by}: ${account.owner} lists "${name}" twice`)
    }
    listed.add(name)
  }
  const walks = new Map<string, Array<Discharge>>(account.owed.map(({ name }) => [name, []]))
  for (const discharge of account.discharges) {
    const found = walks.get(discharge.obligation)
    if (found === undefined) {
      throw new Error(
        `[metakit] Temporal.${by}: ${account.owner} owes no obligation "${discharge.obligation}"`,
      )
    }
    found.push(discharge)
  }
  return walks
}

/**
 * One owner's account of its obligations, as a value: what it `owed`, the
 * walks that ran for them (`discharges`, any number per obligation) and the
 * pairs it `decided` without a test. Throws for a name listed twice and for a
 * discharge of a name `owed` does not list. `where` is read from the call
 * stack when `scope` leaves it out.
 */
export const evidence = <Name extends string, Over extends string>(
  scope: Scope,
  account: {
    readonly owed: ReadonlyArray<WalkObligation<Name, Over>>
    readonly discharges?: ReadonlyArray<Discharge<NoInfer<Name>>>
    readonly decided?: ReadonlyArray<{
      readonly name: string
      readonly reason: string
      readonly checked?: WalkResult
    }>
  },
): Evidence => {
  const made: Evidence = {
    owner: scope.owner,
    where: scope.where ?? callerOf(),
    owed: account.owed,
    discharges: account.discharges ?? [],
    decided: (account.decided ?? []).map(({ name, reason, checked }) => ({
      name,
      reason,
      checked: Option.fromUndefinedOr(checked),
    })),
  }
  walksOf(made, 'evidence')
  return made
}

/**
 * What `evidence` shows, together: each obligation is open while a walk of it
 * broke or none closes it, whatever order the walks ran in, and a decided pair
 * whose check broke is refuted. Throws when two values share an owner and a
 * name, naming both places. The report reads only what it is given.
 */
export const report = (...evidence: ReadonlyArray<Evidence>): ObligationReport => {
  const placed = new Map<string, string>()
  const open: Array<OpenObligation> = []
  const discharged: Array<DischargedObligation> = []
  const all: Array<DecidedPair> = []
  for (const account of evidence) {
    const { owner, where } = account
    const scope = { owner, where }
    const claim = (name: string): void => {
      const key = `${owner}\u0000${name}`
      const before = placed.get(key)
      if (before !== undefined) {
        throw new Error(
          `[metakit] Temporal.report: ${owner} declares "${name}" at ${before} and again at ${where}`,
        )
      }
      placed.set(key, where)
    }
    const shown = walksOf(account, 'report')
    for (const { name, reason, checked } of account.decided) {
      claim(name)
      all.push({ ...scope, name, reason, checked })
    }
    for (const obligation of account.owed) {
      claim(obligation.name)
      const walks = shown.get(obligation.name) ?? []
      const failure = broke(walks)
      if (failure !== undefined) {
        open.push({ ...scope, obligation, why: describeDischarge(failure) })
        continue
      }
      const closing = walks.reduce<Discharge | undefined>(
        (found, walk) => (closes(obligation, walk) ? walk : found),
        undefined,
      )
      if (closing !== undefined) {
        discharged.push({ ...scope, obligation, discharge: closing })
        continue
      }
      const last = walks.at(-1)
      open.push({
        ...scope,
        obligation,
        why: last === undefined ? 'no walk has covered it' : describeDischarge(last),
      })
    }
  }
  const refuted = all.filter(
    ({ checked }) => Option.isSome(checked) && WalkResult.$is('Broken')(checked.value),
  )
  const lines = (title: string, rows: ReadonlyArray<string>) =>
    [`${title} (${rows.length})`, ...rows.map(row => `  ${row}`)].join('\n')
  return {
    open,
    discharged,
    decided: all,
    refuted,
    ok: open.length === 0 && refuted.length === 0,
    format: () =>
      [
        lines(
          'open',
          open.map(
            ({ owner, obligation, where, why }) =>
              `${owner} ${obligation.name} (declared at ${where}): ${why}`,
          ),
        ),
        lines(
          'discharged',
          discharged.map(({ owner, obligation, discharge }) =>
            discharge.answer === undefined
              ? `${owner} ${obligation.name}: ${describeDischarge(discharge)}`
              : `${owner} ${obligation.name}: the order matters (${describeAnswer(discharge.result)})`,
          ),
        ),
        lines(
          'decided without a test',
          all.map(({ owner, name, reason, checked }) =>
            Option.match(checked, {
              onNone: () => `${owner} ${name}: ${reason}`,
              onSome: result =>
                `${owner} ${name}: ${reason}; checked by a walk that ${describeResult(result)}`,
            }),
          ),
        ),
        ...(refuted.length === 0
          ? []
          : [
              lines(
                'decided wrongly (a walk gave another state in one order)',
                refuted.map(({ owner, name, reason }) => `${owner} ${name}: ${reason}`),
              ),
            ]),
      ].join('\n'),
  }
}

/** `discharge` for the obligations of one application-defined protocol. */
export interface Protocol<Owed extends WalkObligation> {
  readonly names: ReadonlyArray<Owed['name']>
  readonly discharge: <Taken extends Owed, State, StepName extends string>(
    obligation: Taken,
    scenario: Scenario<State, StepName, NoInfer<Taken['over'][number]>>,
    options?: WalkOptions,
  ) => Discharge<Taken['name']>
}

/**
 * Define a protocol from its obligations (`obligation(...)`), so `discharge`
 * accepts only those: another obligation is a type error, and throws when it
 * is passed anyway.
 */
export const protocol = <const Owed extends ReadonlyArray<WalkObligation>>(
  owed: Owed,
): Protocol<Owed[number]> => ({
  names: owed.map(({ name }) => name),
  discharge: (taken, scenario, options) => {
    if (!owed.includes(taken)) {
      throw new Error(
        `[metakit] Temporal.protocol.discharge: obligation "${taken.name}" is not in the protocol [${owed.map(({ name }) => name).join(', ')}]`,
      )
    }
    return discharge(taken, scenario, options)
  },
})

/**
 * A `Discharge` of `obligation` written by hand, for a walk run some other way
 * (`@doeixd/metakit/pairs` makes its own).
 */
export const discharged = <const Name extends string, Over extends string>(
  obligation: WalkObligation<Name, Over>,
  found: Omit<Discharge, 'obligation'>,
): Discharge<Name> => ({ obligation: obligation.name, ...found })
