/**
 * The front: the rewrites every target runs a term through before it lowers
 * it, so `Compile`, SQL and the prover see the same term. A front is a
 * pipeline of rewrites from a term to a term. `standard` holds one,
 * `Normalize.pass`; a language adds its own after it,
 * `Front.standard.pipe(Pipeline.after(Normalize.pass, yours))`, and hands the
 * front to each target as its `front` option. A definition holding several
 * terms (a transition, a machine) runs each through the front, and is the
 * same object where none changed.
 */
import { Option, Result } from 'effect'
import type { Machine } from '../machineTypes.js'
import { made } from '../made.js'
import type * as Node from '../node.js'
import { ownNode } from '../nodeTree.js'
import type { Expr } from '../path.js'
import { nodeOf } from '../term.js'
import { isTransition } from '../transitionRecorded.js'
import type { EmitSpec, Transition } from '../transitionShape.js'
import { pass as normalizePass } from './normalize.js'
import * as Pipeline from './pipeline.js'

export { bottomUp } from './bottomUp.js'

/** A front: rewrites from a term to a term that cannot fail. */
export type Front = Pipeline.SyncPipeline<Node.Node, Node.Node>

/** The front every target runs where it is given none: `Normalize.pass` alone. */
export const standard: Front = Pipeline.start(normalizePass)

/** `node` after `front`. */
export const run = (front: Front, node: Node.Node): Node.Node =>
  ownNode(Result.getOrThrow(Pipeline.runSync(front, ownNode(node))))

/** `from` with `fields` replaced: its prototype and its other own properties kept, and not yet frozen. */
const rebuilt = <T extends object>(from: T, fields: Partial<T>): T =>
  Object.create(Object.getPrototypeOf(from), {
    ...Object.getOwnPropertyDescriptors(from),
    ...Object.getOwnPropertyDescriptors(fields),
  })

/** `from` with `fields` replaced, frozen where `from` is. */
const copied = <T extends object>(from: T, fields: Partial<T>): T => {
  const copy = rebuilt(from, fields)
  return Object.isFrozen(from) ? Object.freeze(copy) : copy
}

/** `expression` with its term run through `front`; the same expression where nothing changed. */
export const expr = <Env, A>(front: Front, expression: Expr<Env, A>): Expr<Env, A> => {
  const held = nodeOf(expression)
  const node = run(front, held)
  // A path rewritten to another term is one no more, so what comes out is a term.
  return node === held ? expression : made('term', rebuilt(expression, { node }))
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
type AnyTransition = Transition<any, any, any, any, any>
// any: as a transition, a machine is invariant in its state
type AnyMachine = Machine<any, Readonly<Record<string, unknown>>>

/** `definition` with its guard, written values, emits and postcondition run through `front`. */
export const transition = <T extends AnyTransition>(front: Front, definition: T): T => {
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
  // cast: a copy with each term replaced by one `Law.same` holds equal keeps the transition's types
  return copied<AnyTransition>(definition, {
    when,
    writes: Object.freeze(writes),
    emits,
    ensures,
  }) as T
}

/** The terms `transition` runs through a front, in the order it reads them: the same count and places before and after. */
export const transitionTerms = (definition: AnyTransition): ReadonlyArray<Node.Node> => [
  definition.when.node,
  ...definition.writes.map(write => write.value.node),
  ...definition.emits.flatMap(entry => [
    ...entry.fields.map(field => field[1]),
    ...Option.toArray(entry.when),
  ]),
  ...Option.toArray(Option.map(definition.ensures, post => post.node)),
]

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
  return copied<AnyMachine>(definition, {
    transitions: copied(definition.transitions, Object.fromEntries(arms)),
  }) as M
}
