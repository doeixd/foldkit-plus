import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Path, Transition } from '@doeixd/metakit'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Structured from '@doeixd/metakit/lowered/structured'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Graph from '@doeixd/metakit/graph'
import * as Machine from '@doeixd/metakit/machine'
import * as Artifact from '@doeixd/metakit/artifact'

const Row = Schema.Struct({ tenant: Text.wellFormed, product: Schema.Int, qty: Schema.Int })

it('decodes and looks up tuple keys by their full value', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const rows = [
    { tenant: 'a,b', product: 1, qty: 2 },
    { tenant: 'a,b', product: 3, qty: 4 },
  ]
  const held = Schema.decodeUnknownSync(Rows)(rows)
  expect(Keyed.get(held, ['a,b', 3])).toEqual(Option.some(rows[1]))
  expect(Keyed.get(held, ['a,b', 2])).toEqual(Option.none())
  expect(Schema.encodeSync(Rows)(held)).toEqual(rows)
  expect(() => Schema.decodeUnknownSync(Rows)([rows[0], rows[0]])).toThrow(
    /two rows would hold the key/,
  )
})

it('records the struct selector in declared order and uses its aliases on lookup', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => ({ sku: each.product, account: each.tenant })),
  )
  const row = { tenant: 'a', product: 7, qty: 2 }
  const held = Keyed.make(Rows, [row])
  expect(Keyed.get(held, { account: 'a', sku: 7 })).toEqual(Option.some(row))
  const extra = { account: 'a', sku: 7, qty: 2 }
  expect(Keyed.get(held, extra)).toEqual(Option.none())
  const state = Path.forSchema(Schema.Struct({ rows: Rows }))
  expect(Expr.eval(Arr.byKey(state.rows, { account: 'a', sku: 7 }), { rows: held })).toEqual(row)
  expect(Rows.ast.annotations?.representation).toMatchObject({
    payload: {
      selector: {
        struct: [
          ['sku', 'product'],
          ['account', 'tenant'],
        ],
      },
    },
  })
})

it('takes a structured field as a whole key', () => {
  const Line = Schema.Struct({ location: Schema.Tuple([Text.wellFormed, Schema.Int]) })
  const Lines = Arr.keyed(
    Line,
    Key.by(each => each.location),
  )
  const row = Schema.decodeUnknownSync(Line)({ location: ['a', 7] })
  expect(Keyed.get(Keyed.make(Lines, [row]), ['a', 7])).toEqual(Option.some(row))
})

it('fingerprints the fields and order that make up the key', async () => {
  const TenantFirst = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const ProductFirst = Arr.keyed(
    Row,
    Key.by(each => [each.product, each.tenant]),
  )
  const ByQuantity = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.qty]),
  )
  const hashes = await Effect.runPromise(
    Effect.all(
      [TenantFirst, ProductFirst, ByQuantity].map(schema => Artifact.schemaFingerprint(schema)),
    ),
  )
  expect(new Set(hashes).size).toBe(3)
})

it('names Key.by when a structured selector reaches the scalar declaration', () => {
  // @ts-expect-error a structured selector requires Key.by
  expect(() => Arr.keyed(Row, each => [each.tenant, each.product])).toThrow(/Key\.by/)
  // @ts-expect-error a structured selector requires Key.by
  expect(() => Arr.keyed(Row, each => ({ sku: each.product }))).toThrow(/Key\.by/)
})

it('refuses an inadmissible key Schema at definition time', () => {
  const Unsafe = Schema.Struct({ tenant: Schema.String, product: Schema.Int })
  expect(() =>
    Arr.keyed(
      Unsafe,
      Key.by(each => [each.tenant, each.product]),
    ),
  ).toThrow(/not a key Schema.*0.*NUL/)
})

it('does not take a missing declaration for the key of a scalar table', () => {
  const scalar = Keyed.make(
    Arr.keyed(Row, each => each.product),
    [],
  )
  expect(() => Reflect.apply(Structured.rows, undefined, [scalar, undefined])).toThrow(
    expect.objectContaining({ reason: 'ill-typed' }),
  )
})

it('requires a whole structured list for scans and edits', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const state = Path.from(Schema.Struct({ rows: Rows }))
  const count = Compile.expr(Arr.count(state.rows, each => Eq.is(each.qty, 9)))
  const row = { tenant: 'a', product: 1, qty: 9 }
  const whole = Keyed.make(Rows, [row])
  const part = Keyed.partial(Rows, [row])
  const id = whole.structured!.id
  expect(count({ rows: whole })).toEqual({ ok: true, value: 1 })
  expect(count({ rows: part })).toMatchObject({ ok: false })
  expect(Structured.rows(whole, id)).toEqual([row])
  expect(() => Structured.rows(part, id)).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
  expect(Structured.remove(whole, id, 'missing')).toBe(whole)
  expect(() => Structured.remove(part, id, 'missing')).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
})

it('pins every part in declaration order and leaves an incomplete conjunction as a scan', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const State = Schema.Struct({ rows: Rows, tenant: Text.wellFormed, product: Schema.Int })
  const state = Path.forSchema(State)
  const complete = Arr.find(state.rows, each =>
    Bool.and(Eq.is(each.product, state.product), Eq.is(each.tenant, state.tenant)),
  )
  const incomplete = Arr.find(state.rows, each =>
    Bool.and(Eq.is(each.tenant, state.tenant), Eq.is(each.qty, 9)),
  )
  const first = { tenant: 'a', product: 1, qty: 9 }
  const second = { tenant: 'a', product: 2, qty: 3 }
  const rows = Keyed.make(Rows, [first, second])
  const completeNode = Path.nodeOf(complete)
  const incompleteNode = Path.nodeOf(incomplete)
  if (!Node.$is('Rows')(completeNode) || !Node.$is('Rows')(incompleteNode)) {
    throw new Error('Arr.find must build a fold')
  }
  expect(Option.isSome(rows.pinOf(completeNode))).toBe(true)
  expect(rows.pinOf(incompleteNode)).toEqual(Option.none())
  const env = { rows, tenant: 'a', product: 2 }
  expect(Expr.eval(complete, env)).toEqual(second)
  expect(Expr.eval(incomplete, env)).toEqual(first)
})

it('puts patches of rows apart when their keys differ in one known part', () => {
  const State = Schema.Struct({
    rows: Arr.keyed(
      Row,
      Key.by(each => [each.tenant, each.product]),
    ),
  })
  const state = Path.forSchema(State)
  const Patch = Transition.make({
    state: State,
    input: Schema.Struct({ tenant: Text.wellFormed }),
    apply: ({ state, input }) => [
      Transition.patchWhere(
        state.rows,
        each => Bool.and(Eq.is(each.tenant, input.tenant), Eq.is(each.product, 1)),
        () => ({ qty: 7 }),
      ),
    ],
  })
  const reads = (id: number) =>
    Graph.readsOf(
      Arr.find(
        state.rows,
        each => Bool.and(Eq.is(each.tenant, 'a'), Eq.is(each.product, id)),
        each => each.qty,
      ),
      State,
    )
  const writes = Graph.ofState(Transition.footprint(Patch)).writes
  expect(Graph.disjoint(writes, reads(2))).toBe(true)
  expect(Graph.disjoint(writes, reads(1))).toBe(false)
})

it('reports a key change as removal and insertion, and replays those changes', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => ({ tenant: each.tenant, sku: each.product })),
  )
  const State = Schema.Struct({ rows: Rows })
  const Rename = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.patch(state.rows, { tenant: 'a', sku: 1 }, () => ({ product: 3 })),
    ],
  })
  const Patch = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.patch(state.rows, { tenant: 'a', sku: 1 }, () => ({ qty: 5 })),
    ],
  })
  const first = { tenant: 'a', product: 1, qty: 9 }
  const second = { tenant: 'a', product: 2, qty: 3 }
  const before = { rows: Keyed.make(Rows, [first, second]) }
  const rename = Result.getOrThrow(Machine.stepObserved(Rename, before, {}))
  const renameWrites = Transition.footprint(Rename).writes
  expect(renameWrites.must).toEqual([])
  expect(renameWrites.may).toHaveLength(2)
  expect(
    renameWrites.may.every(
      place =>
        place.length === 3 &&
        place[0] === 'state' &&
        place[1] === 'rows' &&
        typeof place[2] !== 'string' &&
        Graph.Dynamic.$is('Key')(place[2]!),
    ),
  ).toBe(true)
  expect(rename.writes).toMatchObject([
    { kind: 'keyed-remove', path: ['rows'], key: { value: { sku: 1, tenant: 'a' } } },
    { kind: 'keyed-insert', path: ['rows'], key: { value: { sku: 3, tenant: 'a' } }, index: 0 },
  ])
  expect(Keyed.toArray(Machine.applyObserved(before, rename.writes).rows)).toEqual([
    { ...first, product: 3 },
    second,
  ])
  expect(Keyed.toArray(before.rows)).toEqual([first, second])
  const patch = Result.getOrThrow(Machine.stepObserved(Patch, before, {}))
  expect(patch.writes).toMatchObject([
    { kind: 'keyed-field', field: 'qty', key: { value: { sku: 1, tenant: 'a' } }, value: 5 },
  ])
  expect(Keyed.toArray(Machine.applyObserved(before, patch.writes).rows)).toEqual([
    { ...first, qty: 5 },
    second,
  ])
})

it('takes a branded structured Id field as a whole key', () => {
  const TenantId = Id.make('Tenant')
  const StockId = Id.make('Stock', Schema.Struct({ tenant: TenantId, sku: Text.wellFormed }))
  const Item = Schema.Struct({ id: StockId, qty: Schema.Int })
  const Items = Arr.keyed(
    Item,
    Key.by(each => each.id),
  )
  const key = Id.value(StockId, { tenant: Id.value(TenantId, 'acme'), sku: 'a/b' })
  const item = { id: key, qty: 5 }
  const held = Keyed.make(Items, [item])
  expect(Keyed.get(held, key)).toEqual(Option.some(item))
})

it('observes negated-pin patchWhere, setAt key changes and multi-row key shifts, and replays each', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const State = Schema.Struct({ rows: Rows })
  const first = { tenant: 'a', product: 1, qty: 9 }
  const second = { tenant: 'a', product: 2, qty: 3 }
  const before = { rows: Keyed.make(Rows, [first, second]) }

  const PatchOthers = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.patchWhere(
        state.rows,
        each => Bool.not(Bool.and(Eq.is(each.tenant, 'a'), Eq.is(each.product, 1))),
        () => ({ qty: 10 }),
      ),
    ],
  })
  const others = Result.getOrThrow(Machine.stepObserved(PatchOthers, before, {}))
  expect(others.writes).toMatchObject([
    { kind: 'keyed-field', path: ['rows'], key: { value: ['a', 2] }, field: 'qty', value: 10 },
  ])
  expect(Keyed.toArray(Machine.applyObserved(before, others.writes).rows)).toEqual([
    first,
    { ...second, qty: 10 },
  ])

  const ReplaceKey = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.setAt(state.rows, 0, { tenant: 'b', product: 5, qty: 1 })],
  })
  const replaced = Result.getOrThrow(Machine.stepObserved(ReplaceKey, before, {}))
  expect(replaced.writes).toMatchObject([
    { kind: 'keyed-remove', path: ['rows'], key: { value: ['a', 1] } },
    { kind: 'keyed-insert', path: ['rows'], key: { value: ['b', 5] }, index: 0 },
  ])
  expect(Keyed.toArray(Machine.applyObserved(before, replaced.writes).rows)).toEqual([
    { tenant: 'b', product: 5, qty: 1 },
    second,
  ])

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
  const shifted = Result.getOrThrow(Machine.stepObserved(Shift, before, {}))
  expect(shifted.writes.map(write => write.kind)).toEqual([
    'keyed-remove',
    'keyed-remove',
    'keyed-insert',
    'keyed-insert',
  ])
  expect(Keyed.toArray(Machine.applyObserved(before, shifted.writes).rows)).toEqual([
    { ...first, product: 2 },
    { ...second, product: 3 },
  ])
})

describe('every write that can make a duplicate structured key refuses with duplicate-key', () => {
  const Rows = Arr.keyed(
    Row,
    Key.by(each => [each.tenant, each.product]),
  )
  const State = Schema.Struct({ rows: Rows })
  const Empty = Schema.Struct({})
  const first = { tenant: 'a', product: 1, qty: 2 }
  const second = { tenant: 'a', product: 2, qty: 4 }
  const state = { rows: Keyed.make(Rows, [first, second]) }

  const expectDuplicate = (tr: Transition.Transition<typeof State.Type, typeof Empty.Type>) => {
    const result = Transition.step(tr, state, {})
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.why).toMatchObject({
        _tag: 'Evaluation',
        refusal: { reason: 'duplicate-key' },
      })
    }
    expect(Compile.transition(tr)(state, {})).toMatchObject({
      ok: false,
      why: { _tag: 'Evaluation', refusal: { reason: 'duplicate-key' } },
    })
  }

  it('Transition.set refuses duplicate structured keys', () => {
    const tr = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [Transition.set(state.rows, [first, { ...first, qty: 9 }])],
    })
    expectDuplicate(tr)
  })

  it('Transition.append refuses an existing structured key', () => {
    const tr = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [Transition.append(state.rows, { ...second, qty: 9 })],
    })
    expectDuplicate(tr)
  })

  it('Transition.patch refuses changing a key part to an existing structured key', () => {
    const tr = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [Transition.patch(state.rows, ['a', 1], () => ({ product: 2 }))],
    })
    expectDuplicate(tr)
  })

  it('Transition.patchWhere refuses changing a key part to an existing structured key', () => {
    const tr = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          each => Eq.is(each.tenant, 'a'),
          () => ({ product: 2 }),
        ),
      ],
    })
    expectDuplicate(tr)
  })

  it('Transition.setAt refuses replacing a row with another row’s structured key', () => {
    const tr = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [Transition.setAt(state.rows, 0, { ...second, qty: 9 })],
    })
    expectDuplicate(tr)
  })
})
