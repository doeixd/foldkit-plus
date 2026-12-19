/**
 * Bundles: an expression or a transition written for a reader outside this
 * repository, in one profile (`Language.safeIntK3`). A bundle holds its terms
 * as the node table an artifact holds (each distinct subterm once, each with
 * what its hash covers), the slots a host supplies (each path read, with its
 * kind, nullability and literals), and its definition hash. The format is in
 * `docs/bundles.md`; this module writes one and `bundleDecode.ts` reads one.
 */
import { Effect, Option, Result, Schema, type SchemaAST } from 'effect'
import { measureTable } from './artifactEntry.js'
import { hashTable } from './artifactCalls.js'
import { jsonOf, type NodeTable } from './artifactTable.js'
import { CODEC_VERSION, type PortableLiteral } from './artifactSchema.js'
import { boundJson } from './artifactWire.js'
import {
  BundleRefusedError,
  type BundleError,
  type BundleWrite,
  type PortableBundle,
  type PortableExprBundle,
  type PortableSlot,
  type PortableTransitionBundle,
  type Refusal,
} from './bundleSchema.js'
import { checkParts, predicateRefusals, writeOf, type Part, type WriteTerm } from './bundleSlots.js'
import { digest, domains } from './hash.js'
import type { ReadinessProfile } from './languageReadiness.js'
import { format as formatPath, type EnvOf, type Expr } from './path.js'
import { interfaceOfAst } from './schemaInterface.js'
import { executablePayload, transitionParts, type TransitionTerms } from './transitionHash.js'
import type { Transition } from './transitionShape.js'

/** The root a transition's paths are read against: `{ state, input, supplied }`. */
export const transitionRoot = (env: {
  readonly state: Schema.Top
  readonly input: Schema.Top
  readonly supplied: Schema.Top
}): SchemaAST.AST => Schema.Struct(env).ast

/** The parts a step evaluates: every part but `ensures`. */
export const partsOfTransition = (
  terms: TransitionTerms,
  root: SchemaAST.AST,
): ReadonlyArray<Part> =>
  transitionParts({ ...terms, ensures: Option.none() }).map(part => ({ ...part, root }))

/** The slot each write's requirements read, against the root they are read under. */
export const requiredSlots = (
  writes: ReadonlyArray<Omit<BundleWrite, 'value'>>,
  root: SchemaAST.AST,
): ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> =>
  writes.flatMap(({ requires }) => (requires ?? []).map(({ slot }) => [slot, root] as const))

/**
 * The executable hash of a transition bundle, from its table's root hashes:
 * the payload `Artifact.transitionHashes` hashes (`metakit/transition@6`).
 * A bundle carries no Schema besides its state's, so `carried` is empty.
 */
export const transitionBundleHash = (
  bundle: Omit<PortableTransitionBundle, 'fingerprint'>,
  hashes: ReadonlyArray<string>,
) =>
  digest(
    domains.transition,
    executablePayload(
      {
        writes: bundle.writes,
        emits: bundle.emits.map(e => ({
          tag: e.tag,
          when: Option.fromUndefinedOr(e.when),
          fields: e.fields,
        })),
      },
      bundle.writes.map(w => w.way),
      [
        bundle.when,
        ...bundle.writes.map(w => w.value),
        ...bundle.emits.flatMap(e => [
          ...Option.toArray(Option.fromUndefinedOr(e.when)),
          ...e.fields.map(([, i]) => i),
        ]),
      ].map(index => hashes[index]!),
      { input: bundle.input, supplied: bundle.supplied, state: bundle.state, carried: [] },
    ),
  )

interface Assembled {
  readonly table: NodeTable
  readonly slots: ReadonlyArray<PortableSlot>
}

const assemble = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
  extra: ReadonlyArray<Refusal> = [],
  required: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> = [],
): Effect.Effect<Assembled, BundleError> =>
  Effect.gen(function* () {
    // The table first: it stops at the bound, so the walks after it are bounded.
    const table = yield* hashTable(
      parts.map(part => part.node),
      { limits: profile.limits },
    )
    const { slots, refusals } = checkParts(parts, profile, required)
    const all = [...refusals, ...extra]
    if (all.length > 0) return yield* new BundleRefusedError({ profile: profile.id, refusals: all })
    return { table, slots }
  })

/** Run the decoder's bounds on what the encoder wrote, so each accepts what the other does. */
const sealed = <B extends PortableBundle>(bundle: B, profile: ReadinessProfile) =>
  Effect.as(
    Effect.andThen(boundJson(bundle, profile.limits), measureTable(bundle.nodes, profile.limits)),
    bundle,
  )

/**
 * Write `expr` as a bundle of `profile` (`Language.safeIntK3`), its paths
 * read against `env`, the Schema of each slice (`{ row: Account }`).
 *
 * Fails with `BundleRefusedError` listing every node outside the profile and
 * every path that cannot be a slot (a float, a list, a struct read whole, an
 * `Option`, a check a slot cannot carry); with `Hash.Unhashable` for an
 * `Opaque` node; and with `ArtifactLimitError` past the profile's limits.
 */
export const encodeExprBundle = <Shape extends Readonly<Record<string, Schema.Top>>>(
  expr: Expr<EnvOf<Shape>, unknown>,
  options: { readonly env: Shape; readonly profile: ReadinessProfile },
): Effect.Effect<PortableExprBundle, BundleError> =>
  Effect.gen(function* () {
    const { profile } = options
    const root = Schema.Struct(options.env).ast
    const { table, slots } = yield* assemble([{ label: '', node: expr.node, root }], profile)
    const node = table.roots[0]!
    const bundle: PortableExprBundle = {
      _tag: 'Expr',
      codecVersion: CODEC_VERSION,
      profile: profile.id,
      fingerprint: table.hashes[node]!,
      slots,
      nodes: table.entries,
      node,
    }
    return yield* sealed(bundle, profile)
  })

/** The bundle's writes and emits, given each part's index in the table (in `transitionParts` order). */
const transitionBody = (
  terms: TransitionTerms,
  writes: ReadonlyArray<Omit<BundleWrite, 'value'>>,
  roots: ReadonlyArray<number>,
) => {
  let next = 0
  const take = () => roots[next++]!
  const when = take()
  const bundleWrites = writes.map(write => ({ ...write, value: take() }))
  const emits = terms.emits.map(e => {
    const emitWhen = Option.isSome(e.when) ? take() : undefined
    return {
      tag: e.tag,
      ...(emitWhen === undefined ? {} : { when: emitWhen }),
      fields: e.fields.map(([field]) => [field, take()] as const),
    }
  })
  return { when, writes: bundleWrites, emits }
}

const writesOf = (root: SchemaAST.AST, writes: ReadonlyArray<WriteTerm>) => {
  const stated: Array<Omit<BundleWrite, 'value'>> = []
  const refusals: Array<Refusal> = []
  for (const write of writes) {
    Result.match(writeOf(root, write), {
      onSuccess: ok => stated.push(ok),
      onFailure: refusal => refusals.push(refusal),
    })
  }
  return { stated, refusals }
}

const interfaceJson = (
  schema: Schema.Top,
  where: string,
): Effect.Effect<PortableLiteral, BundleError> =>
  Effect.flatMap(interfaceOfAst(schema.ast, where), jsonOf)

/**
 * Write `transition` as a bundle of `profile`, its paths read against
 * `{ state, input, supplied }` built from its Schemas. A write is stated with
 * its target's kind and nullability and its way, `set` or `add`. Its `ensures`
 * is left out, and its `fingerprint` is its executable hash.
 *
 * Fails as `encodeExprBundle` does, and with `BundleRefusedError` for a
 * transition missing a Schema (`Transition.opaque`) or a write of another way.
 */
export const encodeTransitionBundle = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  options: { readonly profile: ReadinessProfile },
): Effect.Effect<PortableTransitionBundle, BundleError> =>
  Effect.gen(function* () {
    const { profile } = options
    const schemas = Option.all({
      state: transition.stateSchema,
      input: transition.inputSchema,
      supplied: transition.suppliedSchema,
    })
    if (Option.isNone(schemas)) {
      return yield* new BundleRefusedError({
        profile: profile.id,
        refusals: [
          {
            at: '$',
            reason: 'slot',
            detail:
              'the transition has no state, input or supplied Schema to read its paths against',
          },
        ],
      })
    }
    const root = transitionRoot(schemas.value)
    const writes = writesOf(root, transition.writes)
    // Its step checks each carried Schema at its place; a bundle has no field to state one in.
    const carried = transition.carried.map(({ at }): Refusal => ({
      at: formatPath(['state', ...at]),
      reason: 'slot',
      detail: 'the transition carries a Schema of its own here, which a bundle cannot state',
    }))
    const { table, slots } = yield* assemble(
      partsOfTransition(transition, root),
      profile,
      [...writes.refusals, ...carried, ...predicateRefusals(root, transition)],
      requiredSlots(writes.stated, root),
    )
    const content = {
      _tag: 'Transition' as const,
      codecVersion: CODEC_VERSION,
      profile: profile.id,
      slots,
      nodes: table.entries,
      state: yield* interfaceJson(schemas.value.state, 'state'),
      input: yield* interfaceJson(schemas.value.input, 'input'),
      supplied: yield* interfaceJson(schemas.value.supplied, 'supplied'),
      ...transitionBody(transition, writes.stated, table.roots),
    }
    const bundle: PortableTransitionBundle = {
      ...content,
      fingerprint: yield* transitionBundleHash(content, table.hashes),
    }
    return yield* sealed(bundle, profile)
  })
