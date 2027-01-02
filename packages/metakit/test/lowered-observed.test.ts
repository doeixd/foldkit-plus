/**
 * Agreement between `Machine.applyObserved` (interpreted) and
 * `@doeixd/metakit/lowered/observed` (zero-Effect cold-page fold) over
 * generated observed-write sequences (scalar and structured keys), hold-plan
 * rehydration of JSON-parsed keyed lists into `KeyedTable`s, error agreement,
 * and zero-Effect closure.
 * `pnpm mutate packages/metakit/test/lowered-observed.mutations.ts`.
 */
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { DateTime, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Sets, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import { cart, LineMachine, Lines } from './support/eachRows.js'
import { CartMachine, idle } from './support/messagesCart.js'
import { loweredLeaves, loweredUnobserved, observedModules } from './support/loweredRuntime.js'

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Round-trip a value through JSON, simulating a cold page reading an envelope or streamed chunk. */
const jsonRoundTrip = <T>(value: unknown): T => JSON.parse(JSON.stringify(value))

/** Normalize any `KeyedTable` / `Keyed` into plain arrays so two states compare by content and order. */
const plain = (value: unknown): unknown =>
  Lowered.isTable(value)
    ? value.toArray().map(plain)
    : Array.isArray(value)
      ? value.map(plain)
      : typeof value === 'object' &&
          value !== null &&
          Object.getPrototypeOf(value) === Object.prototype
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]))
        : value

const ScalarRow = Schema.Struct({
  id: Text.wellFormed,
  qty: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})
const ScalarLines = Arr.keyed(ScalarRow, each => each.id)
type ScalarRowType = typeof ScalarRow.Type

const TupleRow = Schema.Struct({
  tenant: Text.wellFormed,
  product: Schema.Int,
  qty: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})
const TupleRows = Arr.keyed(
  TupleRow,
  Key.by(each => [each.tenant, each.product]),
)
type TupleRowType = typeof TupleRow.Type

const StructRows = Arr.keyed(
  TupleRow,
  Key.by(each => ({ tenant: each.tenant, sku: each.product })),
)

const Loc = Schema.Struct({ x: Schema.Int, y: Schema.Int })
const FieldKeyRow = Schema.Struct({
  loc: Loc,
  qty: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})
const FieldKeyRows = Arr.keyed(
  FieldKeyRow,
  Key.by(each => each.loc),
)
type FieldKeyRowType = typeof FieldKeyRow.Type

type VariantCart =
  | { readonly _tag: 'Empty' }
  | {
      readonly _tag: 'Open'
      readonly lines:
        | ReadonlyArray<{ readonly id: string; readonly qty: number }>
        | Lowered.KeyedTable<{ readonly id: string; readonly qty: number }>
    }

const scalarPlan: LoweredObserved.ObservedPlan = {
  _tag: 'Fields',
  fields: [['lines', { _tag: 'Keyed', field: 'id' }]],
}

const tupleSelector: LoweredObserved.KeySelectorShape = { tuple: ['tenant', 'product'] }
const tuplePlan: LoweredObserved.ObservedPlan = {
  _tag: 'Fields',
  fields: [['rows', { _tag: 'KeyedStructured', selector: tupleSelector }]],
}

const structSelector: LoweredObserved.KeySelectorShape = {
  struct: [
    ['tenant', 'tenant'],
    ['sku', 'product'],
  ],
}
const structPlan: LoweredObserved.ObservedPlan = {
  _tag: 'Fields',
  fields: [['rows', { _tag: 'KeyedStructured', selector: structSelector }]],
}

const fieldSelector: LoweredObserved.KeySelectorShape = { field: 'loc' }
const fieldPlan: LoweredObserved.ObservedPlan = {
  _tag: 'Fields',
  fields: [['rows', { _tag: 'KeyedStructured', selector: fieldSelector }]],
}

describe('agreement between Machine.applyObserved and lowered/observed', () => {
  it.each([1, 2, 3, 4, 5])(
    'agrees state for state over generated scalar observed-write sequences (seed %i)',
    seed => {
      const random = seeded(seed)
      const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(random() * items.length)]!
      const keyPool = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
      let seq = 0

      let interp = {
        count: 0,
        lines: Keyed.make(ScalarLines, [
          { id: 'a', qty: 1, note: 'init' },
          { id: 'b', qty: 2 },
        ]),
      }
      let lowered = {
        count: 0,
        lines: Lowered.keyed('id', [
          { id: 'a', qty: 1, note: 'init' },
          { id: 'b', qty: 2 },
        ]),
      }
      let hydrated = LoweredObserved.applyObserved(jsonRoundTrip<typeof lowered>(interp), [], {
        plan: scalarPlan,
      })
      expect(Lowered.isTable(hydrated.lines)).toBe(true)

      let cases = 0
      for (let step = 0; step < 80; step++) {
        const beforeInterp = plain(interp)
        const beforeLowered = plain(lowered)
        const rows = Keyed.toArray(interp.lines)
        const heldIds = new Set(rows.map(r => r.id))
        const freeIds = keyPool.filter(k => !heldIds.has(k))
        const roll = random()
        const writes: Array<LoweredObserved.ObservedWrite> = []

        if (roll < 0.28 && freeIds.length > 0) {
          const id = pick(freeIds)
          const index = Math.floor(random() * (rows.length + 2))
          const row: ScalarRowType =
            random() < 0.5 ? { id, qty: ++seq, note: `n${seq}` } : { id, qty: ++seq }
          writes.push({
            kind: 'keyed-insert',
            path: ['lines'],
            key: { field: 'id', value: id },
            index,
            value: row,
          })
        } else if (roll < 0.48 && rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-remove',
            path: ['lines'],
            key: { field: 'id', value: target.id },
          })
        } else if (roll < 0.74 && rows.length > 0) {
          const target = pick(rows)
          const sub = random()
          if (sub < 0.45) {
            writes.push({
              kind: 'keyed-field',
              path: ['lines'],
              key: { field: 'id', value: target.id },
              field: 'qty',
              value: target.qty + 1,
            })
          } else if (sub < 0.75) {
            writes.push(
              random() < 0.5
                ? {
                    kind: 'keyed-field-delete',
                    path: ['lines'],
                    key: { field: 'id', value: target.id },
                    field: 'note',
                  }
                : {
                    kind: 'keyed-field',
                    path: ['lines'],
                    key: { field: 'id', value: target.id },
                    field: 'note',
                    value: `m${++seq}`,
                  },
            )
          } else if (freeIds.length > 0) {
            writes.push({
              kind: 'keyed-field',
              path: ['lines'],
              key: { field: 'id', value: target.id },
              field: 'id',
              value: pick(freeIds),
            })
          } else {
            writes.push({
              kind: 'keyed-field',
              path: ['lines'],
              key: { field: 'id', value: target.id },
              field: 'qty',
              value: target.qty,
            })
          }
        } else if (roll < 0.88) {
          const rebuilt = rows.slice().reverse()
          writes.push({
            kind: 'membership',
            path: ['lines'],
            value: jsonRoundTrip(rebuilt),
          })
        } else {
          writes.push({ kind: 'path', path: ['count'], value: interp.count + 1 })
        }

        const nextInterp = Machine.applyObserved(interp, writes)
        const nextLowered = LoweredObserved.applyObserved(lowered, writes)
        const nextHydrated = LoweredObserved.applyObserved(hydrated, writes, { plan: scalarPlan })

        expect(Lowered.isTable(nextInterp.lines)).toBe(true)
        expect(Lowered.isTable(nextLowered.lines)).toBe(true)
        expect(Lowered.isTable(nextHydrated.lines)).toBe(true)
        expect(plain(nextLowered), `seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        expect(plain(nextHydrated), `seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        expect(plain(interp)).toEqual(beforeInterp)
        expect(plain(lowered)).toEqual(beforeLowered)

        interp = nextInterp
        lowered = nextLowered
        hydrated = nextHydrated
        cases++
      }
      expect(cases).toBe(80)
    },
  )

  it.each([1, 2, 3, 4])(
    'agrees state for state over generated structured tuple-key sequences (seed %i)',
    seed => {
      const random = seeded(seed + 100)
      const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(random() * items.length)]!
      const tenants = ['acme', 'a,b', 'org/1']
      const products = [1, 2, 3, 4]
      const fieldId = JSON.stringify(tupleSelector)
      const keyStr = (t: string, p: number) => `${t}|${p}`
      let seq = 0

      const initial: ReadonlyArray<TupleRowType> = [
        { tenant: 'acme', product: 1, qty: 5, note: 'a' },
        { tenant: 'a,b', product: 2, qty: 3 },
      ]
      let interp = { total: 0, rows: Keyed.make(TupleRows, initial) }
      let cold = { total: 0, rows: LoweredObserved.keyedStructured(tupleSelector, initial) }
      let fromJson = LoweredObserved.applyObserved(jsonRoundTrip<typeof cold>(interp), [], {
        plan: tuplePlan,
      })
      expect(Lowered.isTable(fromJson.rows)).toBe(true)

      for (let step = 0; step < 60; step++) {
        const rows = Keyed.toArray(interp.rows)
        const held = new Set(rows.map(r => keyStr(r.tenant, r.product)))
        const free: Array<readonly [string, number]> = []
        for (const t of tenants)
          for (const p of products) if (!held.has(keyStr(t, p))) free.push([t, p])

        const roll = random()
        const writes: Array<LoweredObserved.ObservedWrite> = []
        if (roll < 0.3 && free.length > 0) {
          const [tenant, product] = pick(free)
          const index = Math.floor(random() * (rows.length + 2))
          const row: TupleRowType =
            random() < 0.5
              ? { tenant, product, qty: ++seq, note: `s${seq}` }
              : { tenant, product, qty: ++seq }
          writes.push({
            kind: 'keyed-insert',
            path: ['rows'],
            key: { field: fieldId, value: [tenant, product] },
            index,
            value: row,
          })
        } else if (roll < 0.5 && rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-remove',
            path: ['rows'],
            key: { field: fieldId, value: [target.tenant, target.product] },
          })
        } else if (roll < 0.72 && rows.length > 0) {
          const target = pick(rows)
          const field = random() < 0.7 ? 'qty' : 'note'
          writes.push(
            field === 'note' && random() < 0.4
              ? {
                  kind: 'keyed-field-delete',
                  path: ['rows'],
                  key: { field: fieldId, value: [target.tenant, target.product] },
                  field,
                }
              : {
                  kind: 'keyed-field',
                  path: ['rows'],
                  key: { field: fieldId, value: [target.tenant, target.product] },
                  field,
                  value: ++seq,
                },
          )
        } else if (roll < 0.85 && rows.length > 0 && free.length > 0) {
          const index = Math.floor(random() * rows.length)
          const target = rows[index]!
          const [tenant, product] = pick(free)
          writes.push(
            {
              kind: 'keyed-remove',
              path: ['rows'],
              key: { field: fieldId, value: [target.tenant, target.product] },
            },
            {
              kind: 'keyed-insert',
              path: ['rows'],
              key: { field: fieldId, value: [tenant, product] },
              index,
              value: { ...target, tenant, product },
            },
          )
        } else if (roll < 0.94) {
          writes.push({
            kind: 'membership',
            path: ['rows'],
            value: jsonRoundTrip(rows.slice().reverse()),
          })
        } else {
          writes.push({ kind: 'path', path: ['total'], value: interp.total + 1 })
        }

        const nextInterp = Machine.applyObserved(interp, writes)
        const nextCold = LoweredObserved.applyObserved(cold, writes)
        const nextFromJson = LoweredObserved.applyObserved(fromJson, writes, { plan: tuplePlan })
        const nextDirect = LoweredObserved.applyObserved(interp, writes)

        expect(Lowered.isTable(nextInterp.rows)).toBe(true)
        expect(Lowered.isTable(nextCold.rows)).toBe(true)
        expect(Lowered.isTable(nextFromJson.rows)).toBe(true)
        expect(Lowered.isTable(nextDirect.rows)).toBe(true)
        expect(plain(nextCold), `tuple seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        expect(plain(nextFromJson), `tuple seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        expect(plain(nextDirect), `tuple seed ${seed} step ${step}`).toEqual(plain(nextInterp))

        interp = nextInterp
        cold = nextCold
        fromJson = nextFromJson
      }
    },
  )

  it.each([1, 2, 3, 4])(
    'agrees state for state over generated structured struct-key sequences regardless of JSON key order (seed %i)',
    seed => {
      const random = seeded(seed + 200)
      const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(random() * items.length)]!
      const tenants = ['a', 'b', 'c']
      const products = [1, 2, 3]
      const fieldId = JSON.stringify(structSelector)
      const keyStr = (t: string, p: number) => `${t}|${p}`
      let seq = 0

      const initial: ReadonlyArray<TupleRowType> = [
        { tenant: 'a', product: 1, qty: 10 },
        { tenant: 'b', product: 2, qty: 20 },
      ]
      let interp = { rows: Keyed.make(StructRows, initial) }
      let cold = { rows: LoweredObserved.keyedStructured(structSelector, initial) }

      for (let step = 0; step < 60; step++) {
        const rows = Keyed.toArray(interp.rows)
        const held = new Set(rows.map(r => keyStr(r.tenant, r.product)))
        const free: Array<readonly [string, number]> = []
        for (const t of tenants)
          for (const p of products) if (!held.has(keyStr(t, p))) free.push([t, p])

        // Deliberately flip object key order between `{ sku, tenant }` and `{ tenant, sku }`.
        const keyValue = (t: string, p: number) =>
          step % 2 === 0 ? { sku: p, tenant: t } : { tenant: t, sku: p }

        const roll = random()
        const writes: Array<LoweredObserved.ObservedWrite> = []
        if (roll < 0.35 && free.length > 0) {
          const [tenant, product] = pick(free)
          writes.push({
            kind: 'keyed-insert',
            path: ['rows'],
            key: { field: fieldId, value: keyValue(tenant, product) },
            index: Math.floor(random() * (rows.length + 1)),
            value: { tenant, product, qty: ++seq },
          })
        } else if (roll < 0.6 && rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-remove',
            path: ['rows'],
            key: { field: fieldId, value: keyValue(target.tenant, target.product) },
          })
        } else if (rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: fieldId, value: keyValue(target.tenant, target.product) },
            field: 'qty',
            value: ++seq,
          })
        }

        const nextInterp = Machine.applyObserved(interp, writes)
        const nextCold = LoweredObserved.applyObserved(cold, writes, { plan: structPlan })

        expect(Lowered.isTable(nextCold.rows)).toBe(true)
        expect(plain(nextCold), `struct seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        interp = nextInterp
        cold = nextCold
      }
    },
  )

  it.each([1, 2])(
    'agrees state for state over generated structured field-key sequences (seed %i)',
    seed => {
      const random = seeded(seed + 300)
      const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(random() * items.length)]!
      const coords = [0, 1, 2]
      const fieldId = JSON.stringify(fieldSelector)
      const keyStr = (x: number, y: number) => `${x},${y}`
      let seq = 0

      const initial: ReadonlyArray<FieldKeyRowType> = [
        { loc: { x: 0, y: 0 }, qty: 1 },
        { loc: { x: 1, y: 2 }, qty: 2 },
      ]
      let interp = { rows: Keyed.make(FieldKeyRows, initial) }
      let cold = LoweredObserved.applyObserved(
        jsonRoundTrip<{ readonly rows: Lowered.KeyedTable<FieldKeyRowType> }>(interp),
        [],
        { plan: fieldPlan },
      )

      for (let step = 0; step < 40; step++) {
        const rows = Keyed.toArray(interp.rows)
        const held = new Set(rows.map(r => keyStr(r.loc.x, r.loc.y)))
        const free: Array<readonly [number, number]> = []
        for (const x of coords)
          for (const y of coords) if (!held.has(keyStr(x, y))) free.push([x, y])

        const roll = random()
        const writes: Array<LoweredObserved.ObservedWrite> = []
        if (roll < 0.35 && free.length > 0) {
          const [x, y] = pick(free)
          writes.push({
            kind: 'keyed-insert',
            path: ['rows'],
            key: { field: fieldId, value: { y, x } },
            index: Math.floor(random() * (rows.length + 1)),
            value: { loc: { x, y }, qty: ++seq },
          })
        } else if (roll < 0.6 && rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-remove',
            path: ['rows'],
            key: { field: fieldId, value: { y: target.loc.y, x: target.loc.x } },
          })
        } else if (rows.length > 0) {
          const target = pick(rows)
          writes.push({
            kind: 'keyed-field',
            path: ['rows'],
            key: { field: fieldId, value: { x: target.loc.x, y: target.loc.y } },
            field: 'qty',
            value: ++seq,
          })
        }

        const nextInterp = Machine.applyObserved(interp, writes)
        const nextCold = LoweredObserved.applyObserved(cold, writes, { plan: fieldPlan })

        expect(Lowered.isTable(nextCold.rows)).toBe(true)
        expect(plain(nextCold), `field seed ${seed} step ${step}`).toEqual(plain(nextInterp))
        interp = nextInterp
        cold = nextCold
      }
    },
  )

  it('replays Machine.stepObserved outputs from structured transitions, CartMachine, and Machine.each', () => {
    const State = Schema.Struct({ rows: TupleRows })
    const Patch = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, ['a', 1], () => ({ qty: 99 }))],
    })
    const Shift = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          each => Eq.is(each.tenant, 'a'),
          each => ({ product: Num.add(each.product, 1) }),
        ),
      ],
    })
    const SetAt = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.setAt(state.rows, 0, { tenant: 'z', product: 9, qty: 7 })],
    })
    const initial = {
      rows: Keyed.make(TupleRows, [
        { tenant: 'a', product: 1, qty: 1 },
        { tenant: 'a', product: 2, qty: 2 },
      ]),
    }
    for (const def of [Patch, Shift, SetAt]) {
      const stepped = Result.getOrThrow(Machine.stepObserved(def, initial, {}))
      const jsonWrites = jsonRoundTrip<ReadonlyArray<LoweredObserved.ObservedWrite>>(stepped.writes)
      const jsonState = jsonRoundTrip<{ readonly rows: unknown }>(initial)
      const folded = LoweredObserved.applyObserved(jsonState, jsonWrites, { plan: tuplePlan })
      expect(Lowered.isTable(folded.rows)).toBe(true)
      expect(plain(folded)).toEqual(plain(stepped.state))
      expect(plain(folded)).toEqual(plain(Machine.applyObserved(initial, stepped.writes)))
    }

    // Machine.each over 1,000 rows: untouched rows keep identity.
    const placed = Machine.each(cart.lines, LineMachine).transitions
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      id: `r${i}`,
      name: `n${i}`,
      qty: 0,
      stock: 5,
      tags: [],
      meta: { note: '' },
    }))
    const eachInterp = { lines: Keyed.make(Lines, rows) }
    const eachCold = { lines: Lowered.keyed('id', rows) }
    const step1 = Result.getOrThrow(Machine.stepObserved(placed.Add, eachInterp, { id: 'r500' }))
    const step2 = Result.getOrThrow(
      Machine.stepObserved(placed.Rename, step1.state, { id: 'r7', name: 'seven' }),
    )
    const afterCold = LoweredObserved.applyObserved(eachCold, [...step1.writes, ...step2.writes])
    expect(Lowered.isTable(afterCold.lines)).toBe(true)
    expect(plain(afterCold)).toEqual(plain(step2.state))
    expect(
      afterCold.lines
        .toArray()
        .filter((row, index) => row !== eachCold.lines.toArray()[index])
        .map(row => row.id),
    ).toEqual(['r7', 'r500'])

    // CartMachine sequence with JSON-parsed writes and hold plan.
    type CartState = typeof CartMachine.stateSchema.Type
    let cartState: CartState = idle
    let coldCart = LoweredObserved.applyObserved(jsonRoundTrip<CartState>(idle), [], {
      plan: scalarPlan,
    })
    expect(Lowered.isTable(coldCart.lines)).toBe(true)
    const first = Result.getOrThrow(
      Machine.stepObserved(CartMachine.transitions.Add, cartState, { id: 'a' }),
    )
    cartState = first.state
    const second = Result.getOrThrow(
      Machine.stepObserved(CartMachine.transitions.Remove, cartState, { id: 'b' }),
    )
    cartState = second.state
    const third = Result.getOrThrow(
      Machine.stepObserved(CartMachine.transitions.Pay, cartState, { orderId: 'o1' }),
    )
    cartState = third.state
    const fourth = Result.getOrThrow(
      Machine.stepObserved(CartMachine.transitions.Settled, cartState, {
        orderId: 'o1',
        receipt: 'r1',
      }),
    )
    for (const s of [first, second, third, fourth]) {
      const wire = jsonRoundTrip<ReadonlyArray<LoweredObserved.ObservedWrite>>(s.writes)
      coldCart = LoweredObserved.applyObserved(coldCart, wire, { plan: scalarPlan })
      expect(Lowered.isTable(coldCart.lines)).toBe(true)
      expect(plain(coldCart)).toEqual(plain(s.state))
    }
  })

  it('rehydrates keyed lists inside union variants across whole-state and nested path writes', () => {
    const variantPlan: LoweredObserved.ObservedPlan = {
      _tag: 'Variants',
      tag: '_tag',
      members: [['Open', { _tag: 'Fields', fields: [['lines', { _tag: 'Keyed', field: 'id' }]] }]],
    }
    const empty: VariantCart = { _tag: 'Empty' }
    const entered = LoweredObserved.applyObserved<VariantCart>(
      empty,
      [
        {
          kind: 'path',
          path: [],
          value: { _tag: 'Open', lines: [{ id: 'a', qty: 1 }] },
        },
        {
          kind: 'keyed-insert',
          path: ['lines'],
          key: { field: 'id', value: 'b' },
          index: 0,
          value: { id: 'b', qty: 2 },
        },
      ],
      { plan: variantPlan },
    )

    expect(entered._tag).toBe('Open')
    if (entered._tag !== 'Open') throw new Error('expected Open variant')
    expect(Lowered.isTable(entered.lines)).toBe(true)
    expect(plain(entered)).toEqual({
      _tag: 'Open',
      lines: [
        { id: 'b', qty: 2 },
        { id: 'a', qty: 1 },
      ],
    })

    // Nested variant field switching Empty -> Open.
    const nestedPlan: LoweredObserved.ObservedPlan = {
      _tag: 'Fields',
      fields: [['cart', variantPlan]],
    }
    const nestedStart: { readonly cart: VariantCart } = { cart: { _tag: 'Empty' } }
    const nested = LoweredObserved.applyObserved(
      nestedStart,
      [
        {
          kind: 'path',
          path: ['cart'],
          value: { _tag: 'Open', lines: [{ id: 'x', qty: 5 }] },
        },
      ],
      { plan: nestedPlan },
    )
    expect(nested.cart._tag).toBe('Open')
    if (nested.cart._tag !== 'Open') throw new Error('expected Open nested cart')
    expect(Lowered.isTable(nested.cart.lines)).toBe(true)
    expect(plain(nested)).toEqual({ cart: { _tag: 'Open', lines: [{ id: 'x', qty: 5 }] } })
  })

  it('agrees on plain-array writes and nested array/table index paths', () => {
    const initial = { rows: [{ id: 'a', qty: 1, note: 'hi' }], flags: [false, true] }
    const writes: ReadonlyArray<LoweredObserved.ObservedWrite> = [
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'b' },
        index: 0,
        value: { id: 'b', qty: 2 },
      },
      {
        kind: 'keyed-field-delete',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
      },
      {
        kind: 'keyed-remove',
        path: ['rows'],
        key: { field: 'id', value: 'b' },
      },
      { kind: 'path', path: ['flags', '0'], value: true },
    ]
    const interp = Machine.applyObserved(initial, writes)
    const lowered = LoweredObserved.applyObserved(initial, writes)
    expect(lowered).toEqual(interp)
    expect(Array.isArray(lowered.rows)).toBe(true)
    expect(Object.hasOwn(lowered.rows[0]!, 'note')).toBe(false)

    // Path write through a KeyedTable index segment.
    const withTableInterp = { lines: Keyed.make(ScalarLines, [{ id: 'a', qty: 1 }]) }
    const withTableCold = { lines: Lowered.keyed('id', [{ id: 'a', qty: 1 }]) }
    const indexWrite: ReadonlyArray<LoweredObserved.ObservedWrite> = [
      { kind: 'path', path: ['lines', '0', 'qty'], value: 42 },
    ]
    const afterInterp = Machine.applyObserved(withTableInterp, indexWrite)
    const afterCold = LoweredObserved.applyObserved(withTableCold, indexWrite)
    expect(Lowered.isTable(afterCold.lines)).toBe(true)
    expect(plain(afterCold)).toEqual(plain(afterInterp))

    // Empty writes return the same state reference.
    expect(LoweredObserved.applyObserved(withTableCold, [])).toBe(withTableCold)
    expect(LoweredObserved.applyObserved(withTableCold, [], { plan: scalarPlan })).toBe(
      withTableCold,
    )
  })

  it('agrees on every invalid write by throwing in both Machine.applyObserved and lowered/observed', () => {
    const scalarInterp = { lines: Keyed.make(ScalarLines, [{ id: 'a', qty: 1 }]) }
    const scalarCold = { lines: Lowered.keyed('id', [{ id: 'a', qty: 1 }]) }
    const structInterp = { rows: Keyed.make(TupleRows, [{ tenant: 'a', product: 1, qty: 1 }]) }
    const structCold = {
      rows: LoweredObserved.keyedStructured(tupleSelector, [{ tenant: 'a', product: 1, qty: 1 }]),
    }
    const tupleId = JSON.stringify(tupleSelector)

    const badScalar: ReadonlyArray<ReadonlyArray<LoweredObserved.ObservedWrite>> = [
      [
        {
          kind: 'keyed-field',
          path: ['lines'],
          key: { field: 'wrong', value: 'a' },
          field: 'qty',
          value: 2,
        },
      ],
      [
        {
          kind: 'keyed-field',
          path: ['lines'],
          key: { field: 'id', value: 'missing' },
          field: 'qty',
          value: 2,
        },
      ],
      [{ kind: 'keyed-remove', path: ['lines'], key: { field: 'id', value: 'missing' } }],
      [{ kind: 'keyed-remove', path: ['lines'], key: { field: 'wrong', value: 'a' } }],
      [
        {
          kind: 'keyed-insert',
          path: ['lines'],
          key: { field: 'id', value: 'a' },
          index: 0,
          value: { id: 'a', qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['lines'],
          key: { field: 'id', value: 'b' },
          index: 0,
          value: { id: 'c', qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['lines'],
          key: { field: 'id', value: 'b' },
          index: 0.5,
          value: { id: 'b', qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-field',
          path: ['missing'],
          key: { field: 'id', value: 'a' },
          field: 'qty',
          value: 2,
        },
      ],
      [{ kind: 'keyed-remove', path: ['missing'], key: { field: 'id', value: 'a' } }],
    ]
    for (const writes of badScalar) {
      expect(() => Machine.applyObserved(scalarInterp, writes)).toThrow()
      expect(() => LoweredObserved.applyObserved(scalarCold, writes)).toThrow()
    }

    const badStructured: ReadonlyArray<ReadonlyArray<LoweredObserved.ObservedWrite>> = [
      [{ kind: 'keyed-remove', path: ['rows'], key: { field: tupleId, value: ['missing', 1] } }],
      [{ kind: 'keyed-remove', path: ['rows'], key: { field: 'wrong', value: ['a', 1] } }],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: tupleId, value: ['a', 1] },
          index: 0,
          value: { tenant: 'a', product: 1, qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: tupleId, value: ['b', 2] },
          index: 0,
          value: { tenant: 'c', product: 2, qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: tupleId, value: ['b', 2] },
          index: 1.5,
          value: { tenant: 'b', product: 2, qty: 2 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: tupleId, value: ['a\u0000b', 1] },
          index: 0,
          value: { tenant: 'a\u0000b', product: 1, qty: 1 },
        },
      ],
      [
        {
          kind: 'keyed-insert',
          path: ['rows'],
          key: { field: tupleId, value: ['\uD800', 1] },
          index: 0,
          value: { tenant: '\uD800', product: 1, qty: 1 },
        },
      ],
    ]
    for (const writes of badStructured) {
      expect(() => Machine.applyObserved(structInterp, writes)).toThrow()
      expect(() => LoweredObserved.applyObserved(structCold, writes)).toThrow()
    }

    const dupInterp = {
      lines: Keyed.make(ScalarLines, [
        { id: 'a', qty: 1 },
        { id: 'b', qty: 2 },
      ]),
    }
    const dupCold = {
      lines: Lowered.keyed('id', [
        { id: 'a', qty: 1 },
        { id: 'b', qty: 2 },
      ]),
    }
    const dupRename: ReadonlyArray<LoweredObserved.ObservedWrite> = [
      {
        kind: 'keyed-field',
        path: ['lines'],
        key: { field: 'id', value: 'a' },
        field: 'id',
        value: 'b',
      },
    ]
    expect(() => Machine.applyObserved(dupInterp, dupRename)).toThrow()
    expect(() => LoweredObserved.applyObserved(dupCold, dupRename)).toThrow()

    const arrState = { rows: [{ tenant: 'a', product: 1, qty: 1 }] }
    const structOnArr: ReadonlyArray<LoweredObserved.ObservedWrite> = [
      { kind: 'keyed-remove', path: ['rows'], key: { field: tupleId, value: ['a', 1] } },
    ]
    expect(() => Machine.applyObserved(arrState, structOnArr)).toThrow()
    expect(() => LoweredObserved.applyObserved(arrState, structOnArr)).toThrow()

    expect(() =>
      LoweredObserved.keyedStructured(tupleSelector, [{ tenant: 'a', qty: 1 }]),
    ).toThrow()
  })

  it('gives a written set its members in the order the machine does, with no order of its own', () => {
    const State = Schema.Struct({ ids: Sets.of(Schema.Number), names: Sets.of(Schema.String) })
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [
        Transition.set(state.ids, input.ids),
        Transition.set(state.names, input.names),
      ],
    })
    const start = { ids: new Set([7]), names: new Set(['z']) }
    const next = { ids: new Set([10, 9, 2]), names: new Set(['b', 'a', 'B']) }
    const { state, writes } = Result.getOrThrow(Machine.stepObserved(Put, start, next))
    const ordered = (held: typeof State.Type) => [[...held.ids], [...held.names]]
    // A set a term only passes on is stored as it was held, its members in their own order.
    expect(ordered(state)).toEqual([
      [10, 9, 2],
      ['b', 'a', 'B'],
    ])
    expect(ordered(Machine.applyObserved(start, writes))).toEqual(ordered(state))
    expect(ordered(LoweredObserved.applyObserved(start, writes))).toEqual(ordered(state))
  })

  it('reads a write once, whatever its caller answers the next time', () => {
    const State = Schema.Struct({ row: Schema.Struct({ n: Schema.Int }) })
    const start = { row: { n: 0 } }
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.row, input.row)],
    })
    const { writes } = Result.getOrThrow(Machine.stepObserved(Put, start, { row: { n: 1 } }))
    for (const replay of [Machine.applyObserved, LoweredObserved.applyObserved]) {
      let asked = 0
      const counting = Object.defineProperty({}, 'n', { enumerable: true, get: () => ++asked })
      const after = replay(
        start,
        writes.map(write => ({ ...write, value: counting })),
      )
      expect([after, asked]).toEqual([{ row: { n: 1 } }, 1])
      expect(Object.getOwnPropertyDescriptor(after.row, 'n')?.value).toBe(1)
    }
  })

  it('is never given a set whose members a write cannot hold: the step refuses it', () => {
    const State = Schema.Struct({ at: Sets.of(Schema.DateTimeUtc) })
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.at, input.at)],
    })
    const at = (...millis: ReadonlyArray<number>) => ({
      at: new Set(millis.map(each => DateTime.makeUnsafe(each))),
    })
    const refused = Machine.stepObserved(Put, at(1), at(3, 2))
    expect(Result.isFailure(refused) && refused.failure).toMatchObject({
      why: { _tag: 'Unobservable' },
    })
  })

  it('keeps no module of Effect or the interpreter when bundled for a cold page', async () => {
    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    const { metafile } = await build({
      absWorkingDir: packageDir,
      stdin: {
        contents: `
          export { trusted } from './src/loadables.ts'
          export { applyObserved, hold, keyedStructured } from './src/loweredObserved.ts'
        `,
        resolveDir: packageDir,
        loader: 'ts',
      },
      bundle: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'browser',
      conditions: ['foldkit-plus:source'],
      external: ['effect'],
    })
    const inputs = Object.keys(metafile.inputs)
    const externals = Object.values(metafile.inputs).flatMap(input =>
      input.imports.filter(link => link.external).map(link => link.path),
    )
    expect(externals).toEqual([])
    expect(inputs.sort()).toEqual(
      [
        '<stdin>',
        ...loweredLeaves
          .filter(name => !loweredUnobserved.includes(name))
          .map(name => `src/${name}.ts`),
        'src/loadables.ts',
        ...observedModules.map(name => `src/${name}.ts`),
      ].sort(),
    )
  })
})
