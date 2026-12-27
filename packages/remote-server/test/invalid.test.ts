/**
 * An invariant's refusal, from a writer to the client: `RemoteInvalid` becomes
 * the mutation's `Invalid` refusal, and a writer that does not judge
 * invariants is refused for an Entity that has them.
 */
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, Refusal } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type EntitySource, type EntityWriter } from '../src/index.js'

const StockFields = Entity.define(
  'Stock',
  Schema.Struct({ id: Schema.String, quantity: Schema.Number, reserved: Schema.Number }),
)
const reservedWithinQuantity = Entity.invariant<typeof StockFields>(
  'reservedWithinQuantity',
  ({ after }) => Expr.lte(after.reserved, after.quantity),
  { message: 'Reserved stock cannot exceed the quantity', path: ['reserved'] },
)
const quantityNotNegative = Entity.invariant<typeof StockFields>(
  'quantityNotNegative',
  ({ after }) => Expr.gte(after.quantity, 0),
  { message: 'The quantity cannot be negative' },
)
const Stock = StockFields.pipe(reservedWithinQuantity, quantityNotNegative)
const SetQuantity = Mutation.write(
  'SetQuantity',
  Write.update(Entity.input(Stock, Schema.Struct({ id: Schema.String, quantity: Schema.Number })), {
    id: 'id',
  }),
)

/** A writer that refuses every update as `refusal` says. */
const refusing = (refusal: ReturnType<typeof RemoteServer.invalid>): EntityWriter<unknown> => ({
  entity: 'Stock',
  store: {
    name: 'test double',
    isolation: 'serializable',
    isolates: 'transaction',
    parentRowLock: false,
  },
  invariants: Entity.invariants,
  update: () => Effect.fail(refusal),
  insert: () => Effect.die('no inserts'),
  delete: () => Effect.die('no deletes'),
})

/** A source of Stock serving every field, or as `rule` says. */
const serving = (rule: Partial<EntitySource<unknown>> = {}): EntitySource<unknown> => ({
  ...RemoteServer.entity<unknown>(Stock, { read: () => Effect.die('a refusal reads no row') }),
  ...rule,
})

const send = (
  writer: EntityWriter<unknown>,
  entities: ReadonlyArray<EntitySource<unknown>> = [serving()],
  mutation: typeof SetQuantity = SetQuantity,
) =>
  Effect.runPromise(
    RemoteServer.handlers(
      RemoteServer.make({ entities, mutations: [RemoteServer.write(mutation, writer)] }),
      undefined,
    )
      .FoldkitRemoteMutate({
        requestId: 'r',
        mutation: 'SetQuantity',
        input: { id: 's1', quantity: 3 },
      })
      .pipe(Effect.result),
  )

describe('An invalid row', () => {
  it('is refused as Invalid, naming the invariant and its path for the client to decode', async () => {
    const failed = await send(
      refusing(
        RemoteServer.invalid(
          'Reserved stock cannot exceed the quantity',
          Option.some('reservedWithinQuantity'),
          ['reserved'],
        ),
      ),
    )
    const encoded = {
      _tag: 'Invalid',
      entity: 'Stock',
      rule: 'reservedWithinQuantity',
      message: 'Reserved stock cannot exceed the quantity',
      path: ['reserved'],
    }
    expect(failed).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'RemoteMutationError', refusal: encoded },
    })
    // As the client's `Data.refusal` reads it, by the mutation's own codec.
    const refusal = Schema.decodeUnknownSync(SetQuantity.Refusal)(encoded)
    expect(refusal).toEqual({
      ...encoded,
      entity: Option.some('Stock'),
      rule: Option.some('reservedWithinQuantity'),
    })
    expect(Refusal.isInvalid(refusal)).toBe(true)
    // Matched by its declaration, or by the invariant the Entity holds, never by another's.
    expect(Refusal.isInvalidBy(refusal, reservedWithinQuantity)).toBe(true)
    expect(Refusal.isInvalidBy(refusal, Entity.invariants(Stock)[0]!)).toBe(true)
    expect(Refusal.isInvalidBy(refusal, quantityNotNegative)).toBe(false)
    expect(Refusal.isInvalidBy({ _tag: 'Conflict' }, reservedWithinQuantity)).toBe(false)
  })

  // Ids are unique only within an Entity, so a refusal names its Entity too (#325).
  it("is not matched by another Entity's invariant of the same id", async () => {
    const BinFields = Entity.define(
      'Bin',
      Schema.Struct({ id: Schema.String, quantity: Schema.Number, reserved: Schema.Number }),
    )
    const sameId = Entity.invariant<typeof BinFields>(
      'reservedWithinQuantity',
      ({ after }) => Expr.lte(after.reserved, after.quantity),
      { message: 'Reserved cannot exceed the quantity' },
    )
    const Bin = BinFields.pipe(sameId)
    const failed = await send(
      refusing(
        RemoteServer.invalid('Reserved stock cannot exceed the quantity', Option.some(sameId.id)),
      ),
    )
    if (failed._tag !== 'Failure' || failed.failure._tag !== 'RemoteMutationError') {
      throw new Error('expected a refusal')
    }
    const refusal = Schema.decodeUnknownSync(SetQuantity.Refusal)(failed.failure.refusal)
    expect(Refusal.isInvalidBy(refusal, reservedWithinQuantity)).toBe(true)
    expect(Refusal.isInvalidBy(refusal, sameId)).toBe(false)
    expect(Refusal.isInvalidBy(refusal, Entity.invariants(Bin)[0]!)).toBe(false)
  })

  it('is matched by no declaration before it is attached', () => {
    const loose = Entity.invariant<typeof StockFields>(
      'loose',
      ({ after }) => Expr.gte(after.reserved, 0),
      { message: 'Reserved cannot be negative' },
    )
    expect(() => loose.entity).toThrow('names no Entity until it is attached')
    const Other = Entity.define(
      'Other',
      Schema.Struct({ id: Schema.String, quantity: Schema.Number, reserved: Schema.Number }),
    )
    // A Stock of its own: an invariant attached to `StockFields` would be every Stock's.
    Entity.define('Stock', StockFields.schema).pipe(loose)
    expect(loose.entity).toBe('Stock')
    // @ts-expect-error a declaration is typed to its own Entity
    expect(() => loose(Other)).toThrow('is declared on Stock already')
  })

  it.each([
    [
      'a rule the write is not judged by',
      RemoteServer.invalid('The secret cost is 40', Option.some('costCap')),
    ],
    [
      'such a rule, beside a field the caller is shown',
      RemoteServer.invalid('The secret cost is 40', Option.some('costCap'), ['quantity']),
    ],
    ['neither a rule nor a path', RemoteServer.invalid('The secret cost is 40')],
  ])('does not send words that rest on %s', async (_, refusal) => {
    expect(await send(refusing(refusal))).toMatchObject({
      failure: { refusal: { rule: null, message: 'The row would be invalid', path: [] } },
    })
  })

  it('does not send a path the caller is not shown beside a rule they are', async () => {
    const beside = RemoteServer.invalid(
      'The quantity cannot be negative',
      Option.some('quantityNotNegative'),
      ['reserved'],
    )
    const entities = [serving({ fields: new Set(['id', 'quantity']) })]
    expect(await send(refusing(beside), entities)).toMatchObject({
      failure: { refusal: { rule: null, path: [] } },
    })
  })

  it('is of the row a write declares, so a delete, which leaves none, has no such refusal', () => {
    const cleared: EntityWriter<unknown>['delete'] = () =>
      // @ts-expect-error another Entity's row a delete clears is answered as Referenced
      Effect.fail(RemoteServer.invalid('Bo needs a folder', Option.none(), ['folder']))
    expect(cleared).toBeTypeOf('function')
  })

  it('names nothing when the writer may not say which invariant', async () => {
    const failed = await send(refusing(RemoteServer.invalid('The row would be invalid')))
    expect(failed).toMatchObject({
      failure: {
        refusal: { _tag: 'Invalid', rule: null, message: 'The row would be invalid', path: [] },
      },
    })
    // Of the right Entity, so only the missing rule can keep it from matching.
    const unnamed = Schema.decodeUnknownSync(SetQuantity.Refusal)({
      _tag: 'Invalid',
      entity: 'Stock',
      rule: null,
      message: 'The row would be invalid',
      path: [],
    })
    expect(Refusal.isInvalid(unnamed)).toBe(true)
    expect(Refusal.isInvalidBy(unnamed, reservedWithinQuantity)).toBe(false)
  })

  describe('resting on a field the asker is not shown', () => {
    const overReserved = RemoteServer.invalid(
      'Reserved stock cannot exceed the quantity',
      Option.some('reservedWithinQuantity'),
      ['reserved'],
    )
    const says = (refusal: object) => ({ _tag: 'Failure', failure: { refusal } })
    const nothing = says({
      _tag: 'Invalid',
      rule: null,
      message: 'The row would be invalid',
      path: [],
    })
    const others = ['id', 'quantity']

    it.each([
      ['the server does not serve it', [serving({ fields: new Set(others) })]],
      ['its `authorize` keeps it from them', [serving({ authorize: () => others })]],
      [
        'its `filter` may hide it from them',
        [
          serving({
            filter: (_, fields) =>
              Effect.succeed({ fields, apply: record => record, hides: ['reserved'] }),
          }),
        ],
      ],
      ['the server has no source of the row', []],
    ])('says only that the row would be invalid: %s', async (_, entities) => {
      const failed = await send(refusing(overReserved), entities)
      expect(failed).toMatchObject(nothing)
      expect(JSON.stringify(failed)).not.toMatch(/reserved/i)
    })

    it('says nothing of a value the write moves or computes into such a field', async () => {
      const moved = RemoteServer.invalid('Expected less than 12, got 15', Option.none(), [
        'reserved',
      ])
      expect(await send(refusing(moved), [serving({ fields: new Set(others) })])).toMatchObject(
        nothing,
      )
      expect(await send(refusing(moved))).toMatchObject(says({ path: ['reserved'] }))
    })

    it('says all of a rule over what the write itself set, whoever is shown it', async () => {
      const negative = RemoteServer.invalid(
        'The quantity cannot be negative',
        Option.some('quantityNotNegative'),
      )
      expect(await send(refusing(negative), [])).toMatchObject(
        says({ rule: 'quantityNotNegative', message: 'The quantity cannot be negative' }),
      )
    })
  })

  it('says nothing of a rule over another row, however much of its own row is shown', async () => {
    const Shelf = Entity.define(
      'Shelf',
      Schema.Struct({ id: Schema.String, closed: Schema.Boolean }),
    )
    const Placed = Entity.relate(
      { Stock: Entity.define('Stock', StockFields.schema), Shelf },
      { Stock: { shelf: Relation.one(Shelf) } },
    ).Stock
    const OnOpenShelf = Placed.pipe(
      Entity.invariant(
        'shelfOpen',
        ({ after }) =>
          Expr.or(
            Expr.eq(after.quantity, 0),
            Expr.eq(Expr.path(Placed.relations.shelf, Shelf.fields.closed), false),
          ),
        { message: 'The shelf is closed', path: ['quantity'] },
      ),
    )
    const Move = Mutation.write(
      'SetQuantity',
      Write.update(
        Entity.input(OnOpenShelf, Schema.Struct({ id: Schema.String, quantity: Schema.Number })),
        { id: 'id' },
      ),
    )
    const closed = refusing(
      RemoteServer.invalid('The shelf is closed', Option.some('shelfOpen'), ['quantity']),
    )
    // The link the rule leaves by is shown as well: only the other row is not known to be.
    const whole = serving({ fields: new Set(Object.keys(OnOpenShelf.members)) })
    expect(await send(closed, [whole], Move)).toMatchObject({
      failure: { refusal: { rule: null, message: 'The row would be invalid', path: [] } },
    })
  })

  it('says nothing of the value a field the write sets held before', async () => {
    const Growing = Entity.define('Stock', StockFields.schema).pipe(
      Entity.invariant(
        'onlyGrows',
        ({ before, after }) => Expr.gte(after.quantity, before.quantity),
        {
          message: 'The quantity never falls',
        },
      ),
    )
    const Grow = Mutation.write(
      'SetQuantity',
      Write.update(
        Entity.input(Growing, Schema.Struct({ id: Schema.String, quantity: Schema.Number })),
        { id: 'id' },
      ),
    )
    const fell = refusing(
      RemoteServer.invalid('The quantity never falls', Option.some('onlyGrows'), ['quantity']),
    )
    expect(await send(fell, [serving({ fields: new Set(['id']) })], Grow)).toMatchObject({
      failure: { refusal: { rule: null, path: [] } },
    })
    expect(await send(fell, [serving()], Grow)).toMatchObject({
      failure: { refusal: { rule: 'onlyGrows', path: ['quantity'] } },
    })
  })

  it('names the member given, where a rule reads another name of its value', async () => {
    const Held = Entity.define('Stock', StockFields.schema).pipe(
      Entity.invariant('atMostTwo', ({ after }) => Expr.lte(after.reserved, 2), { message: 'x' }),
      Entity.invariant(
        'neverMore',
        ({ before, after }) => Expr.lte(after.reserved, before.reserved),
        { message: 'x' },
      ),
    )
    const Hold = Mutation.write(
      'SetQuantity',
      Write.update(
        Entity.input(Held, Schema.Struct({ id: Schema.String, quantity: Schema.Number })),
        { id: 'id' },
      ),
    )
    const told = (rule: string, hides: ReadonlyArray<string>) =>
      send(
        {
          ...refusing(RemoteServer.invalid('x', Option.some(rule), ['reserved'])),
          sharedMembers: () => [['quantity', 'reserved']],
        },
        [serving({ authorize: (_, fields) => fields.filter(field => !hides.includes(field)) })],
        Hold,
      )
    const unnamed = { rule: null, message: 'The row would be invalid' }
    expect(await told('atMostTwo', ['reserved'])).toMatchObject({
      failure: { refusal: { ...unnamed, path: ['quantity'] } },
    })
    // The value it held before was not given.
    expect(await told('neverMore', ['reserved'])).toMatchObject({
      failure: { refusal: { ...unnamed, path: [] } },
    })
    expect(await told('atMostTwo', [])).toMatchObject({
      failure: { refusal: { rule: 'atMostTwo', path: ['reserved'] } },
    })
  })

  it('is refused where it is served, over a writer that does not judge invariants', () => {
    const { invariants: _, ...blind } = refusing(RemoteServer.invalid('x'))
    expect(() => RemoteServer.write(SetQuantity, blind)).toThrow(
      '"reservedWithinQuantity", "quantityNotNegative" its writer does not judge (invariants)',
    )
    // An Entity with no invariants needs no such writer.
    const Plain = Mutation.write(
      'Plain',
      Write.update(
        Entity.input(
          Entity.define('Stock', StockFields.schema),
          Schema.Struct({ id: Schema.String, quantity: Schema.Number }),
        ),
        {
          id: 'id',
        },
      ),
    )
    expect(() => RemoteServer.write(Plain, blind)).not.toThrow()
  })

  it('is refused where it is served, over a writer that judges by another descriptor', () => {
    // Its rules were taken from a Stock without the second invariant.
    const [first] = Entity.invariants(Stock)
    const partial: EntityWriter<unknown> = {
      ...refusing(RemoteServer.invalid('x')),
      invariants: () => [first!],
    }
    expect(() => RemoteServer.write(SetQuantity, partial)).toThrow(
      'writes Stock, whose "quantityNotNegative" its writer does not judge (invariants)',
    )
    // The same rule declared again is another one: it is compared by reference.
    const copied: EntityWriter<unknown> = {
      ...partial,
      invariants: entity => Entity.invariants(entity).map(held => ({ ...held })),
    }
    expect(() => RemoteServer.write(SetQuantity, copied)).toThrow('"reservedWithinQuantity"')
  })

  it("is refused where it is served for an update the Entity's transition invariants judge, and not for an insert", () => {
    const { invariants: _, ...blind } = refusing(RemoteServer.invalid('x'))
    const Moving = Entity.define('Stock', StockFields.schema).pipe(
      Entity.invariant(
        'neverFalls',
        ({ before, after }) => Expr.gte(after.quantity, before.quantity),
        {
          message: 'x',
        },
      ),
    )
    const input = Entity.input(
      Moving,
      Schema.Struct({ id: Schema.String, quantity: Schema.Number }),
    )
    const Update = Mutation.write('Update', Write.update(input, { id: 'id' }))
    const Insert = Mutation.write('Insert', Write.insert(input, { id: 'id' }))
    expect(() => RemoteServer.write(Update, blind)).toThrow(
      '"neverFalls" its writer does not judge (invariants)',
    )
    expect(() => RemoteServer.write(Insert, blind)).not.toThrow()
  })
})
