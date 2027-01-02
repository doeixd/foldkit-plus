/**
 * A query's input is held in two forms: as JSON on the wire and in a
 * connection's identity, and as rows are stored, which its body compares.
 */
import { Option, Schema } from 'effect'
import type { QueryDescriptor } from './query.js'

/** A query's input by key, each value encoded as its Schema says and rows hold it. */
export type StoredInput = Readonly<Record<string, unknown>>

/** The input a query was asked with, as the wire or an identity holds it, as its body compares it. */
export const storedInput = <Input>(
  descriptor: Pick<QueryDescriptor<string, Input, unknown>, 'Input' | 'StoredInput'>,
  wire: unknown,
): Option.Option<StoredInput> =>
  Object.is(descriptor.Input, descriptor.StoredInput)
    ? Option.some(wire as StoredInput)
    : Option.flatMap(
        Schema.decodeUnknownOption(descriptor.Input)(wire),
        Schema.encodeOption(descriptor.StoredInput),
      )
