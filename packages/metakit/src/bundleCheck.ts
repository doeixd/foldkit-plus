/**
 * What makes a bundle one, whoever reads it: its sizes, its node table, its
 * names, and what a step's writes and emits may be. These need no Schema of
 * the receiver's, so every reader of a bundle asks them here
 * (`Artifact.decodeBundle`, a host given one in a batch), and the encoder asks
 * them of what it wrote. What only a receiver's Schemas can say (each read's
 * interface and forms, each slot, a write's `absence` and `requires`) is
 * `decodeBundle`'s alone; without them it stays the sender's claim.
 */
import { fromWire } from './wireRead.js'
import { Effect, Match, Option, Schema } from 'effect'
import {
  boundStrings,
  callsProblem,
  literalSize,
  measureTable,
  tableProblem,
} from './artifactEntry.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  type ArtifactEntry,
  type ArtifactLimits,
} from './artifactSchema.js'
import { takeArtifact } from './artifactWire.js'
import { codecVersionError } from './artifactClaims.js'
import { PortableBundle } from './bundleSchema.js'
import { format as formatPath } from './path.js'
import { holdsLoneSurrogate } from './portable.js'
import { emitFieldsProblem, writeTargetsProblem } from './transitionMake.js'
import { openTaken } from './wireTake.js'

const wireError = (detail: string, path = '$') =>
  new ArtifactDecodeError({ phase: 'schema', path, detail })

const decodeWire = Schema.decodeUnknownEffect(PortableBundle)

/** The bundle `raw` is: its version read first, copied once within `limits`, and decoded. */
export const takeBundle = (
  raw: unknown,
  limits: ArtifactLimits,
): Effect.Effect<PortableBundle, ArtifactDecodeError | ArtifactLimitError> =>
  Effect.gen(function* () {
    const found = { present: false }
    const version = codecVersionError(raw, found)
    if (version !== undefined) return yield* version
    const taken = yield* takeArtifact(raw, limits, found.present)
    return yield* decodeWire(openTaken(taken), { onExcessProperty: 'error' }).pipe(
      Effect.mapError(error => wireError(String(error))),
    )
  })

/** The bundle's roots in the order the encoder took them. */
export const rootsOf = (bundle: PortableBundle): ReadonlyArray<number> =>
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

const bundleInterfaceLimit = (maxNodes: number): number => Math.max(maxNodes * 32, 256)

/** The number of slots, writes and emits, and the size of the interfaces, within what `limits` allow. */
const checkCounts = (
  bundle: PortableBundle,
  limits: ArtifactLimits,
): Effect.Effect<void, ArtifactLimitError> => {
  if (bundle.slots.length > limits.maxNodes) {
    return Effect.fail(
      new ArtifactLimitError({
        kind: 'nodes',
        limit: limits.maxNodes,
        actual: bundle.slots.length,
      }),
    )
  }
  if (bundle._tag === 'Transition') {
    if (bundle.writes.length > limits.maxNodes) {
      return Effect.fail(
        new ArtifactLimitError({
          kind: 'nodes',
          limit: limits.maxNodes,
          actual: bundle.writes.length,
        }),
      )
    }
    if (bundle.emits.length > limits.maxNodes) {
      return Effect.fail(
        new ArtifactLimitError({
          kind: 'nodes',
          limit: limits.maxNodes,
          actual: bundle.emits.length,
        }),
      )
    }
    const maxInterfaceSize = bundleInterfaceLimit(limits.maxNodes)
    const interfaceSize =
      literalSize(bundle.state).size +
      literalSize(bundle.input).size +
      literalSize(bundle.supplied).size
    if (interfaceSize > maxInterfaceSize) {
      return Effect.fail(
        new ArtifactLimitError({
          kind: 'nodes',
          limit: maxInterfaceSize,
          actual: interfaceSize,
        }),
      )
    }
  }
  return Effect.void
}

/** The names an entry holds: a path's segments, a `Match`'s labels. */
const namesIn = (entry: ArtifactEntry): ReadonlyArray<string> =>
  Match.valueTags(entry, {
    Path: ({ segments }) => segments,
    Match: ({ cases }) => cases.map(([label]) => label),
    Lit: () => [],
    Call: () => [],
    If: () => [],
    Rows: () => [],
  })

/** The names a bundle holds. They are compared and hashed as they are written, where a value's text is read as U+FFFD. */
const namesOf = (bundle: PortableBundle): ReadonlyArray<string> => [
  ...bundle.nodes.flatMap(namesIn),
  ...Match.valueTags(bundle, {
    Expr: () => [],
    Transition: ({ writes, emits }) => [
      ...writes.flatMap(({ target }) => target),
      ...emits.flatMap(({ tag, fields }) => [tag, ...fields.map(([name]) => name)]),
    ],
  }),
]

const entryProblem = (entry: ArtifactEntry): string | undefined =>
  callsProblem(entry) ??
  Match.value(entry).pipe(
    Match.tag('Path', ({ forms, segments }) => {
      if (forms === undefined) return undefined
      const count = fromWire(forms, segments.length).positions.length
      if (count !== segments.length + 1)
        return `it carries ${count} forms for ${segments.length + 1} positions of "${formatPath(segments)}"`
      return undefined
    }),
    Match.orElse(() => undefined),
  )

/** Refuses a bundle no encoder writes, whatever Schemas it is read against. */
export const checkBundle = (
  bundle: PortableBundle,
  limits: ArtifactLimits,
): Effect.Effect<void, ArtifactDecodeError | ArtifactLimitError> =>
  Effect.gen(function* () {
    yield* checkCounts(bundle, limits)
    yield* boundStrings(bundle.nodes, limits.maxStringLength)
    const problem = tableProblem(bundle.nodes, rootsOf(bundle))
    if (problem !== undefined) return yield* wireError(problem)
    for (const [index, entry] of bundle.nodes.entries()) {
      const wrong = entryProblem(entry)
      if (wrong !== undefined) return yield* wireError(wrong, `$.nodes[${index}]`)
    }
    yield* measureTable(bundle.nodes, limits)
    const halved = namesOf(bundle).find(holdsLoneSurrogate)
    if (halved !== undefined) {
      return yield* wireError(`the name ${JSON.stringify(halved)} holds a lone surrogate`)
    }
    if (bundle._tag === 'Expr') return
    // A step's writes land together and its emits are records: what `Transition.make` refuses.
    const targets = writeTargetsProblem(bundle.writes.map(write => write.target))
    if (Option.isSome(targets)) return yield* wireError(targets.value, '$.writes')
    for (const [i, emit] of bundle.emits.entries()) {
      const fields = emitFieldsProblem(emit.fields.map(([name]) => name))
      if (Option.isSome(fields)) return yield* wireError(fields.value, `$.emits[${i}].fields`)
    }
  })
