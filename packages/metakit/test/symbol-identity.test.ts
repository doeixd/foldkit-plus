import { Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'

it('creates fresh domain brand symbols on each module load', async () => {
  const first = await import('@doeixd/metakit/domain')
  vi.resetModules()
  const second = await import('@doeixd/metakit/domain')

  expect(second.CalendarDay.CalendarDayBrand).not.toBe(first.CalendarDay.CalendarDayBrand)
  expect(second.Decimal.DecimalScaleBrand).not.toBe(first.Decimal.DecimalScaleBrand)
  expect(second.Money.MoneyBrand).not.toBe(first.Money.MoneyBrand)
})

it('exposes Bundle lift on independently loaded machine prototypes', async () => {
  const config = { state: Schema.Struct({ count: Schema.Int }), transitions: {} }
  const bundleKey = Symbol.for('metakit/Machine.lift')
  const first = await import('@doeixd/metakit/machine')
  const firstLift = Reflect.get(first.make(config), bundleKey)

  vi.resetModules()
  const second = await import('@doeixd/metakit/machine')
  const secondLift = Reflect.get(second.make(config), bundleKey)

  expect(firstLift).toBeTypeOf('function')
  expect(secondLift).toBeTypeOf('function')
  expect(secondLift).not.toBe(firstLift)
})

it('reads implementation metadata across module copies and rejects duplicate bindings', async () => {
  const first = await import('@doeixd/metakit/operation')
  const op = first.define({
    id: 'fixture.identity',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const binding = first.implement(op, x => x)
  const table = first.implementations('from first copy', binding)

  vi.resetModules()
  const second = await import('@doeixd/metakit/operation')
  expect(second.implementations).not.toBe(first.implementations)
  const meta = second.implementationsMeta(table)
  expect(meta.name).toBe('from first copy')
  expect(meta.entries.get('fixture.identity@1')).toBe(binding)
  expect(() =>
    second.implementations(
      'both copies',
      binding,
      second.implement(op, x => x + 1),
    ),
  ).toThrow('"fixture.identity@1" is implemented twice')
})

it('refuses a symbol in a literal where the literal is built, and has no key for one built by hand', async () => {
  const { Expr, Node } = await import('../src/index.js')
  // @ts-expect-error the type refuses what the runtime must too
  expect(() => Expr.lit(Symbol('s'))).toThrow('[metakit] a literal must be')
  // @ts-expect-error the type refuses what the runtime must too
  expect(() => Expr.lit({ inside: Symbol('s') })).toThrow('[metakit] a literal must be')
  // @ts-expect-error the type refuses what the runtime must too
  expect(() => Expr.lit({ deep: [{ inside: Symbol('s') }] })).toThrow('[metakit] a literal must be')
  expect(() => Node.key(Node.Lit({ value: Symbol('s') }))).toThrow('cannot hold a symbol')
})

it('numbers an object by identity in each copy of the module on its own', async () => {
  const run = () => 1
  const make = (node: typeof import('../src/node.js')) => {
    const one = node.Opaque({ gives: 'term', name: 'f', reads: Option.none(), run })
    const other = node.Opaque({ gives: 'term', name: 'f', reads: Option.none(), run: () => 1 })
    return { one, other }
  }
  const first = await import('../src/node.js')
  const a = make(first)
  vi.resetModules()
  const second = await import('../src/node.js')
  expect(second.key).not.toBe(first.key)
  const b = make(second)

  expect(first.key(a.one)).toBe(first.key(a.one))
  expect(first.key(a.one)).not.toBe(first.key(a.other))
  expect(second.key(b.one)).toBe(second.key(b.one))
  expect(second.key(b.one)).not.toBe(second.key(b.other))
  // each copy numbered `run` on its own: asking the other copy's key of the same term still
  // names a consistent identity there, so a key is read only by the copy that wrote it
  expect(second.key(a.one)).toBe(second.key(a.one))
  expect(second.key(a.one)).not.toBe(second.key(a.other))
})
