import { Arr, Bool, Eq, Expr, Node, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { fieldsOf } from '../src/abstract/fields.js'
import { invariantUnder } from '../src/abstract/invariant.js'
import { countBounds, countOfWritten } from '../src/abstract/lists.js'
import { AbstractState } from '../src/abstract/state.js'

const Env = Schema.Struct({
  x: Schema.Struct({ v: Schema.Option(Schema.Int) }),
  rows: Schema.Array(Schema.Int),
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
})
const typed = Path.from(Env)
const free = Path.of<typeof Env.Type>()
const env = { x: { v: Option.some(1) }, rows: [1], n: 3 }

describe('abstract facts are about a read', () => {
  it('keeps the feasible inequality of two projections and their separate literal facts', () => {
    const different = Eq.isNot(typed.x, free.x)
    const same = Eq.is(typed.x, free.x)
    expect(Expr.eval(different, env)).toBe(true)
    const source = Abstract.facts(Env, { assume: [different] })
    expect(Verdict.isTrue(source.decide(Expr.lit(false).node))).toBe(false)
    expect(Verdict.isTrue(source.decide(same.node))).toBe(false)

    const readsOne = (path: typeof free.x) => Eq.is(Expr.fromNode(path.node), { v: 1 })
    expect(Expr.eval(readsOne(free.x), env)).toBe(true)
    expect(Expr.eval(readsOne(typed.x), env)).toBe(false)
    const known = Abstract.facts(Env, { assume: [readsOne(free.x), Eq.is(typed.x, typed.x)] })
    expect(Verdict.isTrue(known.decide(readsOne(free.x).node))).toBe(true)
    expect(Verdict.isTrue(known.decide(readsOne(typed.x).node))).toBe(false)
    expect(Verdict.isTrue(known.decide(same.node))).toBe(false)
  })

  it('retains numeric field bounds and aliases of a supported scalar', () => {
    const facts = Abstract.facts(Env, { assume: [Eq.is(typed.n, 3)] })
    expect(facts.constant?.(free.n.node)).toMatchObject({ value: { value: 3 } })
    expect(Verdict.isTrue(Abstract.facts(Env).decide(Ord.gte(typed.n, 1).node))).toBe(true)
  })

  it('offers a whole-record assumption to replay at the matching storage place', () => {
    const row = Schema.Struct({ x: Schema.Struct({ n: Schema.Int }) })
    const when = Eq.is(Path.from(row).x, { n: 73 })
    const result = invariantUnder(row, Expr.lit(false), [when.node])
    expect(result).toEqual(Verdict.False(Option.some({ 'x.n': 73 })))
  })

  it('does not give the field interval to a path skipping an enclosing Option', () => {
    const wrapped = Schema.Struct({ parent: Schema.Option(Env) })
    const exact = Node.Path({
      segments: ['parent', 'n'],
      forms: ['exact', 'exact', 'exact'],
      ast: Option.some(Schema.Int.ast),
    })
    const score = Expr.fromNode<typeof wrapped.Type, number | null>(exact)
    expect(Expr.eval(score, { parent: Option.some(env) })).toBeNull()
    const source = Abstract.facts(wrapped, { assume: [Eq.is(Path.from(wrapped).parent.n, 3)] })
    expect(source.constant?.(score.node)).toEqual(Option.none())
    expect(Verdict.isTrue(source.decide(Ord.gte(score, 1).node))).toBe(false)
  })

  it('keeps a refusal visible under a presence test even where the other disjunct holds', () => {
    const row = Schema.Struct({ flag: Schema.Option(Schema.Boolean) })
    const flag = Expr.fromNode(
      Node.Path({
        segments: ['flag'],
        forms: ['exact', 'value'],
        ast: Option.none(),
      }),
    )
    const goal = Bool.or(true, Opt.isNone(flag))
    expect(Result.isFailure(Expr.evalResult(goal, { flag: Option.some(true) }))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkInvariant(row, goal))).toBe(true)
    expect(
      Verdict.isTrue(Abstract.checkInvariant(row, Bool.or(true, Opt.isNone(Path.from(row).flag)))),
    ).toBe(true)
  })

  it('registers each computed count and grants the append law only to the written read', () => {
    const a = Arr.count(typed.rows)
    const b = Arr.count(free.rows)
    const state = new AbstractState([a.node, b.node], fieldsOf([[[], Env]]))
    expect(Option.isSome(state.varOf(a.node))).toBe(true)
    expect(Option.isSome(state.varOf(b.node))).toBe(true)
    expect(state.varOf(a.node)).not.toEqual(state.varOf(b.node))
    const append = (path: typeof free.rows) =>
      Node.Call({ op: Arr.appendOp, args: [path.node, Expr.lit(2).node] })
    const written = new Set([Node.termKey(append(typed.rows))])
    const extension = (path: typeof free.rows) => countOfWritten(append(path), written)
    expect(Node.key(extension(typed.rows))).not.toBe(Node.key(extension(free.rows)))
    const inserted = (path: typeof free.rows) =>
      countBounds(
        countOfWritten(
          Node.If({
            cond: Expr.lit(false).node,
            then: typed.rows.node,
            otherwise: append(path),
          }),
        ),
      )
    expect(Option.isSome(inserted(typed.rows))).toBe(true)
    expect(inserted(free.rows)).toEqual(Option.none())
  })
})
