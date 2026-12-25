/**
 * The machines this copy of the package made, and where each places its
 * children. A placement is known by the machine that holds it, not written on
 * it: a copy made by hand is not that machine, and a reader refuses it where
 * it would otherwise find a machine that places nothing.
 */
import { copied, openCopy } from './copiedWith.js'
import { type Authentic, isAuthentic, made } from './made.js'
import type { Machine, Placement } from './machineTypes.js'
import { facts, freeze } from './platform.js'

const held = /* @__PURE__ */ facts<object, ReadonlyArray<Placement>>() // state: where each machine and lifted child places its children, one entry for one that places any; it dies with the machine
const NONE: ReadonlyArray<Placement> = /* @__PURE__ */ freeze([])

interface Part {
  readonly transitions: object
}

const place = (part: Part, places: ReadonlyArray<Placement>): void => {
  freeze(part.transitions)
  if (places.length > 0) held.set(part, freeze([...places]))
}

/** `machine`, whole, recorded as one this copy made that places `places`, and frozen with its transitions. */
export const madeMachine = <M extends Part>(
  machine: M,
  places: ReadonlyArray<Placement>,
): M & Authentic<M> => {
  place(machine, places)
  return made('machine', machine)
}

/** The transitions of a child lifted to `places`, recorded in the same way. */
export const madeLifted = <L extends Part>(
  lifted: L,
  places: ReadonlyArray<Placement>,
): L & Authentic<L> => {
  place(lifted, places)
  return made('lifted', lifted)
}

/**
 * Whether `value` is a machine this copy of MetaKit built (`Machine.make`,
 * `Machine.compose`, `Machine.attach`). A copy of one made by hand is not: it
 * has lost where the machine's children are placed.
 */
export const isMachine = (
  value: unknown,
): value is Machine<unknown, Readonly<Record<string, unknown>>> => isAuthentic('machine', value)

const refused = (caller: string, part: string, makers: string): Error =>
  new Error(
    `[metakit] ${caller}: ${part} is not a machine of this copy of MetaKit, or is a copy of one, so where it places its children is not known; give the very value ${makers} returned`,
  )

/** `machine`, refused where this copy did not make it. */
export const ownMachine = <M extends object>(
  caller: string,
  machine: M,
  part = 'the machine',
): M & Authentic<M> => {
  if (!isAuthentic('machine', machine))
    throw refused(caller, part, 'Machine.make, Machine.compose or Machine.attach')
  return machine
}

/** `child`, a machine or a lifted one, refused where this copy did not make it. */
export const ownChild = <C extends object>(
  caller: string,
  name: string,
  child: C,
): C & Authentic<C> => {
  if (!isAuthentic('machine', child) && !isAuthentic('lifted', child))
    throw refused(caller, `the child "${name}"`, 'Machine.lift, Machine.each or Machine.make')
  return child
}

/** Where `part` places its children. */
export const placementsOf = (part: Authentic<object>): ReadonlyArray<Placement> =>
  held.get(part) ?? NONE

/** A copy of `machine` with `transitions` in place of its own. It is recorded, with the same placements, where `machine` was. */
export const withTransitions = <M extends Part>(
  machine: M,
  transitions: Readonly<Record<string, unknown>>,
): M => {
  const changes = { transitions }
  return isAuthentic('machine', machine)
    ? madeMachine(openCopy<M, typeof changes>(machine, changes), placementsOf(machine))
    : copied(machine, changes)
}
