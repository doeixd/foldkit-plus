/**
 * The input of a transition `Machine.each` places: the child's input with the
 * row's key beside its fields, or, for a child that is itself placed over a
 * list keyed by the same name, the key beside the child's whole input, so
 * each placement's key reads its own row. `machineEach.ts` lifts the rest.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { placementOf } from './machineTypes.js'
import * as Path from './path.js'

/** The key an arm placed by `Machine.each` carries in its input; `never` for any other arm. */
type PlacedKeyOf<T> = T extends { readonly _placedKey?: () => infer K } ? K : never

/** Flatten an intersection of plain object types so hover and declarations show one object type. */
type Flat<T> = T extends unknown ? { [K in keyof T]: T[K] } : never

/**
 * A placed transition's input, for a child transition `T` taking `Input`:
 * the child's input with the row's key beside its fields, or, where `T` is
 * itself placed by `Machine.each` over a list keyed by the same name, the key
 * beside the child's whole input under `input`. A child's own field named
 * like the key is the key, as `Transition.patch` reads a row's key from the
 * input.
 */
export type KeyedInput<T, Input, KeyField extends string, KeyValue> = [PlacedKeyOf<T>] extends [
  never,
]
  ? Flat<Input & { readonly [P in KeyField]: KeyValue }>
  : [PlacedKeyOf<T>] extends [KeyField]
    ? Flat<{ readonly [P in KeyField]: KeyValue } & { readonly input: Input }>
    : Flat<Input & { readonly [P in KeyField]: KeyValue }>

/** The property `key` of the struct `ast`, where it has one. */
export const keyPropertyOf = (
  ast: SchemaAST.AST,
  key: string,
): Option.Option<SchemaAST.PropertySignature> => {
  const unwrapped = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (!SchemaAST.isObjects(unwrapped)) return Option.none()
  const found = unwrapped.propertySignatures.find(property => property.name === key)
  return found === undefined ? Option.none() : Option.some(found)
}

/**
 * The child's input with the key field added: every field and every check of
 * the child's input struct kept, and the key checked by the element's Schema.
 * A child input that is not a plain struct (a transformation, a class) has
 * no fields to add the key beside, and is refused where `each` is called.
 * Where the child is itself placed over a list keyed by `key`, the key goes
 * beside the child's whole input, under `input` (`nested`), so neither
 * placement's key overwrites the other's (`KeyedInput`).
 */
export const placedInputSchema = (
  transition: {
    readonly inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  },
  key: string,
  keyAst: SchemaAST.AST,
  tag: string,
): {
  readonly schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly nested: boolean
} => {
  const keyField = Schema.make(keyAst)
  const { inputSchema } = transition
  const nested = Option.exists(placementOf(transition), place =>
    Option.exists(place.key, inner => inner === key),
  )
  if (nested) {
    return {
      schema: Option.some(
        Schema.Struct({ [key]: keyField, input: Option.getOrThrow(inputSchema) }) as Schema.Codec<
          unknown,
          unknown,
          unknown,
          unknown
        >,
      ),
      nested,
    }
  }
  const schema = Option.some(
    Option.match(inputSchema, {
      onNone: () => Schema.Struct({ [key]: keyField }),
      onSome: schema => {
        if (
          !SchemaAST.isObjects(schema.ast) ||
          schema.ast.encoding !== undefined ||
          !('mapFields' in schema)
        ) {
          throw new Error(
            `[metakit] Machine.each: the input of transition "${tag}" is not a plain struct, so the key "${key}" cannot be added beside its fields; give it a Schema.Struct input, with any checks on the struct.`,
          )
        }
        // cast: an Objects AST with no encoding and a `mapFields` is a Struct's
        const struct = schema as unknown as Schema.Struct<Schema.Struct.Fields>
        // The child's checks read its own fields, which the key leaves as they were.
        return struct.mapFields(fields => ({ ...fields, [key]: keyField }), {
          unsafePreserveChecks: true,
        })
      },
    }) as Schema.Codec<unknown, unknown, unknown, unknown>,
  )
  return { schema, nested }
}

/**
 * A place the child reads, as the placed transition reads it: the child's
 * state as every row of the list, and its input under `input` where the
 * placed input holds it there.
 */
export const placedRead =
  (listSegments: ReadonlyArray<string>, nested: boolean) =>
  (segs: ReadonlyArray<string>): ReadonlyArray<string> =>
    segs[0] === 'state'
      ? ['state', ...listSegments, Path.EVERY, ...segs.slice(1)]
      : nested && segs[0] === 'input'
        ? ['input', ...segs]
        : segs

/** The child's input, where the placed input holds it under `input`. */
export const childInputOf = (input: unknown): unknown =>
  // cast: the placed input Schema, which the step decoded the input by, holds the child's under `input`
  (input as { readonly input: unknown }).input
