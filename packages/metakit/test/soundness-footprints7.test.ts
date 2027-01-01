/**
 * Seventh footprint soundness pass, H1: `Graph.disjoint(Transition.footprint(t).writes, Graph.readsOf(P))`
 * answered `true` for a write that changes `P` when `P` is an expression over the state, because the
 * writes were rooted at the environment (`['state', 'n']`) and the reads at the state (`['n']`), and a
 * place carries no root. Reads, writes and footprints now carry the root and are compared only when
 * it is the same: `Graph.ofState` is the one way to change it.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import { evalNode } from '../src/ops/eval.js'
import { readsAt, writesAt } from './footprintRoots.js'

const S = Schema.Struct({ n: Schema.Int, m: Schema.Int })
const p = Path.from(S)
const Bump = Transition.make({
  state: S,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})
const overN = Num.add(p.n, 0)
const overM = Num.add(p.m, 0)
const before = { n: 1, m: 0 }
const footprint = Transition.footprint(Bump)

describe('H1: a write is compared with a read only when they share a root', () => {
  it('finds the write that changes an expression over the state', () => {
    const after = Result.getOrThrow(Transition.step(Bump, before, {})).state
    expect(evalNode(Path.nodeOf(overN), before)).toBe(1)
    expect(evalNode(Path.nodeOf(overN), after)).toBe(2)
    const writes = Graph.ofState(footprint).writes
    expect(Graph.disjoint(writes, Graph.readsOf(overN, S))).toBe(false)
    expect(Graph.disjoint(writes, Graph.readsOf(overM, S))).toBe(true)
    expect(Graph.writesOverlapReads(writes, Graph.readsOf(overN, S))).toBe(true)
    expect(Graph.writesOverlapReads(writes, Graph.readsOf(overM, S))).toBe(false)
  })

  it('finds it for an expression over the environment too', () => {
    const env = Expr.in({ state: S }, ({ state }) => Num.add(state.n, 0))
    const other = Expr.in({ state: S }, ({ state }) => Num.add(state.m, 0))
    expect(Graph.disjoint(footprint.writes, Graph.readsOf(env, { state: S }))).toBe(false)
    expect(Graph.disjoint(footprint.writes, Graph.readsOf(other, { state: S }))).toBe(true)
  })

  it('refuses a write rooted at the environment against a read rooted at the state', () => {
    const reads = Graph.readsOf(overN, S)
    // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
    expect(() => Graph.disjoint(footprint.writes, reads)).toThrow(/Graph\.ofState/)
    // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
    expect(() => Graph.writesOverlapReads(footprint.writes, reads)).toThrow(/Graph\.ofState/)
  })

  it('refuses the other way round', () => {
    const reads = Graph.readsOf(
      Expr.in({ state: S }, ({ state }) => state.n),
      { state: S },
    )
    const writes = Graph.ofState(footprint).writes
    // @ts-expect-error rooted differently: convert the footprint with Graph.ofState first
    expect(() => Graph.disjoint(writes, reads)).toThrow(/rooted at "state" and the reads at "env"/)
  })

  it('refuses a path of the other root in Graph.access', () => {
    const reads = Graph.ofState(footprint).reads
    expect(Graph.access(reads, p.n, S)._tag).toBe('Must')
    const envPath = Path.forEnv({ state: S }).state.n
    // @ts-expect-error the path is relative to the environment, the reads to the state
    expect(() => Graph.access(reads, envPath, { state: S })).toThrow(/Graph\.access/)
  })

  it('refuses a value built without the types, whose root is missing or wrong', () => {
    const reads = Graph.readsOf(overN, S)
    // @ts-expect-error a place carries no root, so a bare Writes names none
    expect(() => Graph.disjoint({ must: [['n']], may: [] }, reads)).toThrow(/Graph\.disjoint/)
    const written = { root: 'state', must: [['n']], may: [] }
    // @ts-expect-error a string that is neither root
    expect(() => Graph.disjoint({ ...written, root: 'model' }, reads)).toThrow(/Graph\.disjoint/)
  })

  it('answers for hand-written writes and reads that name the same root', () => {
    const reads = readsAt(Graph.Root.State, Option.some([['n']]))
    expect(Graph.disjoint(writesAt(Graph.Root.State, ['n']), reads)).toBe(false)
    expect(Graph.disjoint(writesAt(Graph.Root.State, ['m']), reads)).toBe(true)
  })

  it('names its root on a footprint, and ofState is the one way to change it', () => {
    expect(footprint.reads.root).toBe(Graph.Root.Env)
    expect(footprint.writes.root).toBe(Graph.Root.Env)
    const inState = Graph.ofState(footprint)
    expect(inState.reads.root).toBe(Graph.Root.State)
    expect(inState.writes.root).toBe(Graph.Root.State)
    expect(inState.writes.must).toEqual([['n']])
    expect(Graph.ofState(inState)).toEqual(inState)
  })

  it('carries a root per call, so one walk read at two roots keeps both', () => {
    const raw = Expr.fromNode<unknown, number>(
      Path.nodeOf(Path.make<unknown, number>(['state', 'n'])),
    )
    const Wrapper = Schema.Struct({ state: S })
    expect(Graph.readsOf(raw, Wrapper).root).toBe(Graph.Root.State)
    expect(Graph.readsOf(raw, { state: S }).root).toBe(Graph.Root.Env)
    expect(Graph.readsOf(raw, Wrapper).root).toBe(Graph.Root.State)
  })
})
