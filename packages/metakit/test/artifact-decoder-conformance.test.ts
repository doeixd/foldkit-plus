/**
 * Row 292 D (W12 item 73 (c)), plan rule 24: the artifact decoder answers
 * what a received term means (`Artifact.decodeExpr`, `decodeForSchema`) and
 * whether a received bundle is the one its content gives (`decodeBundle`).
 * It is held two ways, over generated terms:
 *
 * - an honest artifact, sent as JSON, decodes to a term with the original's
 *   fingerprint that evaluates as the original (`Expr.evalResult`) on every
 *   generated environment;
 * - every claim the artifact carries, changed, is refused by name: a path's
 *   read interface (`read`), a path's forms (`forms`, `#875`) where the
 *   receiver's Schema reads that position another way, and a bundle's
 *   fingerprint. A form changed at a position the receiver reads `exact`
 *   (where every form reads alike) means nothing new: it must decode and
 *   evaluate as the original, but for the one known entry
 *   (`instanceRefusedWithoutForms`).
 *
 * The terms are the guards and writes of generated transitions
 * (`support/generateTransitions.ts`) over the environment a step evaluates
 * them in, and the boundary shapes' predicates (`support/proverBoundaryCases.ts`)
 * over every state a case holds, which reach the positions where a Schema
 * admits an Option it does not declare. Each shape is counted, and one drawn
 * zero times fails.
 * `pnpm mutate packages/metakit/test/artifact-decoder-conformance.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { generateLoadable, LoadableInputSchema } from './support/generateLoadable.js'
import { generateTransitions } from './support/generateTransitions.js'
import { agrees, referenceOutcome, show, type Outcome } from './support/holdLaw.js'
import {
  boundaryCases,
  proverBoundaryDrawn,
  type BoundaryCase,
} from './support/proverBoundaryCases.js'
import { boundary, shapeCounts, shapes, type Shape } from './support/shapes.js'

const seed = 20261321
const transitions = 300
const boundaryDraws = 110
const bundles = 120

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const attempt = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
const NoSupplied = Schema.Struct({})

type Entry = Artifact.PortableArtifact['nodes'][number]
type PathEntry = Extract<Entry, { readonly _tag: 'Path' }>
type Form = 'option' | 'value' | 'exact' | 'storage'
const forms: ReadonlyArray<Form> = ['option', 'value', 'exact', 'storage']

/** `wire` with its entry at `at` replaced by `entry`. */
const withEntry = (
  wire: Artifact.PortableArtifact,
  at: number,
  entry: Entry,
): Artifact.PortableArtifact => ({
  ...wire,
  nodes: wire.nodes.map((each, index) => (index === at ? entry : each)),
})

/** A changed claim, and whether it says something the receiver's Schema does not. */
interface Tamper {
  readonly claim: 'read' | 'forms'
  readonly path: string
  readonly wire: Artifact.PortableArtifact
  /** False where only a position read `exact` changed: every form reads it alike. */
  readonly lies: boolean
}

/**
 * Whether forms read the position `position` apart, where the sender wrote
 * `own`: not at the environment's root (position 0), a record, and not where
 * the Schema admits no Option (`exact`): every form reads those alike.
 */
const readsApart = (position: number, own: Form): boolean => position > 0 && own !== 'exact'

/**
 * Each claim a path entry of `wire` carries, changed: its forms (each other
 * form at each position, and none at all), and its read interface (null, an
 * unchecked number, and each other path's).
 */
const tampersOf = (wire: Artifact.PortableArtifact): ReadonlyArray<Tamper> => {
  const paths = wire.nodes.flatMap((entry, at) =>
    entry._tag === 'Path' ? [[entry, at] as const] : [],
  )
  return paths.flatMap(([entry, at]): ReadonlyArray<Tamper> => {
    const path = entry.segments.join('.')
    const honest = entry.forms
    const formTampers: ReadonlyArray<Tamper> =
      honest === undefined
        ? []
        : [
            ...honest.flatMap((own, position) =>
              forms
                .filter(form => form !== own)
                .map(form => ({
                  claim: 'forms' as const,
                  path,
                  wire: withEntry(wire, at, {
                    ...entry,
                    forms: honest.map((each, p) => (p === position ? form : each)),
                  }),
                  lies: readsApart(position, own),
                })),
            ),
            {
              claim: 'forms' as const,
              path,
              wire: withEntry(wire, at, stripped(entry)),
              // Stripped, every position reads storage.
              lies: honest.some((own, position) => own !== 'storage' && readsApart(position, own)),
            },
          ]
    // One encoder wrote every interface here, so its JSON tells two apart.
    const honestRead = JSON.stringify(entry.read)
    const readTampers = [
      null,
      { _tag: 'Number', checks: [] },
      ...paths.map(([other]) => other.read),
    ]
      .filter(read => JSON.stringify(read) !== honestRead)
      .map(read => ({
        claim: 'read' as const,
        path,
        wire: withEntry(wire, at, { ...entry, read }),
        lies: true,
      }))
    return [...formTampers, ...readTampers]
  })
}

/** `entry` with no forms, as an artifact written before they were carried. */
const stripped = (entry: PathEntry): PathEntry => {
  const { forms: _, ...rest } = entry
  return rest
}

/** What the decoder answered of a term over the environments: each evaluation, or the refusal's name. */
const evaluations = <Env>(
  expr: Expr.Expr<Env, unknown>,
  envs: ReadonlyArray<Env>,
): ReadonlyArray<Outcome> => envs.map(env => referenceOutcome(expr, env))

/**
 * A known entry, which row 296 step 3 closes (one read for a path with a
 * Schema and one without): a path that keeps its forms reads a class instance
 * at a record's place without looking into it, and one stripped of them walks
 * the value and refuses the instance by name. `Schema.is` admits the instance,
 * and it is outside the domain of an answer (`covers`: plain data).
 */
const instanceRefusedWithoutForms = <S extends Schema.Top>(
  schema: S,
  state: S['Type'],
  want: Outcome,
  got: Outcome,
): boolean =>
  !covers(schema)(state) &&
  show(state).includes('"class":') &&
  want.kind === 'value' &&
  got.kind === 'refused' &&
  got.reason === 'unsupported'

/** One way the decoder disagreed, as a line that replays. */
interface Wrong {
  readonly what: string
  readonly where: string
  readonly detail: string
}

/**
 * Holds the decoder on `expr` over `schema`: the honest artifact decodes to
 * the original's fingerprint and evaluations on `envs`; each tamper that lies
 * is refused as an `ArtifactClaimError` of its claim's fact; each that does not
 * decodes and evaluates as the original. Gives what it found wrong, and
 * whether it decoded the honest artifact at all.
 */
const holdDecoder = async <S extends Schema.Top>(
  expr: Expr.Expr<S['Type'], unknown>,
  schema: S,
  envs: ReadonlyArray<S['Type']>,
  where: string,
  counts: { refused: number; alike: number; known: number },
): Promise<{ readonly decoded: boolean; readonly wrong: ReadonlyArray<Wrong> }> => {
  const encoded = await attempt(Artifact.encodeExpr(expr))
  // An Unhashable Schema check or a term no artifact holds: the encoder declines by name.
  if (Result.isFailure(encoded)) return { decoded: false, wrong: [] }
  const wire = encoded.success
  const options = { schema, result: Schema.Unknown }
  const want = evaluations(expr, envs)
  const wrong: Array<Wrong> = []
  const honest = await attempt(Artifact.decodeForSchema(viaJson(wire), options))
  if (Result.isFailure(honest)) {
    wrong.push({ what: 'an honest artifact refused', where, detail: show(honest.failure) })
    return { decoded: false, wrong }
  }
  const [sent, got] = await Promise.all([
    run(Artifact.fingerprint(expr)),
    run(Artifact.fingerprint(honest.success)),
  ])
  if (sent !== got) wrong.push({ what: 'a fingerprint changed', where, detail: `${sent} ${got}` })
  const same = (decoded: Expr.Expr<S['Type'], unknown>) =>
    evaluations(decoded, envs).every((each, at) => agrees(want[at]!, each))
  if (!same(honest.success))
    wrong.push({
      what: 'an honest artifact evaluates otherwise',
      where,
      detail: show({ want, got: evaluations(honest.success, envs) }),
    })
  for (const tamper of tampersOf(wire)) {
    const decoded = await attempt(Artifact.decodeForSchema(viaJson(tamper.wire), options))
    const label = `${tamper.claim} of ${tamper.path} in ${where}`
    if (tamper.lies) {
      const refused =
        Result.isFailure(decoded) &&
        decoded.failure._tag === 'ArtifactClaimError' &&
        decoded.failure.fact === 'read'
      if (refused) counts.refused++
      else
        wrong.push({
          what: `a changed ${tamper.claim} not refused by name`,
          where: label,
          detail: Result.isFailure(decoded) ? show(decoded.failure) : 'decoded',
        })
    } else if (Result.isSuccess(decoded) && same(decoded.success)) counts.alike++
    else if (
      Result.isSuccess(decoded) &&
      evaluations(decoded.success, envs).every(
        (each, at) =>
          agrees(want[at]!, each) ||
          instanceRefusedWithoutForms(schema, envs[at]!, want[at]!, each),
      )
    )
      counts.known++
    else
      wrong.push({
        what: 'a form changed at a position read exact means something new',
        where: label,
        detail: Result.isFailure(decoded) ? show(decoded.failure) : 'evaluates otherwise',
      })
  }
  return { decoded: true, wrong }
}

const transitionShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
  shapes.nullOntoHeldKey,
]

describe('the artifact decoder means what was sent, and refuses each changed claim by name', () => {
  it(`on the guards and writes of generated transitions (seed ${seed}, ${transitions})`, async () => {
    const drawn = shapeCounts(transitionShapes)
    const counts = { refused: 0, alike: 0, known: 0 }
    const wrong: Array<Wrong> = []
    let decoded = 0
    for (const g of generateTransitions(seed, transitions)) {
      const schema = Schema.Struct({
        state: g.stateSchema,
        input: g.inputSchema,
        supplied: NoSupplied,
      })
      const envs = g.runs.map(([state, input]) => ({ state, input, supplied: {} }))
      const terms = [g.transition.when, ...g.transition.writes.map(write => write.value)]
      let all = true
      for (const [at, term] of terms.entries()) {
        const held = await holdDecoder(term, schema, envs, `${g.label}\nterm ${at}`, counts)
        wrong.push(...held.wrong)
        all = held.decoded && all
        if (held.decoded) decoded++
      }
      if (all) drawn.drew(...g.shapes)
    }
    if (process.env['MEASURE_SHAPES'])
      console.log('DECODER', JSON.stringify({ decoded, ...counts }), drawn.report())
    expect(wrong.slice(0, 3), `${wrong.length} wrong`).toEqual([])
    expect(decoded).toBeGreaterThan(0)
    expect(counts.refused).toBeGreaterThan(0)
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`on the boundary shapes' predicates, over every state a case holds (seed ${seed}, ${boundaryDraws} draws)`, async () => {
    const drawn = shapeCounts(boundary(proverBoundaryDrawn))
    const counts = { refused: 0, alike: 0, known: 0 }
    const wrong: Array<Wrong> = []
    let decoded = 0
    const ask = async <T extends { readonly k: number }>(c: BoundaryCase<T>) => {
      const held = [...c.states, ...c.outside]
      const goal = c.goal(Path.from(c.schema))
      const found = await holdDecoder(
        goal,
        c.schema,
        held.map(({ state }) => state),
        `${c.family}: ${Expr.show(goal)}`,
        counts,
      )
      wrong.push(...found.wrong)
      if (found.decoded) {
        decoded++
        for (const { shapes: holds } of held) drawn.drew(...holds)
      }
    }
    for (const open of boundaryCases(seed, boundaryDraws)) await open(ask)
    if (process.env['MEASURE_SHAPES'])
      console.log('DECODER', JSON.stringify({ decoded, ...counts }), drawn.report())
    expect(wrong.slice(0, 3), `${wrong.length} wrong`).toEqual([])
    expect(counts.refused).toBeGreaterThan(0)
    expect(counts.alike).toBeGreaterThan(0)
    expect(counts.known, 'the known entry no longer reproduces: delete it').toBeGreaterThan(0)
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`refuses a bundle whose content does not give the fingerprint it carries (seed ${seed}, ${bundles})`, async () => {
    const profile = Language.safeIntK3
    let refused = 0
    let honest = 0
    const generated = generateLoadable(seed, bundles)
    const written = await Promise.all(
      generated.map(g => attempt(Artifact.encodeTransitionBundle(g.transition, { profile }))),
    )
    const fingerprints = written.flatMap(each =>
      Result.isSuccess(each) ? [each.success.fingerprint] : [],
    )
    for (const [at, each] of written.entries()) {
      if (Result.isFailure(each)) continue
      const g = generated[at]!
      const options = {
        env: { state: g.stateSchema, input: LoadableInputSchema, supplied: NoSupplied },
        profile,
      }
      const bundle = each.success
      expect(Result.isSuccess(await attempt(Artifact.decodeBundle(viaJson(bundle), options)))).toBe(
        true,
      )
      honest++
      const other = fingerprints.find(fingerprint => fingerprint !== bundle.fingerprint)!
      // A literal changed, its fingerprint kept; and another bundle's fingerprint carried.
      const literal = bundle.nodes.findIndex(
        entry => entry._tag === 'Lit' && typeof entry.value === 'number',
      )
      const changed = [
        { ...bundle, fingerprint: other },
        ...(literal < 0
          ? []
          : [
              {
                ...bundle,
                nodes: bundle.nodes.map((entry, index) =>
                  index === literal && entry._tag === 'Lit' && typeof entry.value === 'number'
                    ? // A value no other entry holds, so the table keeps one entry per node.
                      { ...entry, value: 424_242 }
                    : entry,
                ),
              },
            ]),
      ]
      for (const tampered of changed) {
        const decoded = await attempt(Artifact.decodeBundle(viaJson(tampered), options))
        expect(
          Result.isFailure(decoded) && decoded.failure,
          `#${g.index} ${show(tampered.fingerprint)}`,
        ).toMatchObject({
          _tag: 'BundleRefusedError',
          refusals: [expect.objectContaining({ reason: 'fingerprint', at: '$.fingerprint' })],
        })
        refused++
      }
    }
    if (process.env['MEASURE_SHAPES']) console.log('BUNDLES', JSON.stringify({ honest, refused }))
    expect(honest).toBeGreaterThan(bundles / 2)
    expect(refused).toBeGreaterThan(honest)
  }, 300_000)
})
