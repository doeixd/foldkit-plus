import { Schema } from 'effect'
import { assertStorable } from './redacted.js'

/**
 * Encodes a value to JSON-compatible data and decodes it back strictly.
 *
 * A callback that throws means the value is invalid. `Encoded` is the
 * wire/storage side, so `Journal.append` can require it instead of accepting
 * `unknown`. An application that already has a `Schema.Codec` passes it
 * directly; `Codec.fromSchema` is the explicit conversion.
 */
export interface Codec<Value, Encoded = unknown> {
  readonly encode: (value: Value) => Encoded
  /**
   * A method, so its parameter is checked both ways: a codec may name the
   * narrower input it reads (Sync's reads only what was written) while the
   * journal, holding what it stored, calls it with `Encoded`.
   */
  decode(value: Encoded): Value
  /**
   * Optional, for operations: the form a payload is compared by when its id
   * is sent again, hashed in place of `encode(decode(input))`. A codec that
   * reads several versions of its payload gives the payload normalized at
   * the version it was written at, so an operation committed before the
   * codec changed is still recognized after it. What is stored stays
   * `encode` of the decoded value. Its result is only hashed, never stored
   * or appended, so it need not be an `Encoded`.
   */
  readonly compared?: ((value: Encoded) => unknown) | undefined
}

/**
 * What `JournalOptions.operation` and `.snapshot` accept: an Effect
 * `Schema.Codec`, or the function pair for an application that does not use
 * `Schema`. A schema that requires services to decode or encode is rejected,
 * because the journal resolves a codec synchronously inside the append
 * transaction.
 */
export type CodecInput<Value, Encoded = unknown> =
  | Codec<Value, Encoded>
  | Schema.Codec<Value, Encoded>

const fromSchema = <Value, Encoded>(
  schema: Schema.Codec<Value, Encoded>,
): Codec<Value, Encoded> => {
  assertStorable('a journal Schema', schema)
  return {
    encode: Schema.encodeSync(schema),
    decode: Schema.decodeUnknownSync(schema),
  }
}

export const Codec = {
  /**
   * The function pair a `Schema.Codec` denotes. Decoding validates unknown
   * input and throws a `SchemaError` when it does not match, which the journal
   * reports as `InvalidOperationError`.
   */
  fromSchema,
}

/** Normalizes either accepted form once, when the journal is built. */
export const resolveCodec = <Value, Encoded>(
  input: CodecInput<Value, Encoded>,
): Codec<Value, Encoded> => (Schema.isSchema(input) ? fromSchema(input) : input)
