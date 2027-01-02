/**
 * Reads the conformance corpus back as a reader outside MetaKit would: each
 * bundle decoded against its Schemas, each root rebuilt from the bundle's
 * table alone, and each call run from its slot values (`docs/bundles.md`).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Effect, Match, Option, Schema, Struct } from 'effect'
import { Path, Node } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Language from '@doeixd/metakit/language'
import { shapes, type Shape } from '../support/shapes.js'
import { envs } from './rules.js'

export const corpusPath = fileURLToPath(
  new URL('../fixtures/safe-int-k3.corpus.json', import.meta.url),
)
export const profile = Language.safeIntK3

const CorpusFile = Schema.Struct({
  format: Schema.Literal('metakit-conformance@1'),
  profile: Schema.Struct({
    id: Schema.String,
    operators: Schema.Array(Schema.String),
    kinds: Schema.Array(Schema.String),
    nodes: Schema.Array(Schema.String),
    writes: Schema.Array(Schema.String),
    limits: Schema.Struct({ maxDepth: Schema.Number, maxNodes: Schema.Number }),
  }),
  seed: Schema.Number,
  cases: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      env: Schema.Literals(Struct.keys(envs)),
      fingerprint: Schema.String,
      bundle: Schema.Unknown,
      vectors: Schema.Array(
        Schema.Struct({ slots: Schema.Array(Schema.Unknown), expected: Schema.Unknown }),
      ),
    }),
  ),
})
export type CorpusFile = typeof CorpusFile.Type
export type FileCase = CorpusFile['cases'][number]

export const readCorpus = (): CorpusFile =>
  Schema.decodeUnknownSync(CorpusFile)(JSON.parse(readFileSync(corpusPath, 'utf8')))

/**
 * Root `index` of a bundle's table as an artifact: the entries it reaches, in
 * the order a left-to-right walk first finishes them, each child renumbered.
 */
const artifactOf = (
  nodes: ReadonlyArray<Artifact.ArtifactEntry>,
  index: number,
): Artifact.PortableArtifact => {
  const out: Array<Artifact.ArtifactEntry> = []
  const renamed = new Map<number, number>()
  const visit = (at: number): number => {
    const known = renamed.get(at)
    if (known !== undefined) return known
    const entry: Artifact.ArtifactEntry = Match.valueTags(nodes[at]!, {
      Lit: lit => lit,
      Path: path => path,
      Call: call => ({ ...call, args: call.args.map(visit) }),
      If: ({ cond, then, otherwise }) => {
        const [c, t, o] = [visit(cond), visit(then), visit(otherwise)]
        return { _tag: 'If' as const, cond: c, then: t, otherwise: o }
      },
      Match: ({ on, cases, otherwise }) => {
        const onIndex = visit(on)
        const arms = cases.map(([label, arm]) => [label, visit(arm)] as const)
        return {
          _tag: 'Match' as const,
          on: onIndex,
          cases: arms,
          ...(otherwise === undefined ? {} : { otherwise: visit(otherwise) }),
        }
      },
      Rows: () => {
        throw new Error('a bundle holds no fold')
      },
    })
    renamed.set(at, out.length)
    out.push(entry)
    return out.length - 1
  }
  visit(index)
  return { codecVersion: Artifact.CODEC_VERSION, nodes: out }
}

/** Each root of `bundle` as a live expression, decoded by the artifact codec from the table alone. */
export const liveRoots = (
  bundle: Artifact.PortableBundle,
  env: Readonly<Record<string, Schema.Top>>,
) => {
  const roots = Match.valueTags(bundle, {
    Expr: ({ node }) => [node],
    Transition: ({ when, writes, emits }) => [
      when,
      ...writes.map(write => write.value),
      ...emits.flatMap(emit => [
        ...Option.toArray(Option.fromUndefinedOr(emit.when)),
        ...emit.fields.map(([, index]) => index),
      ]),
    ],
  })
  return Effect.forEach(roots, index =>
    Effect.map(
      Artifact.decodeExpr(artifactOf(bundle.nodes, index), { env, result: Schema.Unknown }),
      expr => [index, Build.wrap<unknown, unknown>(Path.nodeOf(expr))] as const,
    ),
  ).pipe(Effect.map(entries => new Map(entries)))
}

export interface DecodedCase {
  readonly file: FileCase
  readonly bundle: Artifact.PortableBundle
  /** Each root's live expression, by its index in the table. */
  readonly roots: ReadonlyMap<number, ReturnType<typeof Build.wrap<unknown, unknown>>>
}

/** Decode `file`'s bundle against its Schemas (which recomputes its fingerprint) and rebuild its roots. */
export const decodeCase = (file: FileCase) =>
  Effect.gen(function* () {
    const env = envs[file.env]
    const bundle = yield* Artifact.decodeBundle(file.bundle, { env, profile })
    const roots = yield* liveRoots(bundle, env)
    return { file, bundle, roots } satisfies DecodedCase
  })

/** The environment a host builds from slot values: each value at its slot's path. */
export const envOfSlots = (
  bundle: Artifact.PortableBundle,
  slots: ReadonlyArray<unknown>,
): Readonly<Record<string, unknown>> => {
  const env: Record<string, unknown> = {}
  bundle.slots.forEach((slot, i) => {
    let at: Record<string, unknown> = env
    for (const segment of slot.path.slice(0, -1)) {
      const next = Object.hasOwn(at, segment) ? at[segment] : undefined
      const record: Record<string, unknown> =
        typeof next === 'object' && next !== null ? { ...next } : {}
      at[segment] = record
      at = record
    }
    at[slot.path.at(-1)!] = slots[i]
  })
  return env
}

/** The shapes of row 78 a bundle's slots hold: a key a reader names fields with, a column name of `json_each`, literals differing only in case. */
export const slotShapes = (bundle: Artifact.PortableBundle): ReadonlyArray<Shape> =>
  bundle.slots.flatMap(slot => [
    ...(slot.path.some(segment => shapes.delimiterKey.keys.some(key => key === segment))
      ? [shapes.delimiterKey]
      : []),
    ...(shapes.targetColumn.names.some(name => name === slot.path.at(-1))
      ? [shapes.targetColumn]
      : []),
    ...(shapes.caseOnlyLiterals.literals.every(each => slot.literals?.includes(each))
      ? [shapes.caseOnlyLiterals]
      : []),
  ])

/** The shapes of row 78 one call's slot values hold: text with a control character other than NUL. */
export const valueShapes = (slots: ReadonlyArray<unknown>): ReadonlyArray<Shape> =>
  slots.some(each => typeof each === 'string' && /[\u0001-\u001f\u007f]/.test(each))
    ? [shapes.controlText]
    : []

/** A value, null, or a `Node.Refusal`: what evaluating root `index` over `env` gives. */
export type Evaluate = (index: number, env: unknown) => unknown

/**
 * What a reader answers for one call of `bundle`, evaluating its roots with
 * `evaluate`: the host's check of each slot value, then the expression, or the
 * step in the order `semantics.md` gives (the guard, every write's value, each
 * emit's condition and fields; the first refusal is the answer).
 */
export const replay = (
  bundle: Artifact.PortableBundle,
  slots: ReadonlyArray<unknown>,
  evaluate: Evaluate,
): Conformance.BundleOutcome => {
  const problem = Option.firstSomeOf(
    bundle.slots.map((slot, i) => Conformance.slotProblem(slot, slots[i])),
  )
  if (Option.isSome(problem)) return { outsideProfile: problem.value }
  const env = envOfSlots(bundle, slots)
  return Match.valueTags(bundle, {
    Expr: ({ node }): Conformance.BundleOutcome => {
      const answer = evaluate(node, env)
      return Node.isRefusal(answer) ? { refused: answer.reason } : { value: scalar(answer) }
    },
    Transition: ({ when, writes, emits }): Conformance.BundleOutcome => {
      const guard = evaluate(when, env)
      if (Node.isRefusal(guard)) return { step: 'guard', refused: guard.reason }
      if (guard !== true) return { step: 'guard' }
      const refusals: Array<Node.Refusal> = []
      const valueOf = (index: number) => {
        const value = evaluate(index, env)
        if (Node.isRefusal(value)) refusals.push(value)
        return value
      }
      const written = writes.map(write => valueOf(write.value))
      const fired = emits.flatMap(emit =>
        emit.when === undefined || valueOf(emit.when) === true
          ? [{ tag: emit.tag, fields: emit.fields.map(([, index]) => valueOf(index)) }]
          : [],
      )
      const [first] = refusals
      if (first !== undefined) return { step: 'refused', reason: first.reason }
      // Each write's requirements, read from the slots of the state before the step.
      const held = new Map(bundle.slots.map((slot, i) => [JSON.stringify(slot.path), slots[i]]))
      const unwritable = writes.some((write, i) =>
        (write.requires ?? []).some(requirement => {
          const value = held.get(JSON.stringify(requirement.slot))
          return !Match.valueTags(requirement, {
            Present: () => value !== null && value !== undefined,
            Variant: ({ allowed }) => allowed.some(tag => tag === value),
            KeepsTag: () => value === written[i],
          })
        }),
      )
      if (unwritable) return { step: 'refused', reason: 'unwritable' }
      return {
        step: 'ok',
        writes: written.map(scalar),
        emitted: fired.map(({ tag, fields }) => ({ tag, fields: fields.map(scalar) })),
      }
    },
  })
}

const scalar = (value: unknown): Conformance.Scalar | null => {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    typeof value === 'number'
  ) {
    return value
  }
  throw new Error(`a profile answers a scalar or null, not ${String(value)}`)
}
