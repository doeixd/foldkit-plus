import { Schema } from 'effect'
import { covers } from '../../src/abstract/replay.js'

/**
 * Start states for a generated test (row 291: a step refuses a start its
 * Schema refuses, as `State`, before any write). A test about writes draws
 * its starts with `admittedStart`, so each draw reaches the code the writes
 * run; a test about the `State` refusal draws with `refusedStart`, so that
 * set is deliberate and counted, not whatever a generator's edge values give.
 */
const draw = (
  random: () => number,
  make: (random: () => number) => unknown,
  keep: (state: unknown) => boolean,
  what: string,
): unknown => {
  for (let tries = 0; tries < 500; tries++) {
    const state = make(random)
    if (keep(state)) return state
  }
  throw new Error(`startStates: the generator drew no ${what} start in 500 tries`)
}

const built = new WeakMap<Schema.Top, (value: unknown) => boolean>()
/** The check of `schema`, built once: a walk asks it for every draw. */
const coverOf = (schema: Schema.Top): ((value: unknown) => boolean) => {
  const held = built.get(schema)
  if (held !== undefined) return held
  const made = covers(schema)
  built.set(schema, made)
  return made
}

/**
 * A start `schema` admits, as the readers' answers cover it. `view` turns a
 * draw into the value the Schema reads where the draw is held another way (a
 * page's tables for the interpreter's keyed lists).
 */
export const admittedStart = (
  schema: Schema.Top,
  random: () => number,
  make: (random: () => number) => unknown,
  view: (draw: unknown) => unknown = same => same,
): unknown => {
  const covered = coverOf(schema)
  return draw(random, make, state => covered(view(state)), 'admitted')
}

/** A start `schema` refuses. */
export const refusedStart = (
  schema: Schema.Top,
  random: () => number,
  make: (random: () => number) => unknown,
): unknown => {
  const is = Schema.is(schema)
  return draw(random, make, state => !is(state), 'refused')
}
