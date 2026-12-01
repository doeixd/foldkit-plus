/** A transition's parts and its definition hash (`metakit/transition@3`), shared by `SemanticIndex` and bundles. */
import { Effect, Option } from 'effect'
import { hashPayload, referencesOf } from './artifactCanonical.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { digest, domains, type Digest, type Unhashable } from './hash.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath } from './path.js'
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

/**
 * A transition's definition hash: its guard, writes (target, way, value),
 * emits, `ensures`, and what they read and call, as `Artifact.fingerprint`
 * holds them for an expression.
 */
export const transitionFingerprint = (
  transition: TransitionTerms,
  options?: EncodeOptions,
): Effect.Effect<Digest<'transition'>, Unhashable | EncodeError> =>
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
    const ensures = Option.isSome(transition.ensures)
      ? yield* artifactOf(transition.ensures.value.node, options)
      : null
    // In the payload's text order: emits (each one's fields, then its guard), ensures, when, writes.
    const { reads, calls } = yield* referencesOf([
      ...transition.emits.flatMap(e => [
        ...e.fields.map(([, node]) => node),
        ...Option.toArray(e.when),
      ]),
      ...Option.toArray(Option.map(transition.ensures, ensured => ensured.node)),
      transition.when.node,
      ...transition.writes.map(w => w.value.node),
    ])
    return yield* digest(domains.transition, { when, writes, emits, ensures, reads, calls })
  })
