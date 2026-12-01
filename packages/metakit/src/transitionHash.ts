/**
 * A transition's parts and its two hashes: the executable hash
 * (`metakit/transition@4`), shared by `SemanticIndex` and bundles, and the
 * contract hash (`metakit/transition-contract@1`).
 */
import { Effect, Option, type Schema } from 'effect'
import { exprPayload, hashPayload, referencesOf } from './artifactCanonical.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import {
  digest,
  domains,
  type Digest,
  type Hashable,
  type HashDomain,
  type Unhashable,
} from './hash.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath } from './path.js'
import { interfaceOfAst } from './schemaInterface.js'
import type { EmitSpec } from './transitionShape.js'
import { wayOf, type Way } from './transitionWay.js'

/** One expression of a transition, labelled as a report names it (`when`, `write:count`, `emit:Tag:field`). */
export interface TransitionPart {
  readonly label: string
  readonly node: Node.Node
}

/** What `transitionParts` reads of a transition; a decoded bundle has the same shape. */
export interface TransitionTerms {
  readonly when: { readonly node: Node.Node }
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<{ readonly node: Node.Node }>
}

/** A transition as its contract hash reads it: its terms and the Schemas a proof of it assumes. */
export interface TransitionDefinition extends TransitionTerms {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

/** A definition's two hashes (`docs/semantics.md`, "Executable and contract hashes"). */
export interface DefinitionHashes<Kind extends string> {
  /** What a reader runs: compiled output is keyed by it, so a new postcondition recompiles nothing. */
  readonly executable: Digest<Kind>
  /** The executable hash and what is claimed about it: a proof is keyed by it. */
  readonly contract: Digest<`${Kind}-contract`>
}

/** A payload, its domain's tag and its hash, for a caller that also writes the payload out (the manifest). */
export interface Hashed<Kind extends string> {
  readonly tag: string
  readonly payload: Hashable
  readonly hash: Digest<Kind>
}

/** A transition's expressions in order: `when`, each write's value, each emit's `when` then fields, `ensures`. */
export const transitionParts = (transition: TransitionTerms): ReadonlyArray<TransitionPart> => [
  { label: 'when', node: transition.when.node },
  ...transition.writes.map(w => ({
    label: `write:${formatPath(w.target)}`,
    node: w.value.node,
  })),
  ...transition.emits.flatMap(e => [
    ...Option.toArray(e.when).map(node => ({ label: `emit:${e.tag}:when`, node })),
    ...e.fields.map(([field, node]) => ({ label: `emit:${e.tag}:${field}`, node })),
  ]),
  ...Option.toArray(transition.ensures).map(ensured => ({ label: 'ensures', node: ensured.node })),
]

/** How a write changes its target (`wayOf`): `set`, `add`, `append`, …. */
export const wayOfTerm = (write: TransitionTerms['writes'][number]): Way['_tag'] =>
  wayOf({ target: write.target, value: wrap(write.value.node) })._tag

const artifactOf = (node: Node.Node, options?: EncodeOptions) =>
  hashPayload(wrap<never, unknown>(node), options)

/** `digest`, keeping the payload. */
export const hashed = <Kind extends string>(
  domain: HashDomain<Kind>,
  payload: Hashable,
): Effect.Effect<Hashed<Kind>, Unhashable> =>
  Effect.map(digest(domain, payload), hash => ({ tag: domain.tag, payload, hash }))

/** The executable payload and hash of a transition (`metakit/transition@4`). */
export const transitionExecutable = (
  transition: TransitionTerms,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'transition'>, Unhashable | EncodeError> =>
  Effect.gen(function* () {
    const when = yield* artifactOf(transition.when.node, options)
    const writes = yield* Effect.forEach(transition.writes, w =>
      artifactOf(w.value.node, options).pipe(
        Effect.map(value => ({ target: w.target, way: wayOfTerm(w), value })),
      ),
    )
    const emits = yield* Effect.forEach(transition.emits, e =>
      Effect.gen(function* () {
        const emitWhen = Option.isSome(e.when) ? yield* artifactOf(e.when.value, options) : null
        const fields = yield* Effect.forEach(e.fields, ([field, node]) =>
          artifactOf(node, options).pipe(Effect.map(value => [field, value] as const)),
        )
        return { tag: e.tag, when: emitWhen, fields }
      }),
    )
    // In the payload's text order: emits (each one's fields, then its guard), when, writes.
    const { reads, calls } = yield* referencesOf([
      ...transition.emits.flatMap(e => [
        ...e.fields.map(([, node]) => node),
        ...Option.toArray(e.when),
      ]),
      transition.when.node,
      ...transition.writes.map(w => w.value.node),
    ])
    return yield* hashed(domains.transition, { when, writes, emits, reads, calls })
  })

/**
 * A transition's executable hash: its guard, writes (target, way, value),
 * emits, and what they read and call, as `Artifact.fingerprint` holds them
 * for an expression. `ensures` is not covered: no step evaluates it.
 */
export const transitionFingerprint = (
  transition: TransitionTerms,
  options?: EncodeOptions,
): Effect.Effect<Digest<'transition'>, Unhashable | EncodeError> =>
  Effect.map(transitionExecutable(transition, options), ({ hash }) => hash)

const schemaPayload = (schema: Option.Option<Schema.Top>, where: string) =>
  Option.match(schema, {
    onNone: () => Effect.succeed(null),
    onSome: known => interfaceOfAst(known.ast, where),
  })

/** The contract payload and hash of a transition whose executable hash is `executable`. */
export const transitionContract = (
  transition: TransitionDefinition,
  executable: Digest<'transition'>,
): Effect.Effect<Hashed<'transition-contract'>, Unhashable | EncodeError> =>
  Effect.all({
    ensures: Option.match(transition.ensures, {
      onNone: () => Effect.succeed(null),
      onSome: ensured => exprPayload(ensured.node),
    }),
    state: schemaPayload(transition.stateSchema, 'state'),
    input: schemaPayload(transition.inputSchema, 'input'),
    supplied: schemaPayload(transition.suppliedSchema, 'supplied'),
  }).pipe(Effect.flatMap(parts => hashed(domains.transitionContract, { executable, ...parts })))

/**
 * A transition's executable and contract hashes. The executable hash
 * (`metakit/transition@4`) covers its guard, writes and emits, and the
 * interface of each path they read and the hash of each derived operation
 * they call; a bundle's `fingerprint` is this hash. The contract hash
 * (`metakit/transition-contract@1`) covers the executable hash, `ensures`, and
 * the interfaces of the state, input and supplied Schemas a proof assumes.
 *
 * Fails with `Unhashable` where either holds what has no hash (an `Opaque`
 * node, a Schema check with no identity, …), and with the encoder's other errors.
 */
export const transitionHashes = (
  transition: TransitionDefinition,
): Effect.Effect<DefinitionHashes<'transition'>, Unhashable | EncodeError> =>
  Effect.gen(function* () {
    const executable = yield* transitionFingerprint(transition)
    const contract = yield* transitionContract(transition, executable)
    return { executable, contract: contract.hash }
  })
