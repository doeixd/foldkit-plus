import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'

const S = Schema.Struct({ n: Schema.Int })
const p = Path.from(S)
const Bump = Transition.make({
  state: S,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})
const overState = Num.add(p.n, 0)
const overEnv = Expr.in({ state: S }, ({ state }) => state.n)

describe('footprint roots', () => {
  it('types each side by the root its places are relative to, with no annotation', () => {
    const footprint = Transition.footprint(Bump)
    expectTypeOf(footprint.writes.root).toEqualTypeOf<'env'>()
    expectTypeOf(footprint.reads.root).toEqualTypeOf<'env'>()
    expectTypeOf(Graph.ofState(footprint).writes.root).toEqualTypeOf<'state'>()
    expectTypeOf(Graph.readsOf(overState, Graph.Root.State)).toEqualTypeOf<Graph.Reads<'state'>>()
    expectTypeOf(Graph.readsOf(overEnv, Graph.Root.Env)).toEqualTypeOf<Graph.Reads<'env'>>()
  })

  it('accepts two sides of one root', () => {
    const footprint = Transition.footprint(Bump)
    const inState = Graph.ofState(footprint)
    expectTypeOf(
      Graph.disjoint(inState.writes, Graph.readsOf(overState, Graph.Root.State)),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(
      Graph.disjoint(footprint.writes, Graph.readsOf(overEnv, Graph.Root.Env)),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(
      Graph.writesOverlapReads(inState.writes, Graph.readsOf(overState, Graph.Root.State)),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(Graph.access(inState.reads, p.n, Graph.Root.State)).toEqualTypeOf<Graph.Access>()
  })

  it('rejects writes of the environment against reads of the state, on the call', () => {
    const footprint = Transition.footprint(Bump)
    const reads = Graph.readsOf(overState, Graph.Root.State)
    const call = () => {
      // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
      Graph.disjoint(footprint.writes, reads)
    }
    expectTypeOf(call).toBeFunction()
  })

  it('rejects reads of the environment against writes of the state', () => {
    const writes = Graph.ofState(Transition.footprint(Bump)).writes
    const reads = Graph.readsOf(overEnv, Graph.Root.Env)
    const call = () => {
      // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
      Graph.writesOverlapReads(writes, reads)
    }
    expectTypeOf(call).toBeFunction()
  })

  it('rejects a path of the other root in Graph.access', () => {
    const reads = Graph.ofState(Transition.footprint(Bump)).reads
    const call = () => {
      // @ts-expect-error the root of the path must be the root of the reads
      Graph.access(reads, p.n, Graph.Root.Env)
    }
    expectTypeOf(call).toBeFunction()
  })

  it('has no way to convert reads or writes to the environment, so ofState does not take them', () => {
    const inState = Graph.ofState(Transition.footprint(Bump))
    expectTypeOf(Graph.ofState(inState)).toEqualTypeOf<Graph.Footprint<'state'>>()
    const call = () => {
      // @ts-expect-error a bare reads names no footprint to convert
      Graph.ofState(inState.reads)
    }
    expectTypeOf(call).toBeFunction()
  })
})
