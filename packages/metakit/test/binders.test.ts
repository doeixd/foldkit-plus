/**
 * Decision 41 / W3 step B3(b): a fold holds a binder and its body's reads of
 * the element name that binder, not a field of the environment.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { evalNode, residualizeNode } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'

const Item = Schema.Struct({ q: Schema.Int })
const Env = Schema.Struct({
  each: Schema.Int,
  'each#1': Schema.Int,
  xs: Schema.Array(Item),
  ys: Schema.Array(Item),
})
const $ = Path.from(Env)

const env = { each: 1, 'each#1': 5, xs: [{ q: 2 }, { q: 6 }], ys: [{ q: 3 }] }

describe('a field named each', () => {
  it('is read as the field, inside one fold and two', () => {
    const outer = Arr.any($.xs, x => Ord.gt(x.q, $.each))
    expect(Expr.eval(outer, env)).toBe(true)
    expect(Expr.eval(outer, { ...env, each: 9 })).toBe(false)
    const nested = Arr.every($.xs, () => Arr.any($.ys, y => Ord.lt(y.q, $['each#1'])))
    expect(Expr.eval(nested, env)).toBe(true)
    expect(Expr.eval(nested, { ...env, 'each#1': 2 })).toBe(false)
    expect(Verdict.isTrue(Expr.judge(nested, env))).toBe(true)
  })
})

describe('Node.key', () => {
  it('is one key for two equal folds built apart, one of them inside another fold', () => {
    const alone = Arr.any($.ys, y => Ord.gt(y.q, 0))
    let inside: Expr.Expr<never, unknown> | undefined
    Arr.any($.xs, () => {
      inside = Arr.any($.ys, y => Ord.gt(y.q, 0))
      return true
    })
    expect(Node.key(Path.nodeOf(inside!))).toBe(Node.key(Path.nodeOf(alone)))
    expect(Node.key(Path.nodeOf(alone))).toBe('rows.any($["ys"];ord.gt(^0["q"],number:0);;)')
  })

  it('writes a fold inside another as the same key it has alone', () => {
    const outer = Arr.every($.xs, x =>
      Bool.and(
        Ord.gt(x.q, 0),
        Arr.any($.ys, y => Ord.gt(y.q, 0)),
      ),
    )
    const alone = Arr.any($.ys, y => Ord.gt(y.q, 0))
    expect(Node.key(Path.nodeOf(outer))).toContain(Node.key(Path.nodeOf(alone)))
    const crossing = Arr.every($.xs, x => Arr.any($.ys, y => Ord.gt(y.q, x.q)))
    expect(Node.key(Path.nodeOf(crossing))).toContain('ord.gt(^0["q"],^1["q"])')
  })
})

describe('a read of the element outside its fold', () => {
  it('is refused where it is used, naming the fold and the read', () => {
    let leaked: Path.PathAccessor<unknown, { readonly q: number }> | undefined
    Arr.any($.xs, x => {
      leaked = x
      return true
    })
    expect(() => Ord.gt(leaked!.q, 1)).toThrow(/Arr\.any: "element\.q" reads the element/)
  })

  it('is refused by the definition that keeps a term carrying it', () => {
    let term: Expr.Expr<unknown, boolean | null> | undefined
    Arr.any($.xs, x => {
      term = Ord.gt(x.q, 1)
      return true
    })
    expect(Option.isSome(Node.unbound(Path.nodeOf(term!)))).toBe(true)
    expect(() => Fn.make({ n: Schema.Int }, () => term!)).toThrow(/fold body it is not inside/)
    expect(() =>
      Transition.make({
        state: Env,
        input: Schema.Struct({}),
        when: () => term!,
        apply: () => [],
      }),
    ).toThrow(/its guard reads the element of a body it is not inside/)
    expect(() => evalNode(Path.nodeOf(term!), env)).toThrow(
      /outside the fold or write that binds it/,
    )
    expect(() => Expr.judge(term!, env)).toThrow(/outside the fold or write that binds it/)
  })

  it('leaves a closed fold free to be used anywhere', () => {
    expect(Node.unbound(Path.nodeOf(Arr.any($.xs, x => Ord.gt(x.q, 1))))).toEqual(Option.none())
  })
})

describe('a prebuilt term placed in a body', () => {
  const xs = [{ q: 1 }, { q: 2 }, { q: 3 }]

  it('keeps its own binding: a fold over the same list inside another', () => {
    const prebuilt = Arr.count($.xs, y => Ord.gt(y.q, 1))
    const outer = Arr.count($.xs, x => Ord.gt(x.q, prebuilt))
    // `prebuilt` is 2; were its element the outer one, it would be 0 or 1 by element.
    expect(Expr.eval(outer, { ...env, xs })).toBe(1)
    expect(Verdict.isTrue(Expr.judge(Eq.is(outer, 1), { ...env, xs }))).toBe(true)
    expect(residualizeNode(Path.nodeOf(outer), { ...env, xs })).toEqual(Node.Lit({ value: 1 }))
  })

  it('keeps its own binding through a function called inside its own fold', () => {
    const above = Fn.make({ list: Schema.Array(Item), t: Schema.Int }, ({ list, t }) =>
      Arr.count(list, y => Ord.gt(y.q, t)),
    )
    const twice = above.bare({ list: $.xs, t: above.bare({ list: $.xs, t: 0 }) })
    expect(Expr.eval(twice, { ...env, xs })).toBe(0)
    expect(Expr.eval(twice, { ...env, xs: [{ q: 1 }, { q: 4 }] })).toBe(1)
    const crossing = Arr.any($.xs, x => Ord.gt(above.bare({ list: $.ys, t: x.q }), 0))
    expect(Expr.eval(crossing, env)).toBe(true)
    expect(Expr.eval(crossing, { ...env, ys: [{ q: 1 }] })).toBe(false)
    expect(Result.isSuccess(Expr.evalResult(crossing, env))).toBe(true)
  })
})
