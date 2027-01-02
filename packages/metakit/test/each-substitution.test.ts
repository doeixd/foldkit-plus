/**
 * A row machine placed by `Machine.each` is substitution: the lifted guard,
 * every written value and every emitted field are the child's own
 * expressions with the addressed row put for its state, at any depth of the
 * row and through a nested placement, so no reader meets a term it cannot
 * read. A step of the placed transition gives what the child's own step
 * gives on the row (plan rule 24): the same row, the same records, and a
 * refusal where the child refuses.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Path, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'
import { Cart, cart, HandCart, LineMachine } from './support/eachRows.js'

/** The names of every opaque term `transition` holds, in its guard, writes and emitted records. */
export const opaqueTerms = (transition: {
  readonly when: Path.Expr<never, unknown>
  readonly writes: ReadonlyArray<{ readonly value: Path.Expr<never, unknown> }>
  readonly emits: ReadonlyArray<{
    readonly fields: ReadonlyArray<readonly [string, Node.Node]>
    readonly when: Option.Option<Node.Node>
  }>
}): ReadonlyArray<string> => {
  const found: Array<string> = []
  const visit = (node: Node.Node): void =>
    Node.$match(node, {
      Lit: () => undefined,
      Path: () => undefined,
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        cases.forEach(([, arm]) => visit(arm))
        Option.map(otherwise, visit)
      },
      Rows: rows => Node.rowsBody(rows).forEach(visit),
      Opaque: ({ name }) => {
        found.push(name)
      },
    })
  visit(Path.nodeOf(transition.when))
  transition.writes.forEach(write => visit(Path.nodeOf(write.value)))
  for (const entry of transition.emits) {
    entry.fields.forEach(([, node]) => visit(node))
    Option.map(entry.when, visit)
  }
  return found
}

const Step = Schema.Union([
  Schema.TaggedStruct('A', { a: Schema.Int }),
  Schema.TaggedStruct('B', { b: Schema.Int }),
])
const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  meta: Schema.NullOr(Schema.Struct({ note: Schema.String, count: Schema.Int })),
  step: Step,
})
type Row = typeof Row.Type
const Rows = Arr.keyed(Row, each => each.id)
const Outer = Schema.Struct({ rows: Rows })
const outer = Path.from(Outer)

const RowMachine = Machine.make({
  state: Row,
  transitions: {
    Note: Transition.make({
      state: Row,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
    }),
    // Together these writes would make a valid record even if its parent were null.
    ResetMeta: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.meta.note, ''),
        Transition.set(state.meta.count, 0),
      ],
    }),
    // Two writes under one field of the row, and one at its top.
    Count: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.meta.count, Num.add(state.meta.count, 1)),
        Transition.set(state.meta.note, 'counted'),
        Transition.set(state.n, Num.add(state.n, 1)),
      ],
    }),
    Told: Transition.make({
      state: Row,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
      emits: ({ state, input }) => [
        Transition.emit('Told', { n: state.n, by: input.by }, { when: Eq.is(state.n, 0) }),
      ],
    }),
  },
})

const rowsOf = (): ReadonlyArray<Row> => [
  { id: 'a', n: 0, meta: { note: '', count: 1 }, step: { _tag: 'A', a: 1 } },
  { id: 'b', n: 4, meta: null, step: { _tag: 'B', b: 2 } },
  { id: 'c', n: 9, meta: { note: 'x', count: 0 }, step: { _tag: 'B', b: 0 } },
]

/** The placed step against the child's own step on the row: equal rows and records, or both refused. */
const agrees = <Input extends object, Emit>(
  placed: Transition.Transition<typeof Outer.Type, Input & { readonly id: string }, Emit>,
  child: Transition.Transition<Row, Input, Emit>,
  key: string,
  input: NoInfer<Input>,
) => {
  const rows = rowsOf()
  const state = { rows: Keyed.make(Rows, rows) }
  const row = rows.find(each => each.id === key)!
  const own = Transition.step(child, row, input)
  const lifted = Transition.step(placed, state, { ...input, id: key })
  expect(Result.isSuccess(lifted), `${key} ${JSON.stringify(input)}`).toBe(Result.isSuccess(own))
  if (Result.isSuccess(own) && Result.isSuccess(lifted)) {
    const after = Keyed.toArray(lifted.success.state.rows)
    expect(after.find(each => each.id === key)).toEqual(own.success.state)
    expect(after.filter(each => each.id !== key)).toEqual(rows.filter(each => each.id !== key))
    expect(lifted.success.emitted).toEqual(own.success.emitted)
  }
}

describe('Machine.each is substitution', () => {
  it('holds no opaque term for a child that holds none, at the top of the row, below it, and in an emitted record', () => {
    for (const placed of Object.values(Machine.each(cart.lines, LineMachine).transitions)) {
      expect(opaqueTerms(placed), placed.name).toEqual([])
    }
    for (const placed of Object.values(Machine.each(outer.rows, RowMachine).transitions)) {
      expect(opaqueTerms(placed), placed.name).toEqual([])
    }
  })

  it("steps as the child's own step on the addressed row, refusing where it refuses", () => {
    const placed = Machine.each(outer.rows, RowMachine).transitions
    const own = RowMachine.transitions
    for (const key of ['a', 'b', 'c']) {
      agrees(placed.Note, own.Note, key, { note: 'hi' })
      agrees(placed.ResetMeta, own.ResetMeta, key, {})
      agrees(placed.Count, own.Count, key, {})
      agrees(placed.Told, own.Told, key, { by: 2 })
    }
  })

  it('refuses a write under null even when every field would get a valid value', () => {
    const placed = Machine.each(outer.rows, RowMachine).transitions.ResetMeta
    const row = rowsOf()[1]!
    const state = { rows: Keyed.make(Rows, [row]) }
    expect(Result.isFailure(Transition.step(RowMachine.transitions.ResetMeta, row, {}))).toBe(true)
    expect(Result.isFailure(Transition.step(placed, state, { id: row.id }))).toBe(true)
  })

  it('writes a field of one variant of a union in the row only where the row holds that variant', () => {
    const { phase, from } = Machine.phases(Row, state => state.step)
    const SetA = from(phase.A)
      .input(Schema.Struct({ a: Schema.Int }))
      .to(phase.A, ({ input, variant }) => [Transition.set(variant.a, input.a)])
    const placed = Machine.each(outer.rows, Machine.make({ state: Row, transitions: { SetA } }))
      .transitions.SetA
    expect(opaqueTerms(placed)).toEqual([])
    for (const key of ['a', 'b']) agrees(placed, SetA, key, { a: 7 })
  })

  it('places a row machine inside a row machine with no opaque term at either depth', () => {
    const Part = Schema.Struct({ sku: Schema.String, qty: Schema.Int })
    const Parts = Arr.keyed(Part, each => each.sku)
    const Bump = Transition.make({
      state: Part,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    })
    const Order = Schema.Struct({ id: Schema.String, parts: Parts })
    const order = Path.from(Order)
    const OrderMachine = Machine.make({
      state: Order,
      transitions: Machine.each(order.parts, Machine.make({ state: Part, transitions: { Bump } }))
        .transitions,
    })
    const Orders = Arr.keyed(Order, each => each.id)
    const Book = Schema.Struct({ orders: Orders })
    const placed = Machine.each(Path.from(Book).orders, OrderMachine).transitions.Bump
    expect(opaqueTerms(placed)).toEqual([])
    const state = {
      orders: Keyed.make(Orders, [
        { id: 'o', parts: Keyed.make(Parts, [{ sku: 'p', qty: 1 }]) },
        { id: 'q', parts: Keyed.empty(Parts) },
      ]),
    }
    const stepped = Result.getOrThrow(Transition.step(placed, state, { id: 'o', sku: 'p' }))
    const parts = Keyed.toArray(stepped.state.orders)[0]!.parts
    expect(Keyed.isKeyed(parts)).toBe(true)
    expect(Keyed.toArray(parts)).toEqual([{ sku: 'p', qty: 2 }])
    expect(Result.isFailure(Transition.step(placed, state, { id: 'q', sku: 'p' }))).toBe(true)
  })

  it('lowers to SQL and is proved as the same change written by hand as Transition.patch', async () => {
    const placed = Machine.each(cart.lines, LineMachine).transitions
    for (const tag of ['Add', 'Rename', 'Note'] as const) {
      const input = { id: 'a', name: 'n', note: 'x' }
      const lifted = Sql.toUpdate('carts', placed[tag] as never, input as never)
      const hand = Sql.toUpdate('carts', HandCart.transitions[tag] as never, input as never)
      // Both are answered alike: by the same statement, or both refused. The refusals may name
      // different parts: `Add`'s lifted fold is refused before the keyed list it writes.
      expect(
        Result.match(lifted, { onSuccess: sql => sql, onFailure: error => error._tag }),
        tag,
      ).toEqual(Result.match(hand, { onSuccess: sql => sql, onFailure: error => error._tag }))
      const [proved, written] = await Effect.runPromise(
        Effect.all([
          Prove.transition(Cart, placed[tag] as never),
          Prove.transition(Cart, HandCart.transitions[tag] as never),
        ]),
      )
      expect(proved, tag).toEqual(written)
    }
  })

  it('keeps an opaque child opaque, and says so by its name', () => {
    const Body = Transition.opaque({
      name: 'Body',
      state: Row,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.n],
      writes: ({ state }) => [state.n],
      run: state => ({ ...state, n: state.n + 1 }),
    })
    const placed = Machine.each(outer.rows, Machine.make({ state: Row, transitions: { Body } }))
      .transitions.Body
    expect(opaqueTerms(placed).length).toBeGreaterThan(0)
  })
})
