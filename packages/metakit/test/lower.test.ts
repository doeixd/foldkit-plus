// W12 item 13, gate G28 for meaning: a definition lowered to plain code
// (`Compile`) and the same definition stepped as it is give the same state,
// the same refusal and the same reported writes, over random states and
// inputs, invalid ones included. The printed module is imported as a page
// imports it, from a file.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Str, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import { evaluateStep } from '../src/transitionRun.js'
import {
  Bump,
  BumpInner,
  canIncrement,
  Freeze,
  noteLen,
  remaining,
  Reopen,
  ReopenAndBump,
  UpdateCounter,
} from './corpus/rules.js'
import { cart, HandCart, Line, LineMachine, Lines } from './support/eachRows.js'

const folder = join(import.meta.dirname, `.lowered-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
/** The printed module of `compiled`, imported from a file as a page imports it. */
const printed = async <F>(compiled: F & Parameters<typeof Compile.source>[0]): Promise<F> => {
  const file = join(folder, `step${written++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const module: { readonly default: F } = await import(pathToFileURL(file).href)
  return module.default
}

// Mulberry32, as in sql-parity.test.ts.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
type Random = () => number
const pick = <A>(random: Random, items: ReadonlyArray<A>): A =>
  items[Math.floor(random() * items.length)]!
const MAX = Number.MAX_SAFE_INTEGER

/** Values that break an operator: the ends of the safe range, NaN, a NUL, a lone surrogate, the wrong type. */
const edges: ReadonlyArray<unknown> = [
  0,
  -0,
  1,
  -1,
  MAX,
  -MAX,
  MAX + 2,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  null,
  undefined,
  '',
  'a\u0000',
  '\uD800',
  true,
  [],
  {},
]
/** Mostly `valid()`, now and then an edge value. */
const sometimes = (random: Random, valid: () => unknown): unknown =>
  random() < 0.12 ? pick(random, edges) : valid()
const int = (random: Random) =>
  sometimes(random, () => pick(random, [0, 1, 2, 5, -3, MAX, MAX - 1, -MAX]))

const counterState = (random: Random) => ({
  count: int(random),
  limit: int(random),
  status: sometimes(random, () => pick(random, ['open', 'frozen'])),
  note: sometimes(random, () => pick(random, [null, ' hi ', 'x\u0000', '\uDC00'])),
})
const counterInput = (random: Random) =>
  sometimes(random, () => ({
    msg: sometimes(random, () =>
      pick(random, [
        { _tag: 'Increment' },
        { _tag: 'Decrement' },
        { _tag: 'SetCount', count: int(random) },
        { _tag: 'Add', delta: int(random) },
        { _tag: 'Other' },
      ]),
    ),
  }))
const docState = (random: Random) => ({
  phase: sometimes(random, () =>
    pick(random, [{ _tag: 'Closed' }, { _tag: 'Editing', draft: 'd' }, null]),
  ),
  inner: sometimes(random, () => pick(random, [null, { n: int(random) }, {}])),
})
const rowsOf = (random: Random) =>
  Array.from({ length: Math.floor(random() * 5) }, (_, i) => ({
    id: random() < 0.05 ? 'x\u0000' : `id${i}`,
    name: `item ${i}`,
    qty: Math.floor(random() * 4),
    stock: Math.floor(random() * 4),
    tags: [],
    meta: { note: '' },
  }))
const lineInput = (random: Random) =>
  sometimes(random, () => ({
    id: sometimes(random, () => `id${Math.floor(random() * 6)}`),
    name: sometimes(random, () => pick(random, ['', 'a'])),
    note: sometimes(random, () => pick(random, ['', 'n'])),
    // Now and then two rows of one key, which a keyed list refuses.
    lines: (rows => (random() < 0.3 && rows.length > 0 ? [...rows, rows[0]!] : rows))(
      rowsOf(random),
    ),
  }))

type Outcome = Compile.Outcome<unknown, unknown>

/** A table's rows read from its tree one by one, not from the array it keeps once asked. */
const walked = (table: Lowered.KeyedTable): ReadonlyArray<unknown> => {
  const held = Keyed.fromTable(table)
  return Array.from({ length: held.size }, (_, i) => Option.getOrThrow(held.at(i)))
}

/** `value` with each keyed table, a page's or a `Keyed`, as its rows: what a reader reads of it. */
const plain = (value: unknown): unknown =>
  Lowered.isTable(value)
    ? walked(value)
    : Array.isArray(value)
      ? value.map(plain)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]))
        : value

/** The two outcomes as one: the same answer, and the state given back where nothing changed. */
const agree = (lowered: Outcome, reference: Outcome, given: unknown, at: string) => {
  expect(plain(lowered), at).toEqual(plain(reference))
  if (lowered.ok && reference.ok)
    expect(lowered.state === given, `${at}: kept the state`).toBe(reference.state === given)
}

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1)
const STEPS = 250

describe('a lowered transition agrees with the transition stepped as it is', () => {
  const cases: ReadonlyArray<
    readonly [
      string,
      // Each case feeds its transition values its Schemas refuse, so the cases share no State type.
      Transition.Transition<never, never, unknown>,
      (random: Random) => unknown,
      (random: Random) => unknown,
    ]
  > = [
    ['UpdateCounter', UpdateCounter as never, counterState, counterInput],
    ['Freeze', Freeze as never, counterState, () => ({})],
    ['Bump', Bump as never, counterState, random => sometimes(random, () => ({ by: int(random) }))],
    ['Reopen', Reopen as never, docState, () => ({})],
    ['BumpInner', BumpInner as never, docState, () => ({})],
    ['ReopenAndBump', ReopenAndBump as never, docState, () => ({})],
  ]
  it.each(cases)('%s, over random states and inputs', async (_, transition, state, input) => {
    const compiled = Compile.transition(transition)
    const lowered = await printed(compiled)
    for (const seed of SEEDS) {
      const random = seeded(seed)
      for (let n = 0; n < STEPS; n++) {
        const [s, i] = [state(random), input(random)]
        const reference = compiled(s as never, i as never)
        agree(lowered(s as never, i as never), reference, s, `seed ${seed} step ${n}`)
        // The function in the process is the transition stepped as it is.
        const direct = evaluateStep(transition, s as never, i as never, [undefined])
        expect(Result.isSuccess(direct)).toBe(reference.ok)
        if (Result.isSuccess(direct) && reference.ok)
          expect(reference.state).toEqual(direct.success.state)
      }
    }
  })
})

/** The cart of `metakitBudgets.test.ts`'s `cart` use, with its keyed list and its row machine. */
const Item = Schema.Struct({
  id: Schema.String,
  sku: Schema.String,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
})
const ArrayCart = Schema.Struct({
  items: Schema.Array(Item),
  checkout: Schema.Struct({ step: Schema.Literals(['idle', 'paying']) }),
})
const AddItem = Transition.make({
  state: ArrayCart,
  input: Item,
  when: ({ state }) => Eq.is(state.checkout.step, 'idle'),
  apply: ({ state, input }) => [Transition.insert(state.items, input)],
})
const itemInput = (random: Random) =>
  sometimes(random, () => ({
    id: sometimes(random, () => `i${Math.floor(random() * 5)}`),
    sku: 'x',
    qty: sometimes(random, () => pick(random, [1, 99, 0, 100, 3])),
  }))

describe('the cart, lowered, agrees with it stepped as it is', () => {
  it('inserts an item into a list held as an array', async () => {
    const compiled = Compile.transition(AddItem)
    const lowered = await printed(compiled)
    for (const seed of SEEDS) {
      const random = seeded(seed)
      let state: typeof ArrayCart.Type = { items: [], checkout: { step: 'idle' } }
      for (let n = 0; n < STEPS; n++) {
        if (random() < 0.05)
          state = { ...state, checkout: { step: pick(random, ['idle', 'paying'] as const) } }
        const input = itemInput(random)
        const reference = compiled(state, input as never)
        agree(lowered(state, input as never), reference, state, `seed ${seed} step ${n}`)
        if (reference.ok) state = reference.state
      }
    }
  })

  const KeyedCart = Schema.Struct({ lines: Lines })
  const InsertLine = Transition.make({
    state: KeyedCart,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [
      Transition.insert(state.lines, {
        id: input.id,
        name: '',
        qty: 0,
        stock: 3,
        tags: [],
        meta: { note: '' },
      }),
    ],
  })
  const RemoveLine = Transition.make({
    state: KeyedCart,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
  })
  // An append of a key a row holds is refused (`duplicate-key`), where an insert keeps the list.
  const AppendLine = Transition.make({
    state: KeyedCart,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [
      Transition.append(state.lines, {
        id: input.id,
        name: '',
        qty: 0,
        stock: 3,
        tags: [],
        meta: { note: '' },
      }),
    ],
  })
  // A whole list written over the keyed one is held by its key: two rows of one key refuse.
  const SetLines = Transition.make({
    state: KeyedCart,
    input: Schema.Struct({ lines: Schema.Array(Line) }),
    apply: ({ state, input }) => [Transition.set(state.lines, input.lines)],
  })
  const placed = Machine.each(cart.lines, LineMachine).transitions
  const Placed = Machine.make({
    state: KeyedCart,
    transitions: {
      ...placed,
      Insert: InsertLine,
      Remove: RemoveLine,
      Append: AppendLine,
      Set: SetLines,
    },
  })

  const message = (random: Random, tags: ReadonlyArray<string>) => ({
    _tag: pick(random, tags),
    input: lineInput(random),
  })

  it.each([
    ['the hand-written cart machine', HandCart, ['Add', 'Rename', 'Note']],
    [
      'the row machine placed by Machine.each, with inserts and removals',
      Placed,
      ['Add', 'Rename', 'Note', 'Insert', 'Remove', 'Append', 'Set', 'Missing'],
    ],
  ] as const)('%s, keyed by its declaration', async (_, definition, tags) => {
    const compiled = Compile.machine(definition as typeof Placed)
    const lowered = await printed(compiled)
    for (const seed of SEEDS) {
      const random = seeded(seed)
      const first = rowsOf(random)
      // A keyed table refuses rows a page would never send.
      if (first.some(row => row.id.includes('\u0000'))) continue
      // Each step goes from a state picked among the walk's earlier ones, so two
      // states stepped from one parent share its table and must not see each other.
      const states: Array<{ readonly state: unknown; readonly rows: unknown }> = []
      const keep = (state: unknown) => states.push({ state, rows: plain(state) })
      keep({ lines: Lowered.keyed('id', first) })
      for (let n = 0; n < STEPS; n++) {
        const { state } = random() < 0.5 ? states[states.length - 1]! : pick(random, states)
        const sent = message(random, tags) as never
        const reference = compiled(state as never, sent)
        const answer = lowered(state as never, sent)
        agree(answer, reference, state, `seed ${seed} step ${n}`)
        // The same step again from the same parent gives the same answer.
        expect(plain(lowered(state as never, sent)), `seed ${seed} step ${n} again`).toEqual(
          plain(answer),
        )
        if (reference.ok) {
          // The interpreter's own keyed state, built from the rows, holds the same rows.
          const direct = Machine.dispatch(
            definition as typeof Placed,
            { lines: Keyed.make(Lines, (plain(state) as { lines: never }).lines) } as never,
            sent,
          )
          if (Result.isSuccess(direct))
            expect(plain(direct.success.state)).toEqual(plain(reference.state))
          if (answer.ok) keep(answer.state)
        }
      }
      // No step changed a state it was given.
      for (const [n, { state, rows }] of states.entries())
        expect(plain(state), `seed ${seed} state ${n}`).toEqual(rows)
    }
  })

  it('a page keyed table agrees with an array over random writes, every older table unchanged', () => {
    // Keys of several types, some printing alike (1 and "1"), so the index holds colliding hashes.
    const keys: ReadonlyArray<unknown> = [
      ...Array.from({ length: 300 }, (_, i) => `k${i}`),
      ...Array.from({ length: 40 }, (_, i) => i),
      ...Array.from({ length: 40 }, (_, i) => `${i}`),
      true,
      'true',
      null,
      'null',
    ]
    for (const seed of SEEDS) {
      const random = seeded(seed)
      const versions: Array<readonly [Lowered.KeyedTable, ReadonlyArray<unknown>]> = []
      let table: Lowered.KeyedTable = Lowered.keyed('k', [])
      let model: ReadonlyArray<{ readonly k: unknown; readonly n: number }> = []
      for (let n = 0; n < 1_500; n++) {
        if (random() < 0.1 && versions.length > 0) {
          // Go on from an older table, as a second step from one parent does.
          const [older, rows] = pick(random, versions)
          table = older
          model = rows as typeof model
        }
        const key = pick(random, keys)
        const held = model.findIndex(row => row.k === key)
        const choice = random()
        if (choice < 0.55) {
          const row = { k: key, n }
          if (held === -1) {
            table = Lowered.appendKeyed(table, row) as Lowered.KeyedTable
            model = [...model, row]
          } else expect(() => Lowered.appendKeyed(table, row)).toThrow(Lowered.Refusal)
        } else if (choice < 0.8) {
          table = Lowered.remove(table, key)
          model = model.filter(row => row.k !== key)
        } else if (held !== -1) {
          // A replacement under another key, refused where a row holds that key.
          const next = pick(random, keys)
          const taken = next !== key && model.some(row => row.k === next)
          if (taken)
            expect(() => Lowered.replace(table, key, { k: next, n })).toThrow(Lowered.Refusal)
          else {
            table = Lowered.replace(table, key, { k: next, n })
            model = model.map((row, i) => (i === held ? { k: next, n } : row))
          }
        }
        expect(table.toArray(), `seed ${seed} write ${n}`).toEqual(model)
        expect(Lowered.pinned(table, key)).toEqual(model.filter(row => row.k === key))
        versions.push([table, model])
      }
      for (const [older, rows] of versions) expect(walked(older)).toEqual(rows)
      // Every key the table holds is found, and no other.
      for (const key of keys)
        expect(Lowered.pinned(table, key)).toEqual(model.filter(row => row.k === key))
    }
  })
})

describe('a lowered expression agrees with evaluation', () => {
  it.each([
    ['remaining', remaining],
    ['canIncrement', canIncrement],
    ['noteLen', noteLen],
    [
      'text orders and parts',
      Expr.in(
        { state: Schema.Struct({ a: Schema.String, b: Schema.NullOr(Schema.String) }) },
        ({ state }) =>
          Eq.is(
            Str.lt(Str.lowerAscii(state.a), Str.concat(state.b, 'z')),
            Str.contains(state.a, 'a'),
          ),
      ),
    ],
    [
      // A row that refuses (NaN has no order) is passed over once another row passes.
      'any and every over a list',
      Expr.in({ state: Schema.Struct({ list: Schema.Array(Schema.Number) }) }, ({ state }) =>
        Bool.and(
          Arr.any(state.list, each => Ord.lt(each, 3)),
          Arr.every(state.list, each => Ord.gt(each, 0)),
        ),
      ),
    ],
  ] as const)('%s', async (_, expression) => {
    const compiled = Compile.expr(expression as never)
    const lowered = await printed(compiled)
    for (const seed of SEEDS) {
      const random = seeded(seed)
      for (let n = 0; n < STEPS; n++) {
        const env = {
          state: {
            ...counterState(random),
            a: sometimes(random, () => pick(random, ['Ab', 'a', '😀', 'b'])),
            b: sometimes(random, () => pick(random, [null, 'a', 'B'])),
            list: sometimes(random, () =>
              pick(random, [[1, Number.NaN], [Number.NaN, 1], [Number.NaN, 5], [5], [], [-1, 2]]),
            ),
          },
        }
        expect((lowered as typeof compiled)(env as never), `seed ${seed} step ${n}`).toEqual(
          compiled(env as never),
        )
      }
    }
  })
})

describe('what lowering cannot write as plain code is refused, naming the part', () => {
  const State = Schema.Struct({ count: Schema.Int })
  it.each([
    [
      'an opaque term',
      () =>
        Transition.opaque({
          name: 'bump',
          state: State,
          input: Schema.Struct({}),
          reads: ({ state }) => [state.count],
          writes: ({ state }) => [state.count],
          run: state => ({ ...state, count: state.count + 1 }),
        }),
      /opaque term/,
    ],
    [
      'a custom operation',
      () => {
        const Twice = Operation.define({
          id: 'test.twice',
          version: 1,
          args: [Schema.Int],
          returns: Schema.Int,
          nulls: 'strict',
        })
        return Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.count, Twice(state.count))],
        })
      },
      /test\.twice@1 has no lowering/,
    ],
    [
      'a state holding an Option',
      () =>
        Transition.make({
          state: Schema.Struct({ count: Schema.Option(Schema.Int) }),
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.count, 1)],
        }),
      /holds an Option/,
    ],
    [
      'an operator with no lowering',
      () =>
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.count, Num.div(state.count, 2, { rounding: 'floor' })),
          ],
        }),
      /num\.div has no lowering/,
    ],
    [
      'an input check with no plain form',
      () =>
        Transition.make({
          state: State,
          input: Schema.Struct({ by: Schema.Int.check(Schema.isMultipleOf(2)) }),
          apply: ({ state, input }) => [
            Transition.set(state.count, Num.add(state.count, input.by)),
          ],
        }),
      /input check: a check that has no plain form/,
    ],
    [
      // A page holds a keyed list as a table, which only a fold and an append read.
      'an operator of a keyed list',
      () =>
        Transition.make({
          state: Schema.Struct({ lines: Lines }),
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.lines, state.lines),
          apply: ({ state }) => [Transition.remove(state.lines, 'a')],
        }),
      /eq\.is of a keyed list/,
    ],
  ] as const)('%s', (_, make, message) => {
    expect(() => Compile.transition(make() as never)).toThrow(message)
  })

  it('names the arm of a machine', () => {
    const Halve = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.count, Num.div(state.count, 2, { rounding: 'floor' })),
      ],
    })
    expect(() => Compile.machine(Machine.make({ state: State, transitions: { Halve } }))).toThrow(
      /^Halve, the write to count: the operator num\.div has no lowering$/,
    )
  })
})

describe('the printed module', () => {
  it('imports only the runtime, and none of Effect, Schema or the evaluator', () => {
    for (const compiled of [
      Compile.transition(UpdateCounter),
      Compile.machine(HandCart),
      Compile.expr(canIncrement),
    ]) {
      const text = Compile.source(compiled)
      const imports = [...text.matchAll(/from "([^"]+)"/g)].map(match => match[1])
      expect(imports).toEqual(['@doeixd/metakit/lowered'])
    }
  })

  it('reads an ordinary counter step as plain code', () => {
    const Increment = Transition.make({
      state: Schema.Struct({ count: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const text = Compile.source(Compile.transition(Increment))
    expect(text).toContain('add(read(at(state,"count")),1)')
  })
})
