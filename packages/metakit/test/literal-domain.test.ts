import { Expr } from '@doeixd/metakit'
import { expect, it } from 'vitest'

const hidden = Symbol('hidden')

it('refuses a symbol key, which no reader reaches', () => {
  expect(() => Expr.lit({ a: 1, [hidden]: 2 })).toThrow('[metakit] a literal must be')
  expect(() => Expr.lit([{ [hidden]: 2 }])).toThrow('[metakit] a literal must be')
})

it('refuses an accessor property without running it', () => {
  let ran = false
  const value = {
    get a() {
      ran = true
      return 1
    },
  }
  expect(() => Expr.lit(value)).toThrow('[metakit] a literal must be')
  expect(ran).toBe(false)
})

it('refuses a cyclic object with a clear error', () => {
  const loop: { self?: unknown } = {}
  loop.self = loop
  expect(() => Expr.lit(loop)).toThrow('must not contain itself')
  const list: Array<unknown> = []
  list.push({ list })
  expect(() => Expr.lit(list)).toThrow('must not contain itself')
})

it('accepts one value shared by two branches', () => {
  const shared = { n: 1 }
  expect(Expr.evaluate(Expr.lit({ a: shared, b: shared }), {})).toEqual({
    a: { n: 1 },
    b: { n: 1 },
  })
})
