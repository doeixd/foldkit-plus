import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Structured from '@doeixd/metakit/lowered/structured'

const Env = Schema.Struct({ items: Schema.Unknown })
const list = Expr.fromNode<typeof Env.Type, ReadonlyArray<unknown>>(
  Path.nodeOf(Path.forSchema(Env).items),
)
const passes = () => true
const first = Compile.expr(Arr.find(list, passes))
const keep = Compile.expr(Arr.keep(list, passes))
const any = Compile.expr(Arr.any(list, passes))
const every = Compile.expr(Arr.every(list, passes))
const refused = (at: string) => ({
  reason: 'unsupported',
  at,
  detail: expect.stringContaining('no order'),
})

it('a compiled fold needs an order only to choose a row or give a list', () => {
  const a = /a/
  const b = /b/
  for (const members of [
    [a, b],
    [b, a],
  ]) {
    const env = { items: new Set(members) }
    expect(first(env)).toMatchObject({ ok: false, refusal: refused('rows.find') })
    expect(keep(env)).toMatchObject({ ok: false, refusal: refused('rows.keep') })
    expect(any(env)).toEqual({ ok: true, value: true })
    expect(every(env)).toEqual({ ok: true, value: true })
    expect(first({ items: members })).toEqual({ ok: true, value: members[0] })
    expect(keep({ items: members })).toEqual({ ok: true, value: members })
  }
})

it('a page refuses to scan or edit a set in insertion order even on a no-op', () => {
  const rows = Lowered.sets.list(new Set([{ r: /a/ }, { r: /b/ }]))
  const never = () => false
  const key = { tuple: ['tenant', 'id'] } as const
  expect(() => Lowered.patch(rows, never, [], () => [])).toThrow(
    expect.objectContaining(refused('rows.patch')),
  )
  expect(() => Lowered.append(rows, {})).toThrow(expect.objectContaining(refused('arr.append')))
  expect(() => Structured.setAt(rows, 'id', 0, rows[0])).toThrow(
    expect.objectContaining(refused('arr.with')),
  )
  expect(() => Structured.move(rows, key, null, 0)).toThrow(
    expect.objectContaining(refused('arr.move')),
  )
  expect(Lowered.count(rows, passes)).toBe(2)
  expect(Structured.setAt(rows, 'id', null, {})).toBeNull()
})
