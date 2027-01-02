/**
 * A literal that holds an expression is refused at build time with a message
 * naming `Rec.make`, the constructor of a record of expressions
 * (`expr-in-plain-object.test-d.ts` refuses it in the types).
 */
import { Schema } from 'effect'
import { describe, expect, test } from 'vitest'
import { Expr, Rec } from '@doeixd/metakit'

const Row = Schema.Struct({ n: Schema.Number })
const Pair = Schema.Struct({ a: Schema.Number })

const build = (make: (n: unknown) => unknown) => () =>
  // cast: the types refuse this call; the test reaches the runtime check behind them.
  Expr.in({ row: Row }, ({ row }) => make(row.n) as never)

describe('Expr.in with a literal holding an expression', () => {
  test.each([
    ['a record', (n: unknown) => ({ a: n })],
    ['a nested record', (n: unknown) => ({ outer: [{ a: n }] })],
  ])('%s names Rec.make', (_, make) => {
    expect(build(make)).toThrow(/must not hold an expression.*Rec\.make/)
  })

  test('a value outside the domain keeps its own message', () => {
    expect(build(() => ({ at: new Date(0) }))).toThrow(/encode a Date/)
  })

  test('Rec.make builds the record', () => {
    const expr = Expr.in({ row: Row }, ({ row }) => Rec.make(Pair, { a: row.n }))
    expect(Expr.eval(expr, { row: { n: 3 } })).toEqual({ a: 3 })
  })
})
