import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Eq, Ord, Path, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'
import { expectUnknown } from './support/unknownVerdict.js'

const Site = Schema.Literal('site')
const Product = Schema.Literals([1, 2])
const Row = Schema.Struct({ site: Site, product: Product, qty: Schema.Int })
const Rows = Arr.keyed(
  Row,
  Key.by(each => [each.site, each.product]),
)
const State = Schema.Struct({ rows: Rows })
const first = { site: 'site', product: 1, qty: 3 } as const
const second = { site: 'site', product: 2, qty: 4 } as const
const state = { rows: Keyed.make(Rows, [first, second]) }
const Empty = Schema.Struct({})

const literal = (rows: ReadonlyArray<typeof Row.Type>) =>
  Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.rows, rows)],
  })

const Append = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.append(state.rows, input)],
})
const Insert = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.insert(state.rows, input)],
})
const Rename = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [
    Transition.patchWhere(
      state.rows,
      each => Bool.and(Eq.is(each.product, 1), Eq.is(each.site, input.site)),
      () => ({ product: input.product }),
    ),
  ],
})

const verdict = <I>(tr: Transition.Transition<typeof State.Type, I>) =>
  Effect.runPromise(Prove.transition(State, tr, { timeoutMs: 20_000 }))

it('proves the writes the scalar verdict table proves and leaves duplicates undecided', async () => {
  expect((await verdict(literal([first, second])))._tag).toBe('True')
  expectUnknown(
    await verdict(literal([first, first])),
    'could not be reproduced on a valid environment',
    { kind: 'unreplayed' },
  )
  expect((await verdict(Append))._tag).toBe('True')
  expectUnknown(await verdict(Insert), 'arr.append')
  expect((await verdict(Rename))._tag).toBe('True')
  for (const [tr, input] of [
    [Append, first],
    [Rename, second],
  ] as const) {
    const result = Transition.step(tr, state, input)
    expect(Result.isFailure(result) && result.failure.why).toMatchObject({
      _tag: 'Evaluation',
      refusal: { reason: 'duplicate-key' },
    })
  }
}, 60_000)

it('uses all parts of the key to bound the number of possible rows', async () => {
  const Bounded = Schema.Struct({ rows: Rows.check(Schema.isMaxLength(3)) })
  const $ = Path.forSchema(Bounded)
  const actual = await Effect.runPromise(
    Prove.invariant(Bounded, Ord.lte(Arr.count($.rows), 2), { timeoutMs: 20_000 }),
  )
  expect(actual._tag).toBe('True')
  expect(
    (
      await Effect.runPromise(
        Prove.invariant(Bounded, Ord.lte(Arr.count($.rows), 1), { timeoutMs: 20_000 }),
      )
    )._tag,
  ).toBe('False')
}, 30_000)
