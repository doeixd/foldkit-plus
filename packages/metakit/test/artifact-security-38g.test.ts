/**
 * Security tests for artifact & bundle decode (W12 item 38 (g)):
 * - H1: Exponential O(2^d) DAG blowup DoS in decodeExpr and decodeBundle
 * - H2: Resource-limit bypasses on Path.read, Call, bundle metadata & error echo
 * - M1: Excess property rejection in decodeExpr / decodeForSchema
 * - M2: Fail-closed canonicalization in chooseRead (no quiet JSON.stringify fallback)
 * - M3: copyLiteral hardening on Lit in bundleDecode
 */
import * as Path from '../src/path.js'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { tableHashes } from '../src/artifactEntry.js'

const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

const buildDagNodes = (
  depth: number,
  opId: 'null.coalesce' | 'num.add',
): Array<Artifact.ArtifactEntry> => {
  const nodes: Array<Artifact.ArtifactEntry> = [{ _tag: 'Lit', value: 1 }]
  for (let i = 1; i <= depth; i++) {
    nodes.push({
      _tag: 'Call',
      op: { _tag: 'Core', id: opId },
      args: [i - 1, i - 1],
    })
  }
  return nodes
}

const buildIfDagNodes = (depth: number): Array<Artifact.ArtifactEntry> => {
  const nodes: Array<Artifact.ArtifactEntry> = [
    { _tag: 'Lit', value: true },
    { _tag: 'Lit', value: 1 },
  ]
  for (let i = 2; i <= depth + 1; i++) {
    nodes.push({
      _tag: 'If',
      cond: 0,
      then: i - 1,
      otherwise: i - 1,
    })
  }
  return nodes
}

const exprBundleForDag = async (depth: number, opId: 'null.coalesce' | 'num.add') => {
  const nodes = buildDagNodes(depth, opId)
  const hashes = await Effect.runPromise(Effect.fromResult(tableHashes(nodes)))
  return {
    _tag: 'Expr' as const,
    codecVersion: Artifact.CODEC_VERSION,
    profile: Language.safeIntK3.id,
    fingerprint: hashes[nodes.length - 1]!,
    slots: [],
    nodes,
    node: nodes.length - 1,
  }
}

const transitionBundleForDag = async (depth: number) => {
  const nodes: Array<Artifact.ArtifactEntry> = [{ _tag: 'Lit', value: true }]
  for (let i = 1; i <= depth; i++) {
    nodes.push({
      _tag: 'Call',
      op: { _tag: 'Core', id: 'null.coalesce' },
      args: [i - 1, i - 1],
    })
  }
  const emptyIface = JSON.parse(
    JSON.stringify(await Effect.runPromise(Artifact.schemaInterface(Schema.Struct({})))),
  )
  const raw = {
    _tag: 'Transition' as const,
    codecVersion: Artifact.CODEC_VERSION,
    profile: Language.safeIntK3.id,
    fingerprint: 'sha256:' + '0'.repeat(64),
    slots: [],
    nodes,
    state: emptyIface,
    input: emptyIface,
    supplied: emptyIface,
    when: nodes.length - 1,
    writes: [],
    emits: [],
  }
  return raw
}

describe('H1: linear-time DAG decode (no O(2^d) blowup)', () => {
  it.each([16, 29])(
    'decodes a %i-depth null.coalesce DAG in decodeExpr in linear time',
    async depth => {
      const raw = {
        codecVersion: Artifact.CODEC_VERSION,
        nodes: buildDagNodes(depth, 'null.coalesce'),
      }
      const start = performance.now()
      const expr = await Effect.runPromise(
        Artifact.decodeExpr(raw, { env: {}, result: Schema.Number }),
      )
      const elapsed = performance.now() - start
      expect(Path.nodeOf(expr)._tag).toBe('Call')
      expect(elapsed).toBeLessThan(100)
    },
  )

  it.each([16, 29])(
    'decodes a %i-depth num.add DAG in decodeExpr with Schema.Int in linear time',
    async depth => {
      const raw = { codecVersion: Artifact.CODEC_VERSION, nodes: buildDagNodes(depth, 'num.add') }
      const start = performance.now()
      const expr = await Effect.runPromise(
        Artifact.decodeExpr(raw, { env: {}, result: Schema.Int }),
      )
      const elapsed = performance.now() - start
      expect(Path.nodeOf(expr)._tag).toBe('Call')
      expect(elapsed).toBeLessThan(100)
    },
  )

  it('decodes a 29-depth If DAG in decodeExpr in linear time', async () => {
    const raw = { codecVersion: Artifact.CODEC_VERSION, nodes: buildIfDagNodes(29) }
    const start = performance.now()
    const expr = await Effect.runPromise(
      Artifact.decodeExpr(raw, { env: {}, result: Schema.Number }),
    )
    const elapsed = performance.now() - start
    expect(Path.nodeOf(expr)._tag).toBe('If')
    expect(elapsed).toBeLessThan(100)
  })

  it.each([16, 29])(
    'decodes a %i-depth num.add DAG in decodeBundle in linear time',
    async depth => {
      const bundle = await exprBundleForDag(depth, 'num.add')
      const start = performance.now()
      const decoded = await Effect.runPromise(
        Artifact.decodeBundle(bundle, { env: {}, profile: Language.safeIntK3 }),
      )
      const elapsed = performance.now() - start
      expect(decoded.fingerprint).toBe(bundle.fingerprint)
      expect(elapsed).toBeLessThan(100)
    },
  )

  it('checks a 29-depth null.coalesce DAG in Transition decodeBundle (kindOf) in linear time', async () => {
    const bundle = await transitionBundleForDag(29)
    const empty = Schema.Struct({})
    const start = performance.now()
    // Fingerprint is dummy so it fails at fingerprint after checkParts, kindOf, and checkReads complete.
    const err = await failureOf(
      Artifact.decodeBundle(bundle, {
        env: { state: empty, input: empty, supplied: empty },
        profile: Language.safeIntK3,
      }),
    )
    const elapsed = performance.now() - start
    expect(err).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: '$.fingerprint', reason: 'fingerprint' }],
    })
    expect(elapsed).toBeLessThan(100)
  })
})

describe('H2: resource-limit enforcement on Path.read, Call, bundle metadata & error echo', () => {
  const env = { x: Schema.Int }

  it('rejects a 200KB string in Path.read with ArtifactLimitError instead of echoing it', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Path', segments: ['x'], read: 'x'.repeat(200_000) }],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxStringLength: 100 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })

    // Also rejects oversized strings before schema decode even on malformed objects (finite boundJson limit).
    const malformed = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [],
      ['k'.repeat(200_000)]: 1,
    }
    expect(
      await failureOf(
        Artifact.decodeExpr(malformed, {
          env,
          result: Schema.Number,
          limits: { maxStringLength: 100 },
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })

    // And boundStrings enforces exact tiny limits (< 80) on Path.read and Call.op.id.
    const smallRead = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Path', segments: ['x'], read: 'x'.repeat(50) }],
    }
    expect(
      await failureOf(
        Artifact.decodeExpr(smallRead, {
          env,
          result: Schema.Number,
          limits: { maxStringLength: 10 },
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string', limit: 10, actual: 50 })

    const smallOp = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'a'.repeat(50) }, args: [0] },
      ],
    }
    expect(
      await failureOf(
        Artifact.decodeExpr(smallOp, {
          env,
          result: Schema.Number,
          limits: { maxStringLength: 10 },
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string', limit: 10, actual: 50 })
  })

  it('rejects a 5,000-element Path.read array with ArtifactLimitError', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Path', segments: ['x'], read: Array.from({ length: 5000 }, (_, i) => i) }],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxNodes: 10 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })

    // Also rejects oversized raw JSON before schema decode even on malformed objects.
    const malformedBig = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [],
      big: Array.from({ length: 5000 }, (_, i) => i),
    }
    expect(
      await failureOf(
        Artifact.decodeExpr(malformedBig, { env, result: Schema.Number, limits: { maxNodes: 10 } }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
  })

  it('rejects an oversized Call.op.id with ArtifactLimitError instead of UnknownOperationError', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        { _tag: 'Call', op: { _tag: 'Core', id: 'a'.repeat(500) }, args: [0] },
      ],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxStringLength: 100 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })
  })

  it('rejects an oversized foreign Call.calls string with ArtifactLimitError', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        {
          _tag: 'Call',
          op: { _tag: 'Foreign', id: 'app.fn', version: 1 },
          args: [0],
          calls: 'c'.repeat(500),
        },
      ],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxStringLength: 100 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })
  })

  it('rejects a Call with 5,000 args with ArtifactLimitError instead of arity error', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        {
          _tag: 'Call',
          op: { _tag: 'Core', id: 'num.add' },
          args: Array.from({ length: 5000 }, () => 0),
        },
      ],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxNodes: 10 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
  })

  it('rejects a Call with fanout past measureTable budget even when under boundJson raw limit', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: 1 },
        {
          _tag: 'Call',
          op: { _tag: 'Core', id: 'num.add' },
          args: Array.from({ length: 60 }, () => 0),
        },
      ],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env, result: Schema.Number, limits: { maxNodes: 10 } }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
  })

  it('rejects a bundle with 5,000 slots with ArtifactLimitError', async () => {
    const nodes: Array<Artifact.ArtifactEntry> = [{ _tag: 'Lit', value: 1 }]
    const hashes = await Effect.runPromise(Effect.fromResult(tableHashes(nodes)))
    const raw = {
      _tag: 'Expr',
      codecVersion: Artifact.CODEC_VERSION,
      profile: Language.safeIntK3.id,
      fingerprint: hashes[0]!,
      slots: Array.from({ length: 5000 }, (_, i) => ({
        path: ['s', String(i)],
        kind: 'int',
        nullable: false,
      })),
      nodes,
      node: 0,
    }
    const err = await failureOf(
      Artifact.decodeBundle(raw, { env: {}, profile: Language.safeIntK3 }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
  })

  it('rejects a Transition bundle with oversized writes, emits, or state interface', async () => {
    const empty = Schema.Struct({})
    const emptyIface = JSON.parse(
      JSON.stringify(await Effect.runPromise(Artifact.schemaInterface(empty))),
    )
    const nodes: Array<Artifact.ArtifactEntry> = [{ _tag: 'Lit', value: true }]
    const tightProfile = {
      ...Language.safeIntK3,
      limits: { ...Language.safeIntK3.limits, maxNodes: 4 },
    }
    const base = {
      _tag: 'Transition' as const,
      codecVersion: Artifact.CODEC_VERSION,
      profile: tightProfile.id,
      fingerprint: 'sha256:' + '0'.repeat(64),
      slots: [],
      nodes,
      state: emptyIface,
      input: emptyIface,
      supplied: emptyIface,
      when: 0,
      writes: [],
      emits: [],
    }
    const envT = { state: empty, input: empty, supplied: empty }
    expect(
      await failureOf(
        Artifact.decodeBundle(
          {
            ...base,
            writes: Array.from({ length: 5 }, (_, i) => ({
              target: ['f' + i],
              kind: 'int',
              absence: { write: 'refused', forms: [] },
              way: 'set',
              value: 0,
            })),
          },
          { env: envT, profile: tightProfile },
        ),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })

    expect(
      await failureOf(
        Artifact.decodeBundle(
          {
            ...base,
            emits: Array.from({ length: 5 }, (_, i) => ({ tag: 'E' + i, fields: [] })),
          },
          { env: envT, profile: tightProfile },
        ),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })

    expect(
      await failureOf(
        Artifact.decodeBundle(
          {
            ...base,
            state: Array.from({ length: 300 }, (_, i) => i),
          },
          { env: envT, profile: tightProfile },
        ),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes' })
  })

  it('rejects oversized Rows.op.id and Rows.calls strings with ArtifactLimitError', async () => {
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [
        { _tag: 'Lit', value: [] },
        { _tag: 'Lit', value: 1 },
        {
          _tag: 'Rows',
          fold: 'reduce',
          over: { _tag: 'List', list: 0 },
          value: 1,
          set: [],
          op: { id: 'r'.repeat(500), version: 1 },
          calls: null,
        },
      ],
    }
    expect(
      await failureOf(
        Artifact.decodeExpr(raw, { env, result: Schema.Unknown, limits: { maxStringLength: 100 } }),
      ),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'string' })
  })

  it('truncates large untrusted Path.read payloads in ArtifactClaimError.detail', async () => {
    const bigClaim = 'q'.repeat(2000)
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Path', segments: ['x'], read: bigClaim }],
    }
    const err = await failureOf(Artifact.decodeExpr(raw, { env, result: Schema.Number }))
    expect(err._tag).toBe('ArtifactClaimError')
    if (err._tag === 'ArtifactClaimError') {
      expect(err.detail.length).toBeLessThan(600)
      expect(err.detail).not.toContain(bigClaim)
    }
  })
})

describe('M1: decodeExpr and decodeForSchema reject excess properties', () => {
  const validLit = {
    codecVersion: Artifact.CODEC_VERSION,
    nodes: [{ _tag: 'Lit', value: 1 }],
  }

  it('rejects excess top-level and node-level properties in decodeExpr', async () => {
    const topExtra = { ...validLit, extraTopLevel: { evil: true } }
    expect(
      await failureOf(Artifact.decodeExpr(topExtra, { env: {}, result: Schema.Number })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    const nodeExtra = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: 1, extraNodeField: 'injected' }],
    }
    expect(
      await failureOf(Artifact.decodeExpr(nodeExtra, { env: {}, result: Schema.Number })),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })
  })

  it('rejects excess properties in decodeForSchema while preserving arbitrary Lit record keys', async () => {
    const nodeExtra = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: 1, extra: true }],
    }
    expect(
      await failureOf(
        Artifact.decodeForSchema(nodeExtra, { schema: Schema.Struct({}), result: Schema.Number }),
      ),
    ).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    const litObj = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Lit', value: { customKey: 42 } }],
    }
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(litObj, { env: {}, result: Schema.Unknown }),
    )
    expect(Path.nodeOf(decoded)).toEqual({ _tag: 'Lit', value: { customKey: 42 } })
  })
})

describe('M2: chooseRead fails closed when canonical fails (no JSON.stringify fallback)', () => {
  it('refuses a Path.read crafted to match JSON.stringify of a non-JSON domain annotation', async () => {
    const BadDomain = Schema.String.annotate({ 'metakit/domain': { a: Number.NaN } })
    const own = await Effect.runPromise(Artifact.schemaInterface(BadDomain))
    // JSON.stringify turns NaN into null; with the old textOf fallback this matched verbatim.
    const forgedRead = JSON.parse(JSON.stringify(own))
    const raw = {
      codecVersion: Artifact.CODEC_VERSION,
      nodes: [{ _tag: 'Path', segments: ['x'], read: forgedRead }],
    }
    const err = await failureOf(
      Artifact.decodeExpr(raw, { env: { x: BadDomain }, result: Schema.String }),
    )
    expect(err).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read' })
    if (err._tag === 'ArtifactClaimError') {
      expect(err.detail).toContain('not canonical JSON')
    }
  })
})

describe('M3: bundleDecode routes Lit through copyLiteral', () => {
  it('handles __proto__ object literal safely without polluting Object.prototype', async () => {
    const raw = {
      _tag: 'Expr',
      codecVersion: Artifact.CODEC_VERSION,
      profile: Language.safeIntK3.id,
      fingerprint: 'sha256:' + '0'.repeat(64),
      slots: [],
      nodes: [{ _tag: 'Lit', value: JSON.parse('{"__proto__":{"polluted":true}}') }],
      node: 0,
    }
    const err = await failureOf(
      Artifact.decodeBundle(raw, { env: {}, profile: Language.safeIntK3 }),
    )
    expect(err).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ reason: 'unsupported-node' }],
    })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
