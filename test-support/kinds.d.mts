import type { Schema } from 'effect'

/** A kind of field, a value of it and another one, each built afresh. */
export declare const kinds: ReadonlyArray<{
  readonly name: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly one: () => unknown
  readonly other: () => unknown
}>
