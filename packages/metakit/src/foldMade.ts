/**
 * The record of the folds this copy of the package built: the kernel's own
 * (`ops/folds.ts`) and those with a reading of their own (`Machine.each`).
 */
import { Option } from 'effect'
import { made, madeAs } from './made.js'
import type { Fold } from './nodeTree.js'
import { descriptorOf, facts, freeze, ownKeys } from './platform.js'

const owners = /* @__PURE__ */ facts<Fold, string>() // state: who built a fold with a reading of its own; each entry dies with its fold

/**
 * `fold`, frozen with each thing it carries (`Machine.each`'s checks of its row, under a symbol) and
 * recorded as one this copy built, with the `owner` of a reading of its own. A copy of it is not recorded.
 * What it carries is frozen one level deep: whoever builds a fold freezes the parts of what it carries
 * (`unfrozenIn`, test/support/frozenReach.ts, finds one left open).
 */
const record = <F extends Fold>(fold: F, owner?: string): F => {
  if (madeAs(fold) !== undefined)
    throw new Error(
      `[metakit] the fold "${fold.id}" is recorded already, and a fold has one reading`,
    )
  if (owner !== undefined) owners.set(fold, owner)
  const keys = ownKeys(fold)
  for (let at = 0; at < keys.length; at++) freeze(descriptorOf(fold, keys[at]!)?.value)
  return made('fold', fold)
}

/**
 * `fold`, recorded as one the kernel built, so `unknownFold` accepts it.
 * Only the kernel's own fold constructors call it; it is not exported from
 * `node.ts`. The record travels with each fold, so no reader imports the
 * table of folds.
 */
export const kernelFold = <F extends Fold>(fold: F): F => record(fold)

/**
 * `fold`, recorded as one `owner` built under a kernel name with a reading
 * of its own (`Machine.each`'s guard and patch), so `unknownFold` accepts
 * it. Its name does not say its reading, so the node key names it by its
 * identity, no artifact carries it and SQL refuses it (`ownerOf`). The
 * prover and the other readers that read a fold by its id still read its
 * `where` and its writes as the kernel fold's: its own reading must agree
 * with the kernel's there. A fold already recorded throws.
 */
export const ownFold = <F extends Fold>(owner: string, fold: F): F => record(fold, owner)

/** Who built `fold` with a reading of its own (`ownFold`); none for the kernel's folds. */
export const ownerOf = (fold: Fold): Option.Option<string> =>
  Option.fromUndefinedOr(owners.get(fold))
