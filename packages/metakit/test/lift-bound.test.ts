import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { NodeKey } from '../src/term.js'
import * as Artifact from '../src/artifact.js'
import * as Graph from '../src/graph.js'
import { Arr, Eq, Expr, Path, Verdict } from '../src/index.js'

const Row = Schema.Struct({ id: Schema.Int })
const Group = Schema.Struct({
  id: Schema.Int,
  opt: Schema.Option(Schema.Int),
  rows: Schema.Array(Row),
})
const Root = Schema.Struct({ id: Schema.Int, groups: Schema.Array(Group) })
const root = Path.forSchema(Root)
const group = Path.forSchema(Group)
const sample = (id: number, opt = Option.some(7)) => ({
  id: 5,
  groups: [{ id: 7, opt, rows: [{ id }] }],
})

const decoded = async (term: Expr.Expr<typeof Root.Type, boolean>) => {
  const wire: unknown = JSON.parse(
    JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))),
  )
  return Effect.runPromise(Artifact.decodeForSchema(wire, { schema: Root, result: Schema.Boolean }))
}

it('a lifted root reads the bound Option where it is held', async () => {
  const identity = Path.forSchema(Schema.NullOr(Schema.Int))
  const term = Arr.any(root.groups, each => Eq.is(Expr.lift(each.opt, identity), 7))
  expect(Expr.reads(term)).toEqual(Option.some([['groups', '*', 'opt']]))
  for (const expr of [term, await decoded(term)]) {
    expect(Expr.evaluate(expr, sample(5))).toBe(true)
    expect(Expr.evaluate(expr, sample(5, Option.some(3)))).toBe(false)
  }
})

it('a nested fold keeps its own binder and lifts free reads to the enclosing row', async () => {
  const matching = Arr.any(group.rows, row => Eq.is(group.id, row.id))
  const term = Arr.any(root.groups, each => Expr.lift(each, matching))
  expect(Expr.reads(term)).toEqual(
    Option.some([
      ['groups', '*', 'id'],
      ['groups', '*', 'rows', '*', 'id'],
    ]),
  )
  for (const expr of [term, await decoded(term)]) {
    expect(Expr.evaluate(expr, sample(7))).toBe(true)
    expect(Expr.evaluate(expr, sample(5))).toBe(false)
  }
})

it('a body cannot capture its row in an opaque callback', () => {
  const predicate = Expr.opaque({ name: 'chosen', reads: [group.id] }, env => env.id === 7)
  expect(() =>
    Arr.any(root.groups, each => {
      Expr.lift(each, predicate)
      return Eq.is(each.id, 7)
    }),
  ).toThrow(/Expr.lift.*opaque.*chosen/)
})

it('an unbounded opaque lift still reads everything and stays undecided', () => {
  const SchemaWithGroup = Schema.Struct({ group: Group })
  const predicate = Expr.opaque({}, (env: typeof Group.Type) => env.id === 7)
  const term = Expr.lift(Path.forSchema(SchemaWithGroup).group, predicate)
  const input = { group: sample(5).groups[0]! }
  expect(Expr.evaluate(term, input)).toBe(true)
  expect(Expr.reads(term)).toEqual(Option.none())
  expect(Graph.readsOf(term, SchemaWithGroup).may).toEqual(Option.none())
  expect(Verdict.isUnknown(Expr.judge(term, input))).toBe(true)
})

it('a forged lifting place cannot supply a path node', () => {
  const fake = {
    get [NodeKey]() {
      throw new Error('read forged node')
    },
  }
  expect(() => Reflect.apply(Expr.lift, undefined, [fake, group.id])).toThrow(/a path this copy/)
})
