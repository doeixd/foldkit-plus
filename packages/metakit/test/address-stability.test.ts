/**
 * Identity law 12 (`docs/design/metakit-identity-DESIGN.md`): a definition's
 * content identity and an instance's address stay apart. Editing a guard, a
 * write or a field outside the key moves every hash and leaves every address
 * byte-equal; changing the key Schema moves the Schema's interface hash. And
 * law 6's second half: two roots whose raw keys coincide have different
 * addresses. The type test (`key.test-d.ts`) holds that neither kind is
 * assignable to the other.
 */
import { Effect, Equal, Hash, HashMap, PrimaryKey, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Transition } from '@doeixd/metakit'
import * as Address from '@doeixd/metakit/address'
import * as Artifact from '@doeixd/metakit/artifact'
import { Id, Text } from '@doeixd/metakit/domain'

const Tenant = Id.make('Tenant')
const StockKey = Id.make(
  'Stock',
  Schema.Struct({ tenant: Tenant, warehouse: Text.wellFormed, sku: Text.wellFormed }),
)
const keys = [
  { tenant: 't1', warehouse: 'boston', sku: 'p1' },
  { tenant: 't1', warehouse: 'boston/2', sku: 'p:1' },
  { tenant: 'acme', warehouse: '1', sku: '-0' },
].map(raw => Id.value(StockKey, raw))

const Row = Schema.Struct({ key: StockKey, qty: Schema.Int })
const RowWithNote = Schema.Struct({ key: StockKey, qty: Schema.Int, note: Text.schema })

const restock = (limit: number, by: number) =>
  Transition.make({
    state: Schema.Struct({ row: Row }),
    input: Schema.Struct({}),
    when: ({ state }) => Ord.lt(state.row.qty, limit),
    apply: ({ state }) => [Transition.set(state.row.qty, Num.add(state.row.qty, by))],
  })

// The same guard and write over a row with a field outside the key.
const restockNoted = Transition.make({
  state: Schema.Struct({ row: RowWithNote }),
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.row.qty, 10),
  apply: ({ state }) => [Transition.set(state.row.qty, Num.add(state.row.qty, 1))],
})

const hashes = (transition: Artifact.TransitionDefinition) =>
  Effect.runSync(Artifact.transitionHashes(transition))

/** Every address of the rows under the root `inventory`, as bytes. */
const addressesUnder = (shape: Address.Shape<readonly [typeof StockKey, 'qty']>) =>
  keys.map(key => Buffer.from(Address.text(Address.make(shape, key))).toString('hex'))

describe('law 12: content identity moves, the address does not', () => {
  it('leaves every address byte-equal across edits that change every hash', () => {
    const base = restock(10, 1)
    const edits = [restock(11, 1), restock(10, 2), restockNoted]
    const before = addressesUnder(Address.define('inventory', StockKey, 'qty'))
    for (const edited of edits) {
      // The contract hash holds the executable one and the state Schema, so each edit moves it.
      expect(hashes(edited).contract).not.toBe(hashes(base).contract)
      // A second build of the shape: the address is read off the root's name and the key Schema alone.
      expect(addressesUnder(Address.define('inventory', StockKey, 'qty'))).toEqual(before)
    }
  })

  it('moves the interface hash when the key Schema changes, and with it the address', () => {
    const IntKey = Id.make('Stock', Schema.Struct({ tenant: Tenant, warehouse: Schema.Int }))
    const fingerprint = (schema: Schema.Top) => Effect.runSync(Artifact.schemaFingerprint(schema))
    expect(fingerprint(IntKey)).not.toBe(fingerprint(StockKey))
    expect(fingerprint(Schema.Struct({ key: IntKey }))).not.toBe(fingerprint(Row))
    const asText = Address.make(Address.define('inventory', StockKey), keys[0]!)
    const asInt = Address.make(
      Address.define('inventory', IntKey),
      Id.value(IntKey, { tenant: 't1', warehouse: 1 }),
    )
    expect(Address.text(asText)).not.toBe(Address.text(asInt))
  })

  it('names the entity in the interface hash, so two entities with one key Schema differ', () => {
    const Parts = Schema.Struct({ tenant: Tenant, n: Schema.Int })
    const fingerprint = (schema: Schema.Top) => Effect.runSync(Artifact.schemaFingerprint(schema))
    expect(fingerprint(Id.make('A', Parts))).not.toBe(fingerprint(Id.make('B', Parts)))
  })
})

describe('law 6: names separate', () => {
  it('gives two roots whose raw keys coincide different addresses', () => {
    const Lines = Address.define('cart', Text.wellFormed)
    const Users = Address.define('users', Text.wellFormed)
    expect(Address.text(Address.make(Lines, 'u1'))).not.toBe(
      Address.text(Address.make(Users, 'u1')),
    )
    expect(Equal.equals(Address.make(Lines, 'u1'), Address.make(Users, 'u1'))).toBe(false)
  })

  it('tells a field from a key that holds the field’s name, and a key from its neighbour', () => {
    const ByField = Address.define('r', 'x')
    const ByKey = Address.define('r', Text.wellFormed)
    expect(Address.text(Address.make(ByField))).not.toBe(Address.text(Address.make(ByKey, 'x')))
    const Pair = Address.define('r', Text.wellFormed, Text.wellFormed)
    expect(Address.text(Address.make(Pair, 'a/b', 'c'))).not.toBe(
      Address.text(Address.make(Pair, 'a', 'b/c')),
    )
  })
})

describe('an address as a value', () => {
  const StockQty = Address.define('inventory', StockKey, 'qty')

  it('is written as fixed bytes, and read back from that text alone', () => {
    const at = Address.make(StockQty, keys[1]!)
    const text = '["inventory",{"key":{"sku":"p:1","tenant":"t1","warehouse":"boston/2"}},"qty"]'
    expect(Address.text(at)).toBe(text)
    expect(Address.segments(at)).toEqual(['inventory', 't1', 'boston/2', 'p:1', 'qty'])
    const decoded = Address.decode(StockQty)(text)
    expect(Result.isSuccess(decoded) && Equal.equals(decoded.success, at)).toBe(true)
    const fromSegments = Address.decodeSegments(StockQty)(Address.segments(at))
    expect(Result.isSuccess(fromSegments) && Equal.equals(fromSegments.success, at)).toBe(true)
  })

  it('refuses a text naming another root or field, a spaced text, and a key its Schema refuses', () => {
    const decode = Address.decode(StockQty)
    const reasons = [
      '["other",{"key":{"sku":"p","tenant":"t","warehouse":"w"}},"qty"]',
      '["inventory",{"key":{"sku":"p","tenant":"t","warehouse":"w"}},"price"]',
      '["inventory", {"key":{"sku":"p","tenant":"t","warehouse":"w"}},"qty"]',
      '["inventory",{"key":{"sku":"p","tenant":"","warehouse":"w"}},"qty"]',
      '["inventory",{"key":{"sku":"p","tenant":"t","warehouse":"w"},"x":1},"qty"]',
    ].map(text =>
      Result.match(decode(text), { onSuccess: () => 'decoded', onFailure: e => e.reason }),
    )
    expect(reasons).toEqual(['shape', 'shape', 'malformed', 'key', 'shape'])
    const segments = Address.decodeSegments(StockQty)
    expect(Result.isFailure(segments(['inventory', 't1', 'w', 'p']))).toBe(true)
    expect(Result.isFailure(segments(['inventory', 't1', 'w', 'p', 'qty', 'more']))).toBe(true)
  })

  it('keys an Effect HashMap and a persistence store by its one text, with no adapter', () => {
    const built = (key: (typeof keys)[number]) =>
      Address.make(
        StockQty,
        Id.value(StockKey, { tenant: key.tenant, warehouse: key.warehouse, sku: key.sku }),
      )
    const map = HashMap.fromIterable(
      keys.map((key, i) => [Address.make(StockQty, key), i] as const),
    )
    keys.forEach((key, i) =>
      expect(HashMap.get(map, built(key))).toEqual(HashMap.get(map, Address.make(StockQty, key))),
    )
    expect(HashMap.size(map)).toBe(keys.length)
    const at = built(keys[0]!)
    expect(PrimaryKey.value(at)).toBe(Address.text(at))
    expect(Hash.hash(at)).toBe(Hash.hash(Address.make(StockQty, keys[0]!)))
    expect(at.toJSON()).toEqual(JSON.parse(Address.text(at)))
  })
})
