/**
 * A place in an environment, from its root: fields, every element of a
 * list, or an element a term finds. What a footprint says a transition
 * touches, and what an explanation says a part read, are places.
 */
import { Data } from 'effect'
import type * as Node from './node.js'

/**
 * A segment beyond a field: the elements whose key `field` equals `value`, or
 * the element at `index` (each found by a term); or `Membership`, which rows a
 * list holds and in what order, apart from what their fields other than
 * `keys` hold. A count reads `['lines', Membership]`, which a write of a
 * row's `qty` does not reach and a write of a row's key, of an element or of
 * the list does.
 */
export type Dynamic = Data.TaggedEnum<{
  Key: {
    readonly field: string
    readonly value: Node.Node
    readonly parts?: ReadonlyArray<readonly [field: string, value: Node.Node]>
  }
  At: { readonly index: Node.Node }
  Membership: { readonly keys: ReadonlyArray<string> }
}>

export const Dynamic = /* @__PURE__ */ Data.taggedEnum<Dynamic>()

/** One step of a place: a field, every element (`Path.EVERY`), an element a term finds, or a list's membership. */
export type Segment = string | Dynamic

/** A place in the environment, from its root (`state`, `input`, `supplied` for a transition). */
export type Place = ReadonlyArray<Segment>

/**
 * What a place is relative to: the environment of a transition, whose first
 * segment names a slice (`['state', 'n']`), or the state itself (`['n']`).
 * A place carries no root, so the `Reads`, `Writes` and `Footprint` that hold
 * places do, and two of them are compared only when it is the same.
 */
export type Root = 'env' | 'state'

export const Root = { Env: 'env', State: 'state' } as const satisfies Record<string, Root>
