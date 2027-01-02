/**
 * `Id`: entity identifiers (`@doeixd/metakit/domain`), branded with Effect's
 * `Schema.brand` so TypeScript refuses one entity's key where another's is
 * expected (`Eq.is(user.id, org.id)`).
 *
 * `Id.make('User')` is text: non-empty, holding no NUL and no lone surrogate,
 * a plain `string` at runtime, `TEXT` in SQL and `nulFree` in Z3.
 * `Id.make('Stock', Schema.Struct({ … }))` is a structured key: the value of a
 * key Schema (`@doeixd/metakit/key`), whose parts may be other entities' ids.
 */
import { Schema } from 'effect'
import type { Brand } from 'effect'
import type { KeyTypeCheck } from '../keyTypes.js'
import { hasNul } from '../portable.js'
import { DOMAIN_ANNOTATION_KEY } from './annotation.js'
import { refusesLoneSurrogate } from './wellFormed.js'

/** A text identifier of entity `Entity`. */
export type IdValue<Entity extends string = string> = string & Brand.Brand<Entity>

/** The Schema of a structured key of entity `Entity`: `Key`'s values, branded. */
export type KeyId<Key extends Schema.Top, Entity extends string> = Schema.Codec<
  Key['Type'] & Brand.Brand<Entity>,
  Key['Encoded'],
  Key['DecodingServices'],
  Key['EncodingServices']
>

export interface IdOptions {
  /** Required string prefix (e.g. `'usr_'`). */
  readonly prefix?: string
  /** Minimum length (defaults to `1`, or `prefix.length + 1` when `prefix` is set). */
  readonly minLength?: number
  /** Optional maximum length. */
  readonly maxLength?: number
}

const brandOf = <S extends Schema.Top>(schema: S, entity: string) =>
  // cast: `Schema.brand` asks for a literal brand at its call site; `make` takes `Entity` as one.
  schema.pipe(Schema.brand(entity as 'Entity'))

const textId = (entity: string, options: IdOptions | undefined) => {
  const prefix = options?.prefix
  const minLen = Math.max(1, options?.minLength ?? (prefix !== undefined ? prefix.length + 1 : 1))
  const maxLen = options?.maxLength
  const filter = Schema.makeFilter<string>(
    value => {
      if (hasNul(value)) return `${entity} id must not contain a NUL character`
      if (value.length < minLen) return `${entity} id must be at least ${minLen} characters`
      if (maxLen !== undefined && value.length > maxLen) {
        return `${entity} id must be at most ${maxLen} characters`
      }
      if (prefix !== undefined && !value.startsWith(prefix)) {
        return `${entity} id must start with "${prefix}"`
      }
      return undefined
    },
    {
      [DOMAIN_ANNOTATION_KEY]: {
        kind: 'id',
        entity,
        ...(prefix === undefined ? {} : { prefix }),
      },
      representation: {
        id: 'metakit/id',
        payload: {
          entity,
          minLength: minLen,
          ...(maxLen === undefined ? {} : { maxLength: maxLen }),
          ...(prefix === undefined ? {} : { prefix }),
        },
      },
      expected: `${entity} identifier`,
      toJsonSchema: () => [{}, true],
    } as Schema.Annotations.Filter,
  )
  let base: Schema.String = Schema.String.check(refusesLoneSurrogate, Schema.isMinLength(minLen))
  if (maxLen !== undefined) base = base.check(Schema.isMaxLength(maxLen))
  return brandOf(base.check(filter), entity)
}

// A structured key carries the entity in a check that refuses nothing, so the
// Schema's interface hash and `Domain.domainOf` name it as they name a text id's.
const keyId = (entity: string, key: Schema.Top) =>
  brandOf(
    key.check(
      Schema.makeFilter(() => undefined, {
        [DOMAIN_ANNOTATION_KEY]: { kind: 'id', entity },
        representation: { id: 'metakit/id', payload: { entity } },
        expected: `${entity} identifier`,
      } as Schema.Annotations.Filter),
    ),
    entity,
  )

/**
 * An identifier Schema for `entity`: text by default, or the values of `key`,
 * a struct or tuple of key parts (text, a safe integer, a boolean, a literal,
 * another entity's id), each part read by a path as any field is.
 *
 * A key whose type may be absent, a bigint or a list of any length is a type
 * error at this call; what only the Schema's checks say (a number admitting
 * NaN, text admitting a NUL) is refused where a key's functions are derived.
 */
export function make<const Entity extends string>(
  entity: Entity,
  options?: IdOptions,
): Schema.Codec<IdValue<Entity>, string>
export function make<const Entity extends string, Key extends Schema.Top>(
  entity: Entity,
  key: Key & KeyTypeCheck<Key['Type']>,
): KeyId<Key, Entity>
export function make(entity: string, keyOrOptions?: IdOptions | Schema.Top): Schema.Top {
  return Schema.isSchema(keyOrOptions) ? keyId(entity, keyOrOptions) : textId(entity, keyOrOptions)
}

/** Construct an identifier from its encoded form, throwing the Schema's message where `raw` breaks one of its rules. */
export const value = <A, I>(id: Schema.Codec<A, I>, raw: I): A => Schema.decodeUnknownSync(id)(raw)
