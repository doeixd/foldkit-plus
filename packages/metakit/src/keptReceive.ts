/**
 * How a kept stage stores a row a term gives: by the plan a step's write goes by, at the place the
 * next stage declares. The constructors that make such rows hand these to their operators and no
 * reader imports them, so a page with no such stage keeps no hold planner.
 */
import { Option, type SchemaAST } from 'effect'
import { Absent } from './absent.js'
import type { Input } from './keptMakeFolds.js'
import { openedFor } from './openedFor.js'
import { memoized } from './memoized.js'
import { inputAst } from './keptMakePipeline.js'
import * as Node from './node.js'
import { heldPlaceOf } from './ops/beside.js'
import { NothingStood } from './placeBefore.js'
import { facts } from './platform.js'
import { compileReceiver } from './receiver.js'
import { holdWrite } from './writeHoldRun.js'
import { destinationPlanOf } from './writeHoldsOf.js'

/** `value`, as the place it goes to stores it. */
export type Store = (value: unknown) => unknown

export type StageReceiver = (into: Input) => Store

/** How a map's row is stored: for the next stage's root, or for its own term's place where there is none. */
export type MapReceiver = (into: Input | undefined) => Store

/** The store of a place of `place`; a value with no declared place is stored as it is read. */
const storeAt = (place: Option.Option<SchemaAST.AST>): Store => {
  const plan = Option.flatMap(place, ast => destinationPlanOf(ast, []))
  const holds = Option.getOrUndefined(plan)?.writeHolds
  return value => (Node.isRefusal(value) ? value : holdWrite(value, NothingStood, undefined, holds))
}

// state: a store is an immutable function of the receiving declaration
const compiled = /* @__PURE__ */ facts<Input, Store>()

export const stageReceiver: StageReceiver = into => {
  const prior = compiled.get(into)
  if (prior !== undefined) return prior
  const ast = inputAst(into)
  // The stage's Schema must be one a view can receive: a hand-made selector or a raw set throws
  // here. What the row is stored as is the writer's answer, not the receiver's.
  compileReceiver(ast)
  const store = storeAt(Option.some(ast))
  compiled.set(into, store)
  return store
}

// state: a selection can pass through a complete row already held at its
// declared place. Every other row goes through the ordinary receiver.
export const readReceiver: StageReceiver = /* @__PURE__ */ memoized((into: Input): Store => {
  const target = inputAst(into)
  const receive: Store = value => stageReceiver(into)(value)
  return value => openedFor(value, target, receive)
})

/** A last map's row is a value and no field: nothing is the `null` its type reads. */
const lastRow =
  (store: Store): Store =>
  value => {
    const held = store(value)
    return held === Absent || held === undefined ? null : held
  }

/** `built` is what the map's builder gave, whose Schema is the place where no next stage declares one. */
export const mapReceiver = (built: unknown): MapReceiver => {
  // state: one store for a run, so a state kept holds the same one as a state built afresh
  let own: Store | undefined
  return into =>
    into === undefined ? (own ??= lastRow(storeAt(heldPlaceOf(built)))) : stageReceiver(into)
}
