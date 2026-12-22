/** Discharging a walk obligation with a walk, and protocols of obligations (`@doeixd/metakit/temporal`). */
import type { WalkObligation } from './temporalObligations.js'
import { walk, WalkResult } from './temporalWalk.js'
import type { Scenario, Step, WalkOptions } from './temporalWalk.js'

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

export const closes = (
  obligation: WalkObligation,
  { result, answer, coverage }: Discharge,
): boolean =>
  obligation.eitherOrder
    ? WalkResult.$is('Held')(result) &&
      coverage?.forward === 'observed' &&
      coverage.reverse === 'observed'
    : WalkResult.$is('Held')(result) || answer !== undefined

/** A recorded walk that broke the ordinary question; an exploratory pair's answer is not one. */
export const broke = (walks: ReadonlyArray<Discharge>): Discharge | undefined =>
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
      Unwitnessed: () => result,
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
