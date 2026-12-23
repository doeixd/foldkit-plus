import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Expr, Ord, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { tableHashes } from '../src/artifactEntry.js'

const rows = (where: Artifact.ArtifactEntry): Artifact.PortableArtifact => ({
  codecVersion: Artifact.CODEC_VERSION,
  nodes: [
    { _tag: 'Path', segments: ['rows'], read: null },
    where,
    { _tag: 'Rows', fold: 'any', over: { _tag: 'List', list: 0 }, where: 1, set: [] },
  ],
})

it('keeps a bound read apart from a free path of the same segments', async () => {
  const bound = rows({ _tag: 'Path', segments: ['selected'], bound: 0, read: null })
  const free = rows({ _tag: 'Path', segments: ['selected'], read: null })
  const [boundHash, freeHash] = await Effect.runPromise(
    Effect.all([Artifact.fingerprint(bound), Artifact.fingerprint(free)]),
  )
  expect(boundHash).not.toBe(freeHash)
})

it('gives a fold the golden fingerprint of its distance form', async () => {
  expect(
    await Effect.runPromise(
      Artifact.fingerprint(rows({ _tag: 'Path', segments: ['selected'], bound: 0, read: null })),
    ),
  ).toBe('sha256:84781e297391fac7a46ff9f63867e59eeef5cb5fcddaa4b30916689bf71382da')
})

it("writes an artifact's canonical JSON with the keys inside a literal sorted", () => {
  const artifact: Artifact.PortableArtifact = {
    codecVersion: Artifact.CODEC_VERSION,
    nodes: [
      { _tag: 'Path', segments: ['row', 'qty'], read: null },
      { _tag: 'Lit', value: { b: 1, a: 2 } },
      { _tag: 'Call', op: { _tag: 'Core', id: 'ord.gt' }, args: [0, 1] },
    ],
  }
  expect(Artifact.canonicalJson(artifact)).toEqual(
    Result.succeed(
      '{"codecVersion":4,"nodes":[{"_tag":"Path","read":null,"segments":["row","qty"]},{"_tag":"Lit","value":{"a":2,"b":1}},{"_tag":"Call","args":[0,1],"op":{"_tag":"Core","id":"ord.gt"}}]}',
    ),
  )
})

const Item = Schema.Struct({ q: Schema.Int })
const Env = { xs: Schema.Array(Item), ys: Schema.Array(Item) }

it('encodes a closed fold to the same bytes alone and inside another fold', async () => {
  const alone = Expr.in(Env, ({ ys }) => Arr.any(ys, y => Ord.gt(y.q, 0)))
  const inside = Expr.in(Env, ({ xs, ys }) =>
    Arr.every(xs, x =>
      Bool.and(
        Ord.gt(x.q, 0),
        Arr.any(ys, y => Ord.gt(y.q, 0)),
      ),
    ),
  )
  const [one, outer] = await Effect.runPromise(
    Effect.all([Artifact.encodeExpr(alone), Artifact.encodeExpr(inside)]),
  )
  const hashes = Result.getOrThrow(tableHashes(outer.nodes))
  expect(hashes).toContain(await Effect.runPromise(Artifact.fingerprint(alone)))
  expect(hashes).toContain(await Effect.runPromise(Artifact.fingerprint(one)))
})

it('writes a read of an outer element as its distance, and decodes it to the same values', async () => {
  const expr = Expr.in(Env, ({ xs, ys }) => Arr.every(xs, x => Arr.any(ys, y => Ord.gt(y.q, x.q))))
  const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
  const text = JSON.stringify(encoded.nodes)
  expect(text).toContain('{"_tag":"Path","segments":["q"],"bound":0,')
  expect(text).toContain('{"_tag":"Path","segments":["q"],"bound":1,')
  const decoded = await Effect.runPromise(
    Artifact.decodeExpr(encoded, { env: Env, result: Schema.Boolean }),
  )
  for (const env of [
    { xs: [{ q: 1 }], ys: [{ q: 2 }] },
    { xs: [{ q: 1 }, { q: 3 }], ys: [{ q: 2 }] },
    { xs: [], ys: [] },
  ]) {
    expect(Expr.eval(decoded, env)).toBe(Expr.eval(expr, env))
  }
})

it('refuses a bound read past the folds it is inside, by name', async () => {
  const error = await Effect.runPromise(
    Effect.flip(
      Artifact.decodeExpr(rows({ _tag: 'Path', segments: ['selected'], bound: 1, read: null }), {
        env: { rows: Schema.Array(Schema.Struct({ selected: Schema.Boolean })) },
        result: Schema.Boolean,
      }),
    ),
  )
  expect(error).toMatchObject({
    phase: 'scope',
    detail: 'path "selected" reads the element of the fold 1 out, past the 1 it is inside',
  })
})

it("writes no node's label, given or left out", async () => {
  const wire = (expr: Expr.Expr<never, unknown>) =>
    Effect.runPromise(Effect.map(Artifact.encodeExpr(expr), artifact => JSON.stringify(artifact)))
  const plain = Ord.gt(Expr.lit(2), 1)
  const golden =
    '{"codecVersion":4,"nodes":[{"_tag":"Lit","value":2},{"_tag":"Lit","value":1},{"_tag":"Call","op":{"_tag":"Core","id":"ord.gt"},"args":[0,1]}]}'
  expect(await wire(plain)).toBe(golden)
  expect(await wire(Transition.label(plain, 'more than one'))).toBe(golden)
})
