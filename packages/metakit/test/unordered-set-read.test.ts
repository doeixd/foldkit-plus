import { Redacted, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Transition } from '@doeixd/metakit'
import { canonicalDistinctKey, coreOps, sameRead } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { UNORDERED_MEMBER } from '../src/loweredTable.js'
import { toLogicalValue, valueKey } from '../src/logicalDomain.js'
import { refusedForEquality } from '../src/nodeText.js'

const State = Schema.Struct({ x: Schema.Unknown, y: Schema.Unknown })
const { x, y } = Path.forSchema(State)
const same = Eq.is(x, y)
const page = Compile.expr(same)
const refused = (at: string) => ({ reason: 'unsupported', at, detail: UNORDERED_MEMBER })

it.each([
  ['patterns', [/a/, /b/]],
  ['secrets', [Redacted.make('a'), Redacted.make('b')]],
  ['a singleton', [/a/]],
  ['arrays', [[/a/], [/b/]]],
  [
    'an earlier field decides the order',
    [
      { id: 1, other: /a/ },
      { id: 2, other: /b/ },
    ],
  ],
  ['a nested singleton', [{ r: [/a/] }]],
] as const)('a set of %s cannot be compared by insertion order', (_, items) => {
  const env = { x: new Set<unknown>(items), y: new Set<unknown>([...items].reverse()) }
  expect(Expr.evalResult(same, env)).toMatchObject({ failure: refused('eq.is') })
  expect(page(env)).toMatchObject({ ok: false, refusal: refused('eq.is') })
  expect(sameRead(Schema.Unknown.ast, env.x, env.y)).toMatchObject(refused('sameRead'))
})

it.each(['eq.in', 'eq.among', 'eq.equals'] as const)('%s needs ordered operands', id => {
  const op = Expr.fromNode<typeof State.Type, boolean>(
    Node.Call({ op: coreOps[id], args: [Path.nodeOf(x), Path.nodeOf(y)] }),
  )
  const env = { x: 1, y: new Set([/a/, /b/]) }
  expect(Expr.evalResult(op, env)).toMatchObject({ failure: refused(id) })
  expect(Compile.expr(op)(env)).toMatchObject({ ok: false, refusal: refused(id) })
})

it('a key refuses the unordered list at the use', () => {
  const list = Expr.evaluate(x, { x: new Set([/a/, /b/]), y: null })
  expect(canonicalDistinctKey(list, 'rows.countDistinct')).toMatchObject(
    refused('rows.countDistinct'),
  )
  expect(valueKey(list, 'group', 'group key')).toMatchObject(refused('group'))
})

it('a stored list has an order of its own, even when it came from an unordered set', () => {
  const copy = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.y, state.x)],
  })
  const items = [/a/, /b/]
  const start = { x: new Set(items), y: null }
  const step = Result.getOrThrow(Transition.step(copy, start, {}))
  const compiled = Compile.transition(copy)(start, {})
  expect(compiled).toMatchObject({ ok: true, state: step.state })
  if (!compiled.ok) throw new Error('copy refused')
  for (const stored of [step.state.y, compiled.state.y]) {
    expect(stored).toStrictEqual(items)
    const env = { x: stored, y: items }
    expect(Expr.evalResult(same, env)).toEqual(Result.succeed(true))
    expect(page(env)).toEqual({ ok: true, value: true })
    expect(Expr.evalResult(same, { x: start.x, y: stored })).toMatchObject({
      failure: refused('eq.is'),
    })
  }
})

it('ordered members still deduplicate and compare in either insertion order', () => {
  const env = { x: new Set([{ n: 1 }, { n: 2 }, { n: 1 }]), y: new Set([{ n: 2 }, { n: 1 }]) }
  expect(Expr.evalResult(same, env)).toEqual(Result.succeed(true))
  expect(page(env)).toEqual({ ok: true, value: true })
})

it('a stored array starts a new read without changing the original set answer', () => {
  const list = Expr.evaluate(x, { x: new Set([/a/, /b/]), y: null })
  const env = { x: list, y: [/a/, /b/] }
  const fresh = toLogicalValue(list, 'path')
  expect(fresh).toStrictEqual(env.y)
  expect(refusedForEquality('eq.is', fresh)).toBeUndefined()
  expect(Expr.evalResult(same, env)).toEqual(Result.succeed(true))
  expect(page(env)).toEqual({ ok: true, value: true })
  expect(canonicalDistinctKey(list, 'rows.countDistinct')).toMatchObject(
    refused('rows.countDistinct'),
  )
})

it('member order uses the descriptor snapshot, including a nested unordered field', () => {
  let keys = 0
  let descriptors = 0
  const member = new Proxy(
    { pattern: /a/ },
    {
      ownKeys(target) {
        keys++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === 'pattern') descriptors++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const list = Expr.evaluate(x, { x: new Set([member]), y: null })
  expect(canonicalDistinctKey(list, 'rows.countDistinct')).toMatchObject(
    refused('rows.countDistinct'),
  )
  expect({ keys, descriptors }).toEqual({ keys: 1, descriptors: 1 })
})
