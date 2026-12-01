/** Wire schemas, limits and errors of portable artifacts (`@doeixd/metakit/artifact`). */
import { Schema } from 'effect'
import type { Unhashable } from './hash.js'
import type * as Node from './node.js'

/** Current wire format version for portable expression artifacts. */
export const CODEC_VERSION = 1 as const

/** Bounds enforced during both encoding and decoding to guard against hostile inputs. */
export interface ArtifactLimits {
  /** Maximum depth from the expression root, and maximum segments per path. */
  readonly maxDepth: number
  /** Maximum combined count of expression nodes and literal values. */
  readonly maxNodes: number
  /** Maximum UTF-16 code units in a literal string, path segment, Match label, or relation name. */
  readonly maxStringLength: number
}

/** Default resource bounds for portable artifacts. */
export const DEFAULT_LIMITS: ArtifactLimits = {
  maxDepth: 64,
  maxNodes: 2048,
  maxStringLength: 65_536,
}

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

/**
 * A node or literal value lies outside the portable subset: an `Opaque` node, a
 * literal such as `NaN` or a function (`'Lit'`), or a bound read outside its fold (`'Path'`).
 */
export class UnsupportedNodeError extends Schema.TaggedError<UnsupportedNodeError>()(
  'UnsupportedNodeError',
  {
    nodeTag: Schema.Literals(['Opaque', 'Lit', 'Path']),
    detail: Schema.String,
  },
) {}

/** An artifact exceeded a configured resource limit. */
export class ArtifactLimitError extends Schema.TaggedError<ArtifactLimitError>()(
  'ArtifactLimitError',
  {
    kind: Schema.Literals(['depth', 'nodes', 'string']),
    limit: Schema.Number,
    actual: Schema.Number,
  },
) {}

/** Two incompatible operations were registered under the same `id@version`. */
export class DuplicateOperationError extends Schema.TaggedError<DuplicateOperationError>()(
  'DuplicateOperationError',
  {
    op: Schema.String,
    detail: Schema.String,
  },
) {}

/** An artifact referenced an unknown, unregistered, or disallowed operator. */
export class UnknownOperationError extends Schema.TaggedError<UnknownOperationError>()(
  'UnknownOperationError',
  {
    op: Schema.String,
    kind: Schema.Literals(['core', 'foreign']),
    detail: Schema.String,
  },
) {}

/** A wire artifact failed version, schema, scope, arity, or result-type validation. */
export class ArtifactDecodeError extends Schema.TaggedError<ArtifactDecodeError>()(
  'ArtifactDecodeError',
  {
    phase: Schema.Literals(['version', 'schema', 'scope', 'arity', 'type']),
    path: Schema.String,
    detail: Schema.String,
  },
) {}

export type ArtifactError =
  | Unhashable
  | UnsupportedNodeError
  | ArtifactLimitError
  | DuplicateOperationError
  | UnknownOperationError
  | ArtifactDecodeError

export type EncodeError = UnsupportedNodeError | ArtifactLimitError | ArtifactDecodeError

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

export const PortableLiteral: Schema.Codec<PortableLiteral> = Schema.suspend(() =>
  Schema.Union([
    Schema.Null,
    Schema.Boolean,
    FiniteNumber,
    Schema.String,
    Schema.Array(PortableLiteral),
    Schema.Record(Schema.String, PortableLiteral),
  ]),
)

export const PortableOpRef = Schema.Union([
  Schema.TaggedStruct('Core', { id: Schema.String }),
  Schema.TaggedStruct('Foreign', { id: Schema.String, version: PositiveVersion }),
])
export type PortableOpRef = Schema.Schema.Type<typeof PortableOpRef>

const RowsFoldSchema = Schema.Literals([
  'any',
  'every',
  'count',
  'sum',
  'min',
  'max',
  'reduce',
  'find',
  'keep',
  'patch',
])

const CardinalitySchema = Schema.Literals(['one', 'optional', 'many'])

export type PortableRowsOver =
  | { readonly _tag: 'List'; readonly list: PortableNode }
  | {
      readonly _tag: 'Related'
      readonly of: PortableNode
      readonly relation: string
      readonly cardinality?: 'one' | 'optional' | 'many'
    }

export type PortableNode =
  | { readonly _tag: 'Lit'; readonly value: PortableLiteral }
  | {
      readonly _tag: 'Path'
      readonly segments: ReadonlyArray<string>
      /** For a read of a fold's element: the folds between this read and that fold. */
      readonly bound?: number
    }
  | {
      readonly _tag: 'Call'
      readonly op: PortableOpRef
      readonly args: ReadonlyArray<PortableNode>
    }
  | {
      readonly _tag: 'If'
      readonly cond: PortableNode
      readonly then: PortableNode
      readonly otherwise: PortableNode
    }
  | {
      readonly _tag: 'Match'
      readonly on: PortableNode
      readonly cases: ReadonlyArray<readonly [string, PortableNode]>
      readonly otherwise?: PortableNode
    }
  | {
      readonly _tag: 'Rows'
      readonly fold: Node.RowsFold
      readonly over: PortableRowsOver
      readonly where?: PortableNode
      readonly value?: PortableNode
      readonly set: ReadonlyArray<readonly [string, PortableNode]>
      readonly op?: { readonly id: string; readonly version: number }
    }

const portableRowsOverSchema = <N extends Schema.Top>(node: N) =>
  Schema.Union([
    Schema.TaggedStruct('List', { list: node }),
    Schema.TaggedStruct('Related', {
      of: node,
      relation: Schema.String,
      cardinality: Schema.optionalKey(CardinalitySchema),
    }),
  ])

export const portableNodeSchema = <N extends Schema.Top, L extends Schema.Top>(
  node: N,
  literal: L,
) =>
  Schema.Union([
    Schema.TaggedStruct('Lit', { value: literal }),
    Schema.TaggedStruct('Path', {
      segments: Schema.Array(Schema.String),
      bound: Schema.optionalKey(Distance),
    }),
    Schema.TaggedStruct('Call', { op: PortableOpRef, args: Schema.Array(node) }),
    Schema.TaggedStruct('If', {
      cond: node,
      then: node,
      otherwise: node,
    }),
    Schema.TaggedStruct('Match', {
      on: node,
      cases: Schema.Array(Schema.Tuple([Schema.String, node])),
      otherwise: Schema.optionalKey(node),
    }),
    Schema.TaggedStruct('Rows', {
      fold: RowsFoldSchema,
      over: portableRowsOverSchema(node),
      where: Schema.optionalKey(node),
      value: Schema.optionalKey(node),
      set: Schema.Array(Schema.Tuple([Schema.String, node])),
      op: Schema.optionalKey(Schema.Struct({ id: Schema.String, version: PositiveVersion })),
    }),
  ])

export const PortableNodeSchema: Schema.Codec<PortableNode> = Schema.suspend(() =>
  portableNodeSchema(PortableNodeSchema, PortableLiteral),
)

export const portableArtifactSchema = <N extends Schema.Top>(node: N) =>
  Schema.Struct({
    codecVersion: Schema.Literal(CODEC_VERSION),
    node,
    requiredOps: Schema.Array(PortableOpRef),
  })

export const PortableArtifactV1 = portableArtifactSchema(PortableNodeSchema)
export type PortableArtifactV1 = Schema.Schema.Type<typeof PortableArtifactV1>
