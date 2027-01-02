/**
 * The checker names a read by its place where every read of it that its Schema
 * declares gives one value, and by its forms where two of them can differ.
 * Each shape is read with every list of forms, alone and inside a larger term.
 */
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Path, Sets, Transition } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { fieldReads, fieldsOf } from '../src/abstract/fields.js'
import { freeRead, HELD_READS } from '../src/readPlan.js'

const some = Option.some
const none = Option.none()
const A = Schema.TaggedStruct('A', { v: Schema.Option(Schema.Int) })
const B = Schema.TaggedStruct('B', { v: Schema.NullOr(Schema.Int) })

interface Shape {
  readonly name: string
  readonly field: Schema.Codec<unknown>
  readonly values: ReadonlyArray<unknown>
  /** What is read under the field; the field itself where none is given. */
  readonly under?: string
  /** Two declared reads of it that give different values. */
  readonly differs?: true
}

const shapes: ReadonlyArray<Shape> = [
  { name: 'a list', field: Schema.Array(Schema.Int), values: [[], [1, -0]] },
  {
    name: 'a list of Options',
    field: Schema.Array(Schema.Option(Schema.Int)),
    values: [[none, some(1)]],
  },
  { name: 'a list or null', field: Schema.NullOr(Schema.Array(Schema.Int)), values: [null, [1]] },
  {
    name: 'an Option of a list',
    field: Schema.Option(Schema.Array(Schema.Int)),
    values: [none, some([1])],
  },
  {
    name: 'an Option of a struct',
    field: Schema.Option(Schema.Struct({ a: Schema.Int })),
    values: [none, some({ a: 1 })],
  },
  {
    name: 'an Option or undefined',
    field: Schema.UndefinedOr(Schema.Option(Schema.Int)),
    values: [undefined, none, some(1)],
  },
  {
    name: 'an Option or a number',
    field: Schema.Union([Schema.Option(Schema.Int), Schema.Int]),
    values: [none, some(1), 1],
  },
  { name: 'a set', field: Sets.of(Schema.Int) as Schema.Codec<unknown>, values: [new Set([1])] },
  {
    name: 'anything',
    field: Schema.Unknown,
    values: [null, 1, { _tag: 'Some', value: 1 }, [1]],
  },
  {
    name: 'a record like a Some',
    field: Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int }),
    values: [{ _tag: 'Some', value: 1 }],
  },
  {
    name: 'an Option of a record like a Some',
    field: Schema.Option(Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })),
    values: [none, some({ _tag: 'Some', value: 1 })],
  },
  {
    name: 'a field of a union',
    field: Schema.Union([A, B]),
    under: 'v',
    values: [
      { _tag: 'A', v: some(1) },
      { _tag: 'A', v: none },
      { _tag: 'B', v: null },
    ],
  },
  {
    name: 'a key of a record',
    field: Schema.Record(Schema.String, Schema.Option(Schema.Int)),
    under: 'k',
    values: [{}, { k: some(1) }, { k: none }],
  },
  {
    name: 'a field under an Option',
    field: Schema.Option(Schema.Struct({ k: Schema.Array(Schema.Int) })),
    under: 'k',
    values: [none, some({ k: [1] })],
  },
  {
    name: 'an Option of an Option, or a number',
    field: Schema.Union([Schema.Option(Schema.Option(Schema.Int)), Schema.Int]),
    values: [1, none, some(none), some(some(1))],
    differs: true,
  },
  {
    name: 'an Option of an Option',
    field: Schema.Option(Schema.Option(Schema.Int)),
    values: [none, some(none), some(some(1))],
    differs: true,
  },
  {
    name: 'an Option of an Option or null',
    field: Schema.Option(Schema.NullOr(Schema.Option(Schema.Int))),
    values: [none, some(null), some(some(1))],
    differs: true,
  },
  {
    name: 'a field under an Option of an Option',
    field: Schema.Option(Schema.Option(Schema.Struct({ k: Schema.Int }))),
    under: 'k',
    values: [none, some(some({ k: 1 }))],
    differs: true,
  },
]

const formLists = (length: number): ReadonlyArray<ReadonlyArray<Node.HeldRead>> =>
  length === 0
    ? [[]]
    : formLists(length - 1).flatMap(rest => HELD_READS.map(form => [...rest, form]))

const readsOf = ({ field, under }: Shape) => {
  const segments = ['f', ...(under === undefined ? [] : [under])]
  const Env = Schema.Struct({ f: field })
  const reads = fieldReads(fieldsOf([[[], Env]]))
  const lists = formLists(segments.length + 1)
  const plans = [
    freeRead(segments.length),
    ...lists.map(positions => ({ positions, terminal: 'declared' as const })),
  ]
  const paths = plans.map(forms => Node.Path({ segments, ast: Option.none(), forms }))
  return { Env, reads, paths }
}
const isNullOf = (node: Node.Node) => Path.nodeOf(Opt.isNone(Expr.fromNode(node)))
const given = (node: Node.Node, env: unknown) => Expr.evalResult(Expr.fromNode(node), env)

describe('one key for the reads of a place that give one value', () => {
  it.each(shapes)('$name: reads of one key agree on every covered value', shape => {
    const { Env, reads, paths } = readsOf(shape)
    for (const wrap of [(node: Node.Node) => node, isNullOf]) {
      const byKey = new Map<string, Array<Node.Node>>()
      for (const node of paths.map(wrap)) {
        const { key } = reads.of(node)
        byKey.set(key, [...(byKey.get(key) ?? []), node])
      }
      for (const value of shape.values) {
        const env = { f: value }
        expect(covers(Env)(env)).toBe(true)
        for (const [key, [first, ...rest]] of byKey) {
          for (const node of rest) expect(given(node, env), key).toEqual(given(first!, env))
        }
      }
    }
  })

  it.each(shapes)('$name: its declared reads have one key where none differs', shape => {
    const { reads, paths } = readsOf(shape)
    const declared = paths.filter(
      path => path.forms.terminal === 'declared' && reads.of(path).declared,
    )
    expect(declared.length).toBeGreaterThan(1)
    for (const wrap of [(node: Node.Node) => node, isNullOf]) {
      const keys = new Set(declared.map(path => reads.of(wrap(path)).key))
      expect(keys.size > 1).toBe(shape.differs === true)
    }
  })
})

const answers = async (state: Schema.Top, step: Transition.Transition<any, any, any, any>) => [
  Abstract.checkTransition(state, step)._tag,
  (await Effect.runPromise(Prove.transition(state, step, { timeoutMs: 10_000 })))._tag,
]

/** A rule is written over the state, and a step reads the state it is given as a slice. */
describe('a rule and a step that read one place', () => {
  it('keeps a rule over a union that a write of another field makes true', async () => {
    const state = Schema.Struct({ y: Schema.Union([A, B]), n: Schema.Int }).pipe(
      Expr.refine($ => Bool.or(Eq.is($.n, 1), Opt.isSome($.y.v))),
    )
    const step = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    expect(await answers(state, step)).toEqual(['True', 'True'])
  })

  it('keeps a rule over a key of a record that a write of another field makes true', async () => {
    const state = Schema.Struct({
      y: Schema.Record(Schema.String, Schema.Int),
      n: Schema.Int,
    }).pipe(Expr.refine($ => Bool.or(Eq.is($.n, 1), Opt.isSome($.y['k']!))))
    const step = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    expect(await answers(state, step)).toEqual(['True', 'True'])
  })

  it('refutes a guard that the count in a rule excludes, and no other', () => {
    const Base = Schema.Struct({ list: Schema.NullOr(Schema.Array(Schema.Int)) })
    const Ruled = Base.pipe(Expr.refine($ => Num.lte(Arr.count($.list), 1)))
    const guard = (least: number) =>
      Transition.make({
        state: Base,
        input: Schema.Struct({}),
        when: ({ state }) => Num.gt(Arr.count(state.list), least),
        apply: () => [],
      }).when
    const Env = Schema.Struct({
      state: Ruled,
      input: Schema.Struct({}),
      supplied: Schema.Struct({}),
    })
    const never = (least: number) => Abstract.checkInvariant(Env, Bool.not(guard(least)))._tag
    expect(never(1)).toBe('True')
    expect(never(0)).not.toBe('True')
  })
})

/** A place typed `Unknown` takes every value one holds, each absence included. */
describe('a copy between two places of any value', () => {
  const values: ReadonlyArray<unknown> = [
    null,
    undefined,
    NaN,
    -0,
    1n,
    'a\0\uD800',
    { _tag: 'Some', value: 1 },
    [{ a: NaN }],
    new Map([[1, 2]]),
    new Date(0),
    Symbol('any'),
  ]
  const State = Schema.Struct({ x: Schema.Unknown, y: Schema.Unknown, n: Schema.Int })
  const Input = Schema.Struct({ x: Schema.Unknown })
  const settled = Bool.or(Eq.is(Path.from(State).n, 1), Opt.isSome(Path.from(State).y))
  const absent = Opt.isNone(Path.from(State).x)
  const step = (state: typeof State, write: 'in' | 'copy' | 'chosen') =>
    Transition.make({
      state,
      input: Input,
      apply: ({ state, input }) => [
        write === 'copy'
          ? Transition.set(state.y, state.x)
          : Transition.set(
              state.x,
              write === 'in'
                ? input.x
                : Expr.when(Eq.is(state.n, 1), { then: input.x, else: state.y }),
            ),
      ],
    })

  it.each([
    { name: 'the input, under a rule on another field', rule: settled, write: 'in' },
    { name: 'a choice, under a rule on another field', rule: settled, write: 'chosen' },
    { name: 'a field a rule says is absent', rule: absent, write: 'copy' },
  ] as const)(
    'is proved and never refused: $name',
    async ({ rule, write }) => {
      const state = State.pipe(Expr.refine(() => rule))
      expect(await answers(state, step(state, write))).toEqual(['True', 'True'])
      let ran = 0
      for (const x of values)
        for (const y of values)
          for (const n of [0, 1])
            for (const given of values) {
              const start = { x, y, n }
              if (!covers(state)(start) || !covers(Input)({ x: given })) continue
              ran++
              const after = Transition.run(step(state, write), start, { x: given })
              expect(Result.isSuccess(after)).toBe(true)
            }
      expect(ran).toBeGreaterThan(200)
    },
    30_000,
  )

  it.each([
    { name: 'a number', to: Schema.Int },
    { name: 'a number or null', to: Schema.NullOr(Schema.Int) },
  ])('is not proved into $name', async ({ to }) => {
    const Base = Schema.Struct({ y: to })
    const narrow: Transition.Transition<any, any, any, any> = Transition.make({
      state: Base,
      input: Input,
      // cast: the copy is one the types refuse
      apply: ({ state, input }) => [Transition.set(state.y, input.x as never)],
    })
    expect(await answers(Base, narrow)).not.toContain('True')
  })
})
