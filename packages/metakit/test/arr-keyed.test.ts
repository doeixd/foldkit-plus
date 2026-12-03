import { Data, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Null, Num, Path, Rec, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const Item = Schema.Struct({
  sku: Schema.String,
  name: Schema.String,
  qty: Schema.Number,
})

const NumericRow = Schema.Struct({
  code: Schema.Number,
  label: Schema.String,
})

const OptionalKeyRow = Schema.Struct({
  tag: Schema.Option(Schema.String),
  name: Schema.String,
})

const KeyedItems = Arr.uniqueBy(Item, each => each.sku)
const KeyedNumeric = Arr.uniqueBy(NumericRow, each => each.code)
const KeyedOptional = Arr.uniqueBy(OptionalKeyRow, each => each.tag)

const State = Schema.Struct({
  items: KeyedItems,
  nullableItems: Schema.NullOr(KeyedItems),
  plainItems: Schema.Array(Item),
  numericRows: KeyedNumeric,
  optionalRows: KeyedOptional,
  lookupSku: Schema.String,
  lookupCode: Schema.Number,
  lookupTag: Schema.NullOr(Schema.String),
})

const $ = Path.forSchema(State)

describe('Arr.uniqueBy', () => {
  it('accepts an empty list, a single element, and distinct keys', () => {
    expect(Schema.is(KeyedItems)([])).toBe(true)
    expect(Schema.is(KeyedItems)([{ sku: 'A', name: 'Apple', qty: 1 }])).toBe(true)
    expect(
      Schema.is(KeyedItems)([
        { sku: 'A', name: 'Apple', qty: 1 },
        { sku: 'B', name: 'Banana', qty: 2 },
      ]),
    ).toBe(true)

    const decoded = Schema.decodeUnknownSync(KeyedItems)([
      { sku: 'A', name: 'Apple', qty: 1 },
      { sku: 'B', name: 'Banana', qty: 2 },
    ])
    expect(decoded).toHaveLength(2)
    expect(decoded[0]!.sku).toBe('A')
  })

  it('refuses duplicate keys in Schema.is and Schema.decodeUnknownSync', () => {
    const dup = [
      { sku: 'A', name: 'Apple', qty: 1 },
      { sku: 'A', name: 'Apricot', qty: 3 },
    ]
    expect(Schema.is(KeyedItems)(dup)).toBe(false)
    expect(() => Schema.decodeUnknownSync(KeyedItems)(dup)).toThrow(/duplicate key.*sku/)
  })

  it('treats -0 and +0 as equal numeric keys', () => {
    expect(
      Schema.is(KeyedNumeric)([
        { code: 0, label: 'zero' },
        { code: -0, label: 'neg-zero' },
      ]),
    ).toBe(false)
    expect(
      Schema.is(KeyedNumeric)([
        { code: 1, label: 'one' },
        { code: 2, label: 'two' },
      ]),
    ).toBe(true)
  })

  it('checks Option keys by their readable value (two Option.none() collide)', () => {
    expect(
      Schema.is(KeyedOptional)([
        { tag: Option.none(), name: 'untagged' },
        { tag: Option.some('x'), name: 'tagged' },
      ]),
    ).toBe(true)
    expect(
      Schema.is(KeyedOptional)([
        { tag: Option.none(), name: 'first' },
        { tag: Option.none(), name: 'second' },
      ]),
    ).toBe(false)
    expect(() =>
      Schema.decodeUnknownSync(KeyedOptional)([
        { tag: Option.none(), name: 'first' },
        { tag: Option.none(), name: 'second' },
      ]),
    ).toThrow(/duplicate key null on field "tag"/)
    expect(
      Schema.is(KeyedOptional)([
        { tag: Option.some('x'), name: 'first' },
        { tag: Option.some('x'), name: 'second' },
      ]),
    ).toBe(false)
  })

  it('records declared key metadata readable by declaredKeyOf / declaredKeyOfAst / declaredKeyOfNode', () => {
    expect(Arr.declaredKeyOf(KeyedItems)).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.NullOr(KeyedItems))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.Option(KeyedItems))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.Array(Item))).toEqual(Option.none())
    expect(Arr.declaredKeyOfNode($.items.node)).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOfNode($.nullableItems.node)).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOfNode($.plainItems.node)).toEqual(Option.none())
  })

  it('throws at build time for a non-struct element schema or undeclared field', () => {
    expect(() =>
      Arr.uniqueBy(Schema.String as never, ((each: unknown) => each) as never),
    ).toThrow(/must be a struct/)
    expect(() =>
      Arr.uniqueBy(
        Item,
        ((each: unknown) => (each as { missing: unknown }).missing) as never,
      ),
    ).toThrow(/no field "missing"/)
  })

  it('refuses NaN and NUL keys consistently with Eq.is', () => {
    expect(Schema.is(KeyedNumeric)([{ code: Number.NaN, label: 'nan' }])).toBe(false)
    expect(() =>
      Schema.decodeUnknownSync(KeyedNumeric)([{ code: Number.NaN, label: 'nan' }]),
    ).toThrow(/NaN/)

    expect(Schema.is(KeyedItems)([{ sku: 'bad\u0000sku', name: 'Bad', qty: 1 }])).toBe(false)
    expect(() =>
      Schema.decodeUnknownSync(KeyedItems)([{ sku: 'bad\u0000sku', name: 'Bad', qty: 1 }]),
    ).toThrow(/NUL character/)
  })

  it('treats lone surrogates as equal to U+FFFD (matching Node.textIdentity)', () => {
    expect(
      Schema.is(KeyedItems)([
        { sku: '\uD800', name: 'lone', qty: 1 },
        { sku: '\uFFFD', name: 'replacement', qty: 2 },
      ]),
    ).toBe(false)
  })

  it('supports object (Data.Class) keys using structural equality', () => {
    class CompoundKey extends Data.Class<{ readonly org: string; readonly num: number }> {}
    const CompoundRow = Schema.Struct({ key: Schema.Any, label: Schema.String })
    const KeyedCompound = Arr.uniqueBy(CompoundRow, each => each.key)

    const k1 = new CompoundKey({ org: 'acme', num: 1 })
    const k1Copy = new CompoundKey({ org: 'acme', num: 1 })
    const k2 = new CompoundKey({ org: 'acme', num: 2 })

    expect(
      Schema.is(KeyedCompound)([
        { key: k1, label: 'first' },
        { key: k2, label: 'second' },
      ]),
    ).toBe(true)
    expect(
      Schema.is(KeyedCompound)([
        { key: k1, label: 'first' },
        { key: k1Copy, label: 'dup' },
      ]),
    ).toBe(false)
  })

  it('composes with Schema.isMinLength(1) while preserving declared key', () => {
    const NonEmptyKeyed = KeyedItems.check(Schema.isMinLength(1))
    expect(Arr.declaredKeyOf(NonEmptyKeyed)).toEqual(Option.some('sku'))
    expect(Schema.is(NonEmptyKeyed)([])).toBe(false)
    expect(Schema.is(NonEmptyKeyed)([{ sku: 'A', name: 'Apple', qty: 1 }])).toBe(true)
    expect(
      Schema.is(NonEmptyKeyed)([
        { sku: 'A', name: 'Apple', qty: 1 },
        { sku: 'A', name: 'Dup', qty: 2 },
      ]),
    ).toBe(false)
  })

  it('preserves annotations in Schema.toJsonSchemaDocument', () => {
    const Annotated = KeyedItems.annotate({
      title: 'Inventory Items',
      description: 'Items keyed by SKU',
      examples: [[{ sku: 'A', name: 'Apple', qty: 1 }]],
    })
    const doc = Schema.toJsonSchemaDocument(Annotated)
    expect(doc.schema).toMatchObject({
      type: 'array',
      title: 'Inventory Items',
      description: 'Items keyed by SKU',
      examples: [[{ sku: 'A', name: 'Apple', qty: 1 }]],
    })
  })

  it('reports metakit/uniqueBy as an unread/omitted check in Expr.rulesOfExact and Sql.toCheckExact', () => {
    const exact = Expr.rulesOfExact(Schema.Struct({ items: KeyedItems }))
    expect(exact.unread.some(u => Option.getOrUndefined(u.id) === 'metakit/uniqueBy')).toBe(true)

    const sqlCheck = Result.getOrThrow(
      Sql.toCheckExact(Schema.Struct({ items: KeyedItems }), { dialect: 'sqlite' }),
    )
    expect(sqlCheck.omitted.some(o => Option.getOrUndefined(o.id) === 'metakit/uniqueBy')).toBe(
      true,
    )
  })
})

describe('Arr.byKey', () => {
  const sampleState = {
    items: [
      { sku: 'A', name: 'Apple', qty: 1 },
      { sku: 'B', name: 'Banana', qty: 2 },
    ],
    nullableItems: [{ sku: 'A', name: 'Apple', qty: 1 }],
    plainItems: [{ sku: 'A', name: 'Apple', qty: 1 }],
    numericRows: [{ code: 10, label: 'ten' }],
    optionalRows: [
      { tag: Option.none(), name: 'untagged' },
      { tag: Option.some('vip'), name: 'VIP' },
    ],
    lookupSku: 'B',
    lookupCode: 10,
    lookupTag: 'vip',
  }

  it('finds an element by literal or expression key in data-first and data-last (.pipe) forms', () => {
    const dataFirst = Arr.byKey($.items, $.lookupSku)
    const dataLast = $.items.pipe(Arr.byKey($.lookupSku))

    expect(Node.key(dataFirst.node)).toBe(Node.key(dataLast.node))
    expect(Expr.evaluate(dataFirst, sampleState)).toEqual({ sku: 'B', name: 'Banana', qty: 2 })
    expect(Expr.evaluate(dataLast, sampleState)).toEqual({ sku: 'B', name: 'Banana', qty: 2 })
    expect(Expr.evaluate(Arr.byKey($.items, 'A'), sampleState)).toEqual({
      sku: 'A',
      name: 'Apple',
      qty: 1,
    })
  })

  it('returns null for a missing key, an empty list, or a null list', () => {
    const expr = Arr.byKey($.items, 'MISSING')
    expect(Expr.evaluate(expr, sampleState)).toBeNull()
    expect(Expr.evaluate(Arr.byKey($.items, 'A'), { ...sampleState, items: [] })).toBeNull()
    expect(
      Expr.evaluate(Arr.byKey($.nullableItems, 'A'), { ...sampleState, nullableItems: null }),
    ).toBeNull()
    expect(Expr.evaluate(Arr.byKey($.nullableItems, 'A'), sampleState)).toEqual({
      sku: 'A',
      name: 'Apple',
      qty: 1,
    })
  })

  it('matches Option-typed key fields by their readable value (including null for Option.none())', () => {
    const byTag = Arr.byKey($.optionalRows, $.lookupTag)
    expect(Expr.evaluate(byTag, sampleState)).toEqual({
      tag: Option.some('vip'),
      name: 'VIP',
    })
    expect(Expr.evaluate(byTag, { ...sampleState, lookupTag: null })).toEqual({
      tag: Option.none(),
      name: 'untagged',
    })
  })

  it('propagates equality refusals (NUL in string key, NaN in numeric key)', () => {
    expect(() =>
      Expr.evaluate(Arr.byKey($.items, $.lookupSku), {
        ...sampleState,
        lookupSku: 'bad\u0000key',
      }),
    ).toThrow(/NUL character/)

    expect(() =>
      Expr.evaluate(Arr.byKey($.numericRows, $.lookupCode), {
        ...sampleState,
        lookupCode: Number.NaN,
      }),
    ).toThrow(/NaN/)
  })

  it('supports Expr.residualize and Expr.judge', () => {
    const lookup = Arr.byKey($.items, $.lookupSku)
    const partial = Expr.residualize(lookup, { items: sampleState.items })
    expect(Expr.evaluate(partial, { lookupSku: 'A' } as typeof sampleState)).toEqual({
      sku: 'A',
      name: 'Apple',
      qty: 1,
    })
    expect(Expr.evaluate(partial, { lookupSku: 'Z' } as typeof sampleState)).toBeNull()

    const exists = Null.isNotNull(lookup)
    expect(Expr.judge(exists, sampleState)._tag).toBe('True')
    expect(Expr.judge(exists, { ...sampleState, lookupSku: 'Z' })._tag).toBe('False')
    expect(Expr.judge(exists, { items: sampleState.items })._tag).toBe('Unknown')
  })

  it('throws at build time when the list has no Arr.uniqueBy key or key holds an opaque term', () => {
    expect(() => Arr.byKey($.plainItems as never, 'A' as never)).toThrow(
      /no key declared with Arr\.uniqueBy/,
    )
    const opaqueKey = Expr.opaque<typeof sampleState, string>({ name: 'custom' }, () => 'A')
    expect(() => Arr.byKey($.items, opaqueKey)).toThrow(/no opaque term/)
  })

  it('attaches record schema so Rec.schemaOf and chained Rec.get work on Arr.byKey', () => {
    const found = Arr.byKey($.items, $.lookupSku)
    const schema = Rec.schemaOf(found)
    expect(Option.isSome(schema)).toBe(true)
    if (Option.isSome(schema)) {
      expect(Object.keys(schema.value.fields).sort()).toEqual(['name', 'qty', 'sku'])
    }

    const nameExpr = Rec.get(found, r => r.name)
    expect(Expr.evaluate(nameExpr, sampleState)).toBe('Banana')
    expect(Expr.evaluate(nameExpr, { ...sampleState, lookupSku: 'MISSING' })).toBeNull()
  })
})

describe('Transition keyed writes with Arr.uniqueBy', () => {
  const StoreState = Schema.Struct({
    items: KeyedItems,
  })
  const Input = Schema.Struct({
    sku: Schema.String,
    name: Schema.String,
    qty: Schema.Number,
  })

  it('insert, remove, patch, and move read the declared key without { key }', () => {
    const add = Transition.make({
      state: StoreState,
      input: Input,
      apply: ({ state, input }) => [
        Transition.insert(state.items, { sku: input.sku, name: input.name, qty: input.qty }),
      ],
    })
    const bump = Transition.make({
      state: StoreState,
      input: Schema.Struct({ sku: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.sku, each => ({ qty: Num.add(each.qty, 1) })),
      ],
    })
    const drop = Transition.make({
      state: StoreState,
      input: Schema.Struct({ sku: Schema.String }),
      apply: ({ state, input }) => [Transition.remove(state.items, input.sku)],
    })
    const reorder = Transition.make({
      state: StoreState,
      input: Schema.Struct({ sku: Schema.String }),
      apply: ({ state, input }) => [Transition.move(state.items, input.sku, 0)],
    })

    const initial = { items: [{ sku: 'A', name: 'Apple', qty: 1 }] }
    const s1 = Result.getOrThrow(
      Transition.step(add, initial, { sku: 'B', name: 'Banana', qty: 2 }),
    ).state
    expect(s1.items).toHaveLength(2)

    // Inserting a duplicate sku keeps the list unchanged
    const dup = Result.getOrThrow(
      Transition.step(add, s1, { sku: 'A', name: 'Apricot', qty: 9 }),
    ).state
    expect(dup.items).toBe(s1.items)

    const s2 = Result.getOrThrow(Transition.step(bump, s1, { sku: 'B' })).state
    expect(s2.items[1]!.qty).toBe(3)

    const s3 = Result.getOrThrow(Transition.step(reorder, s2, { sku: 'B' })).state
    expect(s3.items.map(x => x.sku)).toEqual(['B', 'A'])

    const s4 = Result.getOrThrow(Transition.step(drop, s3, { sku: 'A' })).state
    expect(s4.items.map(x => x.sku)).toEqual(['B'])
  })

  it('refuses overriding the declared key with a different key, and allows matching key', () => {
    expect(() =>
      Transition.make({
        state: StoreState,
        input: Schema.Struct({ name: Schema.String }),
        apply: ({ state, input }) => [
          Transition.remove(state.items, input.name, { key: each => each.name }),
        ],
      }),
    ).toThrow(/declares key "sku" with Arr\.uniqueBy; cannot override with "name"/)

    const sameKey = Transition.make({
      state: StoreState,
      input: Schema.Struct({ sku: Schema.String }),
      apply: ({ state, input }) => [
        Transition.remove(state.items, input.sku, { key: each => each.sku }),
      ],
    })
    const after = Result.getOrThrow(
      Transition.step(sameKey, { items: [{ sku: 'A', name: 'Apple', qty: 1 }] }, { sku: 'A' }),
    ).state
    expect(after.items).toEqual([])
  })
})
