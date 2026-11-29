import { Schema } from 'effect'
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
