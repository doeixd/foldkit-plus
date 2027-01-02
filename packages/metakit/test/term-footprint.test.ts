import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Ord, Path } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import { regionGuard } from '../src/footprintApart.js'
import { collector } from '../src/footprintWalk.js'
import type * as Node from '../src/node.js'

const List = Arr.keyed(Schema.Struct({ id: Schema.Int, ok: Schema.Boolean }), row => row.id)
const State = Schema.Struct({
  x: Schema.Struct({ v: Schema.Option(Schema.Int) }),
  list: List,
})
const state = (ok: boolean) => ({
  x: { v: Option.some(1), more: 1 },
  list: Schema.decodeUnknownSync(List)([
    { id: 0, ok: false },
    { id: 1, ok },
  ]),
})
const typed = Path.from(State)
const free = Path.of<typeof State.Type>()
// A read by the Schema leaves out `more`, which it does not declare. The free read keeps it.
const index = (x: typeof typed.x) => Expr.when(Eq.is(x, free.x), { then: 1, else: 0 })

it.each(['key', 'region'])('keeps both %s reads when only their projections differ', kind => {
  const hit = (x: typeof typed.x) =>
    Arr.any(typed.list, row =>
      Bool.and(kind === 'key' ? Eq.is(row.id, index(x)) : Ord.lte(row.id, index(x)), row.ok),
    )
  const both = Eq.is(hit(typed.x), hit(free.x))
  expect(Expr.evaluate(both, state(true))).toBe(false)
  expect(Expr.evaluate(both, state(false))).toBe(true)
  const dependencies = (term: typeof both) =>
    Option.getOrThrow(Graph.readsOf(term, State).may).filter(place => place.at(-1) === 'ok')
  expect(dependencies(both)).toHaveLength(2)
  expect(dependencies(Eq.is(hit(typed.x), hit(typed.x)))).toHaveLength(1)
})

const key = (value: Node.Node) => Graph.Dynamic.Key({ field: 'id', value, termRoot: 'state' })

it('keeps positional and order dependencies for both projected keys', () => {
  const found = collector()
  for (const x of [typed.x, free.x]) {
    const value = Path.nodeOf(index(x))
    found.out({ place: ['list', Graph.Dynamic.At({ index: value })], must: true })
    found.out({ place: ['list', Graph.Dynamic.Order({ key: key(value) })], must: true })
  }
  expect(found.reads(Graph.Root.State).must).toHaveLength(4)
})

it('requires every projected write key to miss before skipping the read', () => {
  const place = (value: Node.Node) => ['list', key(value), 'ok']
  const writes = [place(Path.nodeOf(index(typed.x))), place(Path.nodeOf(index(free.x)))]
  for (const id of [0, 1, 2]) {
    const guard = Option.getOrThrow(
      regionGuard(
        { root: Graph.Root.State, must: writes, may: [] },
        { root: Graph.Root.State, must: [place(Path.nodeOf(Expr.lit(id)))], may: Option.some([]) },
      ),
    )
    expect(Expr.evaluate(Expr.fromNode(guard.when), { state: state(true) })).toBe(id === 2)
    expect(guard.writeKeys).toHaveLength(2)
  }
})
