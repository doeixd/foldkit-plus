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

it('refuses an implementation and a table made by another copy of the package, by name', async () => {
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
  const unmade = 'this copy of MetaKit did not make'
  expect(() => second.implementationsMeta(table)).toThrow(unmade)
  expect(() => second.implementations('both copies', binding)).toThrow(unmade)
  expect(() => second.implement(op, x => x)).toThrow(unmade)
})

it('makes no term of an operator, a fold or an operation of another copy of the package', async () => {
  const load = async () => ({
    index: await import('../src/index.js'),
    build: await import('../src/build.js'),
    operation: await import('../src/operation.js'),
  })
  const first = await load()
  vi.resetModules()
  const second = await load()
  expect(second.build.wrap).not.toBe(first.build.wrap)

  const { Arr, Expr, Num, Ord } = first.index
  const Next = first.operation.define({
    id: 'fixture.next',
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const parts = {
    'the operator "num.add"': Num.add(1, 2),
    'the operator "fixture.next@1"': Next(1),
    'the fold "any"': Arr.any(Expr.lit([1]), each => Ord.gt(each, 0)),
  }
  const one = second.index.Node.Lit({ value: 1 })
  for (const [part, term] of Object.entries(parts)) {
    const node = first.index.Path.nodeOf(term)
    expect(() => second.build.wrap(node)).toThrow('a node this copy')
    // Nor does a node of the second copy hold the part itself.
    if (first.index.Node.$is('Rows')(node))
      expect(() =>
        second.index.Node.Rows({
          ...node,
          over: second.index.Node.RowsOver.List({ list: one }),
          where: Option.some(one),
        }),
      ).toThrow(part)
    if (first.index.Node.$is('Call')(node))
      expect(() => second.index.Node.Call({ op: node.op, args: [one] })).toThrow(part)
    expect(second.build.evalNode(node, {})).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      detail: expect.stringContaining('a node this copy'),
    })
    // Read before by the copy that made it, it is a term of that copy still.
    expect(first.build.evalNode(node, {})).not.toBeUndefined()
  }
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
    const one = node.Opaque({ gives: node.termResult, name: 'f', reads: Option.none(), run })
    const other = node.Opaque({
      gives: node.termResult,
      name: 'f',
      reads: Option.none(),
      run: () => 1,
    })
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
  // Each copy numbered `run` on its own, so no copy has a key for the other's term.
  expect(() => second.key(a.one)).toThrow('this copy of MetaKit did not make')
})
