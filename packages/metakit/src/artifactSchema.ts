/** Wire schemas, limits and errors of portable artifacts (`@doeixd/metakit/artifact`). */
import { hasDeclaredPosition } from './wireRead.js'
import { Effect, Option, Schema, SchemaIssue } from 'effect'
import type { Unhashable } from './hash.js'
import { HELD_READS } from './heldRead.js'
import { rowsFolds } from './nodeTree.js'
import { isPlainObject } from './platform.js'

/**
 * Current wire format version for portable artifacts and bundles. Version 2 is
 * the node table: each distinct node once, children by index. Version 3: a
 * transition bundle's write states what its `null` stores (`absence`) where
 * it stated `nullable`. Version 5: a fold over related rows holds its
 * relation's digest beside its name, and no cardinality. Version 7 separates
 * bundles from steps whose declared emits require destination Schemas.
 */
export const CODEC_VERSION = 7 as const

export { DEFAULT_LIMITS, type ArtifactLimits } from './artifactLimits.js'

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

/**
 * A node or literal value lies outside the portable subset: an `Opaque` node or
 * a fold that reads by a function of its own (`Machine.each`'s, `'Opaque'`), a
 * literal such as `NaN` or a function (`'Lit'`), or a bound read outside its
 * fold (`'Path'`).
 */
export class UnsupportedNodeError extends Schema.TaggedError<UnsupportedNodeError>()(
  'UnsupportedNodeError',
  {
    nodeTag: Schema.Literals(['Opaque', 'Lit', 'Path']),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `[metakit/artifact] ${this.detail}`
  }
}

/** An artifact exceeded a configured resource limit. */
export class ArtifactLimitError extends Schema.TaggedError<ArtifactLimitError>()(
  'ArtifactLimitError',
  {
    kind: Schema.Literals(['depth', 'nodes', 'string']),
    limit: Schema.Number,
    actual: Schema.Number,
  },
) {
  override get message(): string {
    return `[metakit/artifact] limit: ${this.kind} ${this.actual} exceeds ${this.limit}`
  }
}

/** Two incompatible operations were registered under the same `id@version`. */
export class DuplicateOperationError extends Schema.TaggedError<DuplicateOperationError>()(
  'DuplicateOperationError',
  {
    op: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `[metakit/artifact] ${this.detail}`
  }
}

/** An artifact referenced an unknown, unregistered, or disallowed operator. */
export class UnknownOperationError extends Schema.TaggedError<UnknownOperationError>()(
  'UnknownOperationError',
  {
    op: Schema.String,
    kind: Schema.Literals(['core', 'foreign']),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `[metakit/artifact] ${this.detail}`
  }
}

/**
 * A wire artifact failed version, schema, scope, arity, or result-type validation,
 * or a value was refused by the Schema it was to be decoded with (`'value'`). The
 * message says no more of that last one than its phase: what `detail` holds then are
 * the words of the caller's own Schema, which may say the value.
 */
export class ArtifactDecodeError extends Schema.TaggedError<ArtifactDecodeError>()(
  'ArtifactDecodeError',
  {
    phase: Schema.Literals(['version', 'schema', 'scope', 'arity', 'type', 'value']),
    path: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.phase === 'value'
      ? '[metakit/artifact] decode (value): its Schema refuses it, as `detail` says'
      : `[metakit/artifact] decode (${this.phase}) at ${this.path}: ${this.detail}`
  }
}

/**
 * A fact an artifact or a bundle carries is not the receiver's: a path's
 * `read` (or a transition bundle's `input` or `supplied`) is not the
 * interface of the Schema the receiver reads there (`'read'`), or a foreign
 * call's `calls` is not what the receiver's registered operation of that name
 * means (`'calls'`). The sender wrote the fact; it is a claim until checked.
 */
export class ArtifactClaimError extends Schema.TaggedError<ArtifactClaimError>()(
  'ArtifactClaimError',
  {
    fact: Schema.Literals(['read', 'calls']),
    /** The path read (`state.count`), the bundle field (`$.input`) or the operation (`app.double@1`). */
    at: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `[metakit/artifact] ${this.fact} of ${this.at}: ${this.detail}`
  }
}

export type ArtifactError =
  | Unhashable
  | UnsupportedNodeError
  | ArtifactLimitError
  | DuplicateOperationError
  | UnknownOperationError
  | ArtifactDecodeError
  | ArtifactClaimError

/**
 * Why an expression has no artifact. `Unhashable` where a path reads a Schema
 * with no interface or a call's definition reaches itself, since an artifact
 * carries what its hash covers.
 */
export type EncodeError =
  | UnsupportedNodeError
  | ArtifactLimitError
  | ArtifactDecodeError
  | Unhashable

// ---------------------------------------------------------------------------
// Portable wire schemas
// ---------------------------------------------------------------------------

export type PortableLiteral =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<PortableLiteral>
  | { readonly [key: string]: PortableLiteral }

const PositiveVersion = Schema.Int.check(Schema.isGreaterThan(0))

/** The folds between a bound read and the one that binds it: 0 for the nearest. */
const Distance = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

// Schema.Array reads positions before an element check can reject a getter.
// Keep each completed copy for aliases. An unfinished copy marks a cycle.
const readLiteral = (
  value: unknown,
  seen: Map<object, Option.Option<PortableLiteral>>,
): Option.Option<PortableLiteral> => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return Option.some(value)
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0))
    return Option.some(value)
  if (typeof value !== 'object') return Option.none()
  const known = seen.get(value)
  if (known) return known
  seen.set(value, Option.none())
  const copied = (result: PortableLiteral) => {
    const entry = Option.some(result)
    seen.set(value, entry)
    return entry
  }
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) return Option.none()
      const size: unknown = Object.getOwnPropertyDescriptor(value, 'length')?.value
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return Option.none()
      if (Reflect.ownKeys(value).length !== size + 1) return Option.none()
      const items: PortableLiteral[] = []
      for (let i = 0; i < size; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, i)
        if (!desc || !('value' in desc)) return Option.none()
        const item = readLiteral(desc.value, seen)
        if (Option.isNone(item)) return Option.none()
        items.push(item.value)
      }
      return copied(items)
    }
    if (!isPlainObject(value)) return Option.none()
    const entries: [string, PortableLiteral][] = []
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return Option.none()
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (!desc?.enumerable || !('value' in desc)) return Option.none()
      const item = readLiteral(desc.value, seen)
      if (Option.isNone(item)) return Option.none()
      entries.push([key, item.value])
    }
    return copied(Object.fromEntries(entries))
  } catch {
    return Option.none()
  }
}

export const PortableLiteral: Schema.Codec<PortableLiteral> =
  Schema.declareConstructor<PortableLiteral>()([], () => input => {
    const result = readLiteral(input, new Map())
    if (Option.isSome(result)) return Effect.succeed(result.value)
    // Formatting an invalid object can run the very getter we refused.
    const message = Object.is(input, -0)
      ? 'negative zero (-0) is not portable'
      : 'invalid portable literal'
    return Effect.fail(new SchemaIssue.InvalidValue({ message }))
  })

export const PortableOpRef = Schema.Union([
  Schema.TaggedStruct('Core', { id: Schema.String }),
  Schema.TaggedStruct('Foreign', { id: Schema.String, version: PositiveVersion }),
])
export type PortableOpRef = Schema.Schema.Type<typeof PortableOpRef>

const RowsFoldSchema = Schema.Literals(rowsFolds)

/** A child: the index of an earlier entry of the same table. */
const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** What a call means beyond its name: a derived operation's definition hash, a declared signature's hash, or `null`. */
const Calls = Schema.NullOr(Schema.String)

/**
 * One node of an artifact, a bundle or a hash: the node's own fields, each
 * child as the index of an earlier entry. A `Path` holds `read`, the interface
 * of the Schema it reads (`Artifact.schemaInterface`, `null` for none); a call
 * of a foreign operation, and a fold with an operation, hold `calls`. The
 * entry's hash is the hash of the entry with each index replaced by the hash
 * of the entry it names (`docs/semantics.md`, "Content hashes").
 */
export const ArtifactEntry = Schema.Union([
  Schema.TaggedStruct('Lit', { value: PortableLiteral }),
  Schema.TaggedStruct('Path', {
    segments: Schema.Array(Schema.String),
    /** For a read of a fold's element: the folds between this read and that fold. */
    bound: Schema.optionalKey(Distance),
    read: PortableLiteral,
    /** Omission means logical storage throughout. Explicit arrays are declared. A logical read below a declaration carries both parts. */
    forms: Schema.optionalKey(
      Schema.Union([
        Schema.Array(Schema.Literals(HELD_READS)),
        Schema.Struct({
          positions: Schema.Array(Schema.Literals(HELD_READS)).check(
            Schema.makeFilter(positions =>
              hasDeclaredPosition(positions)
                ? undefined
                : 'A logical read of storage throughout omits its forms',
            ),
          ),
          terminal: Schema.Literal('logical'),
        }),
      ]),
    ),
  }),
  Schema.TaggedStruct('Call', {
    op: PortableOpRef,
    args: Schema.Array(Index),
    /** Present exactly when `op` is foreign. */
    calls: Schema.optionalKey(Calls),
  }),
  Schema.TaggedStruct('If', { cond: Index, then: Index, otherwise: Index }),
  Schema.TaggedStruct('Match', {
    on: Index,
    cases: Schema.Array(Schema.Tuple([Schema.String, Index])),
    otherwise: Schema.optionalKey(Index),
  }),
  Schema.TaggedStruct('Rows', {
    fold: RowsFoldSchema,
    over: Schema.Union([
      Schema.TaggedStruct('List', { list: Index }),
      Schema.TaggedStruct('Related', {
        of: Index,
        /** The relation's name, for messages: `id` is what says which relation it is. */
        relation: Schema.String,
        /** The relation's digest (`Artifact.relationFingerprint`). */
        id: Schema.String,
      }),
    ]),
    where: Schema.optionalKey(Index),
    value: Schema.optionalKey(Index),
    set: Schema.Array(Schema.Tuple([Schema.String, Index])),
    op: Schema.optionalKey(Schema.Struct({ id: Schema.String, version: PositiveVersion })),
    /** Present exactly when `op` is. */
    calls: Schema.optionalKey(Calls),
  }),
])
export type ArtifactEntry = typeof ArtifactEntry.Type

/**
 * A portable expression: its node table, every entry after its children and
 * each distinct node once, the root last. One expression has one artifact,
 * byte for byte.
 */
export const PortableArtifact = Schema.Struct({
  codecVersion: Schema.Literal(CODEC_VERSION),
  nodes: Schema.Array(ArtifactEntry),
})
export type PortableArtifact = typeof PortableArtifact.Type
