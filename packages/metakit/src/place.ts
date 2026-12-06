/**
 * A place in an environment, from its root: fields, every element of a
 * list, or an element a term finds. What a footprint says a transition
 * touches, and what an explanation says a part read, are places.
 */
import { Data } from 'effect'
import type * as Node from './node.js'

/** A segment found by a term: the elements whose key `field` equals `value`, or the element at `index`. */
export type Dynamic = Data.TaggedEnum<{
  Key: {
    readonly field: string
    readonly value: Node.Node
    readonly parts?: ReadonlyArray<readonly [field: string, value: Node.Node]>
  }
  At: { readonly index: Node.Node }
}>

export const Dynamic = /* @__PURE__ */ Data.taggedEnum<Dynamic>()

/** One step of a place: a field, every element (`Path.EVERY`), or an element a term finds. */
export type Segment = string | Dynamic

/** A place in the environment, from its root (`state`, `input`, `supplied` for a transition). */
export type Place = ReadonlyArray<Segment>
