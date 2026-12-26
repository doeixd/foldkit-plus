/** Wire schemas, limits and errors of portable artifacts (`@doeixd/metakit/artifact`). */
import { hasDeclaredPosition } from './wireRead.js'
import { Schema } from 'effect'
import type { Unhashable } from './hash.js'
import { HELD_READS } from './heldRead.js'
import { rowsFolds } from './nodeTree.js'
import { isPlainObject } from './platform.js'

/**
 * Current wire format version for portable artifacts and bundles. Version 2 is
 * the node table: each distinct node once, children by index. Version 3: a
 * transition bundle's write states what its `null` stores (`absence`) where
 * it stated `nullable`. Version 5: a fold over related rows holds its
 * relation's digest beside its name, and no cardinality.
 */
export const CODEC_VERSION = 5 as const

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

const FiniteNumber = Schema.Number.check(
  Schema.isFinite(),
  Schema.makeFilter(n => (!Object.is(n, -0) ? undefined : 'negative zero (-0) is not portable')),
)

const PositiveVersion = Schema.Int.check(Schema.isGreaterThan(0))

/** The folds between a bound read and the one that binds it: 0 for the nearest. */
const Distance = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const isPortableLiteralValue = (u: unknown, seen: Set<object>): u is PortableLiteral => {
  if (u === null || typeof u === 'boolean' || typeof u === 'string') return true
  if (typeof u === 'number') return Number.isFinite(u) && !Object.is(u, -0)
  if (typeof u !== 'object' || seen.has(u)) return false
  seen.add(u)
  try {
    if (Array.isArray(u)) {
      const lenDesc = Object.getOwnPropertyDescriptor(u, 'length')
      const len: unknown = lenDesc !== undefined && 'value' in lenDesc ? lenDesc.value : undefined
      if (typeof len !== 'number' || !Number.isSafeInteger(len) || len < 0) return false
      for (let i = 0; i < len; i++) {
        const desc = Object.getOwnPropertyDescriptor(u, i)
        if (desc === undefined || !('value' in desc)) return false
        if (!isPortableLiteralValue(desc.value, seen)) return false
      }
      return true
    }
    if (!isPlainObject(u)) return false
    for (const key of Object.keys(u)) {
      const desc = Object.getOwnPropertyDescriptor(u, key)
      if (desc === undefined || !('value' in desc)) return false
      if (!isPortableLiteralValue(desc.value, seen)) return false
    }
    return true
  } catch {
    return false
  } finally {
    seen.delete(u)
  }
}

const isPlainPortableRecord = (u: unknown): u is { readonly [key: string]: PortableLiteral } => {
  if (typeof u !== 'object' || u === null) return false
  try {
    if (!isPlainObject(u)) return false
    const seen = new Set<object>([u])
    for (const key of Object.keys(u)) {
      const desc = Object.getOwnPropertyDescriptor(u, key)
      if (desc === undefined || !('value' in desc)) return false
      if (!isPortableLiteralValue(desc.value, seen)) return false
    }
    return true
  } catch {
    return false
  }
}

const PlainPortableRecord: Schema.Codec<{ readonly [key: string]: PortableLiteral }> =
  Schema.declare(isPlainPortableRecord)

export const PortableLiteral: Schema.Codec<PortableLiteral> = Schema.suspend(() =>
  Schema.Union([
    Schema.Null,
    Schema.Boolean,
    FiniteNumber,
    Schema.String,
    Schema.Array(PortableLiteral),
    PlainPortableRecord,
  ]),
)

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
