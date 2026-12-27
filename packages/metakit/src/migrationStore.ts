/** What a migration stores of the value its term gave: the one hold `Migration.run` and `History.upcastCommand` take. */
import { Option } from 'effect'
import { leftOut } from './absenceWrite.js'
import { storeCarried, type CarriedHolding, type CarriedMark } from './loweredForms.js'
import type { Carried, CarriedPlaces } from './migrationCarried.js'
import * as Node from './node.js'
import { evalNode, evaluateWith, type ForeignImplementations } from './ops/eval.js'
import { isHeldList, readable } from './pathStore.js'
import { fieldBefore, heldBefore, NothingStood, type Before } from './placeBefore.js'
import { givenTo } from './termValue.js'
import type { WriteHolds } from './writeHoldRun.js'

declare const givenBy: unique symbol

/** What a term gave, as a write takes it: `evalTerm` alone makes one, so none is stored as a term reads it. */
export interface TermGave {
  readonly [givenBy]: 'evalTerm'
}

/**
 * What `node` gives of `env`, for a write that `plan` holds: what it read and passed on is given as a
 * step's write is given it (`placeReading.ts` `givenTo`), and only the rest as a term reads it.
 */
export const evalTerm = (
  node: Node.Node,
  plan: Option.Option<WriteHolds>,
  env: unknown,
  foreign: ForeignImplementations | undefined,
): TermGave | Node.Refusal =>
  // cast: the name of what this function alone gives; it is a value of any kind
  givenTo(
    evaluateWith(foreign)(node, env, 'term'),
    Option.flatMap(plan, ({ place }) => place),
    undefined,
  ) as TermGave | Node.Refusal

/** `built` as `plan` stores it where `before` stood. */
const storeBuilt = (built: unknown, plan: Option.Option<WriteHolds>, before: Before): unknown =>
  Option.isNone(plan) ? built : plan.value.hold(built, before)

const open = (value: unknown): unknown => {
  const held = readable(value)
  return isHeldList(held) ? held.toArray() : held // held list's method
}

/**
 * What a term over `env` stores: a place it carried keeps the form of absence
 * its source held where the target admits it, and any other takes the form a
 * write of `null` takes. A refusal where a place can hold no such value.
 */
export const storeTerm = (
  built: TermGave,
  carried: Option.Option<CarriedPlaces>,
  plan: Option.Option<WriteHolds>,
  env: unknown,
  foreign: ForeignImplementations | undefined,
): unknown => {
  if (Option.isNone(carried)) return storeBuilt(built, plan, NothingStood)
  const marks = evalNode(carried.value.marks, env, foreign)
  if (Node.isRefusal(marks)) return marks
  let refused: Node.Refusal | undefined
  const orRefuse = (kept: unknown): unknown => {
    if (Node.isRefusal(kept)) refused ??= kept
    return kept
  }
  const holding: CarriedHolding<WriteHolds, Carried> = {
    open,
    inOption: Option.some,
    leftOut,
    anew: value => {
      const stored = orRefuse(storeBuilt(value, plan, NothingStood))
      return Node.isRefusal(stored) ? null : stored
    },
    again: value => orRefuse(storeBuilt(value, plan, heldBefore(value))),
    hold: (value, place, holder, key) => {
      // cast: an opened value is a record of a source, read by its own keys
      const source = holder as Readonly<Record<string, unknown>>
      return orRefuse(place.plan.hold(value, fieldBefore(source, key), holder))
    },
  }
  // cast: `carriedPlaces` builds the marked term, whose values are marks
  const kept = storeCarried(built, marks as CarriedMark, carried.value.places, env, holding)
  return refused ?? kept
}
