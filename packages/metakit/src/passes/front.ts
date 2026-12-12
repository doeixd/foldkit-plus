/**
 * The front: the rewrites every target runs a term through before it lowers
 * it, so `Compile` and SQL see the same term. `defaultFront` normalizes
 * literals; `specializingFront` (`passes/specialize.ts`) specializes first.
 * A definition holding several terms (a transition, a machine) runs each
 * through the front it is given, and is the same object where none changed.
 */
import { Option, Result } from 'effect'
import type { Machine } from '../machineTypes.js'
import type * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import type { Expr } from '../path.js'
import { isTransition } from '../transitionRecorded.js'
import type { EmitSpec, Transition } from '../transitionShape.js'
import { pass as normalizePass } from './normalize.js'
import * as Pipeline from './pipeline.js'

/** A front: rewrites from a term to a term that cannot fail. */
export type Front = Pipeline.SyncPipeline<Node.Node, Node.Node>

export const defaultFront: Front = Pipeline.start(normalizePass)

/** `node` after `front`. */
export const run = (front: Front, node: Node.Node): Node.Node =>
  Result.getOrThrow(Pipeline.runSync(front, node))

/** `from` with `fields` replaced: its prototype, its other own properties and whether it is frozen kept. */
const copied = <T extends object>(from: T, fields: Partial<T>): T => {
  const copy: T = Object.create(Object.getPrototypeOf(from), {
    ...Object.getOwnPropertyDescriptors(from),
    ...Object.getOwnPropertyDescriptors(fields),
  })
  return Object.isFrozen(from) ? Object.freeze(copy) : copy
}

const term = <Env, A>(front: Front, expr: Expr<Env, A>): Expr<Env, A> => {
  const node = run(front, expr.node)
  return node === expr.node ? expr : wrap(node)
}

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
type AnyTransition = Transition<any, any, any, any>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

/** `transition` with its guard, written values, emits and postcondition run through `front`. */
export const transition = (front: Front, definition: AnyTransition): AnyTransition => {
  const when = term(front, definition.when)
  const writes = definition.writes.map(write => {
    const value = term(front, write.value)
    return value === write.value ? write : copied(write, { value })
  })
  const emits = definition.emits.map(entry => emit(front, entry))
  const ensures = Option.map(definition.ensures, post => term(front, post))
  const unchanged =
    when === definition.when &&
    writes.every((write, index) => write === definition.writes[index]) &&
    emits.every((entry, index) => entry === definition.emits[index]) &&
    sameOption(definition.ensures, ensures)
  if (unchanged) return definition
  return copied(definition, { when, writes: Object.freeze(writes), emits, ensures })
}

/** `machine` with each arm run through `front` as `transition` runs one. */
export const machine = (front: Front, definition: AnyMachine): AnyMachine => {
  const arms = Object.entries(definition.transitions).flatMap(([tag, arm]) => {
    if (!isTransition(arm)) return []
    const next = transition(front, arm)
    return next === arm ? [] : [[tag, next] as const]
  })
  return arms.length === 0
    ? definition
    : copied(definition, {
        transitions: copied(definition.transitions, Object.fromEntries(arms)),
      })
}
