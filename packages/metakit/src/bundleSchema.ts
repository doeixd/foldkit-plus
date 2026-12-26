/** The bundle format (`docs/bundles.md`): its wire schemas and its refusal. */
import { Schema } from 'effect'
import { absentWrites } from './absenceWrite.js'
import {
  ArtifactEntry,
  CODEC_VERSION,
  PortableLiteral,
  type ArtifactClaimError,
  type ArtifactDecodeError,
  type EncodeError,
  type UnknownOperationError,
} from './artifactSchema.js'

const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const SlotKind = Schema.Literals(['int', 'bool', 'text'])
const Segments = Schema.Array(Schema.String)

/** One path a bundle reads: the host supplies one value of it per call. */
export const PortableSlot = Schema.Struct({
  path: Segments,
  kind: SlotKind,
  nullable: Schema.Boolean,
  /** For text: the only values the slot holds, in code-unit order. */
  literals: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type PortableSlot = typeof PortableSlot.Type

const header = {
  codecVersion: Schema.Literal(CODEC_VERSION),
  profile: Schema.String,
  /** The definition hash: `Artifact.fingerprint` of the expression, or the transition's executable hash. */
  fingerprint: Schema.String,
  slots: Schema.Array(PortableSlot),
  /** The node table an artifact holds (`Artifact.ArtifactEntry`), every root's entries in one table. */
  nodes: Schema.Array(ArtifactEntry),
}

/** An expression's bundle: `node` is its root in `nodes`. */
export const PortableExprBundle = Schema.TaggedStruct('Expr', { ...header, node: Index })
export type PortableExprBundle = typeof PortableExprBundle.Type

/**
 * What the state before a step must hold, read from one slot, for a write to
 * go; where one fails the step refuses as `Unwritable` (`docs/semantics.md`,
 * "A step", step 5). `Present`: the slot holds a value, as it does wherever the
 * record above the target holds one. `Variant`: the slot, a union's tag,
 * holds one of `allowed`, the variants that declare the field written.
 * `KeepsTag`: the slot, the tag the write targets, holds the value written.
 */
export const WriteRequirement = Schema.Union([
  Schema.TaggedStruct('Present', { slot: Segments }),
  Schema.TaggedStruct('Variant', { slot: Segments, allowed: Schema.Array(Schema.String) }),
  Schema.TaggedStruct('KeepsTag', { slot: Segments }),
])
export type WriteRequirement = typeof WriteRequirement.Type

/**
 * What a write of `null` stores at a write's place, as the hold plan's
 * `Absence` step states it (`absentWriteOf`): `write`, and the forms
 * of absence the place admits, in `absenceKinds` order, by which a held
 * absence is kept. A function of the state Schema, so a decoder
 * derives it again and refuses one that differs.
 */
export const PortableAbsence = Schema.Struct({
  write: Schema.Literals(absentWrites),
  forms: Schema.Array(Schema.Literals(['none', 'null', 'omitted', 'undefined'])),
})
export type PortableAbsence = typeof PortableAbsence.Type

/**
 * A transition's bundle: each expression a step evaluates is a root in
 * `nodes`. `ensures` is left out, as the executable hash leaves it out: no step
 * evaluates it, and a prover keys its work by the contract hash. `state`,
 * `input` and `supplied` are the interfaces of the Schemas the step checks,
 * which the executable hash covers. A write's `absence` is what its `null`
 * stores; whether a read may give no value is its slot's.
 */
export const PortableTransitionBundle = Schema.TaggedStruct('Transition', {
  ...header,
  state: PortableLiteral,
  input: PortableLiteral,
  supplied: PortableLiteral,
  when: Index,
  writes: Schema.Array(
    Schema.Struct({
      target: Segments,
      kind: SlotKind,
      absence: PortableAbsence,
      way: Schema.Literals(['set', 'add']),
      value: Index,
      /** Absent where no state makes the write unwritable. */
      requires: Schema.optionalKey(Schema.Array(WriteRequirement).check(Schema.isMinLength(1))),
    }),
  ),
  emits: Schema.Array(
    Schema.Struct({
      tag: Schema.String,
      when: Schema.optionalKey(Index),
      fields: Schema.Array(Schema.Tuple([Schema.String, Index])),
    }),
  ),
})
export type PortableTransitionBundle = typeof PortableTransitionBundle.Type

/** A bundle of either kind, as `decodeBundle` reads it. */
export const PortableBundle = Schema.Union([PortableExprBundle, PortableTransitionBundle])
export type PortableBundle = typeof PortableBundle.Type

/** A write as a bundle states it. */
export type BundleWrite = PortableTransitionBundle['writes'][number]

/**
 * Why a bundle refuses a definition; the first four are `readiness`'s kinds.
 * `accepts`: a loadable definition's state, input or supplied Schema has a
 * check with no plain-data form (`Artifact.encodeLoadable`,
 * `Artifact.decodeLoadable`). `type`: a guard or an
 * emit's condition gives no boolean.
 */
const BundleRefusalReason = Schema.Literals([
  'opaque',
  'non-portable-literal',
  'missing-foreign',
  'unsupported-node',
  'slot',
  'write',
  'type',
  'fingerprint',
  'accepts',
])

/**
 * A definition is outside the profile, a path it reads cannot be a slot, a
 * write cannot be stated, or (decode only) the fingerprint is not the one its
 * content gives. Each refusal names where: `when:$.args[0]`, `input.msg`.
 * Encoding a definition and decoding its bundle refuse with the same list.
 */
export class BundleRefusedError extends Schema.TaggedError<BundleRefusedError>()(
  'BundleRefusedError',
  {
    profile: Schema.String,
    refusals: Schema.Array(
      Schema.Struct({ at: Schema.String, reason: BundleRefusalReason, detail: Schema.String }),
    ),
  },
) {}

export type Refusal = BundleRefusedError['refusals'][number]

export type BundleError =
  | BundleRefusedError
  | EncodeError
  | ArtifactDecodeError
  | UnknownOperationError
  | ArtifactClaimError
