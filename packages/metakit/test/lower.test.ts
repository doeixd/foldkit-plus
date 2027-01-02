// W12 item 13, gate G28 for meaning: a definition lowered to plain code
// (`Compile`) and the same definition stepped as it is give the same state,
// the same refusal and the same reported writes, over random states and
// inputs, invalid ones included. The printed module is imported as a page
// imports it, from a file.
import { executeModule } from '../src/compileJs.js'
import * as LoweredStructured from '../src/loweredStructured.js'
import * as Front from '../src/passes/front.js'
import * as Pipeline from '../src/passes/pipeline.js'
import { jsPipelines, lowerMachinePass } from '../src/compileJsPipeline.js'
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Rec, Sets, Str, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import { unkeyedPlan } from '../src/compileScope.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import { evalNode } from '../src/ops/eval.js'
import * as Node from '../src/node.js'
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
import { admittedStart, refusedStart } from './support/startStates.js'
import { cart, HandCart, Line, LineMachine, Lines } from './support/eachRows.js'
import { Cart as StatesCart, Checkout } from './support/statesCart.js'

const folder = testFolder('.lowered-')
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

/** An array with a hole at 0, which `Array.prototype.every` passes over: `structuredClone` and code can send one. */
const holed: ReadonlyArray<unknown> = Object.assign(new Array<unknown>(2), { 1: 1 })

/** Values that break an operator: the ends of the safe range, NaN, a NUL, a lone surrogate, the wrong type, a hole. */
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
  holed,
  new Array<unknown>(2),
  [holed],
  // No Schema of these steps declares one: the page is handed no way to read it.
  new Set([2, 1]),
  [new Set([1])],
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

// A parent a key may leave out holds no value, as a null does: a write under it is refused, not made up.
const Nested = Schema.Struct({ inner: Schema.optionalKey(Schema.Struct({ n: Schema.Int })) })
const SetInner = Transition.make({
  state: Nested,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.inner.n, 1)],
})
const nestedState = (random: Random) => (random() < 0.5 ? {} : { inner: { n: int(random) } })

const Tally = Schema.Struct({ total: Schema.Int, label: Schema.NullOr(Schema.Int) })
// The check of a list of lists reads every index, a hole included, as `Schema.is` reads it.
const Total = Transition.make({
  state: Tally,
  input: Schema.Struct({
    xs: Schema.Array(Schema.Array(Schema.Int)).check(Schema.isMinLength(1)),
  }),
  apply: ({ state }) => [Transition.set(state.total, Num.add(state.total, 1))],
})
// A `Match` with no fallback names in its refusal the subject as it was given, a lone surrogate too.
const Label = Transition.make({
  state: Tally,
  input: Schema.Struct({ word: Schema.String }),
  apply: ({ state, input }) => [
    Transition.set(state.label, Expr.match(input.word, { a: 1, b: 2 })),
  ],
})
const tallyState = (random: Random) => ({
  total: int(random),
  label: sometimes(random, () => pick(random, [null, 1])),
})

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
    : Option.isOption(value)
      ? Option.match(value, {
          onNone: () => ({ _tag: 'None' }),
          onSome: held => ({ _tag: 'Some', value: plain(held) }),
        })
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

/** The stage a refusal came from and the place it names, which the two ways of stepping spell alike (their detail texts differ). */
const whereRefused = (why: unknown): unknown => {
  const { _tag, target, at } = JSON.parse(JSON.stringify(why))
  return { _tag, target, at }
}

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1)
const STEPS = 250

describe(
  'a lowered transition agrees with the transition stepped as it is',
  { timeout: 120_000 },
  () => {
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
      [
        'Bump',
        Bump as never,
        counterState,
        random => sometimes(random, () => ({ by: int(random) })),
      ],
      ['Reopen', Reopen as never, docState, () => ({})],
      ['BumpInner', BumpInner as never, docState, () => ({})],
      ['ReopenAndBump', ReopenAndBump as never, docState, () => ({})],
      ['SetInner', SetInner as never, nestedState, () => ({})],
      [
        'Total',
        Total as never,
        tallyState,
        random =>
          sometimes(random, () => ({
            xs: sometimes(random, () => pick(random, [[[1]], [[1, 2], []], [], [[1.5]]])),
          })),
      ],
      [
        'Label',
        Label as never,
        tallyState,
        random =>
          sometimes(random, () => ({
            word: sometimes(random, () => pick(random, ['a', 'b', 'c'])),
          })),
      ],
    ]
    it.each(cases)('%s, over random states and inputs', async (_, transition, state, input) => {
      const compiled = Compile.transition(transition)
      const lowered = await printed(compiled)
      const schema = Option.getOrThrow(transition.stateSchema)
      for (const seed of SEEDS) {
        const random = seeded(seed)
        for (let n = 0; n < STEPS; n++) {
          // Edge values belong to the input and to the refused starts below: a start its Schema refuses stops at State, before any write.
          const [s, i] = [admittedStart(schema, random, state), input(random)]
          const reference = compiled(s as never, i as never)
          agree(lowered(s as never, i as never), reference, s, `seed ${seed} step ${n}`)
          // The function in the process is the transition stepped as it is.
          const changed: Array<ReadonlyArray<string>> = []
          const direct = evaluateStep(transition, s as never, i as never, [undefined], write => {
            changed.push(write.target)
          })
          expect(Result.isSuccess(direct)).toBe(reference.ok)
          if (Result.isSuccess(direct) && reference.ok) {
            expect(reference.state).toEqual(direct.success.state)
            expect(reference.writes, 'the writes that changed the state').toEqual(changed)
          }
          // The reference above runs the lowered code's own helpers, so it is the stepped transition that names the refusal.
          const stepped = Transition.step(transition, s as never, i as never)
          if (Result.isSuccess(stepped) && reference.ok)
            expect(reference.emitted, 'the emitted records').toEqual(stepped.success.emitted)
          if (Result.isFailure(stepped) && !reference.ok)
            expect(whereRefused(reference.why), 'the refusal').toEqual(
              whereRefused(stepped.failure.why),
            )
        }
      }
    })

    // The stages a refused start stopped at: the input's refusal comes before State, and a step whose whole check reads only what it writes refuses at its write.
    const stoppedAt = new Set<string>()
    it.each(cases)(
      '%s, from a start its Schema refuses, is refused as the stepped transition refuses it',
      async (_, transition, state, input) => {
        const compiled = Compile.transition(transition)
        const lowered = await printed(compiled)
        const schema = Option.getOrThrow(transition.stateSchema)
        for (const seed of SEEDS) {
          const random = seeded(seed)
          for (let n = 0; n < 40; n++) {
            const [s, i] = [refusedStart(schema, random, state), input(random)]
            const stepped = Transition.step(transition, s as never, i as never)
            expect(Result.isFailure(stepped), `seed ${seed} step ${n}`).toBe(true)
            if (Result.isSuccess(stepped)) continue
            stoppedAt.add(stepped.failure.why._tag)
            for (const answer of [
              compiled(s as never, i as never),
              lowered(s as never, i as never),
            ]) {
              expect(answer.ok, `seed ${seed} step ${n}`).toBe(false)
              if (!answer.ok)
                expect(whereRefused(answer.why), `seed ${seed} step ${n}`).toEqual(
                  whereRefused(stepped.failure.why),
                )
            }
          }
        }
      },
    )

    it('a start its Schema refuses was refused as State by some case', () => {
      expect(stoppedAt).toContain('State')
    })
  },
)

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

  it('gives the lowered guard only rows at the addressed key', () => {
    // Ingress can inspect the whole state. Measure the rows passed to the fold itself.
    const guard = vi.fn(Lowered.any)
    const program = Result.getOrThrow(
      Pipeline.runSync(jsPipelines(Front.standard).transition, HandCart.transitions.Add),
    )
    const add = executeModule(program, { ...Lowered, any: guard }, LoweredStructured)
    if (typeof add !== 'function') throw Error('expected a lowered step')
    const rows = ['other', 'selected'].map(id => ({
      id,
      name: '',
      qty: 1,
      stock: 3,
      tags: [],
      meta: { note: '' },
    }))
    const lines = Lowered.keyed('id', rows)
    expect(add({ lines }, { id: 'selected' }).ok).toBe(true)
    expect(add({ lines }, { id: 'missing' }).ok).toBe(false)
    expect(guard.mock.calls.map(([elements]) => elements)).toEqual([[rows[1]], []])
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
  // Kept on a standalone machine without `Machine.each`, because `oneWriter` refuses a parent
  // overwriting a `Machine.each` child's list whole (second machine soundness pass H11).
  const SetLines = Transition.make({
    state: KeyedCart,
    input: Schema.Struct({ lines: Schema.Array(Line) }),
    apply: ({ state, input }) => [Transition.set(state.lines, input.lines)],
  })
  const SetLinesMachine = Machine.make({
    state: KeyedCart,
    transitions: {
      Insert: InsertLine,
      Remove: RemoveLine,
      Append: AppendLine,
      Set: SetLines,
    },
  })
  const placed = Machine.each(cart.lines, LineMachine).transitions
  const Placed = Machine.make({
    state: KeyedCart,
    transitions: {
      ...placed,
      Insert: InsertLine,
      Remove: RemoveLine,
      Append: AppendLine,
    },
  })

  const message = (random: Random, tags: ReadonlyArray<string>) => ({
    _tag: pick(random, tags),
    input: lineInput(random),
  })

  // Four seeds a test: all twelve took two seconds of a test's five on CI.
  const parts = [SEEDS.slice(0, 4), SEEDS.slice(4, 8), SEEDS.slice(8)]
  describe.each([
    ['the hand-written cart machine', HandCart, ['Add', 'Rename', 'Note']],
    [
      'the row machine placed by Machine.each, with inserts and removals',
      Placed,
      ['Add', 'Rename', 'Note', 'Insert', 'Remove', 'Append', 'Missing'],
    ],
    [
      'whole-list replacement over a keyed list (including duplicate keys)',
      SetLinesMachine,
      ['Insert', 'Remove', 'Append', 'Set', 'Missing'],
    ],
  ] as const)('%s, keyed by its declaration', (_, definition, tags) => {
    it.each(parts)('over seeds %i, %i, %i and %i', async (...seeds) => {
      const compiled = Compile.machine(definition as typeof Placed)
      const lowered = await printed(compiled)
      for (const seed of seeds) {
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
            const appended = Lowered.appendKeyed(table, row)
            if (!Lowered.isTable(appended)) throw new Error('expected an indexed append')
            table = appended
            model = [...model, row]
          } else expect(Lowered.appendKeyed(table, row)).toEqual([...model, row])
        } else if (choice < 0.8) {
          table = Lowered.remove(table, key)
          model = model.filter(row => row.k !== key)
        } else if (held !== -1) {
          // A replacement under a taken key loses the index but preserves every row.
          const next = pick(random, keys)
          const taken = next !== key && model.some(row => row.k === next)
          const replaced = Lowered.replace(table, key, { k: next, n })
          const expected = model.map((row, i) => (i === held ? { k: next, n } : row))
          if (taken) expect(replaced).toEqual(expected)
          else {
            if (!Lowered.isTable(replaced)) throw new Error('expected an indexed replacement')
            table = replaced
            model = expected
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

/** `value` with each page table as the interpreter's `Keyed`, read without a copy. */
const interpreted = (value: unknown): unknown =>
  Lowered.isTable(value)
    ? Keyed.fromTable(value)
    : Array.isArray(value)
      ? value.map(interpreted)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, interpreted(each)]))
        : value

/** `value` with each keyed list, a page's table or a `Keyed`, as its rows beside a mark: whether a list is held by its key. */
const holding = (value: unknown): unknown =>
  Lowered.isTable(value) || Keyed.isKeyed(value)
    ? { keyed: plain(value) }
    : Array.isArray(value)
      ? value.map(holding)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, holding(each)]))
        : value

/**
 * A walk of `definition` lowered: each message from a random state, the
 * printed step against the step in the process, and that against
 * `Machine.dispatch` on the interpreter's own state of the same rows.
 */
const walk = async (
  definition: Machine.Machine<never, Readonly<Record<string, unknown>>>,
  stateOf: (random: Random) => unknown,
  inputOf: (random: Random) => unknown,
) => {
  const compiled = Compile.machine(definition)
  const lowered = await printed(compiled)
  const tags = [...Object.keys(definition.transitions), 'Missing']
  for (const seed of SEEDS) {
    const random = seeded(seed)
    for (let n = 0; n < STEPS; n++) {
      // Edge values and lists held as plain arrays are refused starts, which stop at State: they have a walk of their own.
      const state = admittedStart(definition.stateSchema, random, stateOf, interpreted)
      const sent = { _tag: pick(random, tags), input: inputOf(random) } as never
      const reference = compiled(state as never, sent)
      agree(lowered(state as never, sent), reference, state, `seed ${seed} step ${n}`)
      const direct = Machine.dispatch(definition, interpreted(state) as never, sent)
      expect(Result.isSuccess(direct), `seed ${seed} step ${n} dispatch`).toBe(reference.ok)
      if (Result.isSuccess(direct) && reference.ok) {
        expect(plain(direct.success.state), `seed ${seed} step ${n} dispatch`).toEqual(
          plain(reference.state),
        )
        expect(holding(direct.success.state), `seed ${seed} step ${n} held by key`).toEqual(
          holding(interpreted(reference.state)),
        )
      }
      if (Result.isFailure(direct) && !reference.ok)
        expect(direct.failure.why._tag, `seed ${seed} step ${n} dispatch`).toBe(reference.why._tag)
    }
  }
}

const checkoutOf = (random: Random): unknown =>
  sometimes(random, () =>
    pick(random, [
      { _tag: 'Idle' },
      { _tag: 'Paying', orderId: pick(random, ['o1', 'o2']) },
      { _tag: 'Paid', receipt: 'r' },
      { _tag: 'Declined', reason: 'x' },
      { _tag: 'Paying' },
      { _tag: 'Other' },
    ]),
  )
const statesLines = (random: Random) =>
  [
    ...new Set(Array.from({ length: Math.floor(random() * 4) }, () => pick(random, ['a', 'b']))),
  ].map(id => ({
    id,
    name: 'n',
    price: 1,
    qty: pick(random, [0, 1, 3, null]),
    stock: pick(random, [0, 2, 3, null]),
  }))
const machineInput = (random: Random): unknown =>
  sometimes(random, () =>
    Object.fromEntries(
      [
        ['id', pick(random, ['a', 'b', 'z'])],
        ['orderId', pick(random, ['o1', 'o2'])],
        ['receipt', 'r'],
        [
          'phase',
          pick(random, [
            { _tag: 'Closed' },
            { _tag: 'Open', lines: [] },
            { _tag: 'Open', lines: [{ id: 'a', q: 1 }] },
          ]),
        ],
        ['reason', 'why'],
        ['category', pick(random, ['c', 'd', 3])],
        [
          'rows',
          pick(random, [
            [],
            [{ id: 'a', q: 1 }],
            [
              { id: 'a', q: 1 },
              { id: 'b', q: 2 },
            ],
            // Two rows of one key and a key holding a NUL, which a keyed list refuses.
            [
              { id: 'a', q: 1 },
              { id: 'a', q: 2 },
            ],
            [{ id: 'a\u0000', q: 1 }],
          ]),
        ],
      ].filter(() => random() < 0.9),
    ),
  )

// A keyed list held below a write's target, or reached through a union's variant.
const Row = Schema.Struct({ id: Schema.String, q: Schema.Int })
const Rows = Arr.keyed(Row, each => each.id)
const Box = Schema.Struct({ lines: Rows, label: Schema.String })

const HeldPhase = Schema.Union([
  Schema.TaggedStruct('Open', { lines: Rows }),
  Schema.TaggedStruct('Closed', {}),
])
const Held = Schema.Struct({
  phase: HeldPhase,
  sparePhase: HeldPhase,
  box: Box,
  spare: Box,
  n: Schema.Int,
})
const RowsInput = Schema.Struct({ id: Schema.String, rows: Schema.Array(Row) })
const { phase: heldPhase, from: heldFrom } = Machine.phases(Held, state => state.phase)
// `variant` is the phase field as the Open phase holds it, so its own `lines` are typed.
const inOpen = heldFrom(heldPhase.Open).input(RowsInput)
const HeldMachine = Machine.make({
  state: Held,
  transitions: {
    SetOpen: inOpen.to(heldPhase.Open, ({ variant, input }) => [
      Transition.set(variant.lines, input.rows),
    ]),
    SetBox: Transition.make({
      state: Held,
      input: RowsInput,
      apply: ({ state, input }) => [
        Transition.set(state.box, Rec.make(Box, { lines: input.rows, label: 'x' })),
      ],
    }),
    // A whole record and a whole variant copied from the state, where a page may hold their lists as plain arrays: each is held by key.
    CopyBox: Transition.make({
      state: Held,
      input: RowsInput,
      apply: ({ state }) => [Transition.set(state.box, state.spare)],
    }),
    // A variant entered by its fields from the input, whose rows arrive as a plain array: each is held by key.
    SetPhase: heldFrom(heldPhase.Open, heldPhase.Closed)
      .input(RowsInput)
      .to(heldPhase.Open, ({ input }) => ({ with: { lines: input.rows } })),
    CopyPhase: Transition.make({
      state: Held,
      input: RowsInput,
      apply: ({ state }) => [Transition.set(state.phase, state.sparePhase)],
    }),
    CountOpen: inOpen.to(heldPhase.Open, ({ state, variant }) => [
      Transition.set(
        state.n,
        Arr.count(variant.lines, () => true),
      ),
    ]),
    PatchOpen: inOpen.to(heldPhase.Open, ({ variant, input }) => [
      Transition.patch(variant.lines, input.id, row => ({ q: Num.add(row.q, 1) })),
    ]),
    AppendOpen: inOpen.to(heldPhase.Open, ({ variant, input }) => [
      Transition.append(variant.lines, { id: input.id, q: 0 }),
    ]),
    RemoveOpen: inOpen.to(heldPhase.Open, ({ variant, input }) => [
      Transition.remove(variant.lines, input.id),
    ]),
    HasOpen: inOpen.choose(({ state, variant, input }) => [
      {
        when: Arr.any(variant.lines, row => Eq.is(row.id, input.id)),
        to: heldPhase.Open,
        writes: [Transition.set(state.n, 1)],
      },
    ]),
  },
})
// A field that may hold a list keyed by one field or by another: its Schema declares no one key.
const Slot = Schema.Struct({ id: Schema.String, sku: Schema.String })
const Either = Schema.Struct({
  xs: Schema.Union([Arr.keyed(Slot, each => each.id), Arr.keyed(Slot, each => each.sku)]),
  n: Schema.Int,
})
it('refuses equality on a keyed union field inside a bound row', () => {
  const expression = Expr.in({ groups: Schema.Array(Either) }, ({ groups }) =>
    Arr.every(groups, group => Eq.is(group.xs, group.xs)),
  )
  expect(() => Compile.expr(expression)).toThrow(/eq.is of a keyed list/)
})

const EitherMachine = Machine.make({
  state: Either,
  transitions: {
    Count: Transition.make({
      state: Either,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.n,
          Arr.count(state.xs, () => true),
        ),
      ],
    }),
    Drop: Transition.make({
      state: Either,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.remove(state.xs, input.id)],
    }),
  },
})
const heldRows = (random: Random) =>
  [
    ...new Set(Array.from({ length: Math.floor(random() * 4) }, () => pick(random, ['a', 'b']))),
  ].map(id => ({ id, q: pick(random, [0, 1]) }))

// Each start is drawn until its Schema admits it, which checks every draw.
describe(
  'a lowered machine agrees where a write holds a keyed list or enters a state whole',
  { timeout: 120_000 },
  () => {
    it('Checkout, written with Machine.states, entering each state whole', async () => {
      await walk(Checkout as never, checkoutOf, machineInput)
    })

    it('the states cart, with its placed checkout and Machine.each lines', async () => {
      await walk(
        StatesCart as never,
        random =>
          sometimes(random, () =>
            pick(random, [
              { _tag: 'Empty' },
              {
                _tag: 'Open',
                lines:
                  random() < 0.12
                    ? [
                        { id: 'a', name: 'n', price: 1, qty: 1, stock: 3 },
                        { id: 'a', name: 'n', price: 1, qty: 2, stock: 3 },
                      ]
                    : Lowered.keyed('id', statesLines(random)),
                checkout: checkoutOf(random),
                category: pick(random, ['c', 'd']),
              },
            ]),
          ),
        machineInput,
      )
    })

    it('a keyed list under a union variant, and one inside a record written whole', async () => {
      await walk(
        HeldMachine as never,
        random => ({
          phase: sometimes(random, () =>
            pick(random, [
              { _tag: 'Open', lines: Lowered.keyed('id', heldRows(random)) },
              { _tag: 'Closed' },
            ]),
          ),
          sparePhase: pick(random, [
            { _tag: 'Open', lines: Lowered.keyed('id', heldRows(random)) },
            { _tag: 'Closed' },
          ]),
          box: { lines: Lowered.keyed('id', heldRows(random)), label: '' },
          spare: { lines: Lowered.keyed('id', heldRows(random)), label: 's' },
          n: int(random),
        }),
        machineInput,
      )
    })

    it('a page holding a list as a plain array where its Schema declares a keyed one is refused as State', async () => {
      const compiled = Compile.machine(HeldMachine as never)
      const lowered = await printed(compiled)
      for (const seed of SEEDS) {
        const random = seeded(seed)
        for (let n = 0; n < 40; n++) {
          const state = {
            phase: { _tag: 'Open', lines: heldRows(random) },
            sparePhase: { _tag: 'Closed' },
            box: { lines: Lowered.keyed('id', heldRows(random)), label: '' },
            spare: { lines: Lowered.keyed('id', heldRows(random)), label: 's' },
            n: int(random),
          }
          const sent = {
            _tag: pick(random, Object.keys(HeldMachine.transitions)),
            input: machineInput(random),
          } as never
          const direct = Machine.dispatch(HeldMachine as never, interpreted(state) as never, sent)
          expect(Result.isFailure(direct), `seed ${seed} step ${n} dispatch`).toBe(true)
          for (const answer of [compiled(state as never, sent), lowered(state as never, sent)]) {
            expect(answer.ok, `seed ${seed} step ${n}`).toBe(false)
            if (!answer.ok && Result.isFailure(direct))
              expect(answer.why._tag, `seed ${seed} step ${n}`).toBe(direct.failure.why._tag)
          }
        }
      }
    })

    it('a list a union field may hold keyed by either of two fields', async () => {
      const slots = (random: Random) =>
        [
          ...new Set(
            Array.from({ length: Math.floor(random() * 4) }, () => pick(random, ['a', 'b'])),
          ),
        ].map(id => ({ id, sku: `s-${id}` }))
      await walk(
        EitherMachine as never,
        random => ({
          xs: pick(random, [
            Lowered.keyed('id', slots(random)),
            Lowered.keyed('sku', slots(random)),
            slots(random),
          ]),
          n: int(random),
        }),
        machineInput,
      )
    })

    it('a state entered whole holds its keyed list by its key', async () => {
      const Filled = Machine.make({
        states: Machine.states({ Empty: {}, Open: { lines: Rows } }),
        start: ({ state }) => state.Empty(),
        transitions: ({ state, on }) => ({
          Fill: on(RowsInput)
            .from(state.Empty, state.Open)
            .to(state.Open, ({ input }) => ({ lines: input.rows })),
        }),
      })
      await walk(
        Filled as never,
        random =>
          sometimes(random, () =>
            pick(random, [{ _tag: 'Empty' }, { _tag: 'Open', lines: Lowered.keyed('id', []) }]),
          ),
        machineInput,
      )
    })

    it('rekeys a keyed list copied into a target keyed by another field over seeded states (H3)', async () => {
      const RekeyRow = Schema.Struct({ id: Schema.String, sku: Schema.String })
      const ById = Arr.keyed(RekeyRow, r => r.id)
      const BySku = Arr.keyed(RekeyRow, r => r.sku)
      const RekeyState = Schema.Struct({ byId: ById, bySku: BySku })
      const CopyToSku = Transition.make({
        state: RekeyState,
        input: Schema.Struct({}),
        // @ts-expect-error copying Keyed(id) into Keyed(sku) exercises runtime rekeying
        apply: ({ state }) => [Transition.set(state.bySku, state.byId)],
      })
      const compiled = Compile.transition(CopyToSku)
      const lowered = await printed(compiled)
      const skus = ['S1', 'S2', 'S3'] as const
      let cases = 0
      for (const seed of SEEDS) {
        const random = seeded(seed)
        for (let step = 0; step < 30; step++) {
          const count = Math.floor(random() * 4)
          const rows = Array.from({ length: count }, (_, i) => ({
            id: `id${i}`,
            sku: pick(random, skus),
          }))
          const pageState: Compile.Held<typeof RekeyState.Type> = {
            byId: Lowered.keyed('id', rows),
            bySku: Lowered.keyed('sku', []),
          }
          const reference = compiled(pageState, {})
          const answer = lowered(pageState, {})
          agree(answer, reference, pageState, `rekey seed ${seed} step ${step}`)
          if (answer.ok && reference.ok) {
            expect(answer.state.bySku.keyField).toBe('sku')
          }
          cases++
        }
      }
      expect(cases).toBe(SEEDS.length * 30)
    })

    it('finds the arm of a tag that is not text as dispatch finds it', () => {
      const Count = Schema.Struct({ n: Schema.Int })
      const One = Transition.make({
        state: Count,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const definition = Machine.make({ state: Count, transitions: { '1': One } })
      // A tag from outside the types: `Object.hasOwn` reads 1 as "1".
      const sent = { _tag: 1, input: {} } as never
      const direct = Machine.dispatch(definition, { n: 0 }, sent)
      expect(Result.isSuccess(direct)).toBe(true)
      expect(Compile.machine(definition)({ n: 0 }, sent)).toMatchObject({
        ok: true,
        state: { n: 1 },
      })
    })
  },
)

// A plan holding a keyed list at each place a plan can hold one, beside the same place holding an Option.
const keyedLeaf: Lowered.Plan = { _tag: 'Keyed', field: 'id' }
const optionLeaf: Lowered.Plan = { _tag: 'Option' }
const planShapes: ReadonlyArray<
  readonly [string, (leaf: Lowered.Plan) => Lowered.Plan, unknown, unknown?]
> = [
  ['bare', leaf => leaf, []],
  [
    'under an absence',
    leaf => ({ _tag: 'Absence', write: 'null', forms: ['null'], inner: leaf }),
    [],
  ],
  ['inside an Option', leaf => ({ _tag: 'Option', inner: leaf }), { _tag: 'Some', value: [] }],
  ['a tuple element', leaf => ({ _tag: 'Array', elements: [null, leaf] }), [0, []]],
  ['every list element', leaf => ({ _tag: 'Array', rest: leaf }), [[]]],
  ['a record field', leaf => ({ _tag: 'Fields', fields: [['xs', leaf]] }), { xs: [] }],
  ['a record value', leaf => ({ _tag: 'Fields', fields: [], rest: leaf, known: [] }), { k: [] }],
  [
    'a variant',
    leaf => ({
      _tag: 'Variants',
      tag: '_tag',
      members: [['A', { _tag: 'Fields', fields: [['xs', leaf]] }]],
    }),
    { _tag: 'A', xs: [] },
  ],
  [
    'the variant the state holds',
    leaf => ({ _tag: 'ByVariant', at: ['phase'], tag: '_tag', members: [['A', leaf]] }),
    [],
    { phase: { _tag: 'A' } },
  ],
  // The walk takes the first member that changes the value, so the keyed one comes first.
  ['a union member', leaf => ({ _tag: 'Union', members: [leaf, { _tag: 'Option' }] }), []],
  [
    'a keyed list in a row of an Option list',
    leaf => ({
      _tag: 'Option',
      inner: { _tag: 'Array', rest: { _tag: 'Fields', fields: [['xs', leaf]] } },
    }),
    { _tag: 'Some', value: [{ xs: [] }] },
  ],
]

describe('the printer prints `hold` for exactly the plans `hold` takes', () => {
  for (const [name, shape, value, state] of planShapes) {
    it(`a keyed list as ${name}`, () => {
      const keyed = shape(keyedLeaf)
      expect(Option.isNone(unkeyedPlan(keyed))).toBe(true)
      // @ts-expect-error `hold` takes a plan that holds no keyed list
      expect(() => Lowered.hold(value, keyed, state)).toThrow(/holdKeyed/)
      expect(() => Lowered.holdKeyed(value, keyed, state)).not.toThrow()
      const plain = unkeyedPlan(shape(optionLeaf))
      expect(Option.isSome(plain)).toBe(true)
      if (Option.isSome(plain)) {
        expect(plain.value).toEqual(shape(optionLeaf))
        expect(() => Lowered.hold(value, plain.value, state)).not.toThrow()
      }
    })
  }
})

/** A copy of `b` onto `a` stepped by its lowered module and as it is, over seeded states. */
const copies = async <S>(
  compiled: (state: S, input: object) => Outcome,
  make: (random: Random) => S,
) => {
  const lowered = await printed(compiled)
  for (const seed of SEEDS) {
    const random = seeded(seed)
    for (let step = 0; step < 20; step++) {
      const state = make(random)
      agree(lowered(state, {}), compiled(state, {}), state, `seed ${seed} step ${step}`)
    }
  }
}
const pageRows = (random: Random) => Lowered.keyed('id', heldRows(random))

describe('a lowered copy of a keyed list held inside an Option, a nullable field or a record value', () => {
  it('inside an Option', async () => {
    const State = Schema.Struct({ a: Schema.Option(Rows), b: Schema.Option(Rows) })
    const Copy = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, state.b)],
    })
    // A page holds an Option in its plain shape.
    await copies(Compile.transition(Copy), (random): Compile.Held<typeof State.Type> => ({
      a: { _tag: 'Some', value: pageRows(random) },
      b: random() < 0.3 ? { _tag: 'None' } : { _tag: 'Some', value: pageRows(random) },
    }))
  })

  it('in a nullable field', async () => {
    const State = Schema.Struct({ a: Schema.NullOr(Rows), b: Schema.NullOr(Rows) })
    const Copy = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, state.b)],
    })
    await copies(Compile.transition(Copy), (random): Compile.Held<typeof State.Type> => ({
      a: null,
      b: random() < 0.3 ? null : pageRows(random),
    }))
  })

  // A keyed list as a record's value is printed by no lowering (what a whole write keeps of an
  // open record has no portable form), so the plan table above holds that place.
  it('as a record value, which no lowering prints', () => {
    const State = Schema.Struct({ a: Schema.Record(Schema.String, Rows) })
    const Clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, {})],
    })
    expect(() => Compile.source(Compile.transition(Clear))).toThrow(
      'the write to a: a replacement with indexed record keys whose projection has no portable form',
    )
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
    const node = Path.nodeOf(expression)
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
        const got = (lowered as typeof compiled)(env as never)
        expect(got, `seed ${seed} step ${n}`).toEqual(compiled(env as never))
        const evaluated = evalNode(node, env)
        const expected = Node.isRefusal(evaluated)
          ? {
              ok: false,
              refusal: new Lowered.Refusal(evaluated.reason, evaluated.at, evaluated.detail),
            }
          : { ok: true, value: evaluated }
        expect(got, `seed ${seed} step ${n} vs evalNode`).toEqual(expected)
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
      'an operator with no lowering over an Option state',
      () =>
        Transition.make({
          state: Schema.Struct({ count: Schema.Option(Schema.Int) }),
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.count, Num.div(state.count, 2, { rounding: 'floor' })),
          ],
        }),
      /num\.div has no lowering/,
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
    [
      // Its path's Schema cannot say, but the state declares a keyed list there.
      'an operator of a list a union field may hold keyed',
      () =>
        heldFrom(heldPhase.Open).choose(({ state, variant }) => [
          {
            when: Eq.is(variant.lines, variant.lines),
            to: heldPhase.Open,
            writes: [Transition.set(state.n, 1)],
          },
        ]),
      /eq\.is of a keyed list/,
    ],
    [
      // Its Schema declares two keys, so only a reader of a plain array may read the list.
      'an operator of a list a union field may hold keyed by either of two fields',
      () =>
        Transition.make({
          state: Either,
          input: Schema.Struct({}),
          when: ({ state }) => Eq.is(state.xs, state.xs),
          apply: ({ state }) => [Transition.set(state.n, 1)],
        }),
      /eq.is of a keyed list/,
    ],
    [
      // H2: whole-struct write carrying both a keyed list and a declared Set.
      'a whole-struct write holding both a keyed list and a declared Set',
      () => {
        const Combined = Schema.Struct({
          lines: Rows,
          tags: Sets.of(Schema.String),
        })
        return Transition.make({
          state: Combined,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state, { lines: [{ id: 'a', q: 1 }], tags: ['x'] }),
          ],
        })
      },
      /a write to a declared set/,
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
      expect.objectContaining({
        pass: lowerMachinePass.meta,
        message: `[js/metakit.js.lowerMachine@${lowerMachinePass.meta.version}] Halve, the write to count: the operator num.div has no lowering`,
      }),
    )
  })
})

describe('the runtime a printed step imports, asked directly', () => {
  it('put refuses a write under a parent that holds no value, absent or null', () => {
    for (const state of [{}, { inner: null }, { inner: undefined }])
      expect(() => Lowered.put(state, ['inner', 'n'], 1)).toThrow(Lowered.Blocked)
    expect(Lowered.put({ inner: { n: 0 } }, ['inner', 'n'], 1)).toEqual({ inner: { n: 1 } })
  })

  it('all reads a hole as undefined, as Schema.is does', () => {
    expect(Lowered.all(holed, element => typeof element === 'number')).toBe(false)
    expect(Lowered.all([1, 2], element => typeof element === 'number')).toBe(true)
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

describe('a Match with no fallback, lowered', () => {
  it('names the subject as it was read in its refusal, a lone surrogate made well formed, as it is evaluated', () => {
    const compiled = Compile.transition(Label)
    const state = { total: 0, label: null }
    for (const word of ['c', '\ud800', 'a\ud800b', '']) {
      const lowered = compiled(state as never, { word } as never)
      const direct = evaluateStep(Label, state as never, { word } as never, [undefined])
      if (lowered.ok || !Result.isFailure(direct)) throw new Error(`"${word}" should be refused`)
      const [loweredWhy, directWhy] = [lowered.why, direct.failure.why]
      if (loweredWhy._tag !== 'Evaluation' || directWhy._tag !== 'Evaluation') {
        throw new Error(`"${word}" should fail in evaluation`)
      }
      expect(loweredWhy.refusal.detail).toBe(directWhy.refusal.detail)
      expect(loweredWhy.refusal.detail).toContain(JSON.stringify(Node.wellFormed(word)))
    }
  })
})
