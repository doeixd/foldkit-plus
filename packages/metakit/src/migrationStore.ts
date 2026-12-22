/** What a migration stores of the value its term gave: the one hold `Migration.run` and `History.upcastCommand` take. */
import { Option } from 'effect'
import { leftOut } from './absenceWrite.js'
import { storeCarried, type CarriedHolding, type CarriedMark } from './loweredForms.js'
import type { CarriedPlaces } from './migrationCarried.js'
import * as Node from './node.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { isHeldList, readable } from './pathStore.js'
import { fieldBefore, heldBefore, NothingStood } from './placeBefore.js'
import type { WriteHolds } from './writeHoldRun.js'

/** `built` as `plan` stores it, its own forms of absence kept; a whole `null` is written anew. */
const storeBuilt = (built: unknown, plan: Option.Option<WriteHolds>): unknown =>
  Option.isNone(plan)
    ? built
    : plan.value.hold(built, built === null ? NothingStood : heldBefore(built))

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
  built: unknown,
  carried: Option.Option<CarriedPlaces>,
  plan: Option.Option<WriteHolds>,
  env: unknown,
  foreign: ForeignImplementations | undefined,
): unknown => {
  if (Option.isNone(carried)) return storeBuilt(built, plan)
  const marks = evalNode(carried.value.marks, env, foreign)
  if (Node.isRefusal(marks)) return marks
  let refused: Node.Refusal | undefined
  const holding: CarriedHolding<WriteHolds> = {
    open,
    inOption: Option.some,
    leftOut,
    whole: value => storeBuilt(value, plan),
    hold: (value, place, holder, key) => {
      // cast: an opened value is a record of a source, read by its own keys
      const source = holder as Readonly<Record<string, unknown>>
      const kept = place.hold(value, fieldBefore(source, key), holder)
      if (Node.isRefusal(kept)) refused ??= kept
      return kept
    },
  }
  // cast: `carriedPlaces` builds the marked term, whose values are marks
  const kept = storeCarried(built, marks as CarriedMark, carried.value.places, env, holding)
  return refused ?? kept
}
