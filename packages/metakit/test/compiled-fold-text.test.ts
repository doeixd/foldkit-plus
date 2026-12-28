import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import { Arr, Eq, Expr, Path, Transition } from '../src/index.js'

const Row = Schema.Struct({ id: Schema.Int, text: Schema.String })
const Rows = Schema.Array(Row)
const State = Schema.Struct({ rows: Rows, copies: Rows })
const { rows } = Path.forSchema(State)
const raw = { id: 1, text: '\ud800' }
const normalized = { id: 1, text: '\ufffd' }

it('opens the found and kept rows without reading the rejected rows in full', () => {
  let opened = 0
  const discarded = new Proxy(
    { id: 2, text: 'unused' },
    {
      ownKeys(target) {
        opened++
        return Reflect.ownKeys(target)
      },
    },
  )
  const env = { rows: [discarded, raw, discarded], copies: [] }
  const selected = Arr.find(rows, row => Eq.is(row.id, 1))
  const kept = Arr.keep(rows, row => Eq.is(row.id, 1))
  expect(Compile.expr(selected)(env)).toEqual({ ok: true, value: normalized })
  expect(Compile.expr(kept)(env)).toEqual({ ok: true, value: [normalized] })
  expect(opened).toBe(0)
})

it('short circuits before a row with colliding keys', () => {
  const collision = { ...raw, '\ud800': 1, '\ufffd': 2 }
  const first = Arr.find(rows, () => true)
  const read = Compile.expr(first)
  expect(read({ rows: [raw, collision], copies: [] })).toEqual({ ok: true, value: normalized })
  expect(read({ rows: [collision, raw], copies: [] })).toMatchObject({
    ok: false,
    refusal: { reason: 'unsupported', at: 'path' },
  })
})

it('reads positions once when the filter returns the original list', () => {
  let keys = 0
  let positions = 0
  const list = new Proxy([raw], {
    ownKeys(target) {
      keys++
      return Reflect.ownKeys(target)
    },
    getOwnPropertyDescriptor(target, key) {
      if (key === '0') positions++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const kept = Arr.keep(rows, () => true)
  expect(Compile.expr(kept)({ rows: list, copies: [] })).toEqual({ ok: true, value: [normalized] })
  expect({ keys, positions }).toEqual({ keys: 1, positions: 1 })
})

it('refuses an unreadable kept field without invoking its getter', () => {
  let calls = 0
  const row = {
    id: 1,
    get text() {
      calls++
      return 'unreadable'
    },
  }
  const term = Arr.keep(rows, () => true)
  const kept = Compile.expr(term)
  const unreadable = () => {
    throw new Error('unreadable')
  }
  for (const list of [
    [row],
    [new Proxy(raw, { ownKeys: unreadable })],
    new Proxy([raw], { ownKeys: unreadable }),
    new Proxy([raw], { getOwnPropertyDescriptor: unreadable }),
  ]) {
    const env = { rows: list, copies: [] }
    // A later conversion may also refuse the field, but loses the original read's diagnostic.
    const { detail } = Result.getOrThrow(Result.flip(Expr.evalResult(term, env)))
    expect(kept(env)).toMatchObject({
      ok: false,
      refusal: { reason: 'unsupported', at: 'path', detail },
    })
  }
  expect(calls).toBe(0)
})

it('normalizes a filter copied elsewhere and preserves survivors in place', () => {
  const edit = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(
        state.copies,
        Arr.keep(state.rows, row => Eq.is(row.id, 1)),
      ),
      Transition.set(
        state.rows,
        Arr.keep(state.rows, row => Eq.is(row.id, 1)),
      ),
    ],
  })
  const remove = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.removeWhere(state.rows, row => Eq.is(row.id, 2))],
  })
  const start = { rows: [raw, { id: 2, text: 'removed' }], copies: [] }
  expect(Compile.transition(edit)(start, {})).toMatchObject({
    ok: true,
    state: { rows: [raw], copies: [normalized] },
  })
  expect(Compile.transition(remove)(start, {})).toMatchObject({
    ok: true,
    state: { rows: [raw], copies: [] },
  })
})
