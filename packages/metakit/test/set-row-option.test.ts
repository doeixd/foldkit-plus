import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Opt, Path, Sets } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'

const Some = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
const Row = Schema.Struct({ active: Schema.Boolean, box: Schema.Option(Some) })
const State = Schema.Struct({ rows: Sets.of(Row), enabled: Schema.Boolean })
const { rows, enabled } = Path.forSchema(State)
const box = Some.make({ _tag: 'Some', value: 7 })
const env = { rows: new Set([{ active: true, box: Option.some(box) }]), enabled: true }
const row = { active: true, box }

it('reads a set member once, whether selected by position or by a fold', () => {
  expect(Expr.evaluate(rows, env)).toStrictEqual([row])
  expect(Expr.evaluate(Arr.at(rows, 0), env)).toStrictEqual(row)
  expect(
    Expr.evaluate(
      Arr.find(rows, each => each.active),
      env,
    ),
  ).toStrictEqual(row)
  expect(
    Expr.evaluate(
      Arr.find(
        rows,
        each => each.active,
        each => each.box,
      ),
      env,
    ),
  ).toStrictEqual(box)
})

it('keeps a set row intact through preparation and partial evaluation', () => {
  const at = Arr.at(rows, 0)
  const plan = Effect.runSync(Interpreter.prepare(at))
  expect(plan.evaluateSync(env)).toStrictEqual(row)
  expect(Effect.runSync(plan.evaluate(env))).toStrictEqual(row)
  expect(Expr.evaluate(Expr.residualize(at, env), env)).toStrictEqual(row)
})

it('binds the projected field of a known set row as a value', () => {
  const project = Arr.find(
    rows,
    each => each.active,
    each => each.box,
  )
  expect(Expr.evaluate(Expr.residualize(project, env), env)).toStrictEqual(box)
})

it('keeps a known set row intact through a choice', () => {
  const selected = Expr.when(enabled, { then: rows, else: null })
  const find = Arr.find(selected, each => each.active)
  expect(Expr.evaluate(Expr.residualize(find, env), env)).toStrictEqual(row)
})

it('keeps the result of a list fold inside a known set member intact', () => {
  const Group = Schema.Struct({ active: Schema.Boolean, rows: Schema.Array(Row) })
  const { groups } = Path.forSchema(Schema.Struct({ groups: Sets.of(Group) }))
  const state = { groups: new Set([{ active: true, rows: [...env.rows] }]) }
  const nested = Arr.find(
    groups,
    group => group.active,
    group => Arr.find(group.rows, item => item.active),
  )
  expect(Expr.evaluate(nested, state)).toStrictEqual(row)
  expect(Expr.evaluate(Expr.residualize(nested, state), state)).toStrictEqual(row)
})

for (const value of [Option.none(), Option.some(7)]) {
  it(`checks only the selected set field and opens its declared Option once (${value._tag})`, () => {
    const Fields = Schema.Struct({ raw: Schema.Unknown, declared: Schema.Option(Schema.Unknown) })
    const state = Schema.Struct({ items: Sets.of(Fields), show: Schema.Boolean })
    const { items, show } = Path.forSchema(state)
    const input = { items: new Set([{ raw: value, declared: Option.some(value) }]), show: true }
    const chosen = Expr.when(show, { then: items, else: null })
    const selected = Arr.any(items, item => Opt.isSome(item.raw))
    const refusal = { reason: 'unsupported', detail: expect.stringContaining('declares none') }
    expect(Compile.expr(selected)(input)).toMatchObject({ ok: false, refusal })
    for (const list of [items, chosen]) {
      const declared = Arr.any(list, item => Opt.isSome(item.declared))
      const raw = Arr.any(list, item => Opt.isSome(item.raw))
      expect(Effect.runSync(Interpreter.prepare(raw)).evaluateSync(input)).toMatchObject(refusal)
      expect(() => Expr.evaluate(raw, input)).toThrow('declares none')
      expect(Expr.evaluate(declared, input)).toBe(true)
      for (const known of [input, { items: input.items }, { show: true }]) {
        expect(() => Expr.evaluate(Expr.residualize(raw, known), input)).toThrow('declares none')
        expect(Expr.evaluate(Expr.residualize(declared, known), input)).toBe(true)
      }
    }
  })
}
