import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { aliases, copying, isStop } from '../src/stateCopy.js'
import { compileCopy, copyUnder } from '../src/stateCopyForms.js'
import { drawBelow } from './support/keys.js'

const Row = Schema.Struct({ id: Schema.Int, parts: Schema.Array(Schema.Unknown) })
const compiled = compileCopy(Row.ast)
const walk = (row: object) => {
  const state = copying()
  return copyUnder(Row.ast, row, undefined, state, aliases(state))
}

it('names the first cycle at the root, its list or deeper, without reading a proxy twice', () => {
  const draw = drawBelow(986)
  for (let i = 0; i < 80; i++) {
    const depth = 2 + draw(24)
    const back = [0, 1, 2 + draw(depth - 1)][i % 3]!
    const attempt = (copy: typeof walk) => {
      const chain: Array<Array<unknown>> = Array.from({ length: depth }, () => [])
      let reads = 0
      const trap = {
        ownKeys(target: object) {
          return ++reads === 1 ? Reflect.ownKeys(target) : []
        },
      }
      if (back > 0) chain[back - 1] = new Proxy<Array<unknown>>(chain[back - 1]!, trap)
      const root = { id: i, parts: chain[0]! }
      const row = back === 0 ? new Proxy(root, trap) : root
      for (let at = 1; at < depth; at++) chain[at - 1]!.push(chain[at])
      chain[depth - 1]!.push(back === 0 ? row : chain[back - 1])
      const answer = copy(row)
      if (!isStop(answer)) throw Error('accepted a cycle')
      return { reads, kind: answer.kind, at: answer.at }
    }
    const expected = attempt(walk)
    expect(expected).toMatchObject({ reads: 1, kind: 'a value that holds itself' })
    expect(expected.at).toHaveLength(depth + 1)
    expect(attempt(compiled)).toStrictEqual(expected)
  }
})

it('closes each branch before a sibling reaches the same list, keeping the alias', () => {
  const draw = drawBelow(987)
  const isShared = Schema.is(
    Schema.Struct({
      id: Schema.Int,
      parts: Schema.Array(Schema.Struct({ shared: Schema.Array(Schema.Int) })),
    }),
  )
  for (let id = 0; id < 40; id++) {
    const shared = [draw(100)]
    const parts = Array.from({ length: 2 + draw(5) }, () => ({ shared }))
    const row = { id, parts }
    const answer = compiled(row)
    expect(answer).toStrictEqual(walk(row))
    if (!isShared(answer)) throw Error('expected a copied row')
    const first = answer.parts[0]!.shared
    expect(first).not.toBe(shared)
    for (const part of answer.parts) expect(part.shared).toBe(first)
  }
})

it('uses a nested field’s declaration even when an earlier alias was unconstrained', () => {
  const key = Symbol('inherited')
  const Pair = Schema.Struct({
    loose: Schema.Unknown,
    nested: Schema.Struct({ strict: Schema.Struct({ [key]: Schema.String }) }),
  })
  const item = {}
  const row = { loose: item, nested: { strict: item } }
  const state = copying()
  Object.defineProperty(Object.prototype, key, { configurable: true, value: 'inherited' })
  try {
    const expected = copyUnder(Pair.ast, row, undefined, state, aliases(state))
    if (!isStop(expected)) throw Error('expected an inherited field refusal')
    expect(expected.at).toHaveLength(3)
    const answer = compileCopy(Pair.ast)(row)
    if (!isStop(answer)) throw Error('accepted an inherited field')
    expect(answer.at).toStrictEqual(expected.at)
  } finally {
    Reflect.deleteProperty(Object.prototype, key)
  }
})
