/**
 * `Interpreter.prepare` against reference evaluation over generated terms
 * (the 2026-12-11 Interpreter soundness pass, Highs 1-6). A prepared plan
 * answers as `Expr.evalResult` does on every term, held values included; two
 * plans with one evidence key answer alike; and a plan called portable encodes.
 */
import { isDeepStrictEqual } from 'node:util'
import { Arr, Eq, Expr, Node, Num, Path, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { make as makeFn } from '@doeixd/metakit/fn'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

// The report's recurrence, so a seed here reproduces with its probes.
const seeded = (seed: number) => {
  let s = seed >>> 0
  return (n: number): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    // The high bits: an LCG's low bits repeat with a short period.
    return Math.floor((s / 4294967296) * n)
  }
}

const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const Rows = Arr.keyed(
  Row,
  Key.by(r => [r.a, r.b]),
)
const Item = Schema.Struct({ id: Schema.Int })
const Items = Arr.keyed(Item, r => r.id)
const State = Schema.Struct({
  tags: Sets.of(Schema.String),
  rows: Rows,
  groups: Schema.Array(Items),
  zero: Schema.Finite,
})
type State = typeof State.Type
const p = Path.from(State)

const shapes = [
  'empty set',
  'set read',
  'set count',
  'keyed row read',
  'keyed row missing',
  '-0 literal',
  '-0 opaque',
  '-0 read',
  'list replace',
  'duplicate keys',
  'list append',
  'kernel fold',
  'owned fold',
] as const
type Shape = (typeof shapes)[number]

const tagDraws: ReadonlyArray<ReadonlySet<string>> = [new Set(), new Set(['b', 'a'])]
const rowDraws = [
  [],
  [{ a: 1, b: 0 }],
  [
    { a: 1, b: 0 },
    { a: 2, b: 5 },
  ],
]
const groupDraws = [[], [Keyed.empty(Items)], [Keyed.make(Items, [{ id: 0 }]), Keyed.empty(Items)]]
const zeroDraws = [0, -0, 2]
const replacements = [[], [{ id: 0 }], [{ id: 0 }, { id: 0 }], [{ id: 1 }, { id: 2 }]]
const duplicated = (rows: ReadonlyArray<{ readonly id: number }>) =>
  new Set(rows.map(row => row.id)).size < rows.length

/** A value or a refusal's reason, place and detail, so two answers compare by content. */
const answer = (out: unknown): unknown =>
  Node.isRefusal(out) ? { reason: out.reason, at: out.at, detail: out.detail } : out

const agree = (left: unknown, right: unknown) => isDeepStrictEqual(answer(left), answer(right))

describe('Interpreter.prepare answers as evaluation does (generated)', () => {
  it('agrees on held values, keyed lists, sets, -0, duplicate keys and owned folds', async () => {
    const draw = seeded(20261211)
    const pick = <A>(pool: ReadonlyArray<A>): A => pool[draw(pool.length)]!
    const counts = new Map<Shape, number>(shapes.map(shape => [shape, 0]))
    const seen = new Set<Shape>()
    const mark = (shape: Shape) => seen.add(shape)

    const numeric = (depth: number): Expr.Expr<State, number> => {
      const choice = draw(depth > 0 ? 9 : 7)
      switch (choice) {
        case 0:
          mark('set count')
          return Sets.count(p.tags)
        case 1:
          return Arr.count(p.rows)
        case 2: {
          const index = draw(3)
          mark(index < 1 ? 'keyed row read' : 'keyed row missing')
          return Path.make<State, number>(['rows', String(index), pick(['a', 'b'])])
        }
        case 3:
          mark('-0 read')
          return p.zero
        case 4:
          mark('-0 literal')
          return Expr.lit(-0)
        case 5:
          mark('-0 opaque')
          return Expr.opaque({ name: 'zero' }, () => -0)
        case 6:
          return Expr.lit(draw(3))
        case 7:
          return Num.add(numeric(depth - 1), numeric(depth - 1))
        default:
          return Expr.when(Eq.is(numeric(depth - 1), numeric(depth - 1)), {
            then: numeric(depth - 1),
            else: numeric(depth - 1),
          })
      }
    }
    const term = (): Expr.Expr<State, unknown> => {
      switch (draw(4)) {
        case 0:
          mark('set read')
          return p.tags
        case 1: {
          const rows = pick(replacements)
          mark('list replace')
          if (duplicated(rows)) mark('duplicate keys')
          return Arr.with(p.groups, draw(2), rows)
        }
        case 2:
          mark('kernel fold')
          return Arr.any(p.rows, row => Eq.is(row.a, draw(3)))
        default:
          return numeric(2)
      }
    }
    const environment = (): State => {
      const tags = pick(tagDraws)
      if (tags.size === 0) mark('empty set')
      return {
        tags,
        rows: Keyed.make(Rows, pick(rowDraws)),
        groups: pick(groupDraws),
        zero: pick(zeroDraws),
      }
    }

    const compare = async <Env>(expr: Expr.Expr<Env, unknown>, envs: ReadonlyArray<Env>) => {
      const plan = await Effect.runPromise(Interpreter.prepare(expr))
      for (const env of envs) {
        const reference = Expr.evalResult(expr, env)
        const expected = Result.isFailure(reference) ? reference.failure : reference.success
        expect(agree(plan.evaluateSync(env), expected), `${String(expected)}`).toBe(true)
        const viaEffect = await Effect.runPromise(Effect.result(plan.evaluate(env)))
        expect(
          agree(Result.isFailure(viaEffect) ? viaEffect.failure : viaEffect.success, expected),
        ).toBe(true)
      }
      for (const shape of seen) counts.set(shape, counts.get(shape)! + 1)
      seen.clear()
      return plan
    }

    for (let i = 0; i < 400; i++) {
      seen.clear()
      const expr = term()
      await compare(expr, [environment(), environment()])
    }

    // arr.at needs the argument's declaration to open an Option at the selected position.
    const { options } = Path.from(
      Schema.Struct({ options: Schema.Array(Schema.Option(Schema.Int)) }),
    )
    const first = await compare(Arr.at(options, 0), [
      { options: [Option.some(4)] },
      { options: [Option.none()] },
    ])
    expect(first.evaluateSync({ options: [Option.some(4)] })).toBe(4)
    expect(first.evaluateSync({ options: [Option.none()] })).toBeNull()

    // A transition's write value reads the whole step environment; a row with a key the
    // list holds is a duplicate.
    const append = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.rows, { a: 1, b: 0 })],
    }).writes[0]!.value
    for (const rows of rowDraws) {
      mark('list append')
      if (rows.some(row => row.a === 1 && row.b === 0)) mark('duplicate keys')
      const state = { ...environment(), rows: Keyed.make(Rows, rows) }
      await compare(append, [{ state, input: {}, supplied: {} }])
    }

    // A placed child's guard folds the rows by the placement's own reading.
    const placed = Machine.each(
      Path.from(Schema.Struct({ items: Items })).items,
      Machine.make({
        state: Item,
        transitions: {
          Check: Transition.make({ state: Item, input: Schema.Struct({}), apply: () => [] }),
        },
      }),
    ).transitions.Check
    mark('owned fold')
    const plan = await compare(
      placed.when,
      [[], [{ id: 1 }], [{ id: 2 }]].map(rows => ({
        state: { items: Keyed.make(Items, rows) },
        input: { id: 1 },
        supplied: {},
      })),
    )
    expect(plan.portable).toBe(false)

    for (const shape of shapes) expect(counts.get(shape), shape).toBeGreaterThan(0)
  })

  it('calls a plan portable only where its expression encodes', async () => {
    const placed = Machine.each(
      Path.from(Schema.Struct({ items: Items })).items,
      Machine.make({
        state: Item,
        transitions: {
          Check: Transition.make({ state: Item, input: Schema.Struct({}), apply: () => [] }),
        },
      }),
    ).transitions.Check
    const terms: ReadonlyArray<Expr.Expr<never, unknown>> = [
      placed.when,
      Arr.any(p.rows, row => Eq.is(row.a, 1)),
      Sets.count(p.tags),
    ]
    for (const expr of terms) {
      const plan = await Effect.runPromise(Interpreter.prepare(expr))
      const encoded = await Effect.runPromise(Effect.result(Artifact.encodeExpr(expr)))
      expect(plan.portable, String(Path.nodeOf(expr)._tag)).toBe(Result.isSuccess(encoded))
    }
  })
})

describe('Interpreter.prepare evidence keys (generated)', () => {
  const f = Operation.define({ id: 'f', version: 1, args: [Schema.Int], returns: Schema.Int })
  const g = Operation.derived({
    id: 'g',
    definition: makeFn({ x: Schema.Int }, ({ x }) => f(x)).returns(Schema.Int),
    args: params => [params.x],
  })
  const x = Path.from(Schema.Struct({ x: Schema.Int })).x

  it('gives one key only to plans that answer alike', async () => {
    const terms = [f(x), g(x), Num.add(g(x), 1)]
    const allowlists = [undefined, [], [f.descriptor], [g.descriptor], [f.descriptor, g.descriptor]]
    const identityDraws = [
      (_: number) => undefined,
      (_: number) => [[g, Option.some('g-js')]] as const,
      (c: number) => [[f, Option.some(`f-js-${c}`)]] as const,
      (c: number) =>
        [
          [g, Option.some('g-js')],
          [f, Option.some(`f-js-${c}`)],
        ] as const,
    ]
    const byKey = new Map<string, ReadonlyArray<unknown>>()
    let shared = 0
    let keyless = 0
    for (const [t, expr] of terms.entries()) {
      for (const c of [1, 2]) {
        const foreign = Operation.implementations(
          'table',
          g.implementation,
          Operation.implement(f, n => n + c),
        )
        for (const allowlist of allowlists) {
          for (const identities of identityDraws) {
            const claimed = identities(c)
            const layer: Layer.Layer<never> = Interpreter.layer({ foreign, allowlist })
            const plan = await Effect.runPromise(
              Interpreter.prepare(
                expr,
                claimed === undefined ? undefined : { foreignIdentities: claimed },
              ).pipe(Effect.provide(layer)),
            )
            const answers = [0, 1].map(n => answer(plan.evaluateSync({ x: n })))
            if (Option.isNone(plan.evidenceKey)) {
              keyless++
              continue
            }
            const earlier = byKey.get(plan.evidenceKey.value)
            if (earlier === undefined) byKey.set(plan.evidenceKey.value, answers)
            else {
              shared++
              expect(answers, `term ${t}, f + ${c}`).toEqual(earlier)
            }
          }
        }
      }
    }
    expect(shared).toBeGreaterThan(0)
    expect(keyless).toBeGreaterThan(0)
    expect(byKey.size).toBeGreaterThan(1)
  })
})
