import { Expr, Path, Rec } from '@doeixd/metakit'
import { carriedRecords, wrap } from '@doeixd/metakit/build'
import { Equal, Hash, Schema } from 'effect'
import { expect, it } from 'vitest'

const literal = Expr.lit(7)
const node = Path.nodeOf(literal)

it('copies extension data once without changing the prototype or the node', () => {
  const label = Symbol('label')
  let reads = 0
  const term = Expr.fromNode(
    node,
    new Proxy(
      { ['__proto__']: null, [label]: 1, then: 'then', toJSON: 'field' },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === label) reads++
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    ),
  )
  expect(term.then).toBe('then')
  expect(term.toJSON).toBe('field')
  expect(Object.getPrototypeOf(term)).toBe(Object.getPrototypeOf(Expr.fromNode(node)))
  expect(Object.hasOwn(term, '__proto__')).toBe(true)
  expect(term.__proto__).toBeNull()
  expect(term[label]).toBe(1)
  expect(reads).toBe(1)
  expect(Path.nodeOf(term)).toBe(node)
  expect(Equal.equals(term, literal)).toBe(true)
  expect(Equal.equals(literal, term)).toBe(true)
  expect(Hash.hash(term)).toBe(Hash.hash(literal))
})

it('publishes only the record Schemas carried by the builder', () => {
  const record = Rec.make(Schema.Struct({ n: Schema.Int }), { n: Expr.lit(1) })
  const schemas = carriedRecords(record)
  expect(schemas).toHaveLength(1)
  expect(Object.isFrozen(schemas)).toBe(true)
  expect(Object.isFrozen(schemas[0])).toBe(true)
  expect(Object.isFrozen(carriedRecords(literal))).toBe(true)
  const fields = { [Symbol.for('metakit/Rec.schemas')]: schemas }
  expect(() => wrap(node, fields)).toThrow(TypeError)
  expect(() => Expr.fromNode(node, fields)).toThrow(TypeError)
})

it('rejects non-records and hidden or computed fields without invoking getters', () => {
  let reads = 0
  const computed = {
    get name() {
      return ++reads
    },
  }
  for (const fields of [[], new Date(), computed, Object.defineProperty({}, 'name', { value: 1 })])
    expect(() => Expr.fromNode(node, fields)).toThrow(TypeError)
  expect(reads).toBe(0)
})

it.each([
  'then',
  'toJSON',
  Path.PathTypeId,
  ...Reflect.ownKeys(literal),
  ...Reflect.ownKeys(Object.getPrototypeOf(Expr.fromNode(node))),
])('refuses an extension that shadows %s, even after a __proto__ field', key => {
  let reads = 0
  const own = new Proxy(
    { ['__proto__']: null, [key]: () => false },
    {
      ownKeys: target => (++reads === 1 ? Reflect.ownKeys(target) : []),
    },
  )
  expect(() => Expr.fromNode(node, own)).toThrow(TypeError)
  expect(reads).toBe(1)
})
