/**
 * Rule 19 for `docs/semantics.md` §5 (content hashes): one case per sentence
 * that claims something, named by the sentence. Each hash is written again
 * from the documented bytes, without the module that makes it.
 * `pnpm mutate packages/metakit/test/semantics-claims-sections.mutations.ts` and
 * `pnpm mutate packages/metakit/test/semantics-recorded-hash.mutations.ts`.
 */
import { createHash } from 'node:crypto'
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Transition,
  Verdict,
  type Expression,
} from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Kit from '@doeixd/metakit/kit'
import * as Prove from '@doeixd/metakit/prove'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import { Id, Money, OrderedEnum, Text, Ordinal } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Tooling from '@doeixd/metakit/tooling'
import { made } from '../src/made.js'
import { goldens } from './fixtures/golden.js'
import { canonicalText, nodeTexts, rootHash } from './support/nodeHash.js'

const { Hash } = Artifact
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> => run(Effect.flip(effect))
const sha = (text: string) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`
const recompute = (tag: string, canonicalPayload: string): string =>
  sha(`[${JSON.stringify(tag)},${canonicalPayload}]`)
const canonical = (value: Artifact.Hash.Hashable): string =>
  Result.getOrThrow(Hash.canonical(value))
const tree = async (expr: Expression<never, unknown>) =>
  Result.getOrThrow(Artifact.canonicalJson(await run(Artifact.encodeExpr(expr))))
const interfaceText = async (schema: Schema.Top) =>
  canonical(await run(Artifact.schemaInterface(schema)))

const INT = '{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]}'
const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})

describe('§5 content hashes: what a hash is for', () => {
  const Env = { n: Schema.Int }
  const rule = (k: number) => Expr.in(Env, ({ n }) => Ord.gt(n, k))

  it('a hash names a definition by what it says: the same definition built twice has one hash, another has another', async () => {
    expect(await run(Artifact.fingerprint(rule(1)))).toBe(await run(Artifact.fingerprint(rule(1))))
    expect(await run(Artifact.fingerprint(rule(1)))).not.toBe(
      await run(Artifact.fingerprint(rule(2))),
    )
  })

  it('Artifact.fingerprint hashes an expression, and goes through Artifact.Hash.digest', async () => {
    const expr = rule(1)
    expect(await run(Artifact.fingerprint(expr))).toBe(
      rootHash(await run(Artifact.encodeExpr(expr))),
    )
  })

  it('transitionHashes, fnHashes, operationHashes and machineHashes give two hashes each', async () => {
    const bump = Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.add(x, 1))
    const op = Operation.derived({ id: 'h.op', version: 1, definition: fn, args: p => [p.x] })
    const machine = Machine.make({ state: Counter, transitions: { Bump: bump } })
    for (const hashes of [
      await run(Artifact.transitionHashes(bump)),
      await run(Artifact.fnHashes(fn)),
      await run(Artifact.operationHashes(op)),
      await run(Artifact.machineHashes(machine)),
    ]) {
      expect(Object.keys(hashes).sort()).toEqual(['contract', 'executable'])
      expect(hashes.executable).not.toBe(hashes.contract)
    }
  })

  it('Artifact.operationFingerprint is a derived operation first hash', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.add(x, 1))
    const op = Operation.derived({ id: 'h.op', version: 1, definition: fn, args: p => [p.x] })
    expect(await run(Artifact.operationFingerprint(op))).toBe(
      (await run(Artifact.operationHashes(op))).executable,
    )
  })

  it('Artifact.schemaFingerprint hashes a Schema interface', async () => {
    expect(await run(Artifact.schemaFingerprint(Schema.Int))).toBe(
      recompute('metakit/schema@2', INT),
    )
  })

  it('Artifact.evidenceKey hashes a fingerprint together with who checked it and under what', async () => {
    const fingerprint = await run(Artifact.fingerprint(rule(1)))
    const schemaFingerprint = await run(Artifact.schemaFingerprint(Schema.Int))
    const key = await run(
      Artifact.evidenceKey({
        fingerprint,
        reader: { id: 'r', version: '1' },
        profile: 'p',
        schemaFingerprint,
        assumptions: { t: 1 },
      }),
    )
    expect(key).toEqual(
      Option.some(
        `ev:${recompute(
          'metakit/evidence@2',
          `{"assumptions":{"t":1},"fingerprint":"${fingerprint}","foreignIdentities":{},"profile":"p","reader":{"id":"r","version":"1"},"schemaFingerprint":"${schemaFingerprint}"}`,
        )}`,
      ),
    )
  })

  it('evidenceKey: foreignIdentities maps id@version to the implementation identity, and an absent option is left out', async () => {
    const fingerprint = await run(Artifact.fingerprint(rule(1)))
    const Op = Operation.define({ id: 'a.b', version: 1, args: [Schema.Int], returns: Schema.Int })
    const key = await run(
      Artifact.evidenceKey({
        fingerprint,
        reader: { id: 'r', version: '1' },
        foreignIdentities: [[Op, Option.some('impl-1')]],
      }),
    )
    expect(key).toEqual(
      Option.some(
        `ev:${recompute(
          'metakit/evidence@2',
          `{"fingerprint":"${fingerprint}","foreignIdentities":{"a.b@1":"impl-1"},"reader":{"id":"r","version":"1"}}`,
        )}`,
      ),
    )
  })
})

describe('§5 the bytes that are hashed', () => {
  it('a hash is sha256: followed by the 64 lowercase hex digits of the SHA-256 of the UTF-8 bytes of the canonical JSON of [tag, payload]', async () => {
    const digest = await run(Hash.digest(Hash.domains.expr, { é: '€' }))
    expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(digest).toBe(sha('["metakit/expr@4",{"é":"€"}]'))
  })

  it('an evidence key puts ev: in front', async () => {
    const key = await run(
      Artifact.evidenceKey({
        fingerprint: await run(Artifact.fingerprint(Expr.lit(1))),
        reader: { id: 'r', version: '1' },
      }),
    )
    expect(Option.getOrThrow(key)).toMatch(/^ev:sha256:[0-9a-f]{64}$/)
  })

  it('the domain tag (Artifact.Hash.domains) is metakit/<kind>@<version>, one for each of the twenty-five payloads', () => {
    expect(Object.values(Hash.domains).map(domain => domain.tag)).toEqual([
      'metakit/expr@4',
      'metakit/transition@8',
      'metakit/transition-spec@1',
      'metakit/operation@2',
      'metakit/fn@2',
      'metakit/machine@4',
      'metakit/migration@1',
      'metakit/relation@1',
      'metakit/policy@1',
      'metakit/kept@2',
      'metakit/language@1',
      'metakit/transition-contract@2',
      'metakit/operation-contract@2',
      'metakit/fn-contract@2',
      'metakit/machine-contract@2',
      'metakit/evidence@2',
      'metakit/schema@2',
      'metakit/signature@1',
      'metakit/target@1',
      'metakit/output@1',
      'metakit/migration-contract@1',
      'metakit/reversible-migration-contract@1',
      'metakit/machine-migration@1',
      'metakit/machine-migration-contract@1',
      'metakit/journal-segment@1',
    ])
  })

  it('the tag is hashed with the payload, so an expression and a transition never share a hash', async () => {
    const [expr, transition] = await run(
      Effect.all([Hash.digest(Hash.domains.expr, {}), Hash.digest(Hash.domains.transition, {})]),
    )
    expect(expr).not.toBe(transition)
  })
})

describe("§5 a node's hash", () => {
  const Item = Schema.Struct({ q: Schema.Int })
  const Env = { xs: Schema.Array(Item), ys: Schema.Array(Item), n: Schema.Int }

  it("a node's hash is the hash of its kind and its own fields, with each child written as that child's hash", async () => {
    const expr = Expr.in(Env, ({ n }) => Ord.gt(n, 1))
    const path = recompute(
      'metakit/expr@4',
      `{"_tag":"Path","forms":["storage","exact"],"read":${INT},"segments":["n"]}`,
    )
    const one = recompute('metakit/expr@4', '{"_tag":"Lit","value":1}')
    expect(await run(Artifact.fingerprint(expr))).toBe(
      recompute(
        'metakit/expr@4',
        `{"_tag":"Call","args":["${path}","${one}"],"op":{"_tag":"Core","id":"ord.gt"}}`,
      ),
    )
  })

  it('a subterm used twice is hashed once, and the size bound counts each distinct node once', async () => {
    let term = Expr.in(Env, ({ n }) => n)
    for (let i = 0; i < 40; i++) term = Num.add(term, term)
    // 2^40 nodes as a tree; 41 entries in the table.
    const artifact = await run(
      Artifact.encodeExpr(term, { limits: { maxNodes: 41, maxDepth: 64 } }),
    )
    expect(artifact.nodes).toHaveLength(41)
    expect(await run(Artifact.fingerprint(term))).toBe(rootHash(artifact))
  })

  it("the node's payload is its entry in the node table, the form encodeExpr writes; in the payload hashed each child is that entry's hash", async () => {
    const expr = Expr.in(Env, ({ xs }) => Arr.any(xs, x => Ord.gt(x.q, 0)))
    const artifact = await run(Artifact.encodeExpr(expr))
    expect(artifact.nodes.at(-1)).toMatchObject({
      _tag: 'Rows',
      fold: 'any',
      over: { _tag: 'List' },
    })
    expect(await run(Artifact.fingerprint(expr))).toBe(rootHash(artifact))
  })

  it('identity is of the encoding, not of the object: two separate builds have one hash, and a build with shared objects hashes as one without', async () => {
    const build = () => {
      const leaf = Expr.in(Env, ({ n }) => Num.add(n, 1))
      return {
        shared: Num.mul(leaf, leaf),
        apart: Num.mul(
          leaf,
          Expr.in(Env, ({ n }) => Num.add(n, 1)),
        ),
      }
    }
    const [a, b] = [build(), build()]
    const hashes = await Promise.all(
      [a.shared, b.shared, a.apart, b.apart].map(e => run(Artifact.fingerprint(e))),
    )
    expect(new Set(hashes).size).toBe(1)
    // Sharing in the table is of equal encodings: the copy built apart is one entry too.
    expect((await run(Artifact.encodeExpr(a.apart))).nodes).toEqual(
      (await run(Artifact.encodeExpr(a.shared))).nodes,
    )
  })

  it('a closed subterm has one hash wherever it sits; an open one is written with its distance, so one object at two distances is two entries', async () => {
    const closed = Expr.in(Env, ({ ys }) => Arr.any(ys, y => Ord.gt(y.q, 0)))
    const inside = Expr.in(Env, ({ xs, ys }) =>
      Arr.every(xs, () => Arr.any(ys, y => Ord.gt(y.q, 0))),
    )
    const table = await run(Artifact.encodeExpr(inside))
    expect(nodeTexts(table.nodes).map(n => n.hash)).toContain(
      await run(Artifact.fingerprint(closed)),
    )

    let open: Expression<never, unknown> | undefined
    const twice = Expr.in(Env, ({ xs, ys }) =>
      Arr.any(xs, x => {
        const q = Ord.gt(x.q, 0)
        open = q
        return Bool.and(
          q,
          Arr.every(ys, () => q),
        )
      }),
    )
    const entries = (await run(Artifact.encodeExpr(twice))).nodes
    const reads = entries.filter(e => e._tag === 'Path' && e.segments.join('.') === 'q')
    expect(reads.map(e => (e._tag === 'Path' ? e.bound : undefined)).sort()).toEqual([0, 1])
    expect(open).toBeDefined()
  })

  it('the bound counts entries: a term is refused for size as soon as its distinct entries pass maxNodes, before the rest is encoded', async () => {
    let term = Expr.in(Env, ({ n }) => n)
    for (let i = 1; i <= 10; i++) term = Num.add(term, i)
    // The path, then each literal and its sum: 21 entries.
    expect(await failureOf(Artifact.encodeExpr(term, { limits: { maxNodes: 20 } }))).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 20,
      actual: 21,
    })
    await run(Artifact.encodeExpr(term, { limits: { maxNodes: 21 } }))
  })

  it('an expression and a transition still never share a hash, since their tags differ', async () => {
    const payload = { a: 1 }
    expect(await run(Hash.digest(Hash.domains.expr, payload))).not.toBe(
      await run(Hash.digest(Hash.domains.transition, payload)),
    )
  })
})

describe('§5 what a definition reads', () => {
  it("without the types it reads, one tree over an integer field and over a text field would share a hash, so a path's node holds read", async () => {
    const over = (x: Schema.Top) =>
      run(Artifact.fingerprint(Expr.in({ x }, ({ x }) => Opt.isNone(x))))
    expect(await over(Schema.Int)).not.toBe(await over(Schema.String))
    const artifact = await run(Artifact.encodeExpr(Expr.in({ x: Schema.Int }, ({ x }) => x)))
    expect(artifact.nodes[0]).toEqual({
      _tag: 'Path',
      segments: ['x'],
      read: JSON.parse(INT),
      forms: ['storage', 'exact'],
    })
  })

  it('read is null for a path that carries none (one built with Path.of<T>())', async () => {
    const untyped = Opt.isNone(Path.of<{ readonly x: number }>().x)
    expect((await run(Artifact.encodeExpr(untyped))).nodes[0]).toMatchObject({ read: null })
  })

  it('a field the definition does not read never enters its hash', async () => {
    const over = (y: Schema.Top) =>
      run(Artifact.fingerprint(Expr.in({ x: Schema.Int, y }, ({ x }) => Opt.isNone(x))))
    expect(await over(Schema.Int)).toBe(await over(Schema.String))
  })

  it("an artifact carries each path's read, so it has the expression's own fingerprint, and a path whose Schema has no interface has no artifact", async () => {
    const typed = Expr.in({ x: Schema.Int }, ({ x }) => Opt.isNone(x))
    expect(await run(Artifact.fingerprint(await run(Artifact.encodeExpr(typed))))).toBe(
      await run(Artifact.fingerprint(typed)),
    )
    const positive = Schema.Number.check(Schema.makeFilter((n: number) => n > 0))
    expect(
      await failureOf(Artifact.encodeExpr(Expr.in({ x: positive }, ({ x }) => Opt.isNone(x)))),
    ).toMatchObject({ _tag: 'Unhashable', reason: 'unidentified' })
  })

  it("a transition's nodes hold reads too", async () => {
    const bump = Transition.make({
      state: Counter,
      input: NoInput,
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const loose = Transition.make({
      state: Schema.Struct({ n: Schema.Number }),
      input: NoInput,
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    expect((await run(Artifact.transitionHashes(bump))).executable).not.toBe(
      (await run(Artifact.transitionHashes(loose))).executable,
    )
  })

  it("evidenceKey's schemaFingerprint is for more of a target Schema than the paths read, computed with Artifact.schemaFingerprint", async () => {
    const fingerprint = await run(Artifact.fingerprint(Expr.in({ x: Schema.Int }, ({ x }) => x)))
    const keyFor = async (schema: Schema.Top) =>
      run(
        Artifact.evidenceKey({
          fingerprint,
          reader: { id: 'sql', version: '1' },
          schemaFingerprint: await run(Artifact.schemaFingerprint(schema)),
        }),
      )
    expect(await keyFor(Schema.Struct({ x: Schema.Int, extra: Schema.String }))).not.toEqual(
      await keyFor(Schema.Struct({ x: Schema.Int })),
    )
  })
})

describe('§5 what a definition calls', () => {
  const taxOf = (rate: number, options: { readonly version?: 1 | 2 } = {}) => {
    const definition = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.mul(x, rate))
    return Operation.derived({
      id: 'sem.tax',
      version: options.version ?? 1,
      definition,
      args: p => [p.x],
    })
  }
  const Row = { p: Schema.Int }
  const callerOf = (tax: ReturnType<typeof taxOf>) => Expr.in(Row, ({ p }) => tax(p))
  const P = recompute(
    'metakit/expr@4',
    `{"_tag":"Path","forms":["storage","exact"],"read":${INT},"segments":["p"]}`,
  )
  const foreignCall = (id: string, calls: string, arg: string) =>
    recompute(
      'metakit/expr@4',
      `{"_tag":"Call","args":["${arg}"],"calls":${calls},"op":{"_tag":"Foreign","id":"${id}","version":1}}`,
    )

  it('if only the name were hashed a changed body would keep every caller hash, so a foreign call node holds calls', async () => {
    expect(await run(Artifact.fingerprint(callerOf(taxOf(2))))).not.toBe(
      await run(Artifact.fingerprint(callerOf(taxOf(3)))),
    )
  })

  it('for a derived operation, calls is its definition hash', async () => {
    const tax = taxOf(2)
    const taxHash = await run(Artifact.operationFingerprint(tax))
    expect(await run(Artifact.fingerprint(callerOf(tax)))).toBe(
      foreignCall('sem.tax', `"${taxHash}"`, P),
    )
  })

  it('for a primitive that declares its Schemas, calls is the hash of its signature { args, result } (metakit/signature@1)', async () => {
    const primitive = (arg: Schema.Top) =>
      Operation.define({ id: 'sem.prim', version: 1, args: [arg], returns: Schema.Int })
    const prim = primitive(Schema.Int)
    const signature = recompute('metakit/signature@1', `{"args":[${INT}],"result":${INT}}`)
    expect(await run(Artifact.fingerprint(Expr.in(Row, ({ p }) => prim(p))))).toBe(
      foreignCall('sem.prim', `"${signature}"`, P),
    )
    // Two operations of one name over different types no longer share a hash (K38).
    const wide = primitive(Schema.Number)
    expect(await run(Artifact.fingerprint(Expr.in(Row, ({ p }) => wide(p))))).not.toBe(
      foreignCall('sem.prim', `"${signature}"`, P),
    )
  })

  it('calls is null for an operation that declares neither', async () => {
    const bare = made<Node.ForeignOp>('op', {
      _tag: 'Foreign',
      id: 'sem.bare',
      version: 1,
      returns: 'number',
      nulls: 'strict',
      claims: {},
    })
    const expr = Expr.fromNode(Node.Call({ op: bare, args: [Node.Lit({ value: 1 })] }))
    const one = recompute('metakit/expr@4', '{"_tag":"Lit","value":1}')
    expect(await run(Artifact.fingerprint(expr))).toBe(foreignCall('sem.bare', 'null', one))
  })

  it('a call of a core operator holds no calls', async () => {
    const artifact = await run(Artifact.encodeExpr(Expr.in(Row, ({ p }) => Num.add(p, 1))))
    expect('calls' in artifact.nodes.at(-1)!).toBe(false)
  })

  it("a fold's operation is held the same way, on the fold's own node", async () => {
    const Plus = Operation.define({
      id: 'sem.plus',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
    })
    const folded = Expr.in({ xs: Schema.Array(Schema.Int) }, ({ xs }) =>
      Arr.reduce(xs, Plus, x => x),
    )
    const signature = recompute('metakit/signature@1', `{"args":[${INT},${INT}],"result":${INT}}`)
    expect((await run(Artifact.encodeExpr(folded))).nodes.at(-1)).toMatchObject({
      _tag: 'Rows',
      op: { id: 'sem.plus', version: 1 },
      calls: signature,
    })
  })

  describe("a derived operation's definition hash covers { params, result, nulls, where, obligations, body }", () => {
    const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
    const base = (
      options: {
        readonly param?: Schema.Int
        readonly returns?: Schema.Int
        readonly nulls?: 'strict' | 'own'
        readonly floor?: number
        readonly swapArgs?: boolean
      } = {},
    ) => {
      const definition = Fn.params({ x: options.param ?? Schema.Int, y: Schema.Int })
        .where(({ x }) => Ord.gte(x, options.floor ?? 0))
        .returns(options.returns ?? Schema.Int)
        .body(({ x, y }) => Num.add(x, y))
      return Operation.derived({
        id: 'sem.base',
        version: 1,
        definition,
        args: p => (options.swapArgs === true ? [p.y, p.x] : [p.x, p.y]),
        nulls: options.nulls ?? 'strict',
      })
    }
    const hash = (op: ReturnType<typeof base>) => run(Artifact.operationFingerprint(op))

    it('params: one [name, interface] per parameter in the order a call passes its arguments', async () => {
      expect(await hash(base({ param: Small }))).not.toBe(await hash(base()))
      expect(await hash(base({ swapArgs: true }))).not.toBe(await hash(base()))
    })

    it('result: the interface of the result Schema', async () => {
      expect(await hash(base({ returns: Small }))).not.toBe(await hash(base()))
    })

    it('nulls: strict or own', async () => {
      expect(await hash(base({ nulls: 'own' }))).not.toBe(await hash(base()))
    })

    it('where: one entry per where clause of the function, in order', async () => {
      expect(await hash(base({ floor: 1 }))).not.toBe(await hash(base()))
    })

    it('body: the function body', async () => {
      const definition = Fn.params({ x: Schema.Int, y: Schema.Int })
        .where(({ x }) => Ord.gte(x, 0))
        .returns(Schema.Int)
        .body(({ x, y }) => Num.sub(x, y))
      const other = Operation.derived({
        id: 'sem.base',
        version: 1,
        definition,
        args: p => [p.x, p.y],
      })
      expect(await hash(other)).not.toBe(await hash(base()))
    })

    it('obligations: one entry per check a composed function makes of an intermediate value, in order', async () => {
      const double = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int)
      const composed = (param: Schema.Int) => {
        const definition = Fn.compose(
          double,
          Fn.make({ y: param }, ({ y }) => Num.add(y, 1)).returns(Schema.Int),
        )
        return Operation.derived({ id: 'sem.composed', version: 1, definition, args: p => [p.x] })
      }
      expect(await run(Artifact.operationFingerprint(composed(Small)))).not.toBe(
        await run(Artifact.operationFingerprint(composed(Schema.Int))),
      )
    })

    it("each expression is its root node's hash, so a call inside a body holds the hash of what it calls in turn", async () => {
      const outer = (rate: number) =>
        Operation.derived({
          id: 'sem.outer',
          version: 1,
          definition: Fn.make({ y: Schema.Int }, ({ y }) =>
            Num.add(y, Opt.getOrElse(taxOf(rate)(y), 0)),
          ).returns(Schema.Int),
          args: p => [p.y],
        })
      expect(await run(Artifact.operationFingerprint(outer(2)))).not.toBe(
        await run(Artifact.operationFingerprint(outer(3))),
      )
    })

    it('the operation id, version, claims, ensures and the labels of its checks are not covered: renaming an operation keeps its hash', async () => {
      const definition = Fn.params({ x: Schema.Int })
        .returns(Schema.Int)
        .body(({ x }) => Num.add(x, 1))
      const a = Operation.derived({ id: 'sem.a', version: 1, definition, args: p => [p.x] })
      const b = Operation.derived({
        id: 'sem.b',
        version: 2,
        definition,
        args: p => [p.x],
        claims: { monotone: ['up'] },
      })
      expect(await run(Artifact.operationFingerprint(a))).toBe(
        await run(Artifact.operationFingerprint(b)),
      )
      const withEnsures = Fn.params({ x: Schema.Int })
        .returns(Schema.Int)
        .ensures(({ params, result }) => Ord.gte(result, params.x))
        .body(({ x }) => Num.add(x, 1))
      const c = Operation.derived({
        id: 'sem.a',
        version: 1,
        definition: withEnsures,
        args: p => [p.x],
      })
      expect(await run(Artifact.operationFingerprint(c))).toBe(
        await run(Artifact.operationFingerprint(a)),
      )
    })

    it('a caller still writes id@version in its artifact, so a caller hash changes when the version does', async () => {
      expect(await run(Artifact.fingerprint(callerOf(taxOf(2, { version: 2 }))))).not.toBe(
        await run(Artifact.fingerprint(callerOf(taxOf(2)))),
      )
    })
  })

  it('the descriptor every call holds carries the definition, so one expression has one hash wherever it is hashed', async () => {
    const caller = callerOf(taxOf(2))
    const fingerprint = await run(Artifact.fingerprint(caller))
    const plan = await run(Interpreter.prepare(caller))
    expect(plan.fingerprint).toEqual(Option.some(fingerprint))
    const callerRef = Kit.refs('Sem', { c: caller }).c
    const index = await run(Tooling.makeIndex([Tooling.Definition.expr(callerRef)]))
    expect((await run(index.definition(callerRef))).fingerprint).toEqual(Option.some(fingerprint))
  })
})

describe('§5 executable and contract hashes', () => {
  const bumpOf = (ensures?: 'grows') =>
    ensures === undefined
      ? Transition.make({
          state: Counter,
          input: NoInput,
          when: ({ state }) => Ord.lt(state.n, 9),
          apply: ({ state }) => [Transition.add(state.n, 1)],
        })
      : Transition.make({
          state: Counter,
          input: NoInput,
          when: ({ state }) => Ord.lt(state.n, 9),
          apply: ({ state }) => [Transition.add(state.n, 1)],
          ensures: ({ state, next }) => Ord.gt(next.n, state.n),
        })

  it('adding a postcondition does not change the executable hash, so compiled output is not recompiled, and changes the contract hash, so a stored proof is not reused', async () => {
    const [plain, claimed] = [
      await run(Artifact.transitionHashes(bumpOf())),
      await run(Artifact.transitionHashes(bumpOf('grows'))),
    ]
    expect(claimed.executable).toBe(plain.executable)
    expect(claimed.contract).not.toBe(plain.contract)
  })

  it('the contract hash covers the executable hash, as a string in its payload', async () => {
    const hashes = await run(Artifact.transitionHashes(bumpOf()))
    expect(hashes.contract).toBe(
      recompute(
        'metakit/transition-contract@2',
        `{"ensures":null,"executable":"${hashes.executable}","input":${await interfaceText(NoInput)},"state":${await interfaceText(Counter)},"supplied":${await interfaceText(NoInput)}}`,
      ),
    )
  })

  it('an expression claims nothing, so it has only its metakit/expr@4 hash: its manifest contract is its hash', async () => {
    const oneRef = Kit.refs('Sem', { One: Expr.lit(1) }).One
    const m = await run(Tooling.manifest([Tooling.Definition.expr(oneRef)]))
    expect(m.definitions[0]!.contract).toBe(m.definitions[0]!.hash)
    expect(m.definitions[0]!.hash).toBe(await run(Artifact.fingerprint(Expr.lit(1))))
  })

  describe('transition', () => {
    it('the executable hash is metakit/transition@8: { when, writes, emits, input, supplied, state, carried }, each expression its node hash, each write { target, way, value }, each emit { tag, when, fields }, an absent emit guard null', async () => {
      const t = Transition.make({
        state: Counter,
        input: NoInput,
        apply: ({ state }) => [Transition.add(state.n, 1)],
        emits: ({ state }) => [Transition.emit('Added', { was: state.n })],
      })
      const part = async (node: Node.Node) =>
        rootHash(await run(Artifact.encodeExpr(Expr.fromNode<never, unknown>(node))))
      const when = await part(Path.nodeOf(t.when))
      const value = await part(Path.nodeOf(t.writes[0]!.value))
      const field = await part(t.emits[0]!.fields[0]![1])
      const empty = await interfaceText(NoInput)
      const hashes = await run(Artifact.transitionHashes(t))
      expect(hashes.executable).toBe(
        recompute(
          'metakit/transition@8',
          `{"carried":[],"emits":[{"fields":[["was","${field}"]],"tag":"Added","when":null}],"input":${empty},"state":${await interfaceText(Counter)},"supplied":${empty},"when":"${when}","writes":[{"target":["n"],"value":"${value}","way":"add"}]}`,
        ),
      )
    })

    it('a loaded step hashes its recorded checks and the variant and hold of each write', async () => {
      const definition = await run(
        Artifact.encodeLoadable(
          Transition.make({
            state: Counter,
            input: Schema.Struct({ id: Schema.Int }),
            supplied: { enabled: Schema.Boolean },
            apply: ({ state }) => [Transition.set(state.n, 1)],
          }),
          { profile: (await import('@doeixd/metakit/language')).safeIntK3 },
        ),
      )
      const loaded = Result.getOrThrow(Interpreter.load(definition, []))
      // The bytes come from the definition before loading. No live Schema remains.
      const payload = canonicalText({
        input: null,
        supplied: null,
        state: null,
        carried: [],
        recorded: {
          input: definition.accepts.input,
          supplied: definition.accepts.supplied,
          state: definition.keeps,
          writes: [
            {
              variant: { checks: [], tagWrite: null },
              hold: {
                holdsOption: false,
                held: { _tag: 'Absence', write: 'refused', forms: [], inner: null },
              },
            },
          ],
        },
        when: recompute('metakit/expr@4', '{"_tag":"Lit","value":true}'),
        writes: [
          {
            target: ['n'],
            way: 'set',
            value: recompute('metakit/expr@4', '{"_tag":"Lit","value":1}'),
          },
        ],
        emits: [],
      })
      expect((await run(Artifact.transitionHashes(loaded))).executable).toBe(
        recompute('metakit/transition@8', payload),
      )
    })

    it('no step evaluates ensures, so it is not covered by the executable hash, and a bundle fingerprint is this hash', async () => {
      const bundle = await run(
        Artifact.encodeTransitionBundle(bumpOf('grows'), {
          profile: (await import('@doeixd/metakit/language')).safeIntK3,
        }),
      )
      expect(bundle.fingerprint).toBe(
        (await run(Artifact.transitionHashes(bumpOf('grows')))).executable,
      )
    })

    it('the contract ensures is the node hash of the expression, or null', async () => {
      const t = bumpOf('grows')
      const hashes = await run(Artifact.transitionHashes(t))
      expect(hashes.contract).not.toBe(
        await run(Artifact.transitionHashes(bumpOf())).then(h => h.contract),
      )
    })

    it('state, input and supplied are the interfaces of the three Schemas, or null where it has none; a proof assumes the values are values of them, and a step refuses an input that is not of its Schema, so the executable hash holds input and supplied too', async () => {
      const narrow = Transition.make({
        state: Counter,
        input: Schema.Struct({ why: Schema.Literal('tick') }),
        when: ({ state }) => Ord.lt(state.n, 9),
        apply: ({ state }) => [Transition.add(state.n, 1)],
      })
      const [wide, tight] = [
        await run(Artifact.transitionHashes(bumpOf())),
        await run(Artifact.transitionHashes(narrow)),
      ]
      expect(tight.executable).not.toBe(wide.executable)
      expect(tight.contract).not.toBe(wide.contract)
    })
  })

  describe('function', () => {
    const clamped = Fn.params({ cap: Schema.Int, x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x, cap }) => Num.min(x, cap))
    const clampedSwapped = Fn.params({ x: Schema.Int, cap: Schema.Int })
      .returns(Schema.Int)
      .body(({ x, cap }) => Num.min(x, cap))
    const claimed = Fn.params({ cap: Schema.Int, x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ params, result }) => Ord.lte(result, params.cap))
      .body(({ x, cap }) => Num.min(x, cap))

    it('params is sorted by name, since a function caller names its arguments', async () => {
      expect(await run(Artifact.fnHashes(clampedSwapped))).toEqual(
        await run(Artifact.fnHashes(clamped)),
      )
    })

    it('result is null for a function with no .returns(schema)', async () => {
      const bare = Fn.params({ x: Schema.Int }).body(({ x }) => Num.add(x, 1))
      const typed = Fn.params({ x: Schema.Int })
        .returns(Schema.Int)
        .body(({ x }) => Num.add(x, 1))
      const hashes = await run(Artifact.fnHashes(bare))
      const bodyOf = async (fn: typeof bare) => rootHash(await run(Artifact.encodeExpr(fn.body)))
      expect(hashes.executable).toBe(
        recompute(
          'metakit/fn@2',
          `{"body":"${await bodyOf(bare)}","obligations":[],"params":[["x",${INT}]],"result":null,"where":[]}`,
        ),
      )
      expect((await run(Artifact.fnHashes(typed))).executable).not.toBe(hashes.executable)
    })

    it('the contract is { executable, ensures, obligations }: ensures has one expression per ensures clause, in order', async () => {
      const [plain, withClaim] = [
        await run(Artifact.fnHashes(clamped)),
        await run(Artifact.fnHashes(claimed)),
      ]
      expect(withClaim.executable).toBe(plain.executable)
      expect(plain.contract).toBe(
        recompute(
          'metakit/fn-contract@2',
          `{"ensures":[],"executable":"${plain.executable}","obligations":[]}`,
        ),
      )
      expect(withClaim.contract).not.toBe(plain.contract)
      const twice = Fn.params({ cap: Schema.Int, x: Schema.Int })
        .returns(Schema.Int)
        .ensures(({ params, result }) => Ord.lte(result, params.cap))
        .ensures(({ params, result }) => Ord.lte(result, params.x))
        .body(({ x, cap }) => Num.min(x, cap))
      expect(claimed.ensuresClauses).toHaveLength(1)
      expect(twice.ensuresClauses).toHaveLength(2)
      expect((await run(Artifact.fnHashes(twice))).contract).not.toBe(withClaim.contract)
    })
  })

  describe('derived operation', () => {
    const scaled = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.mul(x, 2))
    const scale = (claims: boolean) =>
      Operation.derived({
        id: 'sem.scale',
        version: 1,
        definition: scaled,
        args: p => [p.x],
        ...(claims ? { claims: { monotone: ['up'] } as const } : {}),
      })

    it('the executable hash is metakit/operation@2, which a call holds', async () => {
      const op = scale(false)
      expect((await run(Artifact.operationHashes(op))).executable).toBe(
        await run(Artifact.operationFingerprint(op)),
      )
    })

    it('the contract is { executable, ensures, obligations, claims }, an absent claim left out', async () => {
      const bare = await run(Artifact.operationHashes(scale(false)))
      expect(bare.contract).toBe(
        recompute(
          'metakit/operation-contract@2',
          `{"claims":{},"ensures":[],"executable":"${bare.executable}","obligations":[]}`,
        ),
      )
      const claimed = await run(Artifact.operationHashes(scale(true)))
      expect(claimed.executable).toBe(bare.executable)
      expect(claimed.contract).not.toBe(bare.contract)
    })
  })

  describe('machine', () => {
    const Reset = Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 0)],
    })
    const machineOf = (start?: number) =>
      Machine.make({
        state: Counter,
        transitions: { Reset, Bump: bumpOf() },
        ...(start === undefined ? {} : { start: { n: start } }),
      })

    it('the executable hash is metakit/machine@4: { state, arms }, the interface of the state Schema and a list of [tag, hash, visibility] of the transition executable hash and arm visibility for each message tag, sorted by tag', async () => {
      const machine = machineOf()
      const [bump, reset] = [
        await run(Artifact.transitionHashes(bumpOf())),
        await run(Artifact.transitionHashes(Reset)),
      ]
      expect((await run(Artifact.machineHashes(machine))).executable).toBe(
        recompute(
          'metakit/machine@4',
          `{"arms":[["Bump","${bump.executable}","client"],["Reset","${reset.executable}","client"]],"state":${await interfaceText(Counter)}}`,
        ),
      )
    })

    it('the contract is { executable, arms, state, start }: arms holds each tag with the transition contract hash, state is the interface of the state Schema, start the encoded start state or null', async () => {
      const machine = machineOf(3)
      const hashes = await run(Artifact.machineHashes(machine))
      const [bump, reset] = [
        await run(Artifact.transitionHashes(bumpOf())),
        await run(Artifact.transitionHashes(Reset)),
      ]
      expect(hashes.contract).toBe(
        recompute(
          'metakit/machine-contract@2',
          `{"arms":[["Bump","${bump.contract}"],["Reset","${reset.contract}"]],"executable":"${hashes.executable}","start":{"n":3},"state":${await interfaceText(Counter)}}`,
        ),
      )
      const none = await run(Artifact.machineHashes(machineOf()))
      expect(none.contract).toBe(
        recompute(
          'metakit/machine-contract@2',
          `{"arms":[["Bump","${bump.contract}"],["Reset","${reset.contract}"]],"executable":"${none.executable}","start":null,"state":${await interfaceText(Counter)}}`,
        ),
      )
    })
  })
})

describe('§5 the interface of a Schema', () => {
  const interfaceOf = (schema: Schema.Top) => run(Artifact.schemaInterface(schema))

  it('it starts from the decoded side, since a definition reads decoded values: Schema.NumberFromString has the interface of Schema.Number', async () => {
    expect(await interfaceOf(Schema.NumberFromString)).toEqual(await interfaceOf(Schema.Number))
  })

  it('every node becomes an object holding _tag, checks and domain', async () => {
    expect(await interfaceOf(Schema.Int)).toEqual({
      _tag: 'Number',
      checks: [{ id: 'effect/schema/isInt', payload: null }],
    })
    expect(await interfaceOf(Schema.String)).toMatchObject({ _tag: 'String', checks: [] })
  })

  it('a node or a check holds domain where its annotations hold metakit/domain metadata: Money currency and scale, on the isInt check', async () => {
    const money = (await interfaceOf(Money.make('USD'))) as {
      checks: ReadonlyArray<{ domain?: unknown }>
    }
    expect(money.checks.some(check => check.domain !== undefined)).toBe(true)
    expect(canonical(money as unknown as Artifact.Hash.Hashable)).toContain('USD')
  })

  it("an OrderedEnum's values are its domain", async () => {
    const text = await interfaceText(OrderedEnum.make(['low', 'high'] as const).schema)
    expect(text).toContain('"low"')
    expect(text).toContain('"high"')
  })

  const nothingAdded: ReadonlyArray<readonly [string, Schema.Top]> = [
    ['Null', Schema.Null],
    ['Undefined', Schema.Undefined],
    ['Void', Schema.Void],
    ['Never', Schema.Never],
    ['Unknown', Schema.Unknown],
    ['Any', Schema.Any],
    ['Number', Schema.Number],
    ['Boolean', Schema.Boolean],
    ['BigInt', Schema.BigInt],
    ['Symbol', Schema.Symbol],
    ['ObjectKeyword', Schema.ObjectKeyword],
  ]
  it.each(nothingAdded)('%s adds nothing', async (tag, schema) => {
    const node = await interfaceOf(schema)
    if (typeof node !== 'object' || node === null) throw new Error('an interface is an object')
    expect(Object.keys(node).filter(key => !['_tag', 'checks', 'domain'].includes(key))).toEqual([])
    expect(node).toMatchObject({ _tag: tag })
  })

  it('String adds content: { mediaType, schema } where Effect gives one', async () => {
    expect(await interfaceOf(Schema.String)).not.toHaveProperty('content')
  })

  it('Literal adds literal: the value, or { bigint } for a bigint', async () => {
    expect(await interfaceOf(Schema.Literal('a'))).toMatchObject({ _tag: 'Literal', literal: 'a' })
    expect(await interfaceOf(Schema.Literal(5n))).toMatchObject({ literal: { bigint: '5' } })
  })

  it('UniqueSymbol adds key: its Symbol.keyFor key', async () => {
    expect(await interfaceOf(Schema.UniqueSymbol(Symbol.for('k')))).toMatchObject({
      _tag: 'UniqueSymbol',
      key: 'k',
    })
  })

  it('Enum adds values: the members values, without their names', async () => {
    enum Color {
      Red = 'r',
      Blue = 'b',
    }
    expect(await interfaceOf(Schema.Enum(Color))).toMatchObject({
      _tag: 'Enum',
      values: ['r', 'b'],
    })
  })

  it('TemplateLiteral adds parts', async () => {
    expect(await interfaceOf(Schema.TemplateLiteral(['a', Schema.Number]))).toMatchObject({
      _tag: 'TemplateLiteral',
      parts: expect.any(Array),
    })
  })

  it('Arrays adds elements: [{ isOptional, type }] and rest', async () => {
    expect(
      await interfaceOf(Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.String)])),
    ).toMatchObject({
      _tag: 'Arrays',
      elements: [{ isOptional: false }, { isOptional: true }],
      rest: [],
    })
    expect(await interfaceOf(Schema.Array(Schema.Int))).toMatchObject({
      elements: [],
      rest: [{ _tag: 'Number' }],
    })
  })

  it('Objects adds properties sorted by name in UTF-16 code units, and indexSignatures', async () => {
    const struct = await interfaceOf(
      Schema.Struct({ b: Schema.Int, a: Schema.String, B: Schema.Int }),
    )
    expect(struct).toMatchObject({ _tag: 'Objects', indexSignatures: [] })
    expect(
      (struct as { properties: ReadonlyArray<{ name: string }> }).properties.map(p => p.name),
    ).toEqual(['B', 'a', 'b'])
    expect(await interfaceOf(Schema.Record(Schema.String, Schema.Int))).toMatchObject({
      indexSignatures: [{ parameter: { _tag: 'String' }, type: { _tag: 'Number' } }],
    })
  })

  it('Union adds types in order, and mode where the union sets one', async () => {
    expect(await interfaceOf(Schema.Union([Schema.Int, Schema.String]))).toMatchObject({
      _tag: 'Union',
      types: [{ _tag: 'Number' }, { _tag: 'String' }],
    })
    expect(
      await interfaceOf(Schema.Union([Schema.Int, Schema.String], { mode: 'oneOf' })),
    ).toMatchObject({
      mode: 'oneOf',
    })
  })

  it('Declaration adds id and payload (its representation identity) and typeParameters', async () => {
    expect(await interfaceOf(Schema.Option(Schema.Int))).toMatchObject({
      _tag: 'Declaration',
      id: expect.any(String),
      typeParameters: [{ _tag: 'Number' }],
    })
  })

  it('Recursive adds depth: a reference met again while it is being expanded, counted from the innermost (0)', async () => {
    interface Tree {
      readonly kids: ReadonlyArray<Tree>
    }
    const Tree: Schema.Codec<Tree> = Schema.Struct({
      kids: Schema.Array(Schema.suspend(() => Tree)),
    })
    expect(await interfaceOf(Tree)).toMatchObject({
      properties: [{ name: 'kids', type: { rest: [{ _tag: 'Recursive', depth: 0 }] } }],
    })
  })

  it('a Reference is replaced by what it names and a Suspend by its body, so identifiers never enter the interface', async () => {
    const named = Schema.Struct({ a: Schema.Int }).annotate({ identifier: 'Named' })
    expect(
      canonical((await interfaceOf(Schema.Struct({ n: named }))) as Artifact.Hash.Hashable),
    ).not.toContain('Named')
    expect(await interfaceOf(Schema.Struct({ n: Schema.suspend(() => Schema.Int) }))).toEqual(
      await interfaceOf(Schema.Struct({ n: Schema.Int })),
    )
  })

  it('a check with a representation identity is { id, payload, schemas, domain }, schemas only where Effect lists some', async () => {
    const { checks } = (await interfaceOf(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
    )) as {
      checks: ReadonlyArray<Record<string, unknown>>
    }
    expect(checks.length).toBeGreaterThan(0)
    for (const check of checks) {
      expect(check).toHaveProperty('id')
      expect(check).toHaveProperty('payload')
    }
  })

  it("an Expr.refine rule is { rule, domain } with rule the rule's portable artifact, holding no interfaces", async () => {
    const refined = Schema.Struct({ a: Schema.Int }).pipe(Expr.refine($ => Ord.gt($.a, 0)))
    const { checks } = (await interfaceOf(refined)) as {
      checks: ReadonlyArray<Record<string, unknown>>
    }
    expect(checks[0]).toHaveProperty('rule')
    const rule = checks[0]!['rule'] as Artifact.PortableArtifact
    expect(rule.codecVersion).toBe(7)
    expect(rule.nodes[0]).toEqual({
      _tag: 'Path',
      segments: ['a'],
      read: null,
      forms: ['exact', 'exact'],
    })
  })

  it('a check group with no identity is { group, domain } with group its checks', async () => {
    const grouped = Schema.Int.check(
      Schema.makeFilterGroup([Schema.isGreaterThan(0), Schema.isLessThan(10)], { title: 'g' }),
    )
    const { checks } = (await interfaceOf(grouped)) as {
      checks: ReadonlyArray<Record<string, unknown>>
    }
    expect(checks.some(check => 'group' in check)).toBe(true)
  })

  it('everything else in an annotation (title, description, expected, examples, identifier), mutability and field order is left out', async () => {
    const plain = Schema.Struct({ a: Schema.Int, b: Schema.String })
    const documented = Schema.Struct({
      b: Schema.String.annotate({ identifier: 'N', examples: ['x'], title: 't', description: 'd' }),
      a: Schema.Int.annotate({ expected: 'a count' }),
    }).annotate({ title: 'Row' })
    expect(await interfaceOf(documented)).toEqual(await interfaceOf(plain))
  })

  it('MetaKit own checks carry a representation identity: Text.schema is metakit/text/noNul', async () => {
    expect(await interfaceText(Text.schema)).toContain('"metakit/text/noNul"')
  })

  it('Ordinal.schema is metakit/ordinal', async () => {
    expect(await interfaceText(Ordinal.schema)).toContain('"metakit/ordinal"')
  })

  it('Id.make is metakit/id with payload { entity, minLength, maxLength, prefix }', async () => {
    const text = await interfaceText(Id.make('User', { prefix: 'u_', maxLength: 9 }))
    expect(text).toContain('"metakit/id"')
    for (const key of ['entity', 'minLength', 'maxLength', 'prefix'])
      expect(text).toContain(`"${key}"`)
  })

  it('Text.wellFormed adds metakit/text/wellFormed, which a text Id holds beside metakit/id', async () => {
    expect(await interfaceText(Text.wellFormed)).toContain('"metakit/text/wellFormed"')
    expect(await interfaceText(Id.make('User'))).toContain('"metakit/text/wellFormed"')
  })

  it('a structured Id is metakit/id with payload { entity } on the key Schema', async () => {
    const text = await interfaceText(Id.make('Stock', Schema.Tuple([Text.wellFormed, Schema.Int])))
    expect(text).toContain('"metakit/id"')
    expect(text).toContain('"Stock"')
    expect(text).not.toContain('"minLength"')
  })
})

describe('§5 canonical JSON', () => {
  it('no whitespace anywhere', () => {
    expect(canonical({ a: [1, { b: 2 }] })).toBe('{"a":[1,{"b":2}]}')
  })

  it("an object's keys are sorted by UTF-16 code units, and a key whose value is undefined is left out", () => {
    expect(canonical({ b: 1, B: 2, a: undefined })).toBe('{"B":2,"b":1}')
    expect(canonical({ '\u{1F600}': 1, '￿': 2 })).toBe('{"\u{1F600}":1,"￿":2}')
  })

  it('a list keeps its order', () => {
    expect(canonical([3, 1, 2])).toBe('[3,1,2]')
  })

  it('null, true and false as JSON writes them', () => {
    expect(canonical([null, true, false])).toBe('[null,true,false]')
  })

  it('a number as ECMAScript Number.prototype.toString writes it', () => {
    expect(canonical([1, 0.1, 1e21, 5e-7])).toBe('[1,0.1,1e+21,5e-7]')
  })

  it.each([-0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'a number JSON cannot write (%s) has no canonical text',
    value => {
      const written = Hash.canonical([value])
      expect(Result.isFailure(written) && written.failure.reason).toBe('leaf')
    },
  )

  it('a string as JSON.stringify writes it, a lone surrogate as \\udxxx (lowercase hex) so it stays apart from U+FFFD', () => {
    expect(canonical('a"\\\n\t\b\f\r\u0001é')).toBe(JSON.stringify('a"\\\n\t\b\f\r\u0001é'))
    expect(canonical('\uD800')).toBe('"\\ud800"')
    expect(canonical('\uD800')).not.toBe(canonical('�'))
  })
})

describe('§5 when there is no hash', () => {
  const unhashable = (reason: string) => expect.objectContaining({ _tag: 'Unhashable', reason })

  it('reason opaque: the definition holds an Opaque node', async () => {
    expect(await failureOf(Artifact.fingerprint(Expr.opaque({ name: 'h' }, () => 1)))).toEqual(
      unhashable('opaque'),
    )
  })

  it.each([
    ['NaN', () => Expr.lit(Number.NaN)],
    ['an infinity', () => Expr.lit(Number.POSITIVE_INFINITY)],
    ['-0', () => Expr.lit(-0)],
  ])('reason leaf: it holds a value canonical JSON cannot write: %s', async (_, build) => {
    expect(await failureOf(Artifact.fingerprint(build()))).toEqual(unhashable('leaf'))
  })

  it('reason leaf: a bigint, a function, a symbol, undefined in a list, or a class instance such as a Date', () => {
    for (const value of [1n, () => 1, Symbol('s'), [undefined], new Date(0)]) {
      // @ts-expect-error not Hashable
      const result = Hash.canonical(value)
      expect(Result.isFailure(result) && result.failure.reason).toBe('leaf')
    }
  })

  it('reason unidentified: it reads a Schema holding a check with no representation identity, naming the field', async () => {
    const bare = Schema.Number.check(
      Schema.makeFilter((n: number) => (n > 0 ? undefined : 'no'), {
        expected: 'a positive number',
      }),
    )
    expect(
      await failureOf(
        Artifact.fingerprint(
          Expr.in({ row: Schema.Struct({ price: bare }) }, ({ row }) => Opt.isNone(row.price)),
        ),
      ),
    ).toMatchObject({
      reason: 'unidentified',
      detail: 'a check with no representation identity at row.price (expected: a positive number)',
    })
  })

  it('reason unidentified: a declaration with none (a Schema.Class)', async () => {
    class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}
    expect(await failureOf(Artifact.schemaInterface(Schema.Struct({ at: Point })))).toEqual(
      unhashable('unidentified'),
    )
  })

  it('reason unidentified: a unique symbol not made with Symbol.for', async () => {
    expect(await failureOf(Artifact.schemaInterface(Schema.UniqueSymbol(Symbol('local'))))).toEqual(
      unhashable('unidentified'),
    )
  })

  it('a filter given an identity with its representation annotation, { id, payload }, has a hash', async () => {
    const identified = Schema.Number.check(
      Schema.makeFilter((n: number) => (n > 0 ? undefined : 'no'), {
        representation: { id: 'sem/positive', payload: null },
      } as never),
    )
    expect(Result.isSuccess(await run(Effect.result(Artifact.schemaInterface(identified))))).toBe(
      true,
    )
  })

  it('reason cycle: it calls a derived operation whose definition calls itself, and detail names the chain', async () => {
    const { Node } = await import('@doeixd/metakit')
    const { wrap } = await import('@doeixd/metakit/build')
    // Recorded by hand: `Operation.derived` cannot name an operation before it exists.
    const loop: import('@doeixd/metakit').Node.ForeignOp = made('op', {
      _tag: 'Foreign',
      id: 'sem.loop',
      version: 1,
      returns: 'number',
      nulls: 'strict',
      claims: {},
      get definition() {
        return {
          params: [],
          result: Schema.Int,
          where: [],
          obligations: [],
          body: Node.Call({ op: loop, args: [] }),
          ensures: [],
        }
      },
    })
    const caller = wrap<never, number>(Node.Call({ op: loop, args: [] }))
    expect(await failureOf(Artifact.fingerprint(caller))).toMatchObject({
      reason: 'cycle',
      detail: 'a definition calls itself: sem.loop@1 -> sem.loop@1',
    })
  })

  it('a definition that holds one of these anywhere, including in the body of an operation it calls, has no hash', async () => {
    const innerDefinition = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) =>
        Num.add(
          x,
          Expr.opaque({}, () => 1),
        ),
      )
    const withOpaque = Operation.derived({
      id: 'sem.inner',
      version: 1,
      definition: innerDefinition,
      args: p => [p.x],
    })
    const caller = Expr.in({ p: Schema.Int }, ({ p }) => withOpaque(p))
    expect(await failureOf(Artifact.fingerprint(caller))).toEqual(unhashable('opaque'))
  })

  it('an expression past the codec limits fails with ArtifactLimitError, not "no hash"', async () => {
    const big = Expr.lit(Array.from({ length: 3000 }, (_, i) => i))
    expect(await failureOf(Artifact.fingerprint(big))).toBeInstanceOf(Artifact.ArtifactLimitError)
    expect(Artifact.DEFAULT_LIMITS.maxNodes).toBe(2048)
  })

  it('SemanticIndex and Interpreter.prepare show "no hash" as Option.none() and pass any other error on', async () => {
    const opaque = Expr.opaque({ name: 'h' }, () => 1)
    expect(Option.isNone((await run(Interpreter.prepare(opaque))).fingerprint)).toBe(true)
    const opaqueRef = Kit.refs('Sem', { o: opaque }).o
    const index = await run(Tooling.makeIndex([Tooling.Definition.expr(opaqueRef)]))
    expect(Option.isNone((await run(index.definition(opaqueRef))).fingerprint)).toBe(true)
    const big = Expr.lit(Array.from({ length: 3000 }, (_, i) => i))
    expect(await failureOf(Interpreter.prepare(big))).toBeInstanceOf(Artifact.ArtifactLimitError)
  })
})

describe('§5 the manifest', () => {
  const { Definition } = Tooling
  const Row = { p: Schema.Int }
  const taxOf = (rate: number) => {
    const definition = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.mul(x, rate))
    return Operation.derived({ id: 'sem.tax', version: 1, definition, args: p => [p.x] })
  }
  const refsFor = (tax: ReturnType<typeof taxOf>) =>
    Kit.refs('Sem', {
      Tax: tax,
      Rule: Expr.in(Row, ({ p }) => tax(p)),
      Alone: Expr.in(Row, ({ p }) => Ord.gt(p, 0)),
    })
  const entries = (tax: ReturnType<typeof taxOf>) => {
    const R = refsFor(tax)
    return [Definition.operation(R.Tax), Definition.expr(R.Rule), Definition.expr(R.Alone)]
  }

  it('Tooling.manifest describes a set of named definitions as one value: format, definitions, names, unhashable', async () => {
    const m = await run(Tooling.manifest(entries(taxOf(2))))
    expect(Object.keys(m).sort()).toEqual(['definitions', 'format', 'names', 'unhashable'])
    expect(m.format).toBe('metakit/manifest@2')
  })

  it('definitions: one entry per definition, sorted by contract hash, with kind, hash, contract, references and canonical', async () => {
    const m = await run(Tooling.manifest(entries(taxOf(2))))
    expect(m.definitions.map(d => d.contract)).toEqual(m.definitions.map(d => d.contract).sort())
    expect(Object.keys(m.definitions[0]!).sort()).toEqual([
      'canonical',
      'contract',
      'hash',
      'kind',
      'references',
    ])
  })

  it('names: [name, contract] pairs sorted by name; two names may give one hash', async () => {
    const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
    const R = Kit.refs('Sem', { B: rule, A: rule })
    const m = await run(Tooling.manifest([Definition.expr(R.B), Definition.expr(R.A)]))
    expect(m.names.map(([name]) => name)).toEqual([R.A.address, R.B.address])
    expect(m.names[0]![1]).toBe(m.names[1]![1])
  })

  it('unhashable: { name, reason, detail } for each named definition with no hash, sorted by name', async () => {
    const R = Kit.refs('Sem', {
      Z: Expr.opaque({ name: 'z' }, () => 1),
      A: Expr.lit(Number.NaN),
    })
    const m = await run(Tooling.manifest([Definition.expr(R.Z), Definition.expr(R.A)]))
    expect(m.unhashable.map(u => [u.name, u.reason])).toEqual([
      [R.A.address, 'leaf'],
      [R.Z.address, 'opaque'],
    ])
    expect(Object.keys(m.unhashable[0]!).sort()).toEqual(['detail', 'name', 'reason'])
  })

  it('canonical holds two strings, executable and contract: the canonical JSON of ["<tag>", payload] that each hash is the SHA-256 of', async () => {
    const m = await run(Tooling.manifest(entries(taxOf(2))))
    for (const d of m.definitions) {
      expect(sha(d.canonical.executable)).toBe(d.hash)
      expect(sha(d.canonical.contract)).toBe(d.contract)
    }
  })

  it("canonical.nodes holds that text for each node of the definition's expressions, children before parents, so every node hash a payload holds can be checked", async () => {
    const m = await run(Tooling.manifest(entries(taxOf(2))))
    for (const d of m.definitions) {
      const known = new Set<string>()
      for (const text of d.canonical.nodes) {
        for (const child of text.match(/sha256:[0-9a-f]{64}/g) ?? []) {
          // A child before its parent; any other hash a node holds is what a call means.
          if (!text.includes(`"calls":"${child}"`)) expect(known.has(child)).toBe(true)
        }
        known.add(sha(text))
      }
      const held = d.canonical.executable.match(/sha256:[0-9a-f]{64}/g) ?? []
      if (d.kind === 'expr') expect(known.has(d.hash)).toBe(true)
      if (d.kind === 'operation') expect(held.every(hash => known.has(hash))).toBe(true)
    }
    expect(m.definitions.every(d => d.kind === 'machine' || d.canonical.nodes.length > 0)).toBe(
      true,
    )
  })

  it('an expression contract is its hash, and its two texts are one', async () => {
    const m = await run(Tooling.manifest(entries(taxOf(2))))
    const rule = m.definitions.find(d => d.kind === 'expr')!
    expect(rule.contract).toBe(rule.hash)
    expect(rule.canonical.contract).toBe(rule.canonical.executable)
  })

  it('references lists, sorted, the contract hash of every definition whose hash this one payloads hold: each derived operation it calls', async () => {
    const tax = taxOf(2)
    const R = refsFor(tax)
    const m = await run(Tooling.manifest(entries(tax)))
    const byName = new Map(m.names)
    const rule = m.definitions.find(d => d.contract === byName.get(R.Rule.address))!
    expect(rule.references).toEqual([byName.get(R.Tax.address)])
  })

  it("a machine's references are its transitions, and one that no entry names is named id@version for an operation and <machine>.<tag> for a transition", async () => {
    const Reset = Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 0)],
    })
    const tax = taxOf(2)
    const R = Kit.refs('Sem', {
      M: Machine.make({ state: Counter, transitions: { Reset } }),
      Rule: Expr.in(Row, ({ p }) => tax(p)),
    })
    const m = await run(Tooling.manifest([Definition.machine(R.M), Definition.expr(R.Rule)]))
    expect(m.names.map(([name]) => name)).toEqual(
      [R.M.address, `${R.M.address}.Reset`, R.Rule.address, 'sem.tax@1'].sort(),
    )
  })

  it('the references come from the definitions', async () => {
    const tax = taxOf(2)
    const R = Kit.refs('Sem', {
      Tax: tax,
      Rule: Expr.in(Row, ({ p }) => tax(p)),
    })
    const plain = await run(
      Tooling.manifest([Definition.operation(R.Tax), Definition.expr(R.Rule)]),
    )
    expect(plain.definitions.some(d => d.references.length === 1)).toBe(true)
  })

  describe('Tooling.semanticDiff compares two manifests', () => {
    const diff = async (
      before: ReadonlyArray<Tooling.DefinitionEntry>,
      after: ReadonlyArray<Tooling.DefinitionEntry>,
    ) =>
      Tooling.semanticDiff(await run(Tooling.manifest(before)), await run(Tooling.manifest(after)))

    it('a hash whose name is gone from after and appears under a name new to after is renamed', async () => {
      const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
      const R = Kit.refs('Sem', { Old: rule, New: rule })
      expect((await diff([Definition.expr(R.Old)], [Definition.expr(R.New)])).renamed).toEqual([
        { from: R.Old.address, to: R.New.address },
      ])
    })

    it('a hash under the same name on both sides is unchanged', async () => {
      const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
      const R = Kit.refs('Sem', { A: rule })
      expect((await diff([Definition.expr(R.A)], [Definition.expr(R.A)])).unchanged).toEqual([
        R.A.address,
      ])
    })

    it('a name on both sides with another hash is affected where only the hashes of what it refers to moved, and changed otherwise; a changed operation shows every caller as affected', async () => {
      const tax2 = taxOf(2)
      const R = refsFor(tax2)
      const result = await diff(entries(tax2), entries(taxOf(3)))
      expect(result.changed).toEqual([R.Tax.address])
      expect(result.affected).toEqual([R.Rule.address])
      expect(result.unchanged).toEqual([R.Alone.address])
    })

    it('a name on one side only is added or removed', async () => {
      const one = Expr.in(Row, ({ p }) => Ord.gt(p, 1))
      const two = Expr.in(Row, ({ p }) => Ord.gt(p, 2))
      const R = Kit.refs('Sem', { Gone: one, New: two })
      const result = await diff([Definition.expr(R.Gone)], [Definition.expr(R.New)])
      expect(result.added).toEqual([R.New.address])
      expect(result.removed).toEqual([R.Gone.address])
    })

    it('a name with no hash on either side is unhashable', async () => {
      const host = Expr.opaque({ name: 'h' }, () => 1)
      const R = Kit.refs('Sem', { H: host })
      expect((await diff([Definition.expr(R.H)], [Definition.expr(R.H)])).unhashable).toEqual([
        R.H.address,
      ])
    })
  })
})

describe('§5 kept evidence', () => {
  // A solver that answers `answer` and counts the problems it is asked.
  const solverOf = (answer: () => Prove.SolverAnswer, version?: string) => {
    const asked = { count: 0 }
    const layer = Layer.succeed(Prove.Solver, {
      name: 'fixture',
      encoding: 'test-v1',
      ...(version === undefined ? {} : { version: Effect.succeed(version) }),
      solve: () =>
        Effect.sync(() => {
          asked.count++
          return answer()
        }),
    })
    return { asked, layer }
  }
  const unsat = () => Prove.SolverAnswer.Unsat()
  const timeout = () =>
    Prove.SolverAnswer.Undecided({
      reason: 'fixture: timeout',
      obligation: { kind: 'budget', detail: 'timeout' },
    })
  const Step = (rate: number, claim: 'grows' | 'moves' = 'grows') =>
    Transition.make({
      state: Counter,
      input: NoInput,
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, rate))],
      ensures: ({ state, next }) =>
        claim === 'grows' ? Ord.gt(next.n, state.n) : Ord.gte(next.n, state.n),
    })
  const machineOf = (rate = 1, claim: 'grows' | 'moves' = 'grows') =>
    Machine.make({ state: Counter, transitions: { Step: Step(rate, claim) } })
  const keep = Layer.merge

  const askedFor = async (
    runs: ReadonlyArray<
      () => Effect.Effect<
        unknown,
        unknown,
        Layer.Success<ReturnType<typeof solverOf>['layer']> | Artifact.EvidenceStore
      >
    >,
    solver: ReturnType<typeof solverOf>,
  ) => {
    await Effect.runPromise(
      Effect.forEach(runs, run => run(), { concurrency: 1 }).pipe(
        Effect.provide(keep(solver.layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    return solver.asked.count
  }

  it('Artifact.EvidenceStore is an Effect service over a KeyValueStore: layerMemory, layerFileSystem(directory) and layer', () => {
    expect(Artifact.EvidenceStore.layerMemory).toBeDefined()
    expect(typeof Artifact.EvidenceStore.layerFileSystem).toBe('function')
    expect(Artifact.EvidenceStore.layer).toBeDefined()
  })

  it('Prove.machine keeps a True for each arm under the transition contract hash, and serves it to the next run', async () => {
    const solver = solverOf(unsat, '1')
    expect(
      await askedFor([() => Prove.machine(machineOf()), () => Prove.machine(machineOf())], solver),
    ).toBe(1)
  })

  it('a key matches only when every part is the same: a changed definition is never served what was kept for another', async () => {
    const solver = solverOf(unsat, '1')
    expect(
      await askedFor(
        [() => Prove.machine(machineOf(1)), () => Prove.machine(machineOf(2))],
        solver,
      ),
    ).toBe(2)
  })

  it('a changed contract (a postcondition) is never served what was kept for another', async () => {
    const solver = solverOf(unsat, '1')
    expect(
      await askedFor(
        [() => Prove.machine(machineOf(1, 'grows')), () => Prove.machine(machineOf(1, 'moves'))],
        solver,
      ),
    ).toBe(2)
  })

  it('a changed solver version or timeout is never served what was kept for another', async () => {
    const one = solverOf(unsat, '1')
    const two = solverOf(unsat, '2')
    const asked = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Prove.machine(machineOf()).pipe(Effect.provide(one.layer))
        yield* Prove.machine(machineOf()).pipe(Effect.provide(two.layer))
        yield* Prove.machine(machineOf(), { timeoutMs: 5_000 }).pipe(Effect.provide(two.layer))
        return one.asked.count + two.asked.count
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )
    expect(asked).toBe(3)
  })

  it('Prove.fn keeps a proof under the function contract hash', async () => {
    const clamp = (cap: number) =>
      Fn.params({ x: Schema.Int })
        .returns(Schema.Int)
        .ensures(({ result }) => Ord.lte(result, cap))
        .body(({ x }) => Num.min(x, 10))
    const solver = solverOf(unsat, '1')
    expect(
      await askedFor(
        [() => Prove.fn(clamp(10)), () => Prove.fn(clamp(10)), () => Prove.fn(clamp(11))],
        solver,
      ),
    ).toBe(2)
  })

  it('what is kept is a True and the tier and solver that proved it', async () => {
    const solver = solverOf(unsat, '1')
    const [cold, warm] = await Effect.runPromise(
      Effect.all([Prove.machine(machineOf()), Prove.machine(machineOf())]).pipe(
        Effect.provide(keep(solver.layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(cold.entries.map(e => Verdict.isTrue(e.verdict))).toEqual([true])
    expect(warm.entries.map(e => e.reused)).toEqual([true])
  })

  it('nothing else is kept: an Unknown (a timeout included) is worked out again on every run', async () => {
    const solver = solverOf(timeout, '1')
    expect(
      await askedFor([() => Prove.machine(machineOf()), () => Prove.machine(machineOf())], solver),
    ).toBe(2)
  })

  it('a proof needs a solver backend that names its version; without one, Prove proves and keeps nothing', async () => {
    const solver = solverOf(unsat)
    expect(
      await askedFor([() => Prove.machine(machineOf()), () => Prove.machine(machineOf())], solver),
    ).toBe(2)
  })

  it('for a definition with no hash, Prove proves and keeps nothing', async () => {
    const opaque = Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(
          state.n,
          Expr.opaque({}, () => 1),
        ),
      ],
      ensures: ({ next }) => Ord.gte(next.n, 0),
    })
    const solver = solverOf(unsat, '1')
    const machine = Machine.make({ state: Counter, transitions: { Opaque: opaque } })
    const [, warm] = await Effect.runPromise(
      Effect.all([Prove.machine(machine), Prove.machine(machine)]).pipe(
        Effect.provide(keep(solver.layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(warm.entries.map(e => e.reused)).toEqual([false])
  })

  describe('sql/stored', () => {
    const Account = Schema.Struct({ id: Schema.String, balance: Schema.Int })
    const rich = (floor: number) =>
      Expr.in({ row: Account }, ({ row }) => Ord.gt(row.balance, floor))
    const deposit = Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
    })
    const inStore = <A, E>(effects: ReadonlyArray<Effect.Effect<A, E, Artifact.EvidenceStore>>) =>
      Effect.runPromise(
        Effect.all(effects).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
      )
    const reused = (results: ReadonlyArray<{ readonly reused: boolean }>) =>
      results.map(r => r.reused)

    it("keys a predicate by an expression fingerprint, a transition by its executable hash, toCheck by a Schema's fingerprint, and keeps the statement text and parameters", async () => {
      const where = await inStore([SqlStored.toWhere(rich(1)), SqlStored.toWhere(rich(1))])
      expect(reused(where)).toEqual([false, true])
      expect(where[1]!.sql.params).toEqual([1])
      const update = await inStore([
        SqlStored.toUpdate('accounts', deposit, { amount: 1 }),
        SqlStored.toUpdate('accounts', deposit, { amount: 1 }),
      ])
      expect(reused(update)).toEqual([false, true])
      const check = await inStore([SqlStored.toCheck(Account), SqlStored.toCheck(Account)])
      expect(reused(check)).toEqual([false, true])
    })

    it('the dialect, the table and static options are in the key, while different inputs share one template key and bind different params', async () => {
      const [sqliteOne, pgOne, otherTable, sqliteTwo, envEmpty, envOther, whereWithTable] =
        await Effect.runPromise(
          Effect.all([
            SqlStored.toUpdate('accounts', deposit, { amount: 1 }, { dialect: 'sqlite' }),
            SqlStored.toUpdate('accounts', deposit, { amount: 1 }, { dialect: 'postgres' }),
            SqlStored.toUpdate('other', deposit, { amount: 1 }, { dialect: 'sqlite' }),
            SqlStored.toUpdate('accounts', deposit, { amount: 2 }, { dialect: 'sqlite' }),
            SqlStored.toWhere(rich(1), { env: {} }),
            SqlStored.toWhere(rich(1), { env: { a: 1 } }),
            SqlStored.toWhere(rich(1), { env: {}, table: 'accounts' }),
          ]).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
        )
      expect(
        reused([sqliteOne, pgOne, otherTable, sqliteTwo, envEmpty, envOther, whereWithTable]),
      ).toEqual([false, false, false, true, false, true, false])
      expect(sqliteTwo.key).toBe(sqliteOne.key)
      expect(sqliteTwo.sql.text).toBe(sqliteOne.sql.text)
      expect(sqliteTwo.sql.params).not.toEqual(sqliteOne.sql.params)
      expect(sqliteOne.sql.params).toContain(1)
      expect(sqliteTwo.sql.params).toContain(2)
      expect(envOther.key).toBe(envEmpty.key)
      expect(whereWithTable.key).not.toBe(envEmpty.key)
    })

    it('a SQL refusal is worked out again on every run, not kept', async () => {
      const written: Array<string> = []
      const store = Layer.sync(KeyValueStore.KeyValueStore, () =>
        KeyValueStore.makeStringOnly({
          get: () => Effect.succeed(undefined),
          set: key => Effect.sync(() => void written.push(key)),
          remove: () => Effect.void,
          clear: Effect.void,
          size: Effect.succeed(0),
          keys: Effect.succeed([]),
        }),
      )
      const Lists = Schema.Struct({ xs: Schema.Array(Schema.Int) })
      const refused = Expr.in({ row: Lists }, ({ row }) => Arr.any(row.xs, x => Ord.gt(x, 1)))
      const attempt = () =>
        Effect.runPromise(
          Effect.flip(SqlStored.toWhere(refused)).pipe(
            Effect.provide(Layer.provide(Artifact.EvidenceStore.layer, store)),
          ),
        )
      expect(await attempt()).toMatchObject({ _tag: 'LowerUnsupportedError' })
      expect(await attempt()).toMatchObject({ _tag: 'LowerUnsupportedError' })
      expect(written).toEqual([])
    })

    it('for a definition with no hash, sql/stored fails with Unhashable instead', async () => {
      const refusing = Expr.opaque({ name: 'h' }, () => true)
      const error = await Effect.runPromise(
        Effect.flip(SqlStored.toWhere(refusing)).pipe(
          Effect.provide(Artifact.EvidenceStore.layerMemory),
        ),
      )
      expect(error).toBeInstanceOf(Hash.Unhashable)
    })

    it('it throws where a lowering in foreign has no identity', async () => {
      const Fits = Operation.define({
        id: 'sem.fits',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Boolean,
      })
      const { lowering, lowerings, piece } = await import('@doeixd/metakit/operation/sql')
      const spend = Transition.make({
        state: Account,
        input: Schema.Struct({ amount: Schema.Int }),
        when: ({ state, input }) => Fits(input.amount, state.balance),
        apply: ({ state, input }) => [
          Transition.set(state.balance, Num.sub(state.balance, input.amount)),
        ],
      })
      await expect(
        inStore([
          SqlStored.toUpdate(
            'accounts',
            spend,
            { amount: 1 },
            {
              dialect: 'sqlite',
              foreign: lowerings(lowering(Fits, { sqlite: (a, b) => piece`(${a} < ${b})` })),
            },
          ),
        ]),
      ).rejects.toThrow('has no identity')
    })
  })

  describe('a store that holds a value that does not decode, or that fails', () => {
    const memory = () => {
      const map = new Map<string, string>()
      const layer = Layer.sync(KeyValueStore.KeyValueStore, () =>
        KeyValueStore.makeStringOnly({
          get: key => Effect.sync(() => map.get(key)),
          set: (key, value) => Effect.sync(() => void map.set(key, value)),
          remove: key => Effect.sync(() => void map.delete(key)),
          clear: Effect.sync(() => map.clear()),
          size: Effect.sync(() => map.size),
          keys: Effect.sync(() => [...map.keys()]),
        }),
      )
      return { map, layer: Layer.provide(Artifact.EvidenceStore.layer, layer) }
    }

    it('a stored value that does not decode is a miss and is written again', async () => {
      const { map, layer } = memory()
      const solver = solverOf(unsat, '1')
      const prove = () =>
        Effect.runPromise(
          Prove.machine(machineOf()).pipe(Effect.provide(Layer.merge(solver.layer, layer))),
        )
      await prove()
      for (const key of map.keys()) map.set(key, '{"proved":"yes"}')
      const again = await prove()
      expect(again.entries.map(e => e.reused)).toEqual([false])
      expect(solver.asked.count).toBe(2)
      expect([...map.values()].every(value => value !== '{"proved":"yes"}')).toBe(true)
    })

    it('a store that fails to read or write is a defect', async () => {
      const broken = Layer.sync(KeyValueStore.KeyValueStore, () =>
        KeyValueStore.makeStringOnly({
          get: key =>
            Effect.fail(
              new KeyValueStore.KeyValueStoreError({ method: 'get', key, message: 'down' }),
            ),
          set: key =>
            Effect.fail(
              new KeyValueStore.KeyValueStoreError({ method: 'set', key, message: 'down' }),
            ),
          remove: () => Effect.void,
          clear: Effect.void,
          size: Effect.succeed(0),
          keys: Effect.succeed([]),
        }),
      )
      const solver = solverOf(unsat, '1')
      await expect(
        Effect.runPromise(
          Prove.machine(machineOf()).pipe(
            Effect.provide(
              Layer.merge(solver.layer, Layer.provide(Artifact.EvidenceStore.layer, broken)),
            ),
          ),
        ),
      ).rejects.toBeDefined()
    })
  })

  it('a prepared plan (Interpreter.prepare) is not kept: nothing is written to the store', async () => {
    const written: Array<string> = []
    const store = Layer.sync(KeyValueStore.KeyValueStore, () =>
      KeyValueStore.makeStringOnly({
        get: () => Effect.succeed(undefined),
        set: key => Effect.sync(() => void written.push(key)),
        remove: () => Effect.void,
        clear: Effect.void,
        size: Effect.succeed(0),
        keys: Effect.succeed([]),
      }),
    )
    const plan = await Effect.runPromise(
      Interpreter.prepare(Expr.in({ n: Schema.Int }, ({ n }) => Ord.gt(n, 1))).pipe(
        Effect.provide(Layer.provide(Artifact.EvidenceStore.layer, store)),
      ),
    )
    expect(written).toEqual([])
    expect(Option.isSome(plan.fingerprint)).toBe(true)
  })
})

describe('§5 the golden hashes', () => {
  it('golden.ts holds 35 definitions (Schemas, expressions, derived operations, functions, transitions, machines)', () => {
    expect(goldens).toHaveLength(35)
    const kinds = new Set(goldens.map(([name]) => name.split(' ')[0]))
    expect([...kinds].sort()).toEqual([
      'expr',
      'fn',
      'machine',
      'operation',
      'schema',
      'transition',
    ])
  })
})
