import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { expr } from '@doeixd/metakit/compile'
import { checkOf } from '../src/checkOf.js'
import { shapeOnce } from '../src/copyWalk.js'
import { admits } from '../src/valueCheck.js'

const identified = Schema.Struct({ id: Schema.Int })
const other = Schema.Struct({ y: Schema.Int })
const refused = {
  reason: 'unsupported',
  at: 'path',
  detail: 'no alternative of the union takes it',
}

const list = Schema.Array(identified)

it('distinguishes a hole from a present undefined when admitting a snapshot', () => {
  const check = checkOf(Schema.Array(Schema.Unknown))
  expect(admits(check, [undefined], shapeOnce())).toBe(true)
  expect(admits(check, new Array(1), shapeOnce())).toBe(false)
})

describe.each([
  { kind: 'list', box: list },
  { kind: 'length-checked list', box: list.check(Schema.isMinLength(1)) },
])('union admission with a nested $kind', ({ box }) => {
  const state = Schema.Struct({ row: Schema.Union([Schema.Struct({ box }), other]) })
  const path = Path.from(state).row
  const compiled = expr(path)

  it.each([
    { id: 'bad', reported: 0, expected: refused },
    { id: 1, reported: 0, expected: { value: { box: [{ id: 1 }] } } },
    { id: 1, reported: 1, expected: { value: { box: [{ id: 1 }] } } },
  ])(
    'uses the snapshot at index 0 ($id) despite length $reported',
    ({ id, reported, expected }) => {
      for (const reader of ['native', 'compiled']) {
        const gets: PropertyKey[] = []
        const reads: PropertyKey[] = []
        const items = new Proxy([{ id: 1, extra: true }], {
          get(target, key) {
            if (key === 'length' || key === '0') gets.push(key)
            if (key === 'length') return reported
            if (key === '0') return { id: 'other' }
            return Reflect.get(target, key)
          },
          getOwnPropertyDescriptor(target, key) {
            if (key === 'length' || key === '0') reads.push(key)
            if (key === '0')
              return { configurable: true, enumerable: true, value: { id, extra: true } }
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        })
        const input = { row: { box: items } }
        const answer = reader === 'native' ? Expr.evalResult(path, input) : compiled(input)
        expect.soft(gets, reader).toStrictEqual([])
        expect.soft(reads, reader).toStrictEqual(['length', '0'])
        if ('ok' in answer) expect(answer.ok ? answer : answer.refusal).toMatchObject(expected)
        else
          expect(
            Result.match(answer, { onSuccess: value => ({ value }), onFailure: why => why }),
          ).toMatchObject(expected)
      }
    },
  )

  it('refuses a hole without reading a position through property access', () => {
    const items = new Proxy(new Array<typeof identified.Type>(1), {
      get() {
        throw Error('read a hole')
      },
    })
    const input = { row: { box: items } }
    const detail = 'an accessor or a property no decoded value holds, which no reader runs'
    expect(Expr.evalResult(path, input)).toMatchObject({ failure: { detail } })
    expect(compiled(input)).toMatchObject({ ok: false, refusal: { detail } })
  })
})

describe.each([
  {
    level: 'record',
    member: identified,
    enclose: (part: typeof identified.Type) => part,
    read: { id: 1 },
  },
  {
    level: 'nested record',
    member: Schema.Struct({ box: identified }),
    enclose: (part: typeof identified.Type) => ({ box: part }),
    read: { box: { id: 1 } },
  },
  {
    level: 'record in an Option',
    member: Schema.Struct({ box: Schema.Option(identified) }),
    enclose: (part: typeof identified.Type) => ({ box: Option.some(part) }),
    read: { box: { id: 1 } },
  },
])('union admission at the $level', ({ member, enclose, read: projected }) => {
  const state = Schema.Struct({ row: Schema.Union([member, other]) })
  const path = Path.from(state).row
  const compiled = expr(path)
  const readers = {
    native: (input: typeof state.Type) =>
      Result.match(Expr.evalResult(path, input), {
        onSuccess: value => ({ value }),
        onFailure: failure => failure,
      }),
    compiled: (input: typeof state.Type) => {
      const read = compiled(input)
      return read.ok ? { value: read.value } : read.refusal
    },
  }

  it.each([
    { id: 'bad', later: 1, expected: refused },
    { id: 1, later: 'bad', expected: { value: projected } },
  ])(
    'reads the descriptor holding $id once even when property access gives $later',
    ({ id, later, expected }) => {
      for (const [name, read] of Object.entries(readers)) {
        let gets = 0
        let descriptors = 0
        // Dropping the extra field forces a fresh record, so assertions never inspect the proxy.
        const part = new Proxy(
          { id: 1, extra: true },
          {
            get(target, key) {
              if (key !== 'id') return Reflect.get(target, key)
              gets++
              return later
            },
            getOwnPropertyDescriptor(target, key) {
              if (key === 'id')
                return {
                  configurable: true,
                  enumerable: true,
                  value: ++descriptors === 1 ? id : later,
                }
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          },
        )
        const answer = read({ row: enclose(part) })
        expect.soft({ gets, descriptors }, name).toStrictEqual({ gets: 0, descriptors: 1 })
        expect.soft(answer, name).toMatchObject(expected)
      }
    },
  )
})
