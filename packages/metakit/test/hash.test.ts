import { createHash } from 'node:crypto'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Ord, type Expression } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Interpreter from '../src/interpreter.js'
import * as Kit from '../src/kit.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const { Hash } = Artifact

// The rule of `docs/semantics.md` ("Content hashes"), written again without the module:
// SHA-256 of the UTF-8 text `["<tag>",<canonical payload>]`.
const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`

const text = (value: Artifact.Hash.Hashable): string => Result.getOrThrow(Hash.canonical(value))

const refusal = (value: Artifact.Hash.Hashable): Artifact.Hash.Unhashable => {
  const result = Hash.canonical(value)
  if (Result.isSuccess(result)) throw new Error(`expected no hash, got ${result.success}`)
  return result.failure
}

const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

describe('canonical JSON', () => {
  it('sorts keys by UTF-16 code units at every depth and leaves out a key holding undefined', () => {
    expect(text({ b: 1, a: { d: [{ z: 1, y: 2 }], c: null }, B: true, gone: undefined })).toBe(
      '{"B":true,"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}',
    )
    // U+1F600's first code unit, 0xD83D, sorts before U+FFFF; code-point order would put it after.
    expect(text({ '\u{1F600}': 1, '￿': 2 })).toBe('{"\u{1F600}":1,"￿":2}')
  })

  it('keeps list order', () => {
    expect(text([3, 1, 2])).toBe('[3,1,2]')
  })

  it('writes numbers as ECMAScript does and refuses -0, NaN and the infinities', () => {
    expect(text([1.0, 0.1, 1e21, 5e-7, -3, 2 ** 53])).toBe('[1,0.1,1e+21,5e-7,-3,9007199254740992]')
    expect(text(0)).toBe('0')
    for (const bad of [-0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(refusal({ n: [bad] })).toMatchObject({ reason: 'leaf' })
    }
    expect(refusal({ n: [-0] }).detail).toBe('the number -0 at /n/0')
  })

  it('escapes as JSON.stringify does, keeping a lone surrogate apart from U+FFFD', () => {
    expect(text('a"\\\n\u0000é\u{1F600}')).toBe('"a\\"\\\\\\n\\u0000é\u{1F600}"')
    expect(text('\uD800')).toBe('"\\ud800"')
    expect(text('\uD800')).not.toBe(text('�'))
    expect(text({ '\uDC00': 1 })).toBe('{"\\udc00":1}')
  })

  it('refuses a leaf JSON cannot write, naming where it is', () => {
    // @ts-expect-error a bigint is not Hashable
    expect(refusal({ a: [1n] }).detail).toBe('bigint at /a/0')
    // @ts-expect-error a function is not Hashable
    expect(refusal({ f: () => 1 }).detail).toBe('function at /f')
    // @ts-expect-error a Date is not Hashable
    expect(refusal([new Date(0)]).detail).toBe('a class instance at /0')
    // @ts-expect-error undefined is not Hashable in a list
    expect(refusal([1, undefined]).detail).toBe('undefined at /1')
  })
})

describe('Hash.digest', () => {
  it('hashes the tag with the payload, so one payload of two kinds has two hashes', async () => {
    const payload = { a: 1 }
    const [expr, transition] = await Effect.runPromise(
      Effect.all([
        Hash.digest(Hash.domains.expr, payload),
        Hash.digest(Hash.domains.transition, payload),
      ]),
    )
    expect(expr).toBe(recompute('metakit/expr@4', '{"a":1}'))
    expect(transition).toBe(recompute('metakit/transition@7', '{"a":1}'))
    expect(expr).not.toBe(transition)
  })

  it('names each domain by its kind and version', () => {
    expect(Object.values(Hash.domains).map(d => d.tag)).toEqual([
      'metakit/expr@4',
      'metakit/transition@7',
      'metakit/transition-spec@1',
      'metakit/operation@2',
      'metakit/fn@2',
      'metakit/machine@4',
      'metakit/migration@1',
      'metakit/relation@1',
      'metakit/policy@1',
      'metakit/kept@1',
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

  it('fails with Unhashable, not a hash of the wrong text', async () => {
    const error = await failureOf(Hash.digest(Hash.domains.expr, { n: Number.NaN }))
    expect(error).toBeInstanceOf(Hash.Unhashable)
  })
})

const Item = Schema.Struct({ q: Schema.Int })
const qtyOverOne = Expr.in({ qty: Schema.Int }, ({ qty }) => Ord.gt(qty, 1))
// The interface of `Schema.Int`, as `docs/semantics.md` ("The interface of a Schema") writes it.
const INT = '{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]}'
// Node by node (`docs/semantics.md`, "A node's hash"): each child written as its hash.
const QTY = recompute(
  'metakit/expr@4',
  `{"_tag":"Path","forms":["storage","exact"],"read":${INT},"segments":["qty"]}`,
)
const ONE = recompute('metakit/expr@4', '{"_tag":"Lit","value":1}')
const QTY_OVER_ONE = recompute(
  'metakit/expr@4',
  `{"_tag":"Call","args":["${QTY}","${ONE}"],"op":{"_tag":"Core","id":"ord.gt"}}`,
)

describe('every hash goes through the module', () => {
  it("Artifact.fingerprint is the root node's hash, each child written as its own", async () => {
    const fp = await Effect.runPromise(Artifact.fingerprint(qtyOverOne))
    expect(fp).toBe(QTY_OVER_ONE)
  })

  it('Artifact.schemaFingerprint is the schema hash of the interface', async () => {
    const fp = await Effect.runPromise(Artifact.schemaFingerprint(Schema.Int))
    expect(fp).toBe(recompute('metakit/schema@2', INT))
  })

  it('Artifact.evidenceKey is ev: and the evidence hash of its record', async () => {
    const fingerprint = await Effect.runPromise(Artifact.fingerprint(qtyOverOne))
    const key = await Effect.runPromise(
      Artifact.evidenceKey({
        fingerprint,
        reader: { id: 'metakit/sql', version: '2' },
        assumptions: { timeoutMs: 10 },
      }),
    )
    expect(key).toEqual(
      Option.some(
        `ev:${recompute(
          'metakit/evidence@2',
          `{"assumptions":{"timeoutMs":10},"fingerprint":"${fingerprint}","foreignIdentities":{},"reader":{"id":"metakit/sql","version":"2"}}`,
        )}`,
      ),
    )
  })

  it('Interpreter.prepare carries the same fingerprint', async () => {
    const plan = await Effect.runPromise(Interpreter.prepare(qtyOverOne))
    expect(plan.fingerprint).toEqual(Option.some(QTY_OVER_ONE))
  })

  it('a transition in the SemanticIndex is the transition hash of its parts', async () => {
    const Counter = Schema.Struct({ n: Schema.Int })
    const bump = Transition.make({
      state: Counter,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const CounterRefs = Kit.refs('Counter', { bump })
    const index = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.transition(CounterRefs.bump)]),
    )
    const info = await Effect.runPromise(index.definition(CounterRefs.bump))
    const part = (expr: Expression<never, unknown>) => Effect.runSync(Artifact.fingerprint(expr))
    const empty = text(Effect.runSync(Artifact.schemaInterface(Schema.Struct({}))))
    const write = bump.writes[0]!
    expect(info.fingerprint).toEqual(
      Option.some(
        recompute(
          'metakit/transition@7',
          `{"carried":[],"emits":[],"input":${empty},"state":${text(Effect.runSync(Artifact.schemaInterface(Counter)))},"supplied":${empty},"when":"${part(bump.when)}","writes":[{"target":["n"],"value":"${part(write.value)}","way":"add"}]}`,
        ),
      ),
    )
  })
})

describe('no hash, and only for a definition that holds what has none', () => {
  const opaque = Expr.opaque({ name: 'host' }, () => 1)
  const nan = Expr.lit(Number.NaN)
  const big = Expr.lit(Array.from({ length: 3000 }, (_, i) => i))

  it('says opaque or leaf as a typed reason', async () => {
    expect(await failureOf(Artifact.fingerprint(opaque))).toMatchObject({
      _tag: 'Unhashable',
      reason: 'opaque',
    })
    expect(await failureOf(Artifact.fingerprint(nan))).toMatchObject({
      _tag: 'Unhashable',
      reason: 'leaf',
    })
  })

  it('keeps a limit an error of its own (K18)', async () => {
    expect(await failureOf(Artifact.fingerprint(big))).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
    })
    expect(await failureOf(Interpreter.prepare(big))).toMatchObject({ _tag: 'ArtifactLimitError' })
    const BigRefs = Kit.refs('Test', { big })
    expect(
      await failureOf(Tooling.makeIndex([Tooling.Definition.expr(BigRefs.big)])),
    ).toMatchObject({ _tag: 'ArtifactLimitError' })
  })

  it('reads no hash as Option.none() in the index and in a prepared plan', async () => {
    const BadRefs = Kit.refs('Test', { opaque, nan })
    const index = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.expr(BadRefs.opaque),
        Tooling.Definition.expr(BadRefs.nan),
      ]),
    )
    const infos = await Effect.runPromise(index.list())
    expect(infos.map(i => [i.id, Option.isNone(i.fingerprint)])).toEqual([
      [BadRefs.nan.address, true],
      [BadRefs.opaque.address, true],
    ])
    const plan = await Effect.runPromise(Interpreter.prepare(opaque))
    expect(Option.isNone(plan.fingerprint)).toBe(true)
  })
})

describe('K8: a free path whose head is $r0', () => {
  it('does not share a fingerprint with a bound read', async () => {
    const Env = { $r0: Item, xs: Schema.Array(Item) }
    const bound = Expr.in(Env, ({ xs }) => Arr.any(xs, x => Ord.gt(x.q, 0)))
    const free = Expr.in(Env, ({ $r0, xs }) => Arr.any(xs, () => Ord.gt($r0.q, 0)))
    const [a, b] = await Effect.runPromise(
      Effect.all([Artifact.fingerprint(bound), Artifact.fingerprint(free)]),
    )
    expect(a).not.toBe(b)
  })
})
