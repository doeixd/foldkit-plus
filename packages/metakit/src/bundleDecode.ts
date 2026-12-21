/** Reading a bundle (`docs/bundles.md`) with every check its encoder applies. */
import { Effect, Match, Option, Result, Schema, type SchemaAST } from 'effect'
import {
  caseNarrowings,
  checkMatchLabels,
  checkRead,
  choosePathClaim,
  codecVersionError,
  narrowedRead,
  narrowingProjector,
  pathCandidates,
  type Narrowing,
} from './artifactClaims.js'
import {
  boundStrings,
  callsProblem,
  childrenOf,
  literalSize,
  measureTable,
  tableHashes,
  tableProblem,
} from './artifactEntry.js'
import { resolveAstSegments, resolveRawSegments } from './artifactKinds.js'
import {
  ArtifactDecodeError,
  ArtifactClaimError,
  ArtifactLimitError,
  UnknownOperationError,
  type ArtifactEntry,
  type PortableLiteral,
} from './artifactSchema.js'
import { boundJson, checkArity, copyLiteral } from './artifactWire.js'
import { coreOps, isCoreOpId } from './build.js'
import {
  bundleInterfaceLimit,
  partsOfTransition,
  requiredSlots,
  snapshotBundleOptions,
  transitionBundleHash,
  transitionRoot,
} from './bundle.js'
import {
  BundleRefusedError,
  PortableBundle,
  type BundleError,
  type BundleWrite,
  type PortableAbsence,
  type PortableExprBundle,
  type PortableTransitionBundle,
  type Refusal,
} from './bundleSchema.js'
import { checkParts, predicateRefusals, writeOf, type Checked } from './bundleSlots.js'
import type { ReadinessProfile } from './languageReadiness.js'
import * as Node from './node.js'
import { format as formatPath } from './path.js'
import { emitFieldsProblem, writeTargetsProblem } from './transitionMake.js'
import { variantOf } from './variantWrite.js'

const wireError = (detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path: '$', detail })

const decodeWire = Schema.decodeUnknownEffect(PortableBundle)

const unbounded = { node: () => Effect.void, string: () => Effect.void }

type DecodeFailure =
  | ArtifactDecodeError
  | ArtifactLimitError
  | UnknownOperationError
  | ArtifactClaimError

/** The bundle's roots in the order the encoder took them. */
const rootsOf = (bundle: PortableBundle): ReadonlyArray<number> =>
  Match.valueTags(bundle, {
    Expr: ({ node }) => [node],
    Transition: ({ when, writes, emits }) => [
      when,
      ...writes.map(w => w.value),
      ...emits.flatMap(e => [
        ...(e.when === undefined ? [] : [e.when]),
        ...e.fields.map(([, index]) => index),
      ]),
    ],
  })

/** A bundle holds the kinds its profile admits, with no bound read and no foreign call. */
const outsideProfile = (entry: ArtifactEntry): string | undefined =>
  Match.valueTags(entry, {
    Lit: () => undefined,
    Path: ({ bound }) => (bound === undefined ? undefined : "a read of a fold's element"),
    Call: ({ op }) =>
      Match.valueTags(op, {
        Core: () => undefined,
        Foreign: () => 'a call of a foreign operation',
      }),
    If: () => undefined,
    Match: () => undefined,
    Rows: () => 'a fold',
  })

/** Live nodes for the table, one per entry, each path's Schema resolved against `root`. */
const rebuild = (
  nodes: ReadonlyArray<ArtifactEntry>,
  root: SchemaAST.AST,
): Effect.Effect<ReadonlyArray<Node.Node>, DecodeFailure> =>
  Effect.gen(function* () {
    const live: Array<Node.Node> = []
    const at = (index: number) => live[index]!
    for (const [index, entry] of nodes.entries()) {
      const outside = outsideProfile(entry)
      if (outside !== undefined) {
        return yield* wireError(`node ${index} is ${outside}, which no bundle holds`)
      }
      const node: Node.Node = yield* Match.valueTags(entry, {
        Lit: ({ value }) =>
          copyLiteral(value, 0, unbounded).pipe(
            Effect.catchTag('UnsupportedNodeError', err => Effect.fail(wireError(err.detail))),
            Effect.map(literal => Node.Lit({ value: literal })),
          ),
        // The forms a path carries say how it reads, as its hash holds them.
        Path: ({ segments, forms }) =>
          forms !== undefined && forms.length !== segments.length + 1
            ? Effect.fail(
                wireError(
                  `node ${index} carries ${forms.length} forms for ${segments.length + 1} positions of "${formatPath(segments)}"`,
                ),
              )
            : Effect.succeed(
                Node.Path({
                  segments,
                  ast: resolveAstSegments(root, segments),
                  ...(forms === undefined ? {} : { forms }),
                }),
              ),
        Call: ({ op, args }) => {
          if (!isCoreOpId(op.id)) {
            return Effect.fail(
              new UnknownOperationError({
                op: op.id,
                kind: 'core',
                detail: `unknown core operator "${op.id}"`,
              }),
            )
          }
          const resolved = coreOps[op.id]
          const children = args.map(at)
          return Effect.as(
            checkArity(resolved, children),
            Node.Call({ op: resolved, args: children }),
          )
        },
        If: ({ cond, then: t, otherwise }) =>
          Effect.succeed(Node.If({ cond: at(cond), then: at(t), otherwise: at(otherwise) })),
        Match: ({ on, cases, otherwise }) =>
          Effect.succeed(
            Node.Match({
              on: at(on),
              cases: cases.map(([label, index]) => [label, at(index)] as const),
              otherwise: otherwise === undefined ? Option.none() : Option.some(at(otherwise)),
            }),
          ),
        Rows: () => Effect.die('outsideProfile refused a fold first'),
      })
      live.push(node)
    }
    return live
  })

/**
 * Each path's carried `read` is the interface of the Schema `root` gives it,
 * or of the variant a `Match` case around it selects (`Expr.matchTags`); an
 * entry several roots or cases share is checked where each reaches it.
 */
const checkReads = (
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  root: SchemaAST.AST,
): Effect.Effect<void, ArtifactClaimError | ArtifactLimitError> => {
  const done = new Set<string>()
  const narrowingKey = narrowingProjector(nodes)
  const maxVisits = Math.max(nodes.length * 16, 64)
  let visits = 0
  const readAt = (narrowed: ReadonlyArray<Narrowing>, segments: ReadonlyArray<string>) => {
    const inCase = narrowedRead(narrowed, undefined, segments)
    const wide = resolveAstSegments(root, segments)
    return Option.isSome(inCase) ? [inCase, wide] : [wide]
  }
  const visit = (
    index: number,
    narrowed: ReadonlyArray<Narrowing>,
  ): Effect.Effect<void, ArtifactClaimError | ArtifactLimitError> =>
    Effect.suspend(() => {
      if (++visits > maxVisits) {
        return Effect.fail(
          new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),
        )
      }
      const key = `${index},${narrowingKey(index, narrowed)}`
      if (done.has(key)) return Effect.void
      done.add(key)
      const entry = nodes[index]!
      if (entry._tag === 'Path') {
        const at = formatPath(entry.segments)
        const candidates = pathCandidates(
          narrowed,
          undefined,
          entry.segments,
          resolveRawSegments(root, entry.segments),
          prefix => resolveRawSegments(root, prefix),
        )
        return Effect.asVoid(
          choosePathClaim(entry.read, entry.forms, entry.segments.length + 1, candidates, at),
        )
      }
      if (entry._tag !== 'Match') {
        return Effect.forEach(childrenOf(entry), child => visit(child, narrowed), {
          discard: true,
        })
      }
      const on = nodes[entry.on]!
      // Only a match on a path narrows its cases; any other subject leaves them as they were.
      let narrowings: ReadonlyMap<string, Narrowing> = new Map()
      if (on._tag === 'Path' && on.segments.length > 0)
        narrowings = caseNarrowings(
          undefined,
          on.segments,
          readAt(narrowed, on.segments.slice(0, -1))[0]!,
        )
      return Effect.andThen(
        visit(entry.on, narrowed),
        Effect.forEach(
          [
            ...entry.cases.map(([label, arm]) => {
              const narrowing = narrowings.get(label)
              return [arm, narrowing === undefined ? narrowed : [...narrowed, narrowing]] as const
            }),
            ...(entry.otherwise === undefined ? [] : [[entry.otherwise, narrowed] as const]),
          ],
          ([arm, inCase]) => visit(arm, inCase),
          { discard: true },
        ),
      )
    })
  return Effect.forEach(roots, index => visit(index, []), { discard: true })
}

/**
 * Refuses unless `carried` is the interface of `ast`. The encoder always writes
 * a transition's state, input and supplied interfaces and the fingerprint covers them,
 * so `null` claims no contract here (unlike a path's `read`): it is refused.
 */
const checkInterface = (
  carried: PortableLiteral,
  ast: SchemaAST.AST,
  at: string,
): Effect.Effect<void, ArtifactClaimError> =>
  carried === null
    ? Effect.fail(
        new ArtifactClaimError({
          fact: 'read',
          at,
          detail: `a transition bundle carries the interface of its ${at.slice(2)} Schema; it carries null`,
        }),
      )
    : checkRead(carried, Option.some(ast), at)

type Env = Readonly<Record<string, Schema.Top>>

const checkExprBundle = (
  bundle: PortableExprBundle,
  env: Env,
  profile: ReadinessProfile,
): Effect.Effect<Checked, DecodeFailure> =>
  Effect.gen(function* () {
    const root = Schema.Struct(env).ast
    const live = yield* rebuild(bundle.nodes, root)
    yield* checkMatchLabels(bundle.nodes, rootsOf(bundle), live, root)
    const checked = checkParts([{ label: '', node: live[bundle.node]!, root }], profile)
    // The encoder's refusals first; a bundle it would have written is then held to its carried reads.
    if (checked.refusals.length === 0) yield* checkReads(bundle.nodes, rootsOf(bundle), root)
    return checked
  })

const describeWrite = ({ way, kind }: Omit<BundleWrite, 'value' | 'target'>): string =>
  `${way} of a ${kind}`

const describeAbsence = ({ write, forms }: PortableAbsence): string =>
  `a null that stores ${write}, at a place admitting [${forms.join(', ')}]`

/**
 * Whether two statements of what a write's `null` stores are one: the
 * receiver's Schema derives one, and a bundle whose own differs is refused,
 * not believed.
 */
const sameAbsence = (left: PortableAbsence, right: PortableAbsence): boolean =>
  left.write === right.write &&
  left.forms.length === right.forms.length &&
  left.forms.every((form, at) => form === right.forms[at])

const checkTransitionBundle = (
  bundle: PortableTransitionBundle,
  env: Env,
  profile: ReadinessProfile,
): Effect.Effect<Checked, DecodeFailure> =>
  Effect.gen(function* () {
    const { state, input, supplied } = env
    if (state === undefined || input === undefined || supplied === undefined) {
      return yield* wireError(
        'a transition bundle is read against { state, input, supplied }: env lacks one',
      )
    }
    // A step's writes land together and its emits are records: what `Transition.make` refuses.
    const targets = writeTargetsProblem(bundle.writes.map(write => write.target))
    if (Option.isSome(targets)) {
      return yield* new ArtifactDecodeError({
        phase: 'schema',
        path: '$.writes',
        detail: targets.value,
      })
    }
    for (const [i, emit] of bundle.emits.entries()) {
      const fields = emitFieldsProblem(emit.fields.map(([name]) => name))
      if (Option.isSome(fields)) {
        return yield* new ArtifactDecodeError({
          phase: 'schema',
          path: `$.emits[${i}].fields`,
          detail: fields.value,
        })
      }
    }
    const root = transitionRoot({ state, input, supplied })
    const live = yield* rebuild(bundle.nodes, root)
    yield* checkMatchLabels(bundle.nodes, rootsOf(bundle), live, root)
    const at = (index: number) => live[index]!
    const terms = {
      when: { node: at(bundle.when) },
      writes: bundle.writes.map(w => ({
        target: w.target,
        value: { node: at(w.value) },
        variant: variantOf(Option.some(state.ast), w.target),
      })),
      emits: bundle.emits.map(e => ({
        tag: e.tag,
        when: e.when === undefined ? Option.none() : Option.some(at(e.when)),
        fields: e.fields.map(([field, index]) => [field, at(index)] as const),
      })),
      ensures: Option.none(),
    }
    const stated: Array<Omit<BundleWrite, 'value'>> = []
    const writeRefusals = bundle.writes.flatMap((given, i): ReadonlyArray<Refusal> =>
      Result.match(writeOf(root, terms.writes[i]!), {
        onFailure: refusal => [refusal],
        onSuccess: write => {
          stated.push(write)
          const at = `write:${formatPath(given.target)}`
          if (write.kind !== given.kind || write.way !== given.way) {
            return [
              {
                at,
                reason: 'write',
                detail: `the bundle states ${describeWrite(given)}; its env and value give ${describeWrite(write)}`,
              },
            ]
          }
          if (!sameAbsence(write.absence, given.absence)) {
            return [
              {
                at,
                reason: 'write',
                detail: `the bundle states ${describeAbsence(given.absence)}; its env gives ${describeAbsence(write.absence)}`,
              },
            ]
          }
          const requires = JSON.stringify(write.requires ?? [])
          return requires === JSON.stringify(given.requires ?? [])
            ? []
            : [
                {
                  at,
                  reason: 'write',
                  detail: `the bundle's requires are not the ones its env gives: ${requires}`,
                },
              ]
        },
      }),
    )
    const checked = checkParts(partsOfTransition(terms, root), profile, requiredSlots(stated, root))
    const refusals = [...checked.refusals, ...writeRefusals, ...predicateRefusals(root, terms)]
    if (refusals.length === 0) {
      yield* checkInterface(bundle.state, state.ast, '$.state')
      yield* checkInterface(bundle.input, input.ast, '$.input')
      yield* checkInterface(bundle.supplied, supplied.ast, '$.supplied')
      yield* checkReads(bundle.nodes, rootsOf(bundle), root)
    }
    return { slots: checked.slots, refusals }
  })

/** The definition hash a bundle's content gives, from its table's hashes. */
const fingerprintOf = (bundle: PortableBundle, hashes: ReadonlyArray<string>) =>
  Match.valueTags(bundle, {
    Expr: ({ node }) => Effect.succeed(hashes[node]!),
    Transition: transition => transitionBundleHash(transition, hashes),
  })

/**
 * Read a bundle written by `encodeExprBundle` or `encodeTransitionBundle`,
 * applying every check its encoder applies: the size bound counted the same
 * way, the profile, each `Match`'s labels as `Expr.match` checks them, each
 * slot and write against `env` (`{ state, input, supplied }` for a
 * transition), each interface it carries (a path's `read`, a transition's
 * `state`, `input` and `supplied`) against the Schema `env` gives there, and the
 * fingerprint against the one its content gives.
 *
 * Fails with `ArtifactDecodeError` for a malformed or non-canonical bundle or
 * one of another profile, `ArtifactLimitError` past the limits,
 * `ArtifactClaimError` for a carried interface that is not `env`'s, and
 * `BundleRefusedError` with the refusals its encoder would give, or
 * `'fingerprint'` where the content does not give the hash it carries.
 */
export const decodeBundle = <Shape extends Readonly<Record<string, Schema.Top>>>(
  raw: unknown,
  rawOptions: { readonly env: Shape; readonly profile: ReadinessProfile },
): Effect.Effect<PortableBundle, BundleError> =>
  Effect.gen(function* () {
    const { profile, env } = yield* snapshotBundleOptions(rawOptions)
    const versionFound = { present: false }
    const versionErr = codecVersionError(raw, versionFound)
    if (versionErr !== undefined) return yield* versionErr
    const snapshot = yield* boundJson(
      raw,
      { ...profile.limits, maxStringLength: Math.max(profile.limits.maxStringLength, 80) },
      -3,
      versionFound.present,
    )
    const bundle = yield* decodeWire(snapshot, { onExcessProperty: 'error' }).pipe(
      Effect.mapError(error => wireError(String(error))),
    )
    if (bundle.profile !== profile.id) {
      return yield* wireError(`the bundle is of profile ${bundle.profile}, expected ${profile.id}`)
    }
    if (bundle.slots.length > profile.limits.maxNodes) {
      return yield* new ArtifactLimitError({
        kind: 'nodes',
        limit: profile.limits.maxNodes,
        actual: bundle.slots.length,
      })
    }
    if (bundle._tag === 'Transition') {
      if (bundle.writes.length > profile.limits.maxNodes) {
        return yield* new ArtifactLimitError({
          kind: 'nodes',
          limit: profile.limits.maxNodes,
          actual: bundle.writes.length,
        })
      }
      if (bundle.emits.length > profile.limits.maxNodes) {
        return yield* new ArtifactLimitError({
          kind: 'nodes',
          limit: profile.limits.maxNodes,
          actual: bundle.emits.length,
        })
      }
      const maxInterfaceSize = bundleInterfaceLimit(profile.limits.maxNodes)
      const interfaceSize =
        literalSize(bundle.state).size +
        literalSize(bundle.input).size +
        literalSize(bundle.supplied).size
      if (interfaceSize > maxInterfaceSize) {
        return yield* new ArtifactLimitError({
          kind: 'nodes',
          limit: maxInterfaceSize,
          actual: interfaceSize,
        })
      }
    }
    yield* boundStrings(bundle.nodes, profile.limits.maxStringLength)
    const problem = tableProblem(bundle.nodes, rootsOf(bundle))
    if (problem !== undefined) return yield* wireError(problem)
    for (const [index, entry] of bundle.nodes.entries()) {
      const wrong = callsProblem(entry)
      if (wrong !== undefined) {
        return yield* new ArtifactDecodeError({
          phase: 'schema',
          path: `$.nodes[${index}]`,
          detail: wrong,
        })
      }
    }
    yield* measureTable(bundle.nodes, profile.limits)

    const refused = (refusals: ReadonlyArray<Refusal>) =>
      new BundleRefusedError({ profile: profile.id, refusals })
    const checked = yield* Match.valueTags(bundle, {
      Expr: expr => checkExprBundle(expr, env, profile),
      Transition: transition => checkTransitionBundle(transition, env, profile),
    })
    if (checked.refusals.length > 0) return yield* refused(checked.refusals)
    if (JSON.stringify(checked.slots) !== JSON.stringify(bundle.slots)) {
      return yield* refused([
        {
          at: '$.slots',
          reason: 'slot',
          detail: `the bundle's slots are not the ones its paths read against env give: ${JSON.stringify(checked.slots)}`,
        },
      ])
    }
    const hashes = yield* Effect.fromResult(tableHashes(bundle.nodes))
    const recomputed = yield* fingerprintOf(bundle, hashes)
    if (recomputed !== bundle.fingerprint) {
      return yield* refused([
        {
          at: '$.fingerprint',
          reason: 'fingerprint',
          detail: `the bundle carries ${bundle.fingerprint}; its content gives ${recomputed}`,
        },
      ])
    }
    return bundle
  })
