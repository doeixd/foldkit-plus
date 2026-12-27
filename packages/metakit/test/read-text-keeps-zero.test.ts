/**
 * A read that carries its Schema makes text well formed and a -0 a 0, at every
 * depth, so a check that reads both can admit a value held and refuse what a
 * step really stores. `covers` asks of the value the read gives.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Rec, Transition } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'

const lone = '\uD800'
/** Admits `lone` beside -0 and refuses what the two are read as. */
const both = (s: unknown, n: unknown): boolean =>
  (s === lone) === Object.is(n, -0) && !(s === '\uFFFD' && n === 0)
const Row = Schema.Struct({ s: Schema.String, n: Schema.Number }).check(
  Schema.makeFilter(({ s, n }) => both(s, n)),
)
const Zero = (zero: number) => Schema.Number.check(Schema.makeFilter(n => Object.is(n, zero)))
const row = { s: lone, n: -0 }
interface Tree {
  readonly s: string
  readonly n: number
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  s: Schema.String,
  n: Schema.Number,
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
}).check(Schema.makeFilter(({ s, n }) => both(s, n)))

interface Case {
  readonly name: string
  readonly field: Schema.Codec<unknown>
  readonly held: unknown
  readonly start: unknown
}

/** Each field's check admits `held` and refuses what it is read as. */
const refused: ReadonlyArray<Case> = [
  { name: 'a record in a list', field: Schema.Array(Row), held: [row], start: [] },
  {
    name: 'a tuple',
    field: Schema.Tuple([Schema.String, Schema.Number]).check(
      Schema.makeFilter(([s, n]) => both(s, n)),
    ),
    held: [lone, -0],
    start: ['a', 0],
  },
  {
    name: 'members of a union',
    field: Schema.Array(
      Schema.Union([
        Schema.Struct({ s: Schema.Literal(lone), n: Zero(-0) }),
        Schema.Struct({ s: Schema.Literal('\uFFFD'), n: Zero(1) }),
      ]),
    ),
    held: [row],
    start: [],
  },
  {
    name: 'a list in an Option',
    field: Schema.Option(Schema.Array(Row)),
    held: Option.some([row]),
    start: Option.none(),
  },
  {
    name: 'a declaration of its own',
    field: Schema.Array(
      Schema.declare((held: unknown): held is typeof row => {
        const part = held as typeof row | null
        return typeof part === 'object' && part !== null && both(part.s, part.n)
      }),
    ),
    held: [row],
    start: [],
  },
  {
    name: 'a recursive record',
    field: Schema.Array(Tree),
    held: [{ s: 'a', n: 0, kids: [{ ...row, kids: [] }] }],
    start: [],
  },
  {
    name: 'a record key',
    field: Schema.Array(
      Schema.Record(Schema.String, Schema.Number).check(
        Schema.makeFilter(held => Object.entries(held).every(([k, n]) => both(k, n))),
      ),
    ),
    held: [{ [lone]: -0 }],
    start: [],
  },
]

/** `target := v`, asked of the checker alone, then with a condition only the solver answers. */
const copies = (field: Schema.Codec<unknown>, source = field) =>
  [false, true].map(solver => {
    const state = Schema.Struct({ target: field })
    return {
      state,
      input: Schema.Struct({ v: source }),
      step: Transition.make({
        state,
        input: Schema.Struct({ v: source }),
        apply: ({ state, input }) => [Transition.set(state.target, input.v)],
        ...(solver ? { ensures: () => Expr.lit(true) } : {}),
      }),
    }
  })

const answers = async (state: Schema.Top, step: Transition.Transition<any, any, any, any>) => [
  Abstract.checkTransition(state, step)._tag,
  (await Effect.runPromise(Prove.transition(state, step, { timeoutMs: 10_000 })))._tag,
]

describe('a check that reads text and a number together', () => {
  it.each(refused)('leaves out what a copy cannot store: $name', async ({ field, held, start }) => {
    for (const { state, input, step } of copies(field)) {
      expect(Schema.is(state)({ target: held })).toBe(true)
      const ran = Transition.run(step, { target: start }, { v: held })
      expect(Result.isFailure(ran) && ran.failure).toMatchObject({ why: { _tag: 'Invalid' } })
      expect(covers(state)({ target: start })).toBe(true)
      expect(covers(input)({ v: held })).toBe(false)
      // So the proof of every value that is covered stands.
      expect(await answers(state, step)).toEqual(['True', 'True'])
    }
  })

  it('covers what the same check admits as it is read', () => {
    const List = Schema.Array(Row)
    for (const held of [
      [{ s: 'a', n: 0 }],
      [
        { s: 'a', n: 1 },
        { s: '\uFFFD', n: 1 },
      ],
      [],
    ])
      expect(covers(List)(held)).toBe(true)
  })

  it('covers a value whose text and number are admitted once both are read', async () => {
    const Pair = Schema.Struct({ s: Schema.String, n: Schema.Number }).check(
      Schema.makeFilter(({ s, n }) => (s === lone) === Object.is(n, -0)),
    )
    for (const { state, input, step } of copies(Schema.Array(Pair))) {
      expect(covers(input)({ v: [row] })).toBe(true)
      const ran = Result.getOrThrow(Transition.step(step, { target: [] }, { v: [row] }))
      expect(ran.state).toStrictEqual({ target: [{ s: '\uFFFD', n: 0 }] })
      expect(await answers(state, step)).toEqual(['True', 'True'])
    }
  })

  it.each([
    ['a -0 beside text no check reads with it', { s: Schema.String, n: Schema.Number }, row],
    ['a -0 a check asks for by itself', { s: Schema.String, n: Zero(-0) }, undefined],
    [
      'text a check asks the length of',
      { s: Schema.String.check(Schema.isMaxLength(1)), n: Schema.Number },
      row,
    ],
  ] as const)('%s', (_, fields, held) => {
    const List = Schema.Array(Schema.Struct(fields))
    expect(covers(List)([held ?? row])).toBe(held !== undefined)
  })

  it('reads a record a step builds as it reads one it copies', async () => {
    const Box = Schema.Struct({ items: Schema.Array(Row) })
    const state = Schema.Struct({ target: Box })
    const step = Transition.make({
      state,
      input: Box,
      apply: ({ state, input }) => [
        Transition.set(state.target, Rec.make(Box, { items: input.items })),
      ],
    })
    const ran = Transition.run(step, { target: { items: [] } }, { items: [row] })
    expect(Result.isFailure(ran)).toBe(true)
    expect(covers(Box)({ items: [row] })).toBe(false)
    expect(await answers(state, step)).toEqual(['True', 'True'])
  })
})
