import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { Expr, Num, Path, Transition } from '../src/index.js'
import * as Kept from '../src/kept.js'
import { transitionFingerprint } from '../src/transitionHash.js'
import * as Language from '../src/language.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import { wrap } from '../src/ops/core.js'
import { addOp } from '../src/ops/num.js'
import { countFold } from '../src/ops/folds.js'

const wire = (...nodes: ReadonlyArray<Artifact.ArtifactEntry>): Artifact.PortableArtifact => ({
  codecVersion: Artifact.CODEC_VERSION,
  nodes,
})

const options = { env: {}, result: Schema.Unknown }
const list = Array.from({ length: 40_000 }, (_, index) => index)
const nest = (levels: number): Artifact.PortableLiteral =>
  Array.from({ length: levels }).reduce<Artifact.PortableLiteral>(value => [value], 0)

const failure = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.match(effect, { onFailure: error => error, onSuccess: () => undefined }))

const Row = Schema.Struct({ active: Schema.Boolean })
const active = Path.from(Row).active
const empty = Schema.Struct({})
const limited = {
  encode: (request: Artifact.EncodeOptions) => Artifact.encodeExpr(active, request),
  expression: (request: Artifact.EncodeOptions) => Artifact.fingerprint(active, request),
  value: (request: Artifact.EncodeOptions) =>
    Artifact.decodeValue(true, { ...request, schema: Schema.Boolean }),
  kept: (request: Artifact.EncodeOptions) =>
    Artifact.keptFingerprint(
      Kept.pipe(
        Schema.Array(Row),
        Kept.filter(Row, row => row.active),
      ),
      request,
    ),
  policy: (request: Artifact.EncodeOptions) =>
    Artifact.policyFingerprint(
      {
        rowSchema: Row,
        principalSchema: empty,
        always: { active },
        rules: {},
        disclosures: [],
      },
      request,
    ),
  transition: (request: Artifact.EncodeOptions) =>
    transitionFingerprint(
      Transition.make({
        state: Row,
        input: empty,
        apply: ({ state }) => [Transition.set(state.active, true)],
      }),
      request,
    ),
  specification: (request: Artifact.EncodeOptions) =>
    Artifact.transitionSpecFingerprint(
      {
        stateSchema: Row,
        inputSchema: empty,
        suppliedSchema: empty,
        emitSchemas: Option.none(),
        requiresClauses: [active],
        ensuresClauses: [active],
      },
      request,
    ),
}

it.each(Object.entries(limited))(
  '%s keeps the requested node limit on every run',
  async (_, ask) => {
    const limits = { maxNodes: 0 }
    const request = { limits }
    const effect: Effect.Effect<unknown, Artifact.EncodeError> = ask(request)
    limits.maxNodes = 100
    request.limits = { maxNodes: 200 }
    for (let i = 0; i < 2; i++) {
      expect(await failure(effect)).toMatchObject({
        _tag: 'ArtifactLimitError',
        kind: 'nodes',
        limit: 0,
      })
    }
  },
)

it('selects the value Schema at request time and refuses accessor options without invoking them', async () => {
  const request = { schema: Schema.Boolean }
  const read = Artifact.decodeValue(true, request)
  Object.assign(request, { schema: Schema.String })
  expect(await Effect.runPromise(read)).toBe(true)
  let reads = 0
  const getter = {
    get: () => {
      reads++
      return undefined
    },
  }
  const limits = Object.defineProperty({}, 'maxNodes', getter)
  const altered = Object.defineProperty({}, 'limits', getter)
  await Effect.runPromise(Artifact.fingerprint(active))
  for (const [path, effect] of [
    [
      'options.schema',
      Artifact.decodeValue(true, Object.defineProperty(request, 'schema', getter)),
    ],
    ['options.limits', Artifact.fingerprint(active, altered)],
    ['options.limits.maxNodes', Artifact.encodeExpr(active, { limits })],
  ] as const) {
    expect(await failure<unknown, Artifact.EncodeError>(effect)).toMatchObject({
      _tag: 'ArtifactDecodeError',
      path,
    })
  }
  expect(reads).toBe(0)
})

it('counts values in a 40,000-element literal list against the default node limit on encode', async () => {
  const expr = wrap(Node.Lit({ value: list }))
  expect(await failure(Artifact.encodeExpr(expr))).toMatchObject({
    _tag: 'ArtifactLimitError',
    kind: 'nodes',
    limit: 2048,
    actual: 40_001,
  })
})

// The literal once and each of its values once (K37): 40,001.
it('round-trips a 40,000-element literal list at its exact node budget', async () => {
  const expr = wrap(Node.Lit({ value: list }))
  const limits = { maxNodes: 40_001 }
  const encoded = await Effect.runPromise(Artifact.encodeExpr(expr, { limits }))
  const decoded = await Effect.runPromise(Artifact.decodeExpr(encoded, { ...options, limits }))
  expect(Path.nodeOf(decoded)).toEqual(Path.nodeOf(expr))
})

it('counts each literal once in an expression at the exact node bound and refuses one node over (#744)', async () => {
  const env = { x: Schema.Int }
  // Path x (1) + Lit 1 (1) + Call add (1) + Lit 2 (1) + Call add (1) = 5 nodes.
  const atBound = Expr.in(env, ({ x }) => Num.add(Num.add(x, 1), 2))
  // One unary Call over the same expression: 6 nodes.
  const oneOver = Num.neg(atBound)
  const limits = { maxNodes: 5 }

  const encodedAt = await Effect.runPromise(Artifact.encodeExpr(atBound, { limits }))
  expect(encodedAt.nodes).toHaveLength(5)
  const fpAt = await Effect.runPromise(Artifact.fingerprint(atBound, { limits }))
  expect(fpAt).toMatch(/^sha256:[0-9a-f]{64}$/)
  const decodedAt = await Effect.runPromise(
    Artifact.decodeExpr(encodedAt, { env, result: Schema.Number, limits }),
  )
  expect(Expr.eval(decodedAt, { x: 10 })).toBe(13)

  const expected = { _tag: 'ArtifactLimitError', kind: 'nodes', limit: 5, actual: 6 }
  expect(await failure(Artifact.encodeExpr(oneOver, { limits }))).toMatchObject(expected)
  expect(await failure(Artifact.fingerprint(oneOver, { limits }))).toMatchObject(expected)
  const encodedOver = await Effect.runPromise(Artifact.encodeExpr(oneOver))
  expect(
    await failure(Artifact.decodeExpr(encodedOver, { env, result: Schema.Number, limits })),
  ).toMatchObject(expected)
})

it('refuses a wire literal nested 100 levels deep at the first depth over the limit', async () => {
  expect(
    await failure(Artifact.decodeExpr(wire({ _tag: 'Lit', value: nest(100) }), options)),
  ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'depth', limit: 64, actual: 65 })
})

it.each([
  {
    kind: 'nodes',
    limits: { maxNodes: 3 },
    limit: 3,
    at: { a: false, b: null },
    over: { a: [false], b: null },
  },
  { kind: 'depth', limits: { maxDepth: 2 }, limit: 2, at: nest(2), over: nest(3) },
  { kind: 'string', limits: { maxStringLength: 2 }, limit: 2, at: '😀', over: '😀a' },
])('agrees at and just past the literal $kind limit', async ({ kind, limits, limit, at, over }) => {
  const atWire = wire({ _tag: 'Lit', value: at })
  const atNode = Node.Lit({ value: at })
  expect(await Effect.runPromise(Artifact.encodeExpr(wrap(atNode), { limits }))).toEqual(atWire)
  const decoded = await Effect.runPromise(Artifact.decodeExpr(atWire, { ...options, limits }))
  expect(Path.nodeOf(decoded)).toEqual(atNode)

  const expected = { _tag: 'ArtifactLimitError', kind, limit, actual: limit + 1 }
  expect(
    await failure(Artifact.encodeExpr(wrap(Node.Lit({ value: over })), { limits })),
  ).toMatchObject(expected)
  expect(
    await failure(Artifact.decodeExpr(wire({ _tag: 'Lit', value: over }), { ...options, limits })),
  ).toMatchObject(expected)
})

it('bounds path segments independently of expression depth and node count', async () => {
  const segments = Array.from({ length: 100 }, () => 'a')
  const root = segments.reduceRight<Schema.Top>(schema => Schema.Struct({ a: schema }), Schema.Int)
  const intRead = JSON.parse(
    JSON.stringify(await Effect.runPromise(Artifact.schemaInterface(Schema.Int))),
  )
  const forms = [...segments, 'end'].map((): Node.HeldRead => 'exact')
  const raw = wire({ _tag: 'Path', segments, read: intRead, forms })
  const expr = wrap(
    Node.Path({
      segments,
      ast: Option.some(Schema.Int.ast),
      forms: { positions: forms, terminal: 'declared' },
    }),
  )
  const limits = { maxNodes: 1, maxDepth: 100 }
  const decodeOptions = { schema: root, result: Schema.Int, limits }
  expect(await Effect.runPromise(Artifact.encodeExpr(expr, { limits }))).toEqual(raw)
  expect(
    Path.nodeOf(await Effect.runPromise(Artifact.decodeForSchema(raw, decodeOptions))),
  ).toMatchObject({ segments })

  const tighter = { ...limits, maxDepth: 99 }
  const expected = { _tag: 'ArtifactLimitError', kind: 'depth', limit: 99, actual: 100 }
  expect(await failure(Artifact.encodeExpr(expr, { limits: tighter }))).toMatchObject(expected)
  expect(
    await failure(Artifact.decodeForSchema(raw, { ...decodeOptions, limits: tighter })),
  ).toMatchObject(expected)
})

const long = 'x'.repeat(70_000)
const zero = Node.Lit({ value: 0 })
const wireZero: Artifact.ArtifactEntry = { _tag: 'Lit', value: 0 }
const stringFixtures: ReadonlyArray<{
  name: string
  node: Node.Node
  portable: ReadonlyArray<Artifact.ArtifactEntry>
}> = [
  {
    name: 'literal string',
    node: Node.Lit({ value: long }),
    portable: [{ _tag: 'Lit', value: long }],
  },
  {
    name: 'path segment',
    node: Node.Path({ segments: [long], ast: Option.none() }),
    portable: [{ _tag: 'Path', segments: [long], read: null }],
  },
  {
    name: 'Match label',
    node: Node.Match({ on: zero, cases: [[long, zero]], otherwise: Option.none() }),
    portable: [wireZero, { _tag: 'Match', on: 0, cases: [[long, 0]] }],
  },
  {
    name: 'relation name',
    node: Node.Rows({
      fold: countFold,
      over: Node.RowsOver.Related({ of: zero, relation: Node.relationRef(long) }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    }),
    portable: [
      wireZero,
      {
        _tag: 'Rows',
        fold: 'count',
        over: { _tag: 'Related', of: 0, relation: long, id: `sha256:${'0'.repeat(64)}` },
        set: [],
      },
    ],
  },
]

it.each(stringFixtures)(
  'bounds a 70,000-code-unit $name in both directions',
  async ({ node, portable }) => {
    const expected = { _tag: 'ArtifactLimitError', kind: 'string', limit: 65_536, actual: 70_000 }
    const decodeOptions = { ...options, env: { [long]: Schema.Int } }
    expect.soft(await failure(Artifact.encodeExpr(wrap(node)))).toMatchObject(expected)
    expect(await failure(Artifact.decodeExpr(wire(...portable), decodeOptions))).toMatchObject(
      expected,
    )
  },
)

const Increment = Operation.define({
  id: 'example.increment',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})

const calls: ReadonlyArray<{
  op: Node.AnyOp
  ref: Artifact.PortableOpRef
  kind: string
  name: string
  arity: number
}> = [
  { op: addOp, ref: { _tag: 'Core', id: addOp.id }, kind: 'core', name: addOp.id, arity: 2 },
  {
    op: Increment.descriptor,
    ref: { _tag: 'Foreign', id: Increment.descriptor.id, version: Increment.descriptor.version },
    kind: 'foreign',
    name: 'example.increment@1',
    arity: 1,
  },
]

it.each(calls)(
  'refuses a wrong-arity $kind call with the same error on encode and decode',
  async ({ op, ref, kind, name, arity }) => {
    const expected = {
      _tag: 'ArtifactDecodeError',
      phase: 'arity',
      path: name,
      detail: `${kind} operator "${name}" expects ${arity} argument(s), got 0`,
    }
    const registry = await Effect.runPromise(Artifact.registry(Increment))
    const raw = wire(
      ref._tag === 'Foreign'
        ? { _tag: 'Call', op: ref, args: [], calls: null }
        : { _tag: 'Call', op: ref, args: [] },
    )
    expect(await failure(Artifact.decodeExpr(raw, { ...options, registry }))).toMatchObject(
      expected,
    )
    expect(await failure(Artifact.encodeExpr(wrap(Node.Call({ op, args: [] }))))).toMatchObject(
      expected,
    )
  },
)

/** `levels` calls, each adding the one below to itself: read as a tree, 2^`levels` leaves. */
const doubled = (levels: number): Artifact.PortableArtifact => ({
  codecVersion: Artifact.CODEC_VERSION,
  nodes: Array.from({ length: levels + 1 }, (_, at) =>
    at === 0
      ? { _tag: 'Lit' as const, value: 1 }
      : {
          _tag: 'Call' as const,
          op: { _tag: 'Core' as const, id: 'num.add' },
          args: [at - 1, at - 1],
        },
  ),
})

it('decodes a shared term once at each node, to the depth limit and no deeper', async () => {
  const depth = Artifact.DEFAULT_LIMITS.maxDepth
  const decoded = await Effect.runPromise(Artifact.decodeExpr(doubled(depth), options))
  const node = Path.nodeOf(decoded)
  if (!Node.$is('Call')(node)) throw new Error('not a call')
  expect(node.args[0]).toBe(node.args[1])
  expect(await failure(Artifact.decodeExpr(doubled(depth + 1), options))).toMatchObject({
    _tag: 'ArtifactLimitError',
    kind: 'depth',
    limit: depth,
  })
})

it.each([1_000, 2_047, 20_000])(
  'refuses a term %i calls deep by the depth limit, whatever the stack holds',
  async levels => {
    const wide = { ...options, limits: { maxNodes: 100_000 } }
    expect(await failure(Artifact.decodeExpr(doubled(levels), wide))).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'depth',
      limit: Artifact.DEFAULT_LIMITS.maxDepth,
    })
  },
)

it('refuses a bundle 2,000 calls deep by the depth limit, as an artifact is', async () => {
  const env = { row: Schema.Struct({ n: Schema.Int }) }
  const profile = Language.safeIntK3
  const n = Path.from(Schema.Struct(env)).row.n
  const bundle = await Effect.runPromise(Artifact.encodeExprBundle(Num.add(n, 1), { env, profile }))
  const nodes = [...bundle.nodes]
  const top = nodes[bundle.node]!
  if (top._tag !== 'Call') throw new Error('not a call')
  for (let at = 0; at < 2_000; at++) {
    nodes.push({ ...top, args: [nodes.length - 1, nodes.length - 1] })
  }
  const deep = { ...bundle, nodes, node: nodes.length - 1 }
  expect(await failure(Artifact.decodeBundle(deep, { env, profile }))).toMatchObject({
    _tag: 'ArtifactLimitError',
    kind: 'depth',
    limit: profile.limits.maxDepth,
  })
})

it('refuses a table of a million nodes by its count', async () => {
  expect(await failure(Artifact.decodeExpr(doubled(1_000_000), options))).toMatchObject({
    _tag: 'ArtifactLimitError',
    kind: 'nodes',
  })
})
