/**
 * The ways of writing and what each keeps (`writeProperties`), apart from
 * `properties.ts`, so a page that replays a pending write over a newer value
 * (`foldkit-remote`'s `replay.ts`) loads the rows it reads (`setWrites`,
 * `addWrites`) alone, without the operation and fold tables or what derives
 * them. `properties.ts` re-exports it. `add` derives from `num.add`'s
 * properties, on its descriptor.
 */
import { addOp } from './arith.js'

/** How a transition changes one path. */
export type WayOfWriting =
  | 'set'
  | 'add'
  | 'combine'
  | 'append'
  | 'insert'
  | 'removeWhere'
  | 'patch'
  | 'patchWhere'
  | 'include'
  | 'exclude'
  | 'move'
  | 'replace'
  | 'setAt'

/**
 * When two writes to one path give one state in either order:
 * - `always`;
 * - `one-kind`: both values are known to be text, or both numbers (a set
 *   refuses a member of the other kind, at whichever write meets it first);
 * - `same-literal`: both values are one literal;
 * - `different-literals`: the two values are literals that differ;
 * - `disjoint-fields`: the two set different fields, and neither's key, test
 *   or `set` reads a field the other sets;
 * - `steady`: no element can refuse either write (each key, key field, test
 *   and set is a value no operation refuses, as its Schema says), so neither
 *   removing what the other reads changes whether it is refused;
 * - `reads-no-set-field`: the removal's key or test reads no field the
 *   patch sets, and the patch is steady.
 */
export type CommuteCondition =
  | 'always'
  | 'one-kind'
  | 'same-literal'
  | 'different-literals'
  | 'same-operation'
  | 'disjoint-fields'
  | 'steady'
  | 'reads-no-set-field'

/**
 * When a write of one way, run twice in a row with the same values, leaves
 * what it left once:
 * - `always`;
 * - `sets-unread`: no value it sets reads a field it sets (a toggle, which
 *   sets a field from itself, is not once twice);
 * - `idempotent-operation`: a `combine` whose operation claims `idempotent`
 *   and total `associative: true`.
 *
 * All hold of a write whose values read no path the transition writes; a
 * value that does is `Pairs.idempotent`'s to refuse, not the way's.
 */
export type IdempotentCondition = 'always' | 'sets-unread' | 'idempotent-operation'

export interface WriteProperties {
  /** The ways a write of this way commutes with on one path, as two steps, and on what condition; any other does not decide. */
  readonly commutes: { readonly [Way in WayOfWriting]?: CommuteCondition }
  /** When this way twice is once; absent where it is not (an `add` counts twice, an `append` lists twice). */
  readonly idempotent?: IdempotentCondition
  /**
   * Whether the value a write of this way leaves, replayed over any newer
   * value of its path, is the value after both, whatever the two values: a
   * fact of the values alone, where `commutes` is one of two steps, which may
   * also refuse in one order and not the other.
   */
  readonly replays?: true
}

/**
 * The rows of `set` and `add`, exported apart: a page that asks only of these
 * two (`foldkit-remote`'s replay) keeps them and drops the rest of the table.
 */
export const setWrites: WriteProperties = { commutes: { set: 'same-literal' } }

/**
 * Two `add`s replay over each other where `num.add` is commutative and
 * associative. As two steps they do not decide: an add is refused past the
 * safe range, and each step checks its total against its Schema, so which
 * step refuses depends on the order (`add(n, 1)` and `add(n, -1)` under
 * `[0, 2]`), and no interval a total's Schema gives keeps both orders in it.
 */
export const addWrites: WriteProperties =
  addOp.properties.commutative === true && addOp.properties.associative !== undefined
    ? { commutes: {}, replays: true }
    : { commutes: {} }

/** Two `combine`s commute where both name one operation claiming commutative and total associative. */
export const combineWrites: WriteProperties = {
  commutes: { combine: 'same-operation' },
  idempotent: 'idempotent-operation',
  replays: true,
}

// Literals, not spreads: a bundler keeps a spread for its getters, so the
// table would stay on a page that reads none of it.
const removals: WriteProperties = {
  commutes: {
    removeWhere: 'steady',
    patch: 'reads-no-set-field',
    patchWhere: 'reads-no-set-field',
  },
  idempotent: 'always',
}
const patches: WriteProperties = {
  commutes: {
    patch: 'disjoint-fields',
    patchWhere: 'disjoint-fields',
    removeWhere: 'reads-no-set-field',
  },
  idempotent: 'sets-unread',
}

export const writeProperties: { readonly [Way in WayOfWriting]: WriteProperties } = {
  // A literal, not `setWrites`: its `idempotent` row stays off a page that reads only `setWrites`.
  set: { commutes: setWrites.commutes, idempotent: 'always' },
  add: addWrites,
  combine: combineWrites,
  // Order shows: an appended list says which came first. Twice appends twice.
  append: { commutes: {} },
  // An element whose key is there already is left as it is.
  insert: { commutes: {}, idempotent: 'always' },
  removeWhere: removals,
  patch: patches,
  patchWhere: patches,
  include: {
    commutes: { include: 'one-kind', exclude: 'different-literals' },
    idempotent: 'always',
  },
  exclude: {
    commutes: { exclude: 'one-kind', include: 'different-literals' },
    idempotent: 'always',
  },
  // Reordering commutes with nothing, and moving the same key to the same index twice is a no-op.
  move: { commutes: {}, idempotent: 'always' },
  // A whole value is written as a `set` is, from fields: twice gives what once does. Two
  // replaces of one path decide the value by their order, unless they write one value.
  replace: { commutes: {}, idempotent: 'always' },
  // Writing one element twice leaves what once does. Two writes at indexes the step reads
  // (an input) may name one element, where the order decides which value stays.
  setAt: { commutes: {}, idempotent: 'always' },
}
