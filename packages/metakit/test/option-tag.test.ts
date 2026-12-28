import { Option, Result, Schema } from 'effect'
import { Eq, Expr, Path, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { expect, it } from 'vitest'
import { heldOption } from '../src/heldOption.js'
import { effectOption, stepsIntoOption } from '../src/loweredOption.js'

it.each([Option.some(1), Option.none()])(
  'recognizes a held %s only under a valid tag',
  original => {
    expect(Option.getOrThrow(heldOption(original))).toBe(original)
    expect(stepsIntoOption(original)).toBe(true)

    const other: object = Object.create(original, { _tag: { value: 'Other' } })
    expect(heldOption(other)).toEqual(Option.none())
    expect(stepsIntoOption(other)).toBe(false)
    expect(effectOption(other)).toBeUndefined()
  },
)

it('opening a place and stepping through it share the tag descriptor', () => {
  const path = Path.forSchema(Schema.Struct({ a: Schema.Struct({ value: Schema.Number }) }))
  const test = Eq.is(path.a.value, 1)
  const page = Compile.expr(test)
  const input = () => {
    let reads = 0
    const row = { value: 1, _tag: 'Other' }
    Object.setPrototypeOf(row, Object.getPrototypeOf(Option.some(1)))
    return {
      a: new Proxy(row, {
        getOwnPropertyDescriptor(target, key) {
          if (key === '_tag' && ++reads > 1) throw new Error('second tag read')
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      }),
    }
  }
  expect(Result.getOrThrow(Expr.evalResult(test, input()))).toBe(true)
  expect(page(input())).toMatchObject({ ok: true, value: true })
  expect(Verdict.isTrue(Expr.judge(test, input()))).toBe(true)
})

it('an accessor tag stops a read without passing an Option to Effect', () => {
  const value = Object.defineProperty(Option.some(1), '_tag', {
    get() {
      throw new Error('read the tag')
    },
  })
  expect(heldOption(value)).toEqual(Option.none())
  expect(stepsIntoOption(value)).toBe(true)
  expect(effectOption(value)).toEqual({ read: 'accessor' })
})
