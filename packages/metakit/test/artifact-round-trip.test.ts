/**
 * Interpreter/Pairs soundness pass 2026-12-11, Highs 7-16: a decoded
 * artifact or a loaded bundle means exactly what was encoded, or is refused
 * at decode by name. Generated terms (held sets, keyed lists, a union's
 * shared field, a fold over a filtered list, a computed index, a list write
 * through a path with no Schema) go through encode, JSON and decode and
 * evaluate as the original does; generated transitions go through a bundle
 * and load and step as the original does; a bundle changed to say what
 * `Transition.make` refuses is refused.
 * `pnpm mutate packages/metakit/test/artifact-round-trip.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import type { Expression } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import { tableHashes } from '../src/artifactEntry.js'
import { transitionBundleHash } from '../src/bundle.js'
import * as Key from '../src/key.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const attempt = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

/** The seeded generator the soundness probes use (`s = 1664525 * s + 1013904223`). */
const seeded = (seed: number) => {
  let s = seed
  const below = (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return Math.floor((s / 2 ** 32) * n)
  }
  return { below, pick: <T>(items: ReadonlyArray<T>): T => items[below(items.length)]! }
}

/** A value as readers compare it: a held list or set as the list of its elements, a refusal by what it says. */
const plain = (value: unknown): unknown => {
  if (Node.isRefusal(value)) return { refused: [value.reason, value.at, value.detail] }
  if (Keyed.isKeyed(value)) return Keyed.toArray(value).map(plain)
  if (value instanceof Set) return [...value].map(plain).sort()
  if (Array.isArray(value)) return value.map(plain)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]))
  }
  return value
}
const outcome = (result: Result.Result<unknown, Node.Refusal>) =>
  Result.match(result, { onSuccess: plain, onFailure: plain })

const counted = new Map<string, number>()
const count = (shape: string) => counted.set(shape, (counted.get(shape) ?? 0) + 1)

/**
 * Encode `expr`, send it as JSON, decode it against `schema` and `result`,
 * and evaluate both on each of `envs`: the same answer, and a decoded value
 * the result Schema holds.
 */
const roundTrip = async <S extends Schema.Top, R extends Schema.Top>(
  shape: string,
  schema: S,
  result: R,
  expr: Expression<S['Type'], unknown>,
  envs: ReadonlyArray<S['Type']>,
  allowUntypedReads?: boolean,
) => {
  const wire = viaJson(await run(Artifact.encodeExpr(expr)))
  const decoded = await run(
    Artifact.decodeForSchema(wire, {
      schema,
      result,
      ...(allowUntypedReads === true ? { allowUntypedReads: true } : {}),
    }),
  )
  for (const env of envs) {
    expect(Schema.is(schema)(env)).toBe(true)
    const answer = Expr.evalResult(decoded, env)
    expect(outcome(answer)).toEqual(outcome(Expr.evalResult(expr, env)))
    if (Result.isSuccess(answer) && answer.success !== null && result.ast._tag !== 'Unknown') {
      expect(Schema.is(result)(answer.success)).toBe(true)
    }
    count(shape)
  }
}

const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const ByA = Arr.keyed(Row, r => r.a)
const ByBoth = Arr.keyed(
  Row,
  Key.by(r => [r.a, r.b]),
)
const Variants = Schema.Union([
  Schema.TaggedStruct('A', { v: Schema.Int }),
  Schema.TaggedStruct('B', { v: Schema.Int }),
])
const IdRow = Schema.Struct({ id: Schema.Int })
const Ids = Arr.keyed(IdRow, r => r.id)

describe('a decoded artifact evaluates as the expression it came from (Highs 7-12)', () => {
  it('agrees on generated terms of every shape', async () => {
    const { below, pick } = seeded(20261211)
    const ints = () => Array.from({ length: below(4) }, () => below(5) - 2)
    const rows = () => {
      const seen = new Set<number>()
      return Array.from({ length: below(4) }, () => ({ a: below(6), b: below(3) })).filter(
        r => !seen.has(r.a) && (seen.add(r.a), true),
      )
    }
    for (let i = 0; i < 40; i++) {
      // High 7: a held set and keyed lists, counted.
      const SetEnv = Schema.Struct({ x: Sets.of(Schema.String) })
      await roundTrip('held set', SetEnv, Schema.Int, Sets.count(Path.from(SetEnv).x), [
        { x: new Set(ints().map(String)) },
      ])
      const OneKey = Schema.Struct({ x: ByA })
      await roundTrip('keyed by a field', OneKey, Schema.Int, Arr.count(Path.from(OneKey).x), [
        { x: Keyed.make(ByA, rows()) },
      ])
      const TwoKeys = Schema.Struct({ x: ByBoth })
      await roundTrip('keyed by a tuple', TwoKeys, Schema.Int, Arr.count(Path.from(TwoKeys).x), [
        { x: Keyed.make(ByBoth, rows()) },
      ])
      // High 8: a field every variant declares alike.
      const UnionEnv = Schema.Struct({ x: Variants })
      await roundTrip(
        'shared union field',
        UnionEnv,
        Schema.Int,
        Num.add(Path.from(UnionEnv).x.v, below(3)),
        [{ x: { _tag: pick(['A', 'B'] as const), v: below(9) - 4 } }],
      )
      // High 9: a fold over a filtered list reads the list's element Schema.
      const ListOfInts = Schema.Struct({ xs: Schema.Array(Schema.Int) })
      const [keep, find] = [below(3) - 1, below(3) - 1]
      await roundTrip(
        'fold over a filtered list',
        ListOfInts,
        Schema.Boolean,
        Arr.any(
          Arr.keep(Path.from(ListOfInts).xs, x => Eq.is(x, keep)),
          x => Eq.is(x, find),
        ),
        [{ xs: ints() }, { xs: [] }],
      )
      // High 10: an index computed into a path, on a held list.
      const Rows = Schema.Struct({ rows: ByBoth })
      await roundTrip(
        'computed index',
        Rows,
        Schema.NullOr(Schema.Int),
        Path.make<typeof Rows.Type, number | null>(['rows', String(below(3)), pick(['a', 'b'])]),
        [{ rows: Keyed.make(ByBoth, rows()) }],
        true,
      )
      // High 11: a list write through a path with no Schema checks nothing it was not written to.
      const Groups = Schema.Struct({ groups: Schema.Array(Ids) })
      const replacement = Array.from({ length: below(3) }, () => ({ id: below(2) }))
      await roundTrip(
        'list write with no Schema',
        Groups,
        Schema.Unknown,
        Arr.with(Path.of<typeof Groups.Type>().groups, 0, replacement),
        [{ groups: [Keyed.empty(Ids)] }],
        true,
      )
    }
    expect(Object.fromEntries(counted)).toEqual({
      'held set': 40,
      'keyed by a field': 40,
      'keyed by a tuple': 40,
      'shared union field': 40,
      'fold over a filtered list': 80,
      'computed index': 40,
      'list write with no Schema': 40,
    })
  })

  it('keeps the duplicate a list write through a path with no Schema was given', async () => {
    const Groups = Schema.Struct({ groups: Schema.Array(Ids) })
    const expr = Arr.with(Path.of<typeof Groups.Type>().groups, 0, [{ id: 0 }, { id: 0 }])
    const decoded = await run(
      Artifact.decodeForSchema(viaJson(await run(Artifact.encodeExpr(expr))), {
        schema: Groups,
        result: Schema.Unknown,
        allowUntypedReads: true,
      }),
    )
    expect(plain(Expr.evaluate(decoded, { groups: [Keyed.empty(Ids)] }))).toEqual([
      [{ id: 0 }, { id: 0 }],
    ])
  })

  it.each([
    ['an element read as a boolean', Arr.at([1], 0), Schema.Boolean, false],
    ['a literal outside a literal Schema', Expr.lit(2), Schema.Literal(1), false],
    ['a record missing a field', Expr.lit({}), Schema.Struct({ x: Schema.Int }), false],
    ['a literal of the literal Schema', Expr.lit(1), Schema.Literal(1), true],
    ['a record of the struct', Expr.lit({ x: 1 }), Schema.Struct({ x: Schema.Int }), true],
  ] as const)(
    'decodes %s only where its result holds it (High 12)',
    async (_, expr, result, ok) => {
      const wire = viaJson(await run(Artifact.encodeExpr(expr)))
      const decoded = await attempt(Artifact.decodeExpr(wire, { env: {}, result }))
      if (ok) expect(Result.isSuccess(decoded)).toBe(true)
      else
        expect(Result.isFailure(decoded) && decoded.failure).toMatchObject({
          _tag: 'ArtifactDecodeError',
          phase: 'type',
          path: '$',
        })
    },
  )

  it('refuses an integer read where the result is text, through a path with no Schema', async () => {
    const Env = Schema.Struct({ n: Schema.Int })
    const wire = viaJson(await run(Artifact.encodeExpr(Path.of<typeof Env.Type>().n)))
    const decoded = await attempt(
      Artifact.decodeForSchema(wire, {
        schema: Env,
        result: Schema.String,
        allowUntypedReads: true,
      }),
    )
    expect(Result.isFailure(decoded)).toBe(true)
    expect(
      Result.isSuccess(
        await attempt(
          Artifact.decodeForSchema(wire, {
            schema: Env,
            result: Schema.Int,
            allowUntypedReads: true,
          }),
        ),
      ),
    ).toBe(true)
  })

  it('refuses a fold over a place that is no list, through a path with no Schema (High 9)', async () => {
    const Env = Schema.Struct({ n: Schema.Int })
    const expr = Arr.any(Path.of<{ readonly n: ReadonlyArray<number> }>().n, n => Ord.gt(n, 0))
    const decoded = await attempt(
      Artifact.decodeForSchema(viaJson(await run(Artifact.encodeExpr(expr))), {
        schema: Env,
        result: Schema.Boolean,
        allowUntypedReads: true,
      }),
    )
    expect(Result.isFailure(decoded) && decoded.failure).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'type',
      path: 'n',
    })
  })
})

const profile = Language.safeIntK3
const State = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  t: Schema.Literals(['a', 'b']),
  u: Variants,
})
const Input = Schema.Struct({ n: Schema.Int })
const NoSupplied = Schema.Struct({})
const env = { state: State, input: Input, supplied: NoSupplied }
const operators = Object.values(coreOps)

const generated = (seed: number) => {
  const { below, pick } = seeded(seed)
  return Array.from({ length: 60 }, () =>
    Transition.make({
      state: State,
      input: Input,
      when: ({ state, input }) =>
        pick([
          Eq.is(state.t, 'a'),
          Ord.gt(Num.add(state.x, input.n), 0),
          Eq.is(state.u._tag, 'B'),
          Expr.lit(true),
        ]),
      apply: ({ state, input }) => {
        const term = () =>
          pick([Num.add(state.x, input.n), Num.sub(state.u.v, 1), Num.neg(state.y), input.n])
        return below(2) === 0
          ? [Transition.set(state.x, term()), Transition.set(state.u.v, term())]
          : [Transition.set(state.y, term()), Transition.add(state.x, input.n)]
      },
      emits: ({ state, input }) => [
        Transition.emit('Seen', { v: state.u.v, n: input.n }, { when: Eq.is(state.t, 'b') }),
      ],
    }),
  )
}

/** `bundle` changed by `change`, with the fingerprint its new content gives, as a sender could write it. */
const changed = async (
  bundle: Artifact.PortableTransitionBundle,
  change: (bundle: Artifact.PortableTransitionBundle) => Artifact.PortableTransitionBundle,
): Promise<Artifact.PortableTransitionBundle> => {
  const next = change(bundle)
  const hashes = Result.getOrThrow(tableHashes(next.nodes))
  return { ...next, fingerprint: await run(transitionBundleHash(next, hashes)) }
}

/** What `Transition.make` or a step's use of a term refuses, each said by a changed bundle. */
const tampers: ReadonlyArray<
  readonly [
    string,
    (bundle: Artifact.PortableTransitionBundle) => Artifact.PortableTransitionBundle,
    Record<string, unknown>,
  ]
> = [
  [
    'an input contract of null',
    b => ({ ...b, input: null }),
    { _tag: 'ArtifactClaimError', at: '$.input' },
  ],
  [
    'a supplied contract of null',
    b => ({ ...b, supplied: null }),
    { _tag: 'ArtifactClaimError', at: '$.supplied' },
  ],
  [
    'two writes to one target',
    b => ({ ...b, writes: [...b.writes, { ...b.writes[0]!, value: b.writes.at(-1)!.value }] }),
    { _tag: 'ArtifactDecodeError', path: '$.writes' },
  ],
  [
    'an emitted field named _tag',
    b => ({ ...b, emits: [...b.emits, { tag: 'Good', fields: [['_tag', b.when]] }] }),
    { _tag: 'ArtifactDecodeError', path: `$.emits[1].fields` },
  ],
  [
    'an emitted field named twice',
    b => ({
      ...b,
      emits: [
        ...b.emits,
        {
          tag: 'Twice',
          fields: [
            ['f', b.when],
            ['f', b.writes[0]!.value],
          ],
        },
      ],
    }),
    { _tag: 'ArtifactDecodeError', path: `$.emits[1].fields` },
  ],
]

/**
 * A term of another kind than its use, said by changing a literal of the bundle
 * of `x := 0` under `true`, whose nodes are `true` (0) and `0` (1).
 */
const misused: ReadonlyArray<
  readonly [
    string,
    (bundle: Artifact.PortableTransitionBundle) => Artifact.PortableTransitionBundle,
    { readonly at: string; readonly reason: string },
  ]
> = [
  [
    'text written to an integer',
    b => ({ ...b, nodes: [b.nodes[0]!, { _tag: 'Lit', value: 'x' }] }),
    { at: 'write:x', reason: 'write' },
  ],
  [
    'an integer guard',
    b => ({ ...b, nodes: [{ _tag: 'Lit', value: 1 }, b.nodes[1]!] }),
    { at: 'when', reason: 'type' },
  ],
  [
    'an integer emit condition',
    b => ({ ...b, emits: [{ tag: 'E', when: 1, fields: [] }] }),
    { at: 'emit:E:when', reason: 'type' },
  ],
]

describe('a received bundle steps as the transition it came from (Highs 13-16)', () => {
  it('loads generated transitions that step as their originals', async () => {
    const { below, pick } = seeded(611212)
    let steps = 0
    let stepped = 0
    for (const transition of generated(12112026)) {
      const written = await run(Artifact.encodeLoadable(transition, { profile }))
      const received = await run(Artifact.decodeLoadable(viaJson(written.bundle), { env, profile }))
      const loaded = Result.getOrThrow(Interpreter.load(received, operators))
      for (let i = 0; i < 6; i++) {
        const state = {
          x: below(7) - 3,
          y: below(7) - 3,
          t: pick(['a', 'b'] as const),
          u: { _tag: pick(['A', 'B'] as const), v: below(5) - 2 },
        }
        const input = { n: below(5) - 2 }
        const original = Transition.step(transition, state, input)
        expect(Transition.step(loaded, state, input)).toEqual(original)
        steps++
        if (Result.isSuccess(original)) stepped++
      }
    }
    expect(steps).toBe(360)
    expect(stepped).toBeGreaterThan(60)
    expect(steps - stepped).toBeGreaterThan(60)
  })

  it.each(tampers)('refuses a generated bundle changed to carry %s', async (_, change, refusal) => {
    let refused = 0
    for (const transition of generated(5).slice(0, 10)) {
      const written = await run(Artifact.encodeTransitionBundle(transition, { profile }))
      const same = await changed(written, b => b)
      expect(
        Result.isSuccess(await attempt(Artifact.decodeLoadable(viaJson(same), { env, profile }))),
      ).toBe(true)
      const decoded = await attempt(
        Artifact.decodeLoadable(viaJson(await changed(written, change)), { env, profile }),
      )
      expect(Result.isFailure(decoded) && decoded.failure).toMatchObject(refusal)
      refused++
    }
    expect(refused).toBe(10)
  })

  it.each(misused)('refuses a bundle whose term is %s', async (_, change, refusal) => {
    const X = Schema.Struct({ x: Schema.Int })
    const zero = Transition.make({
      state: X,
      input: NoSupplied,
      apply: ({ state }) => [Transition.set(state.x, 0)],
    })
    const written = await run(Artifact.encodeTransitionBundle(zero, { profile }))
    const xEnv = { state: X, input: NoSupplied, supplied: NoSupplied }
    expect(written.nodes).toEqual([
      { _tag: 'Lit', value: true },
      { _tag: 'Lit', value: 0 },
    ])
    const decoded = await attempt(
      Artifact.decodeLoadable(viaJson(await changed(written, change)), { env: xEnv, profile }),
    )
    expect(Result.isFailure(decoded) && decoded.failure).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [expect.objectContaining(refusal)],
    })
  })
})
