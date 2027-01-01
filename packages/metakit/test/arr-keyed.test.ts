import { Equal, Hash, Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Num, Opt, Path, Rec, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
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

const KeyedItems = Arr.keyed(Item, each => each.sku)
const KeyedNumeric = Arr.keyed(NumericRow, each => each.code)
const KeyedOptional = Arr.keyed(OptionalKeyRow, each => each.tag)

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

const decode = Schema.decodeUnknownSync(KeyedItems)
const apple = { sku: 'A', name: 'Apple', qty: 1 }
const banana = { sku: 'B', name: 'Banana', qty: 2 }

describe('Arr.keyed', () => {
  it('decodes an array to a Keyed list, and encodes it back to the array', () => {
    const empty = decode([])
    expect(Keyed.isKeyed(empty)).toBe(true)
    expect(empty.size).toBe(0)

    const decoded = decode([apple, banana])
    expect(decoded.size).toBe(2)
    expect(Keyed.toArray(decoded)).toEqual([apple, banana])
    expect(decoded.keyField).toBe('sku')
    expect(Schema.encodeSync(KeyedItems)(decoded)).toEqual([apple, banana])
    expect(JSON.parse(JSON.stringify(decoded))).toEqual([apple, banana])
    expect(Schema.is(KeyedItems)(decoded)).toBe(true)
    // A Keyed list is the value; its array is not.
    expect(Schema.is(KeyedItems)([apple])).toBe(false)
  })

  it('refuses duplicate keys when it decodes', () => {
    // Decoding and `Keyed.make` refuse in the kernel's words (`keyRow.duplicateKey`).
    expect(() => decode([apple, { ...apple, name: 'Apricot' }])).toThrow(
      /two rows would hold the key "A" on field "sku"/,
    )
    expect(() => Keyed.make(KeyedItems, [apple, { ...apple, name: 'Apricot' }])).toThrow(
      /two rows would hold the key "A" on field "sku"/,
    )
  })

  it('treats -0 and +0 as one numeric key', () => {
    const decodeNumeric = Schema.decodeUnknownSync(KeyedNumeric)
    expect(() =>
      decodeNumeric([
        { code: 0, label: 'zero' },
        { code: -0, label: 'neg-zero' },
      ]),
    ).toThrow(/two rows would hold the key 0 on field "code"/)
    expect(
      decodeNumeric([
        { code: 1, label: 'one' },
        { code: 2, label: 'two' },
      ]).size,
    ).toBe(2)
  })

  it('checks Option keys by their readable value (two Option.none() collide)', () => {
    const make = (rows: ReadonlyArray<typeof OptionalKeyRow.Type>) =>
      Keyed.make(KeyedOptional, rows)
    expect(
      make([
        { tag: Option.none(), name: 'untagged' },
        { tag: Option.some('x'), name: 'tagged' },
      ]).size,
    ).toBe(2)
    expect(() =>
      make([
        { tag: Option.none(), name: 'first' },
        { tag: Option.none(), name: 'second' },
      ]),
    ).toThrow(/key null on field "tag"/)
    expect(() =>
      make([
        { tag: Option.some('x'), name: 'first' },
        { tag: Option.some('x'), name: 'second' },
      ]),
    ).toThrow(/duplicate-key|two rows/)
  })

  it('records the declared key, read by declaredKeyOf / declaredKeyOfNode', () => {
    expect(Arr.declaredKeyOf(KeyedItems)).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.NullOr(KeyedItems))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.Option(KeyedItems))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOf(Schema.Array(Item))).toEqual(Option.none())
    expect(Arr.declaredKeyOfNode(Path.nodeOf($.items))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOfNode(Path.nodeOf($.nullableItems))).toEqual(Option.some('sku'))
    expect(Arr.declaredKeyOfNode(Path.nodeOf($.plainItems))).toEqual(Option.none())
  })

  it('throws at build time for a row Schema that is no struct, a missing field, or a key that is no scalar', () => {
    expect(() => Arr.keyed(Schema.String as never, ((each: unknown) => each) as never)).toThrow(
      /must be a struct/,
    )
    expect(() =>
      Arr.keyed(Item, ((each: unknown) => (each as { missing: unknown }).missing) as never),
    ).toThrow(/no field "missing"/)
    const Nested = Schema.Struct({
      key: Schema.Struct({ org: Schema.String }),
      label: Schema.String,
    })
    expect(() => Arr.keyed(Nested, ((each: { key: unknown }) => each.key) as never)).toThrow(
      /key field "key" must read as text, a number, a boolean or null/,
    )
  })

  it('checks the encoded array for unique keys, as Eq.is compares them', () => {
    const encoded = (schema: Schema.Top) => Schema.is(Schema.toEncoded(schema))
    expect(encoded(KeyedItems)([apple, banana])).toBe(true)
    expect(encoded(KeyedItems)([apple, { ...apple, name: 'Apricot' }])).toBe(false)
    expect(encoded(KeyedNumeric)([{ code: Number.NaN, label: 'nan' }])).toBe(false)
    expect(encoded(KeyedItems)([{ sku: 'bad\u0000', name: 'Bad', qty: 1 }])).toBe(false)
    expect(
      encoded(KeyedOptional)([
        { tag: Option.some('x'), name: 'first' },
        { tag: Option.some('x'), name: 'second' },
      ]),
    ).toBe(false)
  })

  it('refuses NaN and NUL keys consistently with Eq.is', () => {
    expect(() =>
      Schema.decodeUnknownSync(KeyedNumeric)([{ code: Number.NaN, label: 'nan' }]),
    ).toThrow(/NaN/)
    expect(() => decode([{ sku: 'bad\u0000sku', name: 'Bad', qty: 1 }])).toThrow(/NUL character/)
  })

  it('treats lone surrogates as equal to U+FFFD (matching Node.textIdentity)', () => {
    expect(() =>
      decode([
        { sku: '\uD800', name: 'lone', qty: 1 },
        { sku: '�', name: 'replacement', qty: 2 },
      ]),
    ).toThrow(/two rows would hold the key "�" on field "sku"/)
  })

  it('builds values from the Schema: Keyed.empty and Keyed.make', () => {
    const empty = Keyed.empty(KeyedItems)
    expect(empty.size).toBe(0)
    expect(empty.keyField).toBe('sku')
    expect(Keyed.toArray(Keyed.make(KeyedItems, [apple, banana]))).toEqual([apple, banana])
    expect(() => Keyed.empty(Schema.Array(Item) as never)).toThrow(/not one Arr.keyed declared/)
  })

  it('is Equal and hashes as its rows in order, whatever history built it', () => {
    const built = Keyed.make(KeyedItems, [apple, banana])
    const grown = Keyed.empty(KeyedItems)
    const a = grown.append(apple)
    const b = Node.isRefusal(a) ? a : a.append(banana)
    expect(Node.isRefusal(b)).toBe(false)
    expect(Equal.equals(built, b)).toBe(true)
    expect(Hash.hash(built)).toBe(Hash.hash(b))
    expect(Hash.hash(built)).toBe(Hash.hash([apple, banana]))
    const reversed = Keyed.make(KeyedItems, [banana, apple])
    expect(Equal.equals(built, reversed)).toBe(false)
  })

  it('reports metakit/keyed as an unread check where a reader reads the list a path does', () => {
    const exact = Expr.rulesOfExact(Schema.Struct({ items: KeyedItems }))
    expect(exact.unread.some(u => Option.getOrUndefined(u.id) === 'metakit/keyed')).toBe(true)

    const sqlCheck = Result.getOrThrow(
      Sql.toCheckPartial(Schema.Struct({ items: KeyedItems }), { dialect: 'sqlite' }),
    )
    expect(sqlCheck.omitted.some(o => Option.getOrUndefined(o.id) === 'metakit/keyed')).toBe(true)
  })
})

describe('Arr.byKey', () => {
  const sampleState = {
    items: Keyed.make(KeyedItems, [apple, banana]),
    nullableItems: Keyed.make(KeyedItems, [apple]),
    plainItems: [apple],
    numericRows: Keyed.make(KeyedNumeric, [{ code: 10, label: 'ten' }]),
    optionalRows: Keyed.make(KeyedOptional, [
      { tag: Option.none(), name: 'untagged' },
      { tag: Option.some('vip'), name: 'VIP' },
    ]),
    lookupSku: 'B',
    lookupCode: 10,
    lookupTag: 'vip',
  }

  it('finds an element by literal or expression key in data-first and data-last forms', () => {
    const dataFirst = Arr.byKey($.items, $.lookupSku)
    const dataLast = pipe($.items, Arr.byKey($.lookupSku))

    expect(Node.key(Path.nodeOf(dataFirst))).toBe(Node.key(Path.nodeOf(dataLast)))
    expect(Expr.evaluate(dataFirst, sampleState)).toEqual(banana)
    expect(Expr.evaluate(dataLast, sampleState)).toEqual(banana)
    expect(Expr.evaluate(Arr.byKey($.items, 'A'), sampleState)).toEqual(apple)
  })

  it('returns null for a missing key, an empty list, or a null list', () => {
    expect(Expr.evaluate(Arr.byKey($.items, 'MISSING'), sampleState)).toBeNull()
    expect(
      Expr.evaluate(Arr.byKey($.items, 'A'), { ...sampleState, items: Keyed.empty(KeyedItems) }),
    ).toBeNull()
    expect(
      Expr.evaluate(Arr.byKey($.nullableItems, 'A'), { ...sampleState, nullableItems: null }),
    ).toBeNull()
    expect(Expr.evaluate(Arr.byKey($.nullableItems, 'A'), sampleState)).toEqual(apple)
  })

  it('matches Option-typed key fields by their readable value (including null for Option.none())', () => {
    const byTag = Arr.byKey($.optionalRows, $.lookupTag)
    expect(Expr.evaluate(byTag, sampleState)).toEqual({ tag: 'vip', name: 'VIP' })
    expect(Expr.evaluate(byTag, { ...sampleState, lookupTag: null })).toEqual({
      tag: null,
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
    expect(Expr.evaluate(partial, { lookupSku: 'A' } as typeof sampleState)).toEqual(apple)
    expect(Expr.evaluate(partial, { lookupSku: 'Z' } as typeof sampleState)).toBeNull()

    const exists = Opt.isSome(lookup)
    expect(Expr.judge(exists, sampleState)._tag).toBe('True')
    expect(Expr.judge(exists, { ...sampleState, lookupSku: 'Z' })._tag).toBe('False')
    expect(Expr.judge(exists, { items: sampleState.items })._tag).toBe('Unknown')
  })

  it('throws at build time when the list has no Arr.keyed key or key holds an opaque term', () => {
    expect(() => Arr.byKey($.plainItems as never, 'A' as never)).toThrow(
      /no key declared with Arr\.keyed/,
    )
    const opaqueKey = Expr.opaque<typeof sampleState, string>({ name: 'custom' }, () => 'A')
    expect(() => Arr.byKey($.items, opaqueKey)).toThrow(/no opaque term/)
  })

  it('attaches record schema so Rec.schemaOf and chained Rec.get work on Arr.byKey', () => {
    const found = Arr.byKey($.items, $.lookupSku)
    const schema = Option.getOrThrow(Rec.schemaOf(found))
    expect(Object.keys(schema.fields).sort()).toEqual(['name', 'qty', 'sku'])
    // The lookup carries one Schema. Reconstructing it from the fold loses its identity.
    expect(Option.getOrThrow(Rec.schemaOf(found))).toBe(schema)

    const nameExpr = Rec.get(found, r => r.name)
    expect(Expr.evaluate(nameExpr, sampleState)).toBe('Banana')
    expect(Expr.evaluate(nameExpr, { ...sampleState, lookupSku: 'MISSING' })).toBeNull()
  })
})

describe('Transition keyed writes with Arr.keyed', () => {
  const StoreState = Schema.Struct({ items: KeyedItems })
  const Input = Schema.Struct({ sku: Schema.String, name: Schema.String, qty: Schema.Number })
  const BySku = Schema.Struct({ sku: Schema.String })

  // Built inside each test, so a definition that throws fails that test alone.
  const transitions = () => ({
    add: Transition.make({
      state: StoreState,
      input: Input,
      apply: ({ state, input }) => [
        Transition.insert(state.items, { sku: input.sku, name: input.name, qty: input.qty }),
      ],
    }),
    bump: Transition.make({
      state: StoreState,
      input: BySku,
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.sku, each => ({ qty: Num.add(each.qty, 1) })),
      ],
    }),
    drop: Transition.make({
      state: StoreState,
      input: BySku,
      apply: ({ state, input }) => [Transition.remove(state.items, input.sku)],
    }),
    reorder: Transition.make({
      state: StoreState,
      input: BySku,
      apply: ({ state, input }) => [Transition.move(state.items, input.sku, 0)],
    }),
  })

  const skus = (items: Keyed.Keyed<typeof Item.Type>) => Keyed.toArray(items).map(x => x.sku)

  it('insert, remove, patch, and move read the declared key without { key }, and keep a Keyed list', () => {
    const { add, bump, drop, reorder } = transitions()
    const initial = { items: Keyed.make(KeyedItems, [apple]) }
    const s1 = Result.getOrThrow(Transition.step(add, initial, { ...banana })).state
    expect(Keyed.isKeyed(s1.items)).toBe(true)
    expect(s1.items.size).toBe(2)

    // Inserting a duplicate sku keeps the list unchanged
    const dup = Result.getOrThrow(
      Transition.step(add, s1, { sku: 'A', name: 'Apricot', qty: 9 }),
    ).state
    expect(dup.items).toBe(s1.items)

    const s2 = Result.getOrThrow(Transition.step(bump, s1, { sku: 'B' })).state
    expect(Keyed.toArray(s2.items)[1]!.qty).toBe(3)
    expect(Keyed.isKeyed(s2.items)).toBe(true)

    const s3 = Result.getOrThrow(Transition.step(reorder, s2, { sku: 'B' })).state
    expect(skus(s3.items)).toEqual(['B', 'A'])

    const s4 = Result.getOrThrow(Transition.step(drop, s3, { sku: 'A' })).state
    expect(skus(s4.items)).toEqual(['B'])

    // A key no row holds changes nothing, and the state keeps its identity.
    expect(Result.getOrThrow(Transition.step(bump, s4, { sku: 'Z' })).state).toBe(s4)
    expect(Result.getOrThrow(Transition.step(drop, s4, { sku: 'Z' })).state).toBe(s4)
  })

  it('observes a keyed patch as the fields of the row at its key (Machine.stepObserved)', () => {
    const initial = { items: Keyed.make(KeyedItems, [apple, banana]) }
    const observed = Result.getOrThrow(
      Machine.stepObserved(transitions().bump, initial, { sku: 'B' }),
    )
    expect(observed.writes).toEqual([
      {
        kind: 'keyed-field',
        path: ['items'],
        key: { field: 'sku', value: 'B' },
        field: 'qty',
        value: 3,
      },
    ])
    expect(Keyed.toArray(observed.state.items)[1]!.qty).toBe(3)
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
    ).toThrow(/declares key "sku" with Arr\.keyed; cannot override with "name"/)

    const sameKey = Transition.make({
      state: StoreState,
      input: BySku,
      apply: ({ state, input }) => [
        Transition.remove(state.items, input.sku, { key: each => each.sku }),
      ],
    })
    const after = Result.getOrThrow(
      Transition.step(sameKey, { items: Keyed.make(KeyedItems, [apple]) }, { sku: 'A' }),
    ).state
    expect(after.items.size).toBe(0)
  })

  describe('refuses, with duplicate-key, every write that would give two rows one key', () => {
    const initial = { items: Keyed.make(KeyedItems, [apple, banana]) }
    const refusalOf = (result: Result.Result<unknown, Transition.Refused>) =>
      Result.match(result, {
        onSuccess: () => undefined,
        onFailure: refused =>
          refused.why._tag === 'Evaluation' ? refused.why.refusal.reason : refused.why._tag,
      })

    it('append of a key a row holds', () => {
      const append = Transition.make({
        state: StoreState,
        input: Input,
        apply: ({ state, input }) => [
          Transition.append(state.items, { sku: input.sku, name: input.name, qty: input.qty }),
        ],
      })
      expect(refusalOf(Transition.step(append, initial, { ...apple, name: 'Again' }))).toBe(
        'duplicate-key',
      )
      expect(refusalOf(Transition.step(append, initial, { sku: 'C', name: 'C', qty: 1 }))).toBe(
        undefined,
      )
    })

    it('patch that changes a row key to one another row holds', () => {
      const rename = Transition.make({
        state: StoreState,
        input: Schema.Struct({ sku: Schema.String, to: Schema.String }),
        apply: ({ state, input }) => [
          Transition.patch(state.items, input.sku, () => ({ sku: input.to })),
        ],
      })
      expect(refusalOf(Transition.step(rename, initial, { sku: 'A', to: 'B' }))).toBe(
        'duplicate-key',
      )
      const renamed = Result.getOrThrow(Transition.step(rename, initial, { sku: 'A', to: 'C' }))
      expect(skus(renamed.state.items)).toEqual(['C', 'B'])
      expect(Keyed.toArray(renamed.state.items).map(x => x.name)).toEqual(['Apple', 'Banana'])
    })

    it('patchWhere that gives two rows one key', () => {
      const all = Transition.make({
        state: StoreState,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patchWhere(
            state.items,
            () => true,
            () => ({ sku: 'Z' }),
          ),
        ],
      })
      expect(refusalOf(Transition.step(all, initial, {}))).toBe('duplicate-key')
    })

    it('set of an array that holds two rows of one key; an array of unique keys is held keyed', () => {
      const replace = Transition.make({
        state: StoreState,
        input: Schema.Struct({ items: Schema.Array(Item) }),
        apply: ({ state, input }) => [Transition.set(state.items, input.items)],
      })
      expect(refusalOf(Transition.step(replace, initial, { items: [apple, apple] }))).toBe(
        'duplicate-key',
      )
      const replaced = Result.getOrThrow(Transition.step(replace, initial, { items: [banana] }))
      expect(Keyed.isKeyed(replaced.state.items)).toBe(true)
      expect(skus(replaced.state.items)).toEqual(['B'])
    })

    it('setAt of a row whose key another row holds', () => {
      const put = Transition.make({
        state: StoreState,
        input: Schema.Struct({ at: Schema.Number, row: Item }),
        apply: ({ state, input }) => [Transition.setAt(state.items, input.at, input.row)],
      })
      const row = (sku: string) => ({ sku, name: 'Put', qty: 0 })
      expect(refusalOf(Transition.step(put, initial, { at: 1, row: row('A') }))).toBe(
        'duplicate-key',
      )
      const replaced = Result.getOrThrow(Transition.step(put, initial, { at: 1, row: row('B') }))
      expect(Keyed.toArray(replaced.state.items)[1]!.name).toBe('Put')
    })
  })
})
