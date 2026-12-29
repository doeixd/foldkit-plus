import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { directMember } from '../src/loweredMember.js'
import { copiedRoot } from '../src/loweredWritten.js'
import { placeGuideDataOf } from '../src/placeGuideData.js'
import { printed } from './support/stepReaders.js'

const { Struct, Int, optionalKey } = Schema
const First = Struct({ id: Int, a: Int })
const Second = Struct({ id: Int, b: optionalKey(Schema.Option(Int)) })
const Rows = Schema.Union([First, Second])
const some = { _tag: 'Some', value: 2 }
const none = { _tag: 'None' }

const move = (member: Schema.Top) => {
  const list = Schema.Array(member)
  return printed(
    Compile.transition(
      Transition.make({
        state: Struct({ rows: list, target: list }),
        input: Struct({}),
        apply: ({ state }) => [Transition.set(state.target, state.rows)],
      }),
    ),
  )
}

it('only a checked unopposed row can skip the full choice', () => {
  const choose = directMember(Result.getOrThrow(placeGuideDataOf(Rows.ast)))
  if (choose === undefined) throw Error('expected a flat record choice')
  for (const [row, member] of [
    [{ id: 1, a: 0 }, 0],
    [{ id: 2, b: some }, 1],
    [{ id: 3 }, 1],
    [{ id: 4, b: none }, 1],
    [{ id: 5, b: some, extra: 0 }, -1],
    [{ id: 6, a: 'wrong' }, -1],
    [{ id: 7, a: 1, b: some }, -1],
  ] as const) {
    expect(choose(row)).toBe(-1)
    const copy = copiedRoot({ _tag: 'Anything' }, row)
    if (!copy.ok || typeof copy.state !== 'object' || copy.state === null)
      throw Error('copy failed')
    expect(choose(copy.state), JSON.stringify(row)).toBe(member)
  }
})

it('moves a list without changing omission, Some or None and still reads negative zero', async () => {
  const run = await move(Rows)
  const rows = [{ id: 1, a: 0 }, { id: 2, b: some }, { id: 3 }, { id: 4, b: none }]
  const target = [
    { id: 1, a: 1 },
    { id: 2, b: none },
  ]
  for (const a of [0, -0]) {
    const given = [{ id: 1, a }, ...rows.slice(1)]
    expect(run({ rows: given, target }, {})).toStrictEqual({
      ok: true,
      state: { rows: given, target: rows },
      emitted: [],
      writes: [['target']],
    })
  }
})

it('a losing member still competes with a plain Option', async () => {
  const run = await move(Schema.Union([Struct({ id: Int, a: optionalKey(Int) }), Second]))
  expect(run({ rows: [{ id: 1, b: some }], target: [] }, {})).toMatchObject({
    ok: false,
    why: {
      _tag: 'Evaluation',
      refusal: {
        reason: 'unsupported',
        at: 'path',
        detail:
          'a plain Option where its Schema does not say whether the value is one or a record of that shape',
      },
    },
  })
})

it('refuses a tie after the only distinguishing key was dropped', async () => {
  const run = await move(
    Schema.Union([
      Struct({ id: Int, a: optionalKey(Int) }),
      Struct({ id: Int, b: optionalKey(Int) }),
    ]),
  )
  // Only the second arm takes the text. It drops a, leaving the same tie.
  for (const row of [{ id: 1 }, { id: 1, a: 'text' }])
    expect(run({ rows: [row], target: [] }, {})).toMatchObject({
      ok: false,
      why: {
        _tag: 'Evaluation',
        refusal: {
          reason: 'unsupported',
          at: 'path',
          detail:
            'two alternatives of a union take it and read it apart: { id, a? } and { id, b? }; give each a literal field of its own',
        },
      },
    })
})
