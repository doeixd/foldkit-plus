import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { expr } from '@doeixd/metakit/compile'

const identified = Schema.Struct({ id: Schema.Int })
const other = Schema.Struct({ y: Schema.Int })
const refused = {
  reason: 'unsupported',
  at: 'path',
  detail: 'no alternative of the union takes it',
}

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
