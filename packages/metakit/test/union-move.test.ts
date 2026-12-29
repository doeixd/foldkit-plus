import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { checkOf } from '../src/checkOf.js'
import { directMember } from '../src/loweredMember.js'
import { copiedRoot } from '../src/loweredWritten.js'
import { dataAt } from '../src/loweredWrittenCheck.js'
import { placeGuideDataOf } from '../src/placeGuideData.js'
import { portableCheck, type PortableCheck } from '../src/valueCheck.js'
import { printed } from './support/stepReaders.js'

const { Struct, Int, optionalKey } = Schema
const First = Struct({ id: Int, a: Int })
const Second = Struct({ id: Int, b: optionalKey(Schema.Option(Int)) })
const Rows = Schema.Union([First, Second])
const some = { _tag: 'Some', value: 2 }
const none = { _tag: 'None' }

const portable = (schema: Schema.Top) => Option.getOrThrow(portableCheck(checkOf(schema)))

it('a receiving check can reject the member chosen by an identical layout', () => {
  const source = Result.getOrThrow(placeGuideDataOf(Rows.ast))
  const read = directMember(source)
  const write = directMember(source, [
    portable(Struct({ id: Int, a: Int.check(Schema.isGreaterThan(0)) })),
    portable(Second),
  ])
  if (!read || !write) throw Error('expected both flat record choices')
  for (const a of [1, 0]) {
    const copy = copiedRoot({ _tag: 'Anything' }, { id: 1, a })
    if (!copy.ok || typeof copy.state !== 'object' || copy.state === null)
      throw Error('copy failed')
    expect(read(copy.state)).toBe(0)
    expect(write(copy.state)).toBe(a > 0 ? 0 : -1)
  }
})

it('the whole check selects the first admitting member once and preserves its refusal path', () => {
  const members = [portable(First), portable(Second)]
  let choices = 0
  const union: PortableCheck = {
    _tag: 'Union',
    get members() {
      choices++
      return members
    },
  }
  expect(dataAt(union, { id: 1, b: some })).toBeUndefined()
  expect(choices).toBe(1)
  expect(dataAt(union, { id: 'invalid' })).toEqual([])
  const malformed = Object.defineProperty({ id: 1 }, 'a', { value: 2 })
  expect(dataAt(union, malformed)).toEqual([{ _tag: 'Field', name: 'a' }])
})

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
