import { Expr, Path, Rec } from '@doeixd/metakit'
import { Schema as S, pipe } from 'effect'
import { expect, it } from 'vitest'

const key = Symbol('score')
const plain = S.Struct({ id: S.Int })
const named = S.Struct({ id: S.Int, [key]: S.Int })
const optional = S.Struct({ id: S.Int, [key]: S.optionalKey(S.Int) })
const indexed = S.StructWithRest(plain, [S.Record(S.String, S.Int)])
const $ = Path.from(S.Struct({ named, indexed, plain, optional }))
const state = {
  named: { id: 1, [key]: 7 },
  indexed: { id: 2, score: 8 },
  plain: { id: 3 },
  optional: { id: 4, [key]: 9 },
}

it('checks dynamically declared struct fields at construction', () => {
  const build = (schema: S.Struct<S.Struct.Fields>, fields: Record<string, unknown>) =>
    Rec.make(schema, fields)
  expect(Expr.eval(build(plain, { id: 4 }), {})).toStrictEqual({ id: 4 })
  expect(() => build(plain, { id: 4, extra: 7 })).toThrow(/not a field/)
})

it('refuses a required symbol even when erased and an optional symbol only when supplied', () => {
  // @ts-expect-error a required symbol is not a field of a record term
  expect(() => Rec.make(named, { id: 1, [key]: 7 })).toThrow(/symbol field/)
  // @ts-expect-error JS may omit the required symbol
  expect(() => Rec.make(named, { id: 1 })).toThrow(/required symbol field/)
  // @ts-expect-error an optional symbol cannot be supplied either
  expect(() => Rec.make(optional, { id: 2, [key]: 8 })).toThrow(/symbol field/)
  expect(Expr.eval(Rec.make(optional, { id: 2 }), {})).toStrictEqual({ id: 2 })
  expect(Expr.eval(Rec.make(S.Struct({ 42: S.Int }), { 42: 8 }), {})).toStrictEqual({ 42: 8 })
  expect(Expr.eval(Rec.make(indexed, { id: 5 }), {})).toStrictEqual({ id: 5 })
  // @ts-expect-error only declared names can be constructed
  expect(() => Rec.make(indexed, { id: 5, extra: 7 })).toThrow(/not a field/)
  // @ts-expect-error a dictionary has no declared names
  expect(() => Rec.make(S.Record(S.String, S.Int), { id: 1 })).toThrow(/not a field/)
})

it('refuses copying an incomplete list but permits selecting text and carrying a whole nested value', () => {
  // @ts-expect-error a named update would silently lose the other field
  expect(() => Rec.with($.named, { id: 8 })).toThrow(/named text fields/)
  // @ts-expect-error a present optional symbol would be lost
  expect(() => Rec.omit($.optional, r => [r.id])).toThrow(/named text fields/)
  // @ts-expect-error the indexed keys would be lost
  expect(() => Rec.merge($.indexed, $.plain)).toThrow(/named text fields/)
  // @ts-expect-error the right side has to be copied too
  expect(() => pipe($.plain, Rec.merge($.named))).toThrow(/named text fields/)
  expect(
    Expr.eval(
      Rec.pick($.named, r => [r.id]),
      state,
    ),
  ).toStrictEqual({ id: 1 })
  expect(
    Expr.eval(
      Rec.pick($.indexed, r => [r.id!]),
      state,
    ),
  ).toStrictEqual({ id: 2 })
  const boxed = Rec.make(S.Struct({ named }), { named: $.named })
  expect(Expr.eval(boxed, state)).toStrictEqual({ named: state.named })
})

it('checks hidden keys and snapshots the terms once without invoking accessors', () => {
  class Fields {
    readonly id = 1
  }
  expect(() => Rec.make(plain, new Fields())).toThrow(/plain record/)
  const hidden = Object.defineProperty({ id: 1 }, key, { value: 9 })
  expect(() => Rec.with($.plain, hidden)).toThrow(/symbol field/)
  let reads = 0
  const accessor = {
    get id() {
      reads++
      return 1
    },
  }
  expect(() => Rec.make(plain, accessor)).toThrow(/data field/)
  expect(reads).toBe(0)
  let keys = 0
  const changes = new Proxy(
    { id: 9 },
    {
      ownKeys(target) {
        keys++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, name) {
        reads++
        return Reflect.getOwnPropertyDescriptor(target, name)
      },
      get() {
        throw Error('second read')
      },
    },
  )
  expect(Expr.eval(Rec.with($.plain, changes), state)).toStrictEqual({ id: 9 })
  expect([keys, reads]).toEqual([1, 1])
})
