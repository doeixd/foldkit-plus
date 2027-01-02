import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Node, Path } from '@doeixd/metakit'
import { matchArm, matchSubject, readPath, takesReading } from '@doeixd/metakit/build'
import { reading } from '../src/copyWalk.js'

it('refuses a copied path before inspecting its fields and a genuine non-path by kind', () => {
  const path = Path.nodeOf(Path.forSchema(Schema.Struct({ n: Schema.Int })).n)
  const copy = new Proxy(path, {
    get() {
      throw new Error('untrusted node')
    },
  })
  expect(readPath(copy, { n: 1 })).toMatchObject({ reason: 'unsupported', at: 'node' })
  expect(Reflect.apply(readPath, undefined, [Node.Lit({ value: 1 }), {}])).toMatchObject({
    reason: 'ill-typed',
    at: 'path',
  })
})

it('opens a whole list but leaves row conversion to the operator at a rows operand', () => {
  const list = Path.nodeOf(
    Path.forSchema(Schema.Struct({ xs: Schema.Array(Schema.Option(Schema.Int)) })).xs,
  )
  const env = { xs: [Option.some(3), Option.none()] }
  expect(readPath(list, env)).toStrictEqual([3, null])
  expect(readPath(list, env, reading(), true)).toStrictEqual(env.xs)
})

it('screens only declared symbols before selecting the fallback on a path read', () => {
  const key = Symbol('note')
  const env = { row: { text: 'ok', [key]: 'a\u0000b' } }
  const fallback = Node.Lit({ value: 7 })
  const select = (on: Node.PathNode) => {
    const match = Node.Match({ on, cases: [], otherwise: Option.some(fallback) })
    return matchArm(
      match,
      matchSubject(reads => readPath(on, env, reads)),
    )
  }
  const plain = { text: Schema.String }
  const declared = Path.forSchema(
    Schema.Struct({ row: Schema.Struct({ ...plain, [key]: Schema.String }) }),
  )
  const attached = Path.forSchema(Schema.Struct({ row: Schema.Struct(plain) }))
  expect(select(Path.nodeOf(declared.row))).toMatchObject({
    value: { reason: 'unportable', at: 'match' },
  })
  expect(select(Path.nodeOf(attached.row))).toEqual({ arm: fallback })
})

it('shares a traversal between a prepared operand and the subject it reads again', () => {
  const path = Path.nodeOf(Path.forSchema(Schema.Struct({ n: Schema.Int })).n)
  const reads = reading()
  const env = { n: 1 }
  expect(readPath(path, env, reads)).toBe(1)
  env.n = 2
  expect(matchSubject(snapshot => readPath(path, env, snapshot), reads)).toBe(1)
  expect(matchSubject(snapshot => readPath(path, env, snapshot))).toBe(2)
})

it('only a real arr.at takes a reading, and only for its list', () => {
  expect(takesReading(Arr.atOp, 0)).toBe(true)
  expect(takesReading(Arr.atOp, 1)).toBe(false)
  expect(takesReading({ ...Arr.atOp }, 0)).toBe(false)
})
