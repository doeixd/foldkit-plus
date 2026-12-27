import type { Schema } from 'effect'

/** A kind of field, a value of it and another one, each built afresh. */
export declare const kinds: ReadonlyArray<{
  readonly name: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly one: () => unknown
  readonly other: () => unknown
}>

/** Values at the edge of what `JSON.stringify` writes as given, and whether it does. */
export declare const edges: ReadonlyArray<{
  readonly name: string
  readonly value: () => unknown
  readonly kept: boolean
}>
