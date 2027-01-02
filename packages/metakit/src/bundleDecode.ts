/** Reading a bundle (`docs/bundles.md`) with every check its encoder applies. */
import { fromWire } from './wireRead.js'
import { Effect, Match, Option, Result, Schema, type SchemaAST } from 'effect'
import {
  bundleBranches,
  checkRead,
  choosePathClaim,
  FROM_SLICES,
  narrowingProjector,
  pathCandidates,
} from './artifactClaims.js'
import { caseNarrowings, narrowedRead, type Narrowing } from './caseNarrowing.js'
import { childrenOf } from './artifactEntry.js'
import { resolveAstSegments, resolveRawSegments } from './schemaAt.js'
import {
  ArtifactDecodeError,
  type ArtifactClaimError,
  ArtifactLimitError,
  UnknownOperationError,
  type ArtifactEntry,
} from './artifactSchema.js'
import { checkCall, checkCaseLabels, copyLiteral } from './artifactWire.js'
import { coreOps, isCoreOpId } from './build.js'
import {
  fingerprintOf,
  partsOfTransition,
  requiredSlots,
  snapshotBundleOptions,
  transitionRoot,
} from './bundle.js'
import { checkBundle, rootsOf, takeBundle } from './bundleCheck.js'
import {
  BundleRefusedError,
  type PortableBundle,
  type BundleError,
  type BundleWrite,
  type PortableAbsence,
  type PortableExprBundle,
  type PortableTransitionBundle,
  type Refusal,
} from './bundleSchema.js'
import { checkParts, predicateRefusals, writeOf, type Checked } from './bundleSlots.js'
import { resultOf } from './logicalSchema.js'
import type { ReadinessProfile } from './languageReadiness.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath } from './path.js'
import { describedPath } from './pathReadOf.js'
import { variantOf } from './variantWrite.js'

const wireError = (detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path: '$', detail })

const unbounded = { node: () => Effect.void, string: () => Effect.void }

type DecodeFailure =
  | ArtifactDecodeError
  | ArtifactLimitError
  | UnknownOperationError
  | ArtifactClaimError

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
        Path: ({ segments, forms }) => {
          const plan = fromWire(forms, segments.length)
          return Effect.succeed(
            describedPath({
              segments,
              ast: resultOf(plan, resolveAstSegments(root, segments)),
              forms: plan,
            }),
          )
        },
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
            checkCall(resolved, children),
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

// Labels are checked before profile refusals and reads afterwards. Both must
// visit the same scoped nodes, even where a guarded arm shares a subtree.
const walkBundle = <E>(
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  root: SchemaAST.AST,
  check: (entry: ArtifactEntry, narrowed: ReadonlyArray<Narrowing>) => Effect.Effect<void, E>,
): Effect.Effect<void, E | ArtifactLimitError> => {
  const done = new Set<string>()
  const branches = bundleBranches(nodes, root)
  const narrowingKey = narrowingProjector(nodes)
  const maxVisits = Math.max(nodes.length * 16, 64)
  let visits = 0
  const visit = (
    index: number,
    narrowed: ReadonlyArray<Narrowing>,
  ): Effect.Effect<void, E | ArtifactLimitError> =>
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
      return Effect.andThen(check(entry, narrowed), () => {
        if (entry._tag === 'If') return branches(entry, narrowed, visit)
        if (entry._tag !== 'Match') {
          return Effect.forEach(childrenOf(entry), child => visit(child, narrowed), {
            discard: true,
          })
        }
        const on = nodes[entry.on]!
        let narrowings: ReadonlyMap<string, Narrowing> = new Map()
        if (on._tag === 'Path' && on.segments.length > 0) {
          const prefix = on.segments.slice(0, -1)
          const prefixAst = Option.orElse(narrowedRead(narrowed, undefined, prefix), () =>
            resolveAstSegments(root, prefix),
          )
          narrowings = caseNarrowings(undefined, on.segments, prefixAst)
        }
        return Effect.gen(function* () {
          yield* visit(entry.on, narrowed)
          for (const [label, arm] of entry.cases) {
            const narrowing = narrowings.get(label)
            yield* visit(arm, narrowing === undefined ? narrowed : [...narrowed, narrowing])
          }
          if (entry.otherwise !== undefined) yield* visit(entry.otherwise, narrowed)
        })
      })
    })
  return Effect.forEach(roots, index => visit(index, []), { discard: true })
}

const checkMatchLabels = (
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  live: ReadonlyArray<Node.Node>,
  root: SchemaAST.AST,
): Effect.Effect<void, ArtifactDecodeError | ArtifactLimitError> =>
  walkBundle(nodes, roots, root, (entry, narrowed) => {
    if (entry._tag !== 'Match') return Effect.void
    const on = nodes[entry.on]!
    let onNode = live[entry.on]!
    if (on._tag === 'Path' && on.segments.length > 0) {
      const narrowedOn = narrowedRead(narrowed, undefined, on.segments)
      if (Option.isSome(narrowedOn) && Node.$is('Path')(onNode)) {
        onNode = Node.Path({ ...onNode, ast: resultOf(onNode.forms, narrowedOn) })
      }
    }
    return checkCaseLabels(
      onNode,
      entry.cases.map(([label]) => label),
    )
  })

const checkReads = (
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  root: SchemaAST.AST,
): Effect.Effect<void, ArtifactClaimError | ArtifactLimitError> =>
  walkBundle(nodes, roots, root, (entry, narrowed) => {
    if (entry._tag !== 'Path') return Effect.void
    const at = formatPath(entry.segments)
    const candidates = pathCandidates(
      narrowed,
      undefined,
      entry.segments,
      resolveRawSegments(root, entry.segments),
      prefix => resolveRawSegments(root, prefix),
      FROM_SLICES,
    )
    return Effect.asVoid(
      choosePathClaim(entry.read, entry.forms, entry.segments.length + 1, candidates, at),
    )
  })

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
    const root = transitionRoot({ state, input, supplied })
    const live = yield* rebuild(bundle.nodes, root)
    yield* checkMatchLabels(bundle.nodes, rootsOf(bundle), live, root)
    const at = (index: number) => live[index]!
    const terms = {
      when: wrap(at(bundle.when)),
      writes: bundle.writes.map(w => ({
        target: w.target,
        value: wrap(at(w.value)),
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
      yield* checkRead(bundle.state, Option.some(state.ast), '$.state')
      yield* checkRead(bundle.input, Option.some(input.ast), '$.input')
      yield* checkRead(bundle.supplied, Option.some(supplied.ast), '$.supplied')
      yield* checkReads(bundle.nodes, rootsOf(bundle), root)
    }
    return { slots: checked.slots, refusals }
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
  Effect.flatMap(snapshotBundleOptions(rawOptions), options => decodeWithOptions(raw, options))

export const decodeWithOptions = (
  raw: unknown,
  {
    profile,
    env,
  }: { readonly profile: ReadinessProfile; readonly env: Readonly<Record<string, Schema.Top>> },
): Effect.Effect<PortableBundle, BundleError> =>
  Effect.gen(function* () {
    const bundle = yield* takeBundle(raw, profile.limits)
    if (bundle.profile !== profile.id) {
      return yield* wireError(`the bundle is of profile ${bundle.profile}, expected ${profile.id}`)
    }
    yield* checkBundle(bundle, profile.limits)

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
    const recomputed = yield* fingerprintOf(bundle)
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
