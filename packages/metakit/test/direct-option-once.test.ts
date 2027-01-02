import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Node, Path } from '@doeixd/metakit'
import { evalNode, residualizeNode, settleNode, Settled } from '@doeixd/metakit/build'
import { reading } from '../src/copyWalk.js'
import { readSegments } from '../src/pathRead.js'

const direct = Path.nodeOf(Path.forSchema(Schema.Struct({ n: Schema.Option(Schema.Int) })).n)
const nested = Path.nodeOf(
  Path.forSchema(Schema.Struct({ n: Schema.Option(Schema.Struct({ a: Schema.Int })) })).n.a,
)
const storage = Path.nodeOf(Path.make<{ n: Option.Option<Option.Option<number>> }, number>(['n']))

it.each(['keys', 'descriptor'])('a thrown %s read stays refused on the next path', kind => {
  const operation = reading()
  let attempts = 0
  const n = new Proxy(Option.some(1), {
    ownKeys(owner) {
      if (kind === 'keys' && ++attempts === 1) throw new Error('keys')
      return Reflect.ownKeys(owner)
    },
    getOwnPropertyDescriptor(owner, key) {
      if (key === 'value' && kind === 'descriptor' && ++attempts === 1) throw new Error('value')
      return Reflect.getOwnPropertyDescriptor(owner, key)
    },
  })
  const read = () => readSegments({ n }, direct.segments, operation, direct)
  expect(read()).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })
  expect(read()).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })
  expect(attempts).toBe(1)
})

const changing = <A>(data: (at: number) => A, encoded: boolean) => {
  const calls = { keys: 0, tag: 0, value: 0 }
  const first = data(1)
  const n = new Proxy(encoded ? { _tag: 'Some', value: first } : Option.some(first), {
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

describe.each([
  { name: 'eval', read: evalNode, known: (value: unknown) => value },
  { name: 'judge', read: settleNode, known: (value: unknown) => Settled.Known({ value }) },
  { name: 'residual', read: residualizeNode, known: (value: unknown) => Node.Lit({ value }) },
])('$name opens the Option it checked', ({ read, known }) => {
  describe.each([true, false])('encoded = %s', encoded => {
    it('reads the leaf once per operation', () => {
      const { n, calls } = changing(at => at, encoded)
      expect(read(direct, { n })).toEqual(known(1))
      expect(calls).toEqual({ keys: 1, tag: 1, value: 1 })
      expect(read(direct, { n })).toEqual(known(2))
      expect(calls).toEqual({ keys: 2, tag: 2, value: 2 })
    })

    it('steps through the first payload', () => {
      const { n, calls } = changing(a => ({ a }), encoded)
      expect(read(nested, { n })).toEqual(known(1))
      expect(calls).toEqual({ keys: encoded ? 1 : 0, tag: 1, value: 1 })
    })
  })

  it('opens each Effect Option on a storage read once', () => {
    const { n, calls } = changing(at => at, false)
    expect(read(storage, { n: Option.some(n) })).toEqual(known(1))
    expect(calls.value).toBe(1)
  })

  it('still refuses extra own accessors at a leaf without calling them', () => {
    let called = false
    const n = Object.defineProperty(Option.some(1), 'extra', {
      get() {
        called = true
      },
    })
    const answer = read(direct, { n })
    expect(answer).toEqual(
      known(expect.objectContaining({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })),
    )
    expect(called).toBe(false)
  })
})
