/**
 * Eighth footprint soundness pass, M1: the root handed to `Graph.readsOf` and `Graph.access` was a
 * label the caller stated and nothing checked, so an expression over the environment read as one over
 * the state answered `Graph.disjoint = true` for a write that changed it. Both now take what the
 * expression or path was built over, the Schema of `Path.from` or the record of `Expr.in`; its type
 * must be the expression's environment, and each read the expression makes must start where that
 * Schema or record says, or the call refuses.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import { evalNode } from '../src/ops/eval.js'

const S = Schema.Struct({ n: Schema.Int, m: Schema.Int })
const p = Path.from(S)
const Bump = Transition.make({
  state: S,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})
const footprint = Transition.footprint(Bump)
const inState = Graph.ofState(footprint)
const overEnv = Expr.in({ state: S }, ({ state }) => Num.add(state.n, 0))
const overState = Num.add(p.n, 0)

describe('M1: the root of an expression is what it was built over, and is checked', () => {
  it('reads an expression at the root of what it was built over', () => {
    expect(Graph.readsOf(overState, S).root).toBe(Graph.Root.State)
    expect(Graph.readsOf(overEnv, { state: S }).root).toBe(Graph.Root.Env)
    expect(Graph.disjoint(inState.writes, Graph.readsOf(overState, S))).toBe(false)
    expect(Graph.disjoint(footprint.writes, Graph.readsOf(overEnv, { state: S }))).toBe(false)
  })

  it('refuses an expression over the environment read as one over the state (the probe)', () => {
    const after = Result.getOrThrow(Transition.step(Bump, { n: 1, m: 0 }, {})).state
    expect(evalNode(Path.nodeOf(overEnv), { state: { n: 1, m: 0 } })).toBe(1)
    expect(evalNode(Path.nodeOf(overEnv), { state: after })).toBe(2)
    // @ts-expect-error the expression's environment is not the state's type
    expect(() => Graph.readsOf(overEnv, S)).toThrow(/Graph\.readsOf: .*"state\.n"/)
  })

  it('refuses an expression over the state read as one over the environment', () => {
    // @ts-expect-error the state is not an environment of slices
    expect(() => Graph.readsOf(overState, { state: S })).toThrow(/Graph\.readsOf: .*"n"/)
  })

  it('tells a state with a field named state from an environment by the Schema each read was built from', () => {
    const Inner = Schema.Struct({ n: Schema.Int })
    const Outer = Schema.Struct({ state: Inner, n: Schema.Int })
    const overInnerEnv = Expr.in({ state: Inner }, ({ state }) => state.n)
    // An Outer holds an Inner at `state`, so the expression is one over Outer, and reads Outer's `state.n`.
    expect(Graph.readsOf(overInnerEnv, Outer).must).toEqual([['state', 'n']])
    // Where the label alone was ambiguous: Outer's own `n` is not what `state.n` reads.
    const Lookalike = Schema.Struct({ state: Schema.Struct({ n: Schema.Int }), n: Schema.Int })
    expect(() => Graph.readsOf(overInnerEnv, Lookalike)).toThrow(/Graph\.readsOf: .*"state\.n"/)
    const overOuter = Path.from(Outer).state.n
    expect(Graph.readsOf(overOuter, Outer).must).toEqual([['state', 'n']])
    // @ts-expect-error a path over Outer is not one over an environment whose state is Outer
    expect(() => Graph.readsOf(overOuter, { state: Outer })).toThrow(/Graph\.readsOf/)
  })

  it('refuses a read built from another Schema whose places only look alike', () => {
    const Inner = Schema.Struct({ n: Schema.Int })
    const Outer = Schema.Struct({ state: Inner, n: Schema.Int })
    // A hand-built environment: its `state.n` is Outer's `n`, not Outer's `state.n`.
    const EnvStruct = Schema.Struct({ state: Outer })
    // @ts-expect-error an expression over the environment is not one over the state
    expect(() => Graph.readsOf(Path.from(EnvStruct).state.n, Outer)).toThrow(/Graph\.readsOf/)
    // A part of the state named `state` is not the environment's `state` slice.
    const lifted = Expr.lift(Path.from(Outer).state, Num.add(Path.from(Inner).n, 1))
    // @ts-expect-error an expression over the state is not one over its environment
    expect(() => Graph.readsOf(lifted, { state: Outer })).toThrow(/Graph\.readsOf/)
    expect(Graph.readsOf(lifted, Outer).must).toEqual([['state', 'n']])
  })

  it('reads an expression lifted into a part of the state at the outer root', () => {
    const Inner = Schema.Struct({ n: Schema.Int })
    const Outer = Schema.Struct({ child: Inner })
    const lifted = Expr.lift(Path.from(Outer).child, Num.add(Path.from(Inner).n, 1))
    expect(Graph.readsOf(lifted, Outer).must).toEqual([['child', 'n']])
    // @ts-expect-error the lifted expression is over the outer state
    expect(() => Graph.readsOf(lifted, Inner)).toThrow(/Graph\.readsOf/)
  })

  it('checks a read with no Schema by its first field, and an opaque term by what it declares', () => {
    const raw = Expr.fromNode<unknown, number>(
      Path.nodeOf(Path.make<unknown, number>(['state', 'n'])),
    )
    expect(() => Graph.readsOf(raw, S)).toThrow(/Graph\.readsOf/)
    expect(Graph.readsOf(raw, { state: S }).must).toEqual([['state', 'n']])
    const U = Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('A'), a: Schema.Int }),
      Schema.Struct({ _tag: Schema.Literal('B'), b: Schema.Int }),
    ])
    const ofB = Expr.fromNode<unknown, number>(Path.nodeOf(Path.make<unknown, number>(['b'])))
    expect(Graph.readsOf(ofB, U).must).toEqual([['b']])
    const declared = Expr.opaque({ name: 'declared', reads: [p.m] }, () => 1)
    expect(Graph.readsOf(declared, S).may).toEqual(Option.some([['m']]))
    // @ts-expect-error the opaque term declares reads of the state
    expect(() => Graph.readsOf(declared, { state: S })).toThrow(/Graph\.readsOf/)
  })

  it('checks a read under a fold, a branch and a match', () => {
    const L = Schema.Struct({
      rows: Schema.Array(Schema.Struct({ q: Schema.Int })),
      n: Schema.Int,
      mode: Schema.Literals(['a', 'b']),
    })
    const env = Path.forEnv({ state: L }).state
    const $ = Path.from(L)
    const terms = [
      Arr.count(env.rows, row => Ord.gt(row.q, 0)),
      Arr.count($.rows, row => Ord.gt(row.q, env.n)),
      Expr.when(Ord.gt($.n, 0), { then: env.n, else: 0 }),
      Expr.match($.mode, { a: env.n, b: 0 }),
    ]
    for (const term of terms) {
      const untyped = Expr.fromNode<unknown, unknown>(Path.nodeOf(term))
      expect(() => Graph.readsOf(untyped, L)).toThrow(/Graph\.readsOf/)
    }
  })

  it('checks the path handed to Graph.access the same way', () => {
    expect(Graph.access(inState.reads, p.n, S)._tag).toBe('Must')
    const envPath = Path.forEnv({ state: S }).state.n
    expect(Graph.access(footprint.reads, envPath, { state: S })._tag).toBe('Must')
    // @ts-expect-error the path is over the environment, the Schema is the state's
    expect(() => Graph.access(inState.reads, envPath, S)).toThrow(/Graph\.access/)
  })

  it('keeps one walk per expression for both roots', () => {
    const raw = Expr.fromNode<unknown, number>(Path.nodeOf(Path.make<unknown, number>(['n'])))
    expect(Graph.readsOf(raw, S).root).toBe(Graph.Root.State)
    expect(() => Graph.readsOf(raw, { state: S })).toThrow(/Graph\.readsOf/)
    expect(Graph.readsOf(raw, S).must).toEqual([['n']])
  })
})
