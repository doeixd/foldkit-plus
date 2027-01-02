/** A path a caller wrote by hand, copied into a history: how it reads is taken once, and only in words a reader knows. */
import { Option } from 'effect'
import { expect, it } from 'vitest'
import { makeSnapshotExpr } from '../src/historyBudget.js'
import { Path, Expr, Node } from '../src/index.js'

const snapshot = makeSnapshotExpr(value => value)
const nodeOf = (term: unknown) => {
  if (!Expr.isExpr(term)) throw new Error('a history holds a term')
  return Path.nodeOf(term)
}
const by = (forms: unknown) => ({
  node: { _tag: 'Path', segments: ['x'], ast: Option.none(), forms },
})
const positions = ['storage', 'exact']

it('takes a plan that answers differently each time by its first answer', () => {
  let reads = 0
  const plan = {
    positions,
    get terminal() {
      return reads++ === 0 ? 'logical' : 'declared'
    },
  }
  const node = nodeOf(snapshot(by(plan)))
  expect(Node.$is('Path')(node) ? node.forms : undefined).toEqual({
    positions,
    terminal: 'logical',
  })
  expect(reads).toBe(1)
})

it.each([
  ['a word no reader knows at the end', { positions, terminal: 'raw' }],
  ['a word no reader knows on the way', { positions: ['storage', 'raw'], terminal: 'logical' }],
  ['no end', { positions }],
  ['an end it inherits', Object.create({ positions, terminal: 'logical' })],
  ['the bare list', positions],
  ['a position too few', { positions: ['storage'], terminal: 'logical' }],
])('refuses %s', (_, forms) => {
  expect(() => snapshot(by(forms))).toThrow(/a read plan/)
})

it('reads by storage a path that names no plan', () => {
  const node = nodeOf(snapshot(by(undefined)))
  expect(Node.$is('Path')(node) ? node.forms : undefined).toEqual({
    positions: ['storage', 'storage'],
    terminal: 'logical',
  })
})

it('refuses a list longer than the path before it reads an item of it', () => {
  const asked: Array<PropertyKey> = []
  const long = new Proxy(new Array<unknown>(1_000_000).fill('storage'), {
    get: (list, key) => {
      asked.push(key)
      return Reflect.get(list, key)
    },
  })
  expect(() => snapshot(by({ positions: long, terminal: 'logical' }))).toThrow(/a read plan/)
  expect(asked.filter(key => key !== 'length')).toEqual([])
})

it('reads the length and each position once, and holds what it read', () => {
  const asked: Array<PropertyKey> = []
  const turning = new Proxy([...positions], {
    get: (list, key) => {
      asked.push(key)
      return asked.filter(each => each === key).length > 1 ? 'raw' : Reflect.get(list, key)
    },
  })
  const node = nodeOf(snapshot(by({ positions: turning, terminal: 'logical' })))
  expect(Node.$is('Path')(node) ? node.forms.positions : undefined).toEqual(positions)
  expect(asked).toEqual(['length', '0', '1'])
})
