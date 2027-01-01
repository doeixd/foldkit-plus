/**
 * How deep a literal from outside may nest where its reader's caller raises
 * the limits past what `Expr.lit` takes: a typed refusal, never a throw.
 * `pnpm mutate packages/metakit/test/term-limits.mutations.ts`.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { takeArtifact } from '../src/artifactWire.js'
import * as Node from '../src/node.js'
import * as Path from '../src/path.js'
import { literal, wrap } from '../src/ops/core.js'
import { MOST_NESTED } from '../src/termLimits.js'

const raised = { maxDepth: 1e9, maxNodes: 1e9, maxStringLength: 65_536 }
const options = { env: { n: Schema.Int }, result: Schema.Unknown, limits: raised }

const wire = (nodes: ReadonlyArray<Artifact.ArtifactEntry>): Artifact.PortableArtifact => ({
  codecVersion: Artifact.CODEC_VERSION,
  nodes,
})
const call = (id: string, args: ReadonlyArray<number>): Artifact.ArtifactEntry => ({
  _tag: 'Call',
  op: { _tag: 'Core', id },
  args,
})

const nest = (levels: number): Artifact.PortableLiteral =>
  Array.from({ length: levels }).reduce<Artifact.PortableLiteral>(value => [value], 0)

const refusal = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))

describe('a literal nested as deep as one can be', () => {
  it('is decoded, and `Expr.lit` takes it; one level more is refused by both', async () => {
    const deepest = nest(MOST_NESTED)
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire([{ _tag: 'Lit', value: deepest }]), options),
    )
    expect(literal(deepest)).toEqual(Path.nodeOf(decoded))

    const over = nest(MOST_NESTED + 1)
    const tooDeep = wire([{ _tag: 'Lit', value: over }])
    const limit = { _tag: 'ArtifactLimitError', kind: 'depth', limit: MOST_NESTED }
    expect(await refusal(Artifact.decodeExpr(tooDeep, options))).toMatchObject(limit)
    // The wire copy counts containers from zero. Check it before entry validation can mask it.
    const beyondWire = wire([{ _tag: 'Lit', value: [over] }])
    expect(await refusal(takeArtifact(beyondWire, raised))).toMatchObject({
      ...limit,
      actual: MOST_NESTED + 1,
    })
    // Far past the Schema decoder's stack: refused before that decoder is asked.
    expect(
      await refusal(Artifact.decodeExpr(wire([{ _tag: 'Lit', value: nest(1500) }]), options)),
    ).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'depth', limit: MOST_NESTED })
    expect(() => literal(over)).toThrow(`more than ${MOST_NESTED} deep`)
    // `wrap` takes a deeper one built by hand, which no artifact carries.
    const built = wrap<never, unknown>(Node.Lit({ value: over }))
    expect(await refusal(Artifact.encodeExpr(built, { limits: raised }))).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'depth',
      limit: MOST_NESTED,
    })
  })

  it('bounds the literal alone: a term may be as deep as its reader allows', async () => {
    const nodes: Array<Artifact.ArtifactEntry> = [{ _tag: 'Lit', value: 1 }]
    for (let at = 0; at < 1000; at++) nodes.push(call('num.neg', [at]))
    const term = await Effect.runPromise(Artifact.decodeExpr(wire(nodes), options))
    expect(Node.$is('Call')(Path.nodeOf(term))).toBe(true)
  })
})
