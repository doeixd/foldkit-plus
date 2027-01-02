/**
 * Regression tests for Boundary 2 security findings (2026-12-15):
 * - High 2.1: O(2^D) Match DAG DoS in decodeExpr and decodeBundle (narrowing projection + visit budget)
 * - High 2.2: Path.read = null carried-interface verification bypass in decodeBundle and decodeExpr
 * - Medium 2.3: uncaught TypeError defect on codecVersion: Object.create(null) / throwing coercion
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { tableHashes } from '../src/artifactEntry.js'
import { transitionBundleHash } from '../src/bundle.js'

const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

const UnionAB = Schema.Union([
  Schema.TaggedStruct('A', { v: Schema.Int }),
  Schema.TaggedStruct('B', { v: Schema.Int }),
])

const tagInterface = {
  _tag: 'Union',
  checks: [],
  types: [
    { _tag: 'Literal', checks: [], literal: 'A' },
    { _tag: 'Literal', checks: [], literal: 'B' },
  ],
} as const

const intInterface = JSON.parse(
  JSON.stringify(Effect.runSync(Artifact.schemaInterface(Schema.Int))),
)

/** A field of a slice: the environment is no Schema's, and neither the slice nor the field may be an Option. */
const fieldOfSlice = ['storage', 'exact', 'exact'] as const

const buildMatchEnv = (depth: number): Record<string, Schema.Top> => {
  const env: Record<string, Schema.Top> = {}
  for (let i = 0; i < depth; i++) env[`u${i}`] = UnionAB
  return env
}

/**
 * Canonical postorder DAG of `depth` Match nodes (`2 * depth + 1` nodes) where every arm of
 * `Match_i` shares `Match_{i-1}` and the leaf is `Lit 1` (irrelevant outer narrowings).
 * Postorder from `Match_{depth-1}` visits `on` before `cases`, so tags come first (outer to inner).
 */
const buildIrrelevantMatchDag = (depth: number): Array<Artifact.ArtifactEntry> => {
  const nodes: Array<Artifact.ArtifactEntry> = []
  for (let i = depth - 1; i >= 0; i--) {
    nodes.push({
      _tag: 'Path',
      segments: [`u${i}`, '_tag'],
      read: tagInterface,
      forms: fieldOfSlice,
    })
  }
  let prev = nodes.length
  nodes.push({ _tag: 'Lit', value: 1 })
  for (let i = 0; i < depth; i++) {
    const tagIdx = depth - 1 - i
    const matchIdx = nodes.length
    nodes.push({
      _tag: 'Match',
      on: tagIdx,
      cases: [
        ['A', prev],
        ['B', prev],
      ],
    })
    prev = matchIdx
  }
  return nodes
}

/**
 * Canonical postorder DAG of `depth` Match nodes where the shared leaf reads
 * `u0.v + u1.v + ... + u{d-1}.v`, making all `depth` outer narrowings genuinely
 * relevant to the leaf (forcing 2^depth scopes).
 */
const buildRelevantMatchDag = (depth: number): Array<Artifact.ArtifactEntry> => {
  const nodes: Array<Artifact.ArtifactEntry> = []
  for (let i = depth - 1; i >= 0; i--) {
    nodes.push({
      _tag: 'Path',
      segments: [`u${i}`, '_tag'],
      read: tagInterface,
      forms: fieldOfSlice,
    })
  }
  let leaf = -1
  for (let i = 0; i < depth; i++) {
    const readIdx = nodes.length
    nodes.push({ _tag: 'Path', segments: [`u${i}`, 'v'], read: intInterface, forms: fieldOfSlice })
    if (leaf === -1) {
      leaf = readIdx
    } else {
      const addIdx = nodes.length
      nodes.push({ _tag: 'Call', op: { _tag: 'Core', id: 'num.add' }, args: [leaf, readIdx] })
      leaf = addIdx
    }
  }
  let prev = leaf
  for (let i = 0; i < depth; i++) {
    const tagIdx = depth - 1 - i
    const matchIdx = nodes.length
    nodes.push({
      _tag: 'Match',
      on: tagIdx,
      cases: [
        ['A', prev],
        ['B', prev],
      ],
    })
    prev = matchIdx
  }
  return nodes
}

const makeExprBundle = async (
  nodes: ReadonlyArray<Artifact.ArtifactEntry>,
  slots: ReadonlyArray<{
    path: ReadonlyArray<string>
    kind: string
    nullable: boolean
    literals?: ReadonlyArray<string>
  }>,
) => {
  const hashes = Result.getOrThrow(tableHashes(nodes))
  const root = nodes.length - 1
  return {
    _tag: 'Expr' as const,
    codecVersion: Artifact.CODEC_VERSION,
    profile: Language.safeIntK3.id,
    fingerprint: hashes[root]!,
    slots,
    nodes,
    node: root,
  }
}

/** What `decode` gives, and the fastest of three runs in milliseconds: the first also warms the code up. */
const timed = async <A>(decode: () => Promise<A>) => {
  let fastest = Infinity
  let decoded = await decode()
  for (let run = 0; run < 3; run++) {
    const start = performance.now()
    decoded = await decode()
    fastest = Math.min(fastest, performance.now() - start)
  }
  return { decoded, fastest }
}

describe('High 2.1: Match DAG exponential DoS prevention', () => {
  it.each([16, 24])(
    'decodes a depth-%i Match DAG with irrelevant narrowings in decodeExpr in linear time',
    async depth => {
      const env = buildMatchEnv(depth)
      const nodes = buildIrrelevantMatchDag(depth)
      const { decoded, fastest } = await timed(() =>
        Effect.runPromise(
          Artifact.decodeExpr(
            { codecVersion: Artifact.CODEC_VERSION, nodes },
            { env, result: Schema.Int },
          ),
        ),
      )
      expect(Path.nodeOf(decoded)._tag).toBe('Match')
      expect(fastest).toBeLessThan(100)
    },
  )

  it.each([16, 24])(
    'decodes a depth-%i Match DAG with irrelevant narrowings in decodeBundle in linear time',
    async depth => {
      const env = buildMatchEnv(depth)
      const nodes = buildIrrelevantMatchDag(depth)
      const slots = Array.from({ length: depth }, (_, i) => ({
        path: [`u${i}`, '_tag'],
        kind: 'text',
        nullable: false,
        literals: ['A', 'B'],
      })).sort((a, b) => a.path.join('.').localeCompare(b.path.join('.')))
      const bundle = await makeExprBundle(nodes, slots)
      const { decoded, fastest } = await timed(() =>
        Effect.runPromise(Artifact.decodeBundle(bundle, { env, profile: Language.safeIntK3 })),
      )
      expect(decoded.fingerprint).toBe(bundle.fingerprint)
      expect(fastest).toBeLessThan(100)
    },
  )

  it('caps a depth-16 Match DAG with all-relevant narrowings via ArtifactLimitError in decodeExpr', async () => {
    const depth = 16
    const env = buildMatchEnv(depth)
    const nodes = buildRelevantMatchDag(depth)
    const start = performance.now()
    const err = await failureOf(
      Artifact.decodeExpr(
        { codecVersion: Artifact.CODEC_VERSION, nodes },
        { env, result: Schema.Int },
      ),
    )
    const elapsed = performance.now() - start
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
    expect(elapsed).toBeLessThan(200)
  })

  it('caps a depth-16 Match DAG with all-relevant narrowings via ArtifactLimitError in decodeBundle', async () => {
    const depth = 16
    const env = buildMatchEnv(depth)
    const nodes = buildRelevantMatchDag(depth)
    const bundle = await makeExprBundle(nodes, [])
    const start = performance.now()
    const err = await failureOf(Artifact.decodeBundle(bundle, { env, profile: Language.safeIntK3 }))
    const elapsed = performance.now() - start
    const limit = Math.max(nodes.length * 16, 64)
    expect(err).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit,
      actual: limit + 1,
    })
    expect(elapsed).toBeLessThan(200)
  })
})

describe('High 2.2: Path.read = null cannot bypass carried interface checks', () => {
  const DomainA = Schema.Int.annotate({ 'metakit/domain': { unit: 'USD' } })
  const DomainB = Schema.Int.annotate({ 'metakit/domain': { unit: 'EUR' } })
  const RowA = Schema.Struct({ x: DomainA })
  const RowB = Schema.Struct({ x: DomainB })

  it('refuses stripped Path.read = null in PortableExprBundle decodeBundle', async () => {
    const expr = Num.add(Path.from(Schema.Struct({ row: RowA })).row.x, 1)
    const encoded = await Effect.runPromise(
      Artifact.encodeExprBundle(expr, { env: { row: RowA }, profile: Language.safeIntK3 }),
    )
    const strippedNodes = encoded.nodes.map(n => (n._tag === 'Path' ? { ...n, read: null } : n))
    const hashes = Result.getOrThrow(tableHashes(strippedNodes))
    const forged = { ...encoded, nodes: strippedNodes, fingerprint: hashes[encoded.node]! }

    expect(
      await failureOf(
        Artifact.decodeBundle(forged, { env: { row: RowB }, profile: Language.safeIntK3 }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })

    expect(
      await failureOf(
        Artifact.decodeBundle(forged, { env: { row: RowA }, profile: Language.safeIntK3 }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })
  })

  it('refuses stripped Path.read = null in PortableTransitionBundle decodeBundle', async () => {
    const State = Schema.Struct({ count: Schema.Int, status: Schema.String })
    const Input = Schema.Struct({ by: Schema.Int })
    const Add = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Eq.is(state.status, 'open'),
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
    })
    const opts = {
      env: { state: State, input: Input, supplied: Schema.Struct({}) },
      profile: Language.safeIntK3,
    }
    const encoded = await Effect.runPromise(Artifact.encodeTransitionBundle(Add, opts))
    const strippedNodes = encoded.nodes.map(n => (n._tag === 'Path' ? { ...n, read: null } : n))
    const hashes = Result.getOrThrow(tableHashes(strippedNodes))
    const stripped = { ...encoded, nodes: strippedNodes }
    const fingerprint = await Effect.runPromise(transitionBundleHash(stripped, hashes))
    const forged = { ...stripped, fingerprint }

    expect(await failureOf(Artifact.decodeBundle(forged, opts))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
    })
  })

  it('refuses stripped Path.read = null in decodeExpr and decodeForSchema by default', async () => {
    const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))
    const NegativeInt = Schema.Int.check(Schema.isLessThan(0))
    const expr = Expr.in({ row: Schema.Struct({ x: PositiveInt }) }, ({ row }) => Num.add(row.x, 1))
    const wire = await Effect.runPromise(Artifact.encodeExpr(expr))
    const forged = {
      ...wire,
      nodes: wire.nodes.map(n => (n._tag === 'Path' ? { ...n, read: null } : n)),
    }

    expect(
      await failureOf(
        Artifact.decodeExpr(forged, {
          env: { row: Schema.Struct({ x: NegativeInt }) },
          result: Schema.Int,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })

    expect(
      await failureOf(
        Artifact.decodeForSchema(forged, {
          schema: Schema.Struct({ row: Schema.Struct({ x: NegativeInt }) }),
          result: Schema.Int,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })

    // Explicit opt-in permits untyped Path.of artifacts when intended: such a path reads every
    // position as storage, so one still carrying a Schema's forms is refused (#875).
    expect(
      await failureOf(
        Artifact.decodeExpr(forged, {
          env: { row: Schema.Struct({ x: PositiveInt }) },
          result: Schema.Int,
          allowUntypedReads: true,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })
    const untyped = {
      ...wire,
      nodes: wire.nodes.map(n => {
        if (n._tag !== 'Path') return n
        const { forms: _, ...rest } = n
        return { ...rest, read: null }
      }),
    }
    // Without the opt-in it is refused as well, where nothing but the missing Schema is wrong.
    expect(
      await failureOf(
        Artifact.decodeExpr(untyped, {
          env: { row: Schema.Struct({ x: PositiveInt }) },
          result: Schema.Int,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.x' })
    const allowed = await Effect.runPromise(
      Artifact.decodeExpr(untyped, {
        env: { row: Schema.Struct({ x: PositiveInt }) },
        result: Schema.Int,
        allowUntypedReads: true,
      }),
    )
    expect(Path.nodeOf(allowed)._tag).toBe('Call')
  })
})

describe('Medium 2.3: codecVersion null-prototype and throwing coercions fail cleanly', () => {
  const nullProto = Object.create(null)
  const throwingToString = {
    toString() {
      throw new Error('boom')
    },
  }
  const throwingGetter = Object.defineProperty({}, 'codecVersion', {
    get() {
      throw new Error('boom')
    },
    enumerable: true,
  })
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ['null-prototype object', { codecVersion: nullProto }],
    ['throwing toString object', { codecVersion: throwingToString }],
    ['throwing getter', throwingGetter],
  ]

  it.each(cases)('decodeExpr fails with ArtifactDecodeError on %s', async (_, raw) => {
    const err = await failureOf(Artifact.decodeExpr(raw, { env: {}, result: Schema.Number }))
    expect(err).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'version',
      path: '$.codecVersion',
    })
  })

  it('says that a version is text, and not the text', async () => {
    const err = await failureOf(
      Artifact.decodeExpr({ codecVersion: 'hunter2' }, { env: {}, result: Schema.Number }),
    )
    expect(String(err)).toContain('unsupported codecVersion string')
    expect(String(err)).not.toContain('hunter2')
  })

  it.each(cases)('decodeBundle fails with ArtifactDecodeError on %s', async (_, raw) => {
    const err = await failureOf(
      Artifact.decodeBundle(raw, { env: {}, profile: Language.safeIntK3 }),
    )
    expect(err).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'version',
      path: '$.codecVersion',
    })
  })
})
