import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Expr, Ord } from '../src/index.js'
import * as Artifact from '../src/artifact.js'

const rows = (where: Artifact.PortableNode): Artifact.PortableArtifactV1 => ({
  codecVersion: 1,
  node: {
    _tag: 'Rows',
    fold: 'any',
    over: { _tag: 'List', list: { _tag: 'Path', segments: ['rows'] } },
    where,
    set: [],
  },
  requiredOps: [],
})

it('keeps a bound read apart from a free path of the same segments, and a free head starting with $ as it is', async () => {
  const bound = rows({ _tag: 'Path', segments: ['selected'], bound: 0 })
  const free = rows({ _tag: 'Path', segments: ['selected'] })
  expect(Artifact.canonicalizeNode(bound.node)).toEqual(bound.node)
  const dollar = rows({ _tag: 'Path', segments: ['$r0', 'selected'] })
  expect(Artifact.canonicalizeNode(dollar.node)).toEqual(dollar.node)
  const [boundHash, freeHash] = await Effect.runPromise(
    Effect.all([Artifact.fingerprint(bound), Artifact.fingerprint(free)]),
  )
  expect(boundHash).not.toBe(freeHash)
})

it('gives a fold the golden fingerprint of its distance form', async () => {
  expect(
    await Effect.runPromise(
      Artifact.fingerprint(rows({ _tag: 'Path', segments: ['selected'], bound: 0 })),
    ),
  ).toBe('sha256:b75db59be3fbaf7932850db8c7d3b1a533803e2368bde6ffa6b33d0d848a328b')
})

it('writes a term with no fold as it did before binders were identities', () => {
  const artifact: Artifact.PortableArtifactV1 = {
    codecVersion: 1,
    node: {
      _tag: 'Call',
      op: { _tag: 'Core', id: 'ord.gt' },
      args: [
        { _tag: 'Path', segments: ['row', 'qty'] },
        { _tag: 'Lit', value: { b: 1, a: 2 } },
      ],
    },
    requiredOps: [{ _tag: 'Core', id: 'ord.gt' }],
  }
  expect(Artifact.canonicalJson(artifact)).toEqual(
    Result.succeed(
      '{"codecVersion":1,"node":{"_tag":"Call","args":[{"_tag":"Path","segments":["row","qty"]},{"_tag":"Lit","value":{"a":2,"b":1}}],"op":{"_tag":"Core","id":"ord.gt"}},"requiredOps":[{"_tag":"Core","id":"ord.gt"}]}',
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
  if (outer.node._tag !== 'Rows' || outer.node.where?._tag !== 'Call') {
    throw new Error('expected a fold whose test is a call')
  }
  const sub = outer.node.where.args[1]!
  expect(sub).toEqual(one.node)
  expect(Artifact.canonicalJson({ ...one, node: sub })).toEqual(Artifact.canonicalJson(one))
})

it('writes a read of an outer element as its distance, and decodes it to the same values', async () => {
  const expr = Expr.in(Env, ({ xs, ys }) => Arr.every(xs, x => Arr.any(ys, y => Ord.gt(y.q, x.q))))
  const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
  expect(JSON.stringify(encoded.node)).toContain(
    '"args":[{"_tag":"Path","segments":["q"],"bound":0},{"_tag":"Path","segments":["q"],"bound":1}]',
  )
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
      Artifact.decodeExpr(rows({ _tag: 'Path', segments: ['selected'], bound: 1 }), {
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
