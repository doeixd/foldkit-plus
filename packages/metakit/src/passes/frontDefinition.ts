/**
 * A front (`front.ts`) over a definition that holds several terms: a
 * transition or a machine, each of its terms run through the front. The
 * definition is the same object where none changed. A module of its own, since
 * what rewrites a transition holds the one constructor of transitions, which a
 * page of terms has no use for. Published as `Compile.Front`.
 */
import { Option } from 'effect'
import { copied } from '../copiedWith.js'
import type { Machine } from '../machineTypes.js'
import type * as Node from '../node.js'
import { isTransition, notedAs, ownTransition } from '../transitionMade.js'
import { remade } from '../transitionPreserve.js'
import type { EmitSpec, Transition } from '../transitionShape.js'
import { expr, run, type Front } from './front.js'

const sameOption = <A>(a: Option.Option<A>, b: Option.Option<A>): boolean =>
  Option.isNone(a) || (Option.isSome(b) && a.value === b.value)

const emit = (front: Front, entry: EmitSpec): EmitSpec => {
  const fields = entry.fields.map(field => {
    const node = run(front, field[1])
    return node === field[1] ? field : ([field[0], node] as const)
  })
  const when = Option.map(entry.when, node => run(front, node))
  return fields.every((field, index) => field === entry.fields[index]) &&
    sameOption(entry.when, when)
    ? entry
    : copied(entry, { fields, when })
}

// any: a transition is invariant in its types, and the front reads its terms whatever they are
type AnyTransition = Transition<any, any, any, any, any>
// any: as a transition, a machine is invariant in its state
type AnyMachine = Machine<any, Readonly<Record<string, unknown>>>

/**
 * `definition` with its guard, written values, emits and postcondition run
 * through `front`. Refuses one this copy of MetaKit did not build.
 */
export const transition = <T extends AnyTransition>(front: Front, definition: T): T => {
  const source = ownTransition<AnyTransition>(definition)
  const when = expr(front, definition.when)
  const writes = definition.writes.map(write => {
    const value = expr(front, write.value)
    return value === write.value ? write : copied(write, { value })
  })
  const emits = definition.emits.map(entry => emit(front, entry))
  const ensures = Option.map(definition.ensures, post => expr(front, post))
  const unchanged =
    when === definition.when &&
    writes.every((write, index) => write === definition.writes[index]) &&
    emits.every((entry, index) => entry === definition.emits[index]) &&
    sameOption(definition.ensures, ensures)
  if (unchanged) return definition
  const parts = remade(source, { when, writes, emits, ensures })
  // cast: a copy with each term replaced by one `Law.same` holds equal keeps the transition's types
  return ownTransition(notedAs(parts, source)) as unknown as T
}

/** The terms `transition` runs through a front, in the order it reads them: the same count and places before and after. Refuses one this copy of MetaKit did not build. */
export const transitionTerms = (definition: AnyTransition): ReadonlyArray<Node.Node> => {
  const { when, writes, emits, ensures } = ownTransition(definition)
  return [
    when.node,
    ...writes.map(write => write.value.node),
    ...emits.flatMap(entry => [
      ...entry.fields.map(field => field[1]),
      ...Option.toArray(entry.when),
    ]),
    ...Option.toArray(Option.map(ensures, post => post.node)),
  ]
}

/** The terms `machine` runs through a front: each arm's, in the arms' order. */
export const machineTerms = (definition: AnyMachine): ReadonlyArray<Node.Node> =>
  Object.values(definition.transitions).flatMap(arm =>
    isTransition(arm) ? transitionTerms(arm) : [],
  )

/** `definition` with each arm run through `front` as `transition` runs one. */
export const machine = <M extends AnyMachine>(front: Front, definition: M): M => {
  const arms = Object.entries(definition.transitions).flatMap(([tag, arm]) => {
    if (!isTransition(arm)) return []
    const next = transition(front, arm)
    return next === arm ? [] : [[tag, next] as const]
  })
  if (arms.length === 0) return definition
  // cast: a copy whose arms are each `transition`'s copy keeps the machine's types
  return copied(definition, {
    transitions: copied(definition.transitions, Object.fromEntries(arms)),
  }) as M
}
