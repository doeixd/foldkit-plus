import { rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const readers = async <F extends (...args: never) => unknown>(host: F) => {
  const folder = testFolder('.compiled-option-once-')
  const file = join(folder, 'read.mjs')
  writeFileSync(file, Compile.source(host))
  try {
    const mod: { readonly default: F } = await import(pathToFileURL(file).href)
    return { host, source: mod.default }
  } finally {
    unlinkSync(file)
    rmdirSync(folder)
  }
}

it('prints one guide for two paths opening the same mixed union', () => {
  const Item = Schema.Union([
    Schema.Option(Schema.Struct({ a: Schema.Int })),
    Schema.Struct({ b: Schema.String }),
  ])
  const pair = Path.forEnv({ left: Item, right: Item })
  const equal = Compile.expr(Eq.is(pair.left, pair.right))
  expect(Compile.source(equal).match(/"guide":/g)).toHaveLength(1)
  expect(equal({ left: Option.some({ a: 1 }), right: { b: '1' } })).toEqual({
    ok: true,
    value: false,
  })
})

const leaf = await readers(
  Compile.expr(Path.forSchema(Schema.Struct({ n: Schema.Option(Schema.Int) })).n),
)
const nested = await readers(
  Compile.expr(
    Path.forSchema(Schema.Struct({ n: Schema.Option(Schema.Struct({ a: Schema.Int })) })).n.a,
  ),
)
const Stored = Schema.Struct({ n: Schema.Unknown })
const storage = await readers(
  Compile.expr(Path.compose(Path.forSchema(Stored), Path.field<typeof Stored.Type, 'n'>('n'))),
)
const List = Schema.Struct({ xs: Schema.Array(Schema.Struct({ a: Schema.Int })) })
const xs = Path.compose(Path.forSchema(List), Path.field<typeof List.Type, 'xs'>('xs'))
const any = Arr.any(xs, row => Eq.is(row.a, 1))
const fold = await readers(Compile.expr(any))

const some = <A>(value: A, encoded: boolean): Compile.PlainOption<A> =>
  encoded ? { _tag: 'Some', value } : Option.some(value)

const changing = <A>(data: (at: number) => A, encoded: boolean) => {
  const calls = { keys: 0, tag: 0, value: 0 }
  const n = new Proxy(some(data(1), encoded), {
    ownKeys(owner) {
      calls.keys++
      return Reflect.ownKeys(owner)
    },
    getOwnPropertyDescriptor(owner, key) {
      if (key === '_tag') calls.tag++
      const d = Reflect.getOwnPropertyDescriptor(owner, key)
      if (key === 'value' && d) return { ...d, value: data(++calls.value) }
      return d
    },
  })
  return { n, calls }
}

describe.each(['host', 'source'] as const)('%s reads an Option once', mode => {
  describe.each([true, false])('encoded = %s', encoded => {
    it('opens the leaf it checked and starts fresh next time', () => {
      const { n, calls } = changing(at => at, encoded)
      expect(leaf[mode]({ n })).toEqual({ ok: true, value: 1 })
      expect(calls).toEqual({ keys: 1, tag: 1, value: 1 })
      expect(leaf[mode]({ n })).toEqual({ ok: true, value: 2 })
      expect(calls).toEqual({ keys: 2, tag: 2, value: 2 })
    })

    it('traverses the first payload', () => {
      const { n, calls } = changing(a => ({ a }), encoded)
      expect(nested[mode]({ n })).toEqual({ ok: true, value: 1 })
      expect(calls).toEqual({ keys: encoded ? 1 : 0, tag: 1, value: 1 })
    })

    it('refuses an extra own accessor at a leaf without running it', () => {
      let called = false
      const n = Object.defineProperty(some(1, encoded), 'extra', {
        get() {
          called = true
        },
      })
      expect(leaf[mode]({ n })).toMatchObject({
        ok: false,
        refusal: { reason: 'unsupported', at: 'path' },
      })
      expect(called).toBe(false)
    })
  })

  it('opens each Effect Option in storage once and preserves plain records', () => {
    const { n, calls } = changing(at => at, false)
    expect(storage[mode]({ n: Option.some(n) })).toEqual({ ok: true, value: 1 })
    expect(calls.value).toBe(1)
    const plain = some(1, true)
    expect(storage[mode]({ n: plain })).toEqual({ ok: true, value: plain })
  })

  it('opens a storage list without walking rows beyond the first match', () => {
    let calls = 0
    const later = {
      get a() {
        calls++
        return 1
      },
    }
    const env = { xs: [{ a: 1 }, later] }
    expect(Expr.evalResult(any, env)).toEqual(Result.succeed(true))
    expect(fold[mode](env)).toEqual({ ok: true, value: true })
    expect(fold[mode]({ xs: [later] })).toMatchObject({
      ok: false,
      refusal: { reason: 'unsupported', at: 'path' },
    })
    expect(calls).toBe(0)
  })
})
