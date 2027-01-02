/**
 * An input with no fields, whatever Schema says so, takes a plain empty object
 * and nothing else, and is advertised so: the boundary an agent calls. One that
 * has a field stays as the application declared it.
 *
 * `pnpm mutate packages/agent/test/metakit.mutations.ts`.
 */
import { Transition } from '@doeixd/metakit'
import { Effect, Option, Result, Schema, SchemaGetter } from 'effect'
import { describe, expect, it } from 'vitest'
import { defineMessageUnion } from 'foldkit/message'
import { expose } from '../src/expose.js'

const Message = defineMessageUnion({ Pinged: { by: Schema.String } })

const exposed = (input: Schema.Codec<any, any>) =>
  expose(Message, { Pinged: { description: 'Ping', input, toMessage: () => ({ by: 'an agent' }) } })
    .variants[0]!

class EmptyClass extends Schema.Class<EmptyClass>('EmptyClass')({}) {}
class WithOwnField extends Schema.Class<WithOwnField>('WithOwnField')({}) {
  readonly extra = 1
}
const secret = Symbol('secret')
class BySymbol extends Schema.Class<BySymbol>('BySymbol')({ [secret]: Schema.String }) {}

/** The Schema a transition holds of `input`: its AST alone. */
const held = (input: Schema.Codec<unknown, unknown>): Schema.Codec<unknown, unknown> =>
  Option.getOrThrow(
    Transition.make({ state: Schema.Struct({ n: Schema.Int }), input, apply: () => [] })
      .inputSchema,
  )

const Empty = Schema.Struct({})
const empty: Readonly<Record<string, Schema.Codec<unknown, unknown>>> = {
  'a struct': Empty,
  'a class': EmptyClass,
  'a class as a transition holds it': held(EmptyClass),
  'a class with an initialised field of its own': WithOwnField,
  'a union of one': Schema.Union([Empty]),
  'a suspended struct': Schema.suspend(() => Empty),
  'a struct decoded to a number': Empty.pipe(
    Schema.decodeTo(Schema.Number, {
      decode: SchemaGetter.transform(() => 42),
      encode: SchemaGetter.transform(() => ({})),
    }),
  ),
  'a struct with a decoding default': Empty.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  'a struct with its keys renamed': Empty.pipe(Schema.encodeKeys({})),
  'an annotated struct': Schema.Struct({}).annotate({ title: 'Nothing' }),
  'a struct or undefined': Schema.UndefinedOr(Empty),
  'a class or undefined': Schema.UndefinedOr(EmptyClass),
  'a union of a class and a struct': Schema.Union([EmptyClass, Empty]),
  'a suspended class': Schema.suspend(() => EmptyClass),
  'a class with a check': EmptyClass.check(Schema.makeFilter(() => true)),
  'a class with a decoding default': EmptyClass.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
}

const Named = Schema.Struct({ a: Schema.String })
const declared: Readonly<Record<string, Schema.Codec<unknown, unknown>>> = {
  'a struct with an optional field': Schema.Struct({ a: Schema.optionalKey(Schema.String) }),
  'a union of an empty struct and one with a field': Schema.Union([Empty, Named]),
  'a record': Schema.Record(Schema.String, Schema.String),
  'a struct decoded to an empty one': Named.pipe(
    Schema.decodeTo(Empty, {
      decode: SchemaGetter.transform(() => ({})),
      encode: SchemaGetter.transform(() => ({ a: '' })),
    }),
  ),
}

const inputs: Readonly<Record<string, unknown>> = {
  'an empty object': {},
  undefined,
  null: null,
  'an object with a key': { extra: 1 },
  'a list': [],
  text: 'str',
  'a Date': new Date(0),
  'a named field': { a: 'hi' },
  'a key under a symbol': { [secret]: 'x' },
}

const takes = (schema: Schema.Codec<unknown, unknown>): ReadonlyArray<string> =>
  Object.entries(inputs).flatMap(([name, input]) =>
    Result.isSuccess(Schema.decodeUnknownResult(schema)(input)) ? [name] : [],
  )

/** What is decoded from `given`, and what that encodes back to. */
const thereAndBack = (schema: Schema.Codec<unknown, unknown>, given: unknown) => {
  const decoded = Schema.decodeUnknownResult(schema)(given)
  const back = Result.flatMap(decoded, Schema.encodeUnknownResult(schema))
  return [decoded, back].map(Result.getOrElse(() => 'refused'))
}

describe('an input with no fields', () => {
  it.each(Object.entries(empty))('%s takes an empty object alone', (_name, schema) => {
    const { inputSchema, inputJsonSchema } = exposed(schema)
    // `undefined` holds no field to refuse, so it is the Schema's own to take.
    const own = takes(schema).filter(name => name === 'undefined')
    expect(takes(inputSchema)).toEqual(['an empty object', ...own])
    expect(inputJsonSchema).toEqual({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    })
  })

  it.each(Object.entries(empty))('%s is decoded and encoded back as declared', (_name, schema) => {
    for (const given of [{}, undefined])
      expect(thereAndBack(exposed(schema).inputSchema, given)).toStrictEqual(
        thereAndBack(schema, given),
      )
  })

  it('some of these take undefined, and most encode back', () => {
    const taken = Object.keys(empty).filter(name => takes(empty[name]!).includes('undefined'))
    expect(taken).toEqual([
      'a struct with a decoding default',
      'a struct or undefined',
      'a class or undefined',
      'a class with a decoding default',
    ])
    expect(thereAndBack(EmptyClass, {})[1]).not.toBe('refused')
  })

  it('is decoded to what the application declared', () => {
    expect(Schema.decodeUnknownSync(exposed(WithOwnField).inputSchema)({})).toBeInstanceOf(
      WithOwnField,
    )
  })
})

describe('an input with a field', () => {
  it('is refused where the field is under a symbol, which no JSON Schema can name', () => {
    expect(() => exposed(BySymbol)).toThrow('property names must be strings')
  })

  it.each(Object.entries(declared))('%s stays as it was declared', (_name, schema) => {
    const { inputSchema } = exposed(schema)
    expect(inputSchema).toBe(schema)
    expect(takes(inputSchema)).toEqual(takes(schema))
  })
})
