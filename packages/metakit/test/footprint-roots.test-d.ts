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
    expectTypeOf(Graph.readsOf(overState, S)).toEqualTypeOf<Graph.Reads<'state'>>()
    expectTypeOf(Graph.readsOf(overEnv, { state: S })).toEqualTypeOf<Graph.Reads<'env'>>()
  })

  it('accepts two sides of one root', () => {
    const footprint = Transition.footprint(Bump)
    const inState = Graph.ofState(footprint)
    expectTypeOf(
      Graph.disjoint(inState.writes, Graph.readsOf(overState, S)),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(
      Graph.disjoint(footprint.writes, Graph.readsOf(overEnv, { state: S })),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(
      Graph.writesOverlapReads(inState.writes, Graph.readsOf(overState, S)),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(Graph.access(inState.reads, p.n, S)).toEqualTypeOf<Graph.Access>()
    expectTypeOf(
      Graph.access(footprint.reads, Path.forEnv({ state: S }).state.n, { state: S }),
    ).toEqualTypeOf<Graph.Access>()
  })

  it('rejects writes of the environment against reads of the state, on the call', () => {
    const footprint = Transition.footprint(Bump)
    const reads = Graph.readsOf(overState, S)
    const call = () => {
      // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
      Graph.disjoint(footprint.writes, reads)
    }
    expectTypeOf(call).toBeFunction()
  })

  it('rejects reads of the environment against writes of the state', () => {
    const writes = Graph.ofState(Transition.footprint(Bump)).writes
    const reads = Graph.readsOf(overEnv, { state: S })
    const call = () => {
      // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
      Graph.writesOverlapReads(writes, reads)
    }
    expectTypeOf(call).toBeFunction()
  })

  it('rejects an expression read over what it was not built over', () => {
    const call = () => {
      // @ts-expect-error an expression over the environment is not one over the state
      Graph.readsOf(overEnv, S)
    }
    const other = () => {
      // @ts-expect-error an expression over the state is not one over its environment
      Graph.readsOf(overState, { state: S })
    }
    const narrower = () => {
      const overInput = Expr.in({ state: S, input: S }, ({ input }) => input.n)
      // @ts-expect-error the record does not hold the input the expression reads
      Graph.readsOf(overInput, { state: S })
    }
    expectTypeOf(call).toBeFunction()
    expectTypeOf(other).toBeFunction()
    expectTypeOf(narrower).toBeFunction()
  })

  it('rejects a path of the other root in Graph.access', () => {
    const reads = Graph.ofState(Transition.footprint(Bump)).reads
    const call = () => {
      // @ts-expect-error a path over the state is not one over its environment
      Graph.access(reads, p.n, { state: S })
    }
    const mixed = () => {
      // @ts-expect-error the reads are rooted at the environment, the path at the state
      Graph.access(Transition.footprint(Bump).reads, p.n, S)
    }
    expectTypeOf(call).toBeFunction()
    expectTypeOf(mixed).toBeFunction()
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
