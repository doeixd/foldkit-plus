/**
 * A transition's parts and its two hashes: the executable hash
 * (`metakit/transition@5`), shared by `SemanticIndex` and bundles, and the
 * contract hash (`metakit/transition-contract@2`).
 */
import { Effect, Option, type Schema } from 'effect'
import { exprHash } from './artifactCanonical.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { rootHashes } from './artifactCalls.js'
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

/** `digest`, keeping the payload. */
export const hashed = <Kind extends string>(
  domain: HashDomain<Kind>,
  payload: Hashable,
): Effect.Effect<Hashed<Kind>, Unhashable> =>
  Effect.map(digest(domain, payload), hash => ({ tag: domain.tag, payload, hash }))

const schemaPayload = (schema: Option.Option<Schema.Top>, where: string) =>
  Option.match(schema, {
    onNone: () => Effect.succeed(null),
    onSome: known => interfaceOfAst(known.ast, where),
  })

/** What a transition's executable hash reads: its terms and the Schemas its step refuses a value on. */
export interface TransitionExecutableTerms extends TransitionTerms {
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

/**
 * The executable payload of a transition (`metakit/transition@5`), given the
 * hash of each of its parts in `transitionParts` order (without `ensures`)
 * and the interfaces of its input and supplied Schemas. A bundle's decoder
 * builds it from the bundle's table, as `transitionExecutable` does from the
 * transition.
 */
export const executablePayload = (
  transition: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
    readonly emits: ReadonlyArray<{
      readonly tag: string
      readonly when: Option.Option<unknown>
      readonly fields: ReadonlyArray<readonly [string, unknown]>
    }>
  },
  ways: ReadonlyArray<Way['_tag']>,
  hashes: ReadonlyArray<string>,
  accepts: { readonly input: Hashable; readonly supplied: Hashable },
): Hashable => {
  let next = 0
  const take = () => hashes[next++]!
  const when = take()
  const writes = transition.writes.map((w, i) => ({
    target: w.target,
    way: ways[i]!,
    value: take(),
  }))
  const emits = transition.emits.map(e => ({
    tag: e.tag,
    when: Option.isSome(e.when) ? take() : null,
    fields: e.fields.map(([field]) => [field, take()] as const),
  }))
  return { when, writes, emits, ...accepts }
}

/** The executable payload and hash of a transition (`metakit/transition@5`). */
export const transitionExecutable = (
  transition: TransitionExecutableTerms,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'transition'>, EncodeError> =>
  Effect.gen(function* () {
    const parts = transitionParts({ ...transition, ensures: Option.none() })
    const hashes = yield* rootHashes(
      parts.map(part => part.node),
      options,
    )
    const accepts = {
      input: yield* schemaPayload(transition.inputSchema, 'input'),
      supplied: yield* schemaPayload(transition.suppliedSchema, 'supplied'),
    }
    return yield* hashed(
      domains.transition,
      executablePayload(transition, transition.writes.map(wayOfTerm), hashes, accepts),
    )
  })

/**
 * A transition's executable hash: its guard, writes (target, way, value) and
 * emits, each expression as its node hash, and the interfaces of its input
 * and supplied Schemas, which its step refuses a value on. `ensures` is not
 * covered: no step evaluates it.
 */
export const transitionFingerprint = (
  transition: TransitionExecutableTerms,
  options?: EncodeOptions,
): Effect.Effect<Digest<'transition'>, EncodeError> =>
  Effect.map(transitionExecutable(transition, options), ({ hash }) => hash)

/** The contract payload and hash of a transition whose executable hash is `executable`. */
export const transitionContract = (
  transition: TransitionDefinition,
  executable: Digest<'transition'>,
): Effect.Effect<Hashed<'transition-contract'>, Unhashable | EncodeError> =>
  Effect.all({
    ensures: Option.match(transition.ensures, {
      onNone: () => Effect.succeed(null),
      onSome: ensured => exprHash(ensured.node),
    }),
    state: schemaPayload(transition.stateSchema, 'state'),
    input: schemaPayload(transition.inputSchema, 'input'),
    supplied: schemaPayload(transition.suppliedSchema, 'supplied'),
  }).pipe(Effect.flatMap(parts => hashed(domains.transitionContract, { executable, ...parts })))

/**
 * A transition's executable and contract hashes. The executable hash
 * (`metakit/transition@5`) covers its guard, writes and emits as node hashes
 * (each path's interface and each call's meaning among them) and the
 * interfaces of its input and supplied Schemas; a bundle's `fingerprint` is
 * this hash. The contract hash (`metakit/transition-contract@2`) covers the executable hash, `ensures`, and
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
