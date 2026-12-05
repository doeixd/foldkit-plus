/**
 * W12 item 38: a hash per node. Row 42's composed term at depths one to five
 * encodes, hashes and bundles; a term hashes alike however it was built; a
 * hash recomputed from a table is the term's; and a term past the bound is
 * refused before the rest of it is walked.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, type Expression } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { wrap } from '../src/build.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Node from '../src/node.js'
import * as Path from '../src/path.js'
import { generate } from './support/generate.js'
import { canonicalText, rootHash } from './support/nodeHash.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

// Row 42: a function with all three contracts, called on its own result `depth` deep. The
// value read is a plain integer, so a bundle's slot can hold it.
const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
const Env = { a: Schema.Int }
const f = Fn.params({ x: Bounded })
  .where(({ x }) => Num.lt(x, 999_000))
  .returns(Bounded)
  .ensures(({ params, result }) => Num.gt(result, params.x))
  .body(({ x }) => Num.add(x, 1))
const nest = (depth: number): Expression<Path.EnvOf<typeof Env>, number> => {
  let term: Expression<Path.EnvOf<typeof Env>, number> = Path.forSchema(Schema.Struct(Env)).a
  for (let d = 0; d < depth; d++) term = f({ x: term })
  return term
}

describe("row 42's term", () => {
  // Row 140's probe: 83, 903, 9,103, 91,103 and 911,103 nodes as a tree; the table holds each once.
  const ceilings = [
    { depth: 1, entries: 46, bytes: 2_600 },
    { depth: 2, entries: 81, bytes: 4_700 },
    { depth: 3, entries: 116, bytes: 6_800 },
    { depth: 4, entries: 151, bytes: 8_900 },
    { depth: 5, entries: 186, bytes: 11_100 },
  ]
  it.each(ceilings)(
    'at depth $depth encodes, hashes and bundles within its ceiling',
    async ({ depth, entries, bytes }) => {
      const term = nest(depth)
      const artifact = await run(Artifact.encodeExpr(term))
      const size = JSON.stringify(artifact).length
      expect(artifact.nodes.length).toBeLessThanOrEqual(entries)
      expect(size).toBeLessThanOrEqual(bytes)
      const hash = await run(Artifact.fingerprint(term))
      expect(hash).toBe(rootHash(artifact))
      const bundle = await run(
        Artifact.encodeExprBundle(term, { env: Env, profile: Language.safeIntK3 }),
      )
      expect(bundle.fingerprint).toBe(hash)
      // A hash recomputed from the bundle's table, by the rule alone, is the term's.
      expect(rootHash({ nodes: bundle.nodes.slice(0, bundle.node + 1) })).toBe(hash)
      expect(
        await run(
          Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), {
            env: Env,
            profile: Language.safeIntK3,
          }),
        ),
      ).toEqual(bundle)
    },
  )
})

/** A copy of `node` sharing no object with it: every visit builds new nodes, and each fold a new binder. */
const unshared = (
  node: Node.Node,
  binders: ReadonlyMap<Node.Binder, Node.Binder> = new Map(),
): Node.Node =>
  Node.$match(node, {
    Lit: ({ value }) => Node.Lit({ value: structuredClone(value) }),
    Path: path =>
      Node.Path({
        segments: [...path.segments],
        ast: path.ast,
        ...(path.bound === undefined ? {} : { bound: binders.get(path.bound) ?? path.bound }),
      }),
    Opaque: opaque => opaque,
    Call: ({ op, args }) => Node.Call({ op, args: args.map(arg => unshared(arg, binders)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond: unshared(cond, binders),
        then: unshared(then, binders),
        otherwise: unshared(otherwise, binders),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: unshared(on, binders),
        cases: cases.map(([label, arm]) => [label, unshared(arm, binders)] as const),
        otherwise: Option.map(otherwise, arm => unshared(arm, binders)),
      }),
    Rows: rows => {
      const binder = Node.binder()
      const inner = new Map(binders).set(rows.binder, binder)
      return Node.Rows({
        ...Node.mapRows(
          rows,
          source => unshared(source, binders),
          part => unshared(part, inner),
        ),
        binder,
      })
    },
  })

describe('identity is of the encoding (row 124 terms)', () => {
  const [first, second] = [generate(124, 60), generate(124, 60)]

  it('two separate builds of one term, and a build that shares objects and one that shares none, have one hash', async () => {
    let compared = 0
    for (const [i, { expr }] of first.entries()) {
      const term = wrap<never, unknown>(expr.node)
      const hash = await run(Effect.result(Artifact.fingerprint(term)))
      if (hash._tag === 'Failure') continue
      expect(await run(Artifact.fingerprint(wrap<never, unknown>(second[i]!.expr.node)))).toBe(
        hash.success,
      )
      expect(await run(Artifact.fingerprint(wrap<never, unknown>(unshared(expr.node))))).toBe(
        hash.success,
      )
      compared++
    }
    expect(compared).toBeGreaterThan(40)
  })
})

describe('a term past the bound', () => {
  it('is refused before the rest of it is walked: 2^40 tree nodes in milliseconds', async () => {
    let term: Expression<Path.EnvOf<typeof Env>, number> = Path.forSchema(Schema.Struct(Env)).a
    for (let i = 0; i < 40; i++) term = Num.add(term, term)
    const started = performance.now()
    const refused = await run(Effect.flip(Artifact.fingerprint(term, { limits: { maxNodes: 20 } })))
    expect(refused).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 20,
      actual: 21,
    })
    expect(performance.now() - started).toBeLessThan(250)
  })

  it('writes each entry as canonical JSON, children by index', async () => {
    const artifact = await run(Artifact.encodeExpr(nest(1)))
    for (const entry of artifact.nodes) expect(JSON.parse(canonicalText(entry))).toEqual(entry)
  })
})
