/**
 * A place in an environment, from its root: fields, every element of a
 * list, or an element a term finds. What a footprint says a transition
 * touches, and what an explanation says a part read, are places.
 */
import { Data, type SchemaAST } from 'effect'
import type * as Node from './node.js'

/**
 * A segment beyond a field: the elements whose key `field` equals `value`, a
 * `Region` (a key-only test over a keyed list), the element at `index`,
 * `Membership` (how many rows a keyed list holds), or `Order` (the relative
 * order of rows in a list).
 */
export type Dynamic = Data.TaggedEnum<{
  Key: {
    readonly field: string
    readonly value: Node.Node
    readonly parts?: ReadonlyArray<readonly [field: string, value: Node.Node]>
    readonly termRoot?: Root
  }
  Region: {
    readonly field: string
    readonly fields: ReadonlyArray<string>
    readonly keyAsts?: ReadonlyArray<readonly [field: string, ast: SchemaAST.AST]>
    readonly binder: Node.Binder
    readonly test: Node.Node
    readonly ordered: boolean
    readonly termRoot: Root
  }
  At: { readonly index: Node.Node }
  Membership: {}
  Order: {
    readonly key?: Extract<Dynamic, { readonly _tag: 'Key' }>
  }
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
