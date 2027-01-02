import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Transition as T, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Graph from '@doeixd/metakit/graph'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'
import { keptExecutable } from '../src/keptHash.js'
import { PACKAGE_VERSION } from '../src/packageVersion.js'
import { settleWalk } from '../src/pairsWalk.js'
import type { ObservedWrite } from '../src/transitionObserveSchema.js'

const profile = Language.safeIntK3
const EmptyInput = Schema.Struct({})

const loadTransition = async <S, I, E, Sup>(
  transition: T.Transition<S, I, E, Sup>,
  operators: ReadonlyArray<Parameters<typeof Interpreter.load>[1][number]> = [],
) => {
  const encoded = await Effect.runPromise(Artifact.encodeLoadable(transition, { profile }))
  return Result.getOrThrow(Interpreter.load(structuredClone(encoded), operators))
}

const valueOf = <A>(outcome: Kept.KeptOutcome<A>): A => {
  if (outcome._tag !== 'Value') throw new Error(`expected Value, got ${outcome._tag}`)
  return outcome.value
}

const reasonOf = (outcome: Kept.KeptOutcome<unknown>): string => {
  if (outcome._tag !== 'Refused') throw new Error(`expected Refused, got ${outcome._tag}`)
  return outcome.refusal.reason
}

describe('H1 & H2: Pairs recorded state admission conservatism and evidence identity', () => {
  const Wide = Schema.Struct({ x: Schema.Int, y: Schema.Boolean })
  const ZeroX = Schema.Struct({
    x: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(0)),
    y: Schema.Boolean,
  })
  const Wrap = Schema.Struct({ child: Wide })
  const Ping = Schema.Struct({ _tag: Schema.Literal('Ping') })

  it('H1: returns Unknown and keeps disjoint pairs for loaded, live/loaded, rebound, lifted, emit-only, and no-op arms', async () => {
    const liveA = T.make({
      state: Wide,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.x, 1)],
    })
    const liveB = T.make({
      state: ZeroX,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.y, true)],
    })
    const liveEmit = T.make({
      state: ZeroX,
      input: EmptyInput,
      apply: () => [],
      emits: () => [T.emit('Ping', {})],
    })
    const liveNoop = T.make({
      state: ZeroX,
      input: EmptyInput,
      apply: () => [],
    })

    const loadedA = await loadTransition(liveA)
    const loadedB = await loadTransition(liveB)
    const loadedEmit = await loadTransition(liveEmit)
    const loadedNoop = await loadTransition(liveNoop)

    // Verify runtime non-commutativity on { x: 0, y: false }: A -> B refuses B, B -> A succeeds.
    const start = { x: 0, y: false }
    const afterA = Result.getOrThrow(T.step(loadedA, start, {})).state
    expect(Result.isFailure(T.step(loadedB, afterA, {}))).toBe(true)
    const afterB = Result.getOrThrow(T.step(loadedB, start, {})).state
    expect(Result.getOrThrow(T.step(loadedA, afterB, {})).state).toEqual({ x: 1, y: true })

    // Loaded vs loaded, loaded vs live, write-only vs emit-only, write-only vs no-op.
    expect(Pairs.commutes(loadedA, loadedB)._tag).toBe('Unknown')
    expect(Pairs.commutes(liveA, loadedB)._tag).toBe('Unknown')
    expect(Pairs.commutes(loadedA, loadedEmit)._tag).toBe('Unknown')
    expect(Pairs.commutes(loadedA, loadedNoop)._tag).toBe('Unknown')

    // Rebound loaded arms under a wide Machine.make still carry recorded admission.
    const machine = Machine.make({
      state: Wide,
      transitions: { A: loadedA, B: loadedB, Emit: loadedEmit, Noop: loadedNoop },
    })
    expect(Pairs.commutes(machine.transitions.A, machine.transitions.B)._tag).toBe('Unknown')
    const listed = Pairs.pairs(machine)
    const names = listed.map(p => p.name)
    expect(names).toContain('A/B')
    expect(names).toContain('A/Emit')
    expect(names).toContain('A/Noop')
    expect(Pairs.owed(machine).map(o => o.name)).toContain('A/B')

    const declared = Pairs.declare(machine, { owner: 'audit' })
    expect(declared.owed.map(o => o.name)).toContain('A/B')
    expect(declared.decided.map(d => d.name)).not.toContain('A/B')

    // Settling walks A/B and catches the order-dependent admission failure as Broken.
    const settled = Pairs.settle(machine, { owner: 'audit', seed: 1, runs: 80, checks: 10 })
    const dischargeAB = settled.discharges.find(d => d.obligation === 'A/B')
    expect(dischargeAB).toBeDefined()
    expect(dischargeAB!.result._tag).toBe('Broken')

    // Lifted loaded arms preserve recorded admission and stay Unknown.
    const liftedA = T.lift(Path.from(Wrap).child, loadedA)
    const liftedB = T.lift(Path.from(Wrap).child, loadedB)
    expect(Pairs.commutes(liftedA, liftedB)._tag).toBe('Unknown')
    const liftedMachine = Machine.make({
      state: Wrap,
      transitions: { A: liftedA, B: liftedB },
    })
    expect(Pairs.pairs(liftedMachine).map(p => p.name)).toContain('A/B')
  })

  it('H2: pairKeys returns None for transitions with recorded admission and bumps reader to +pairs@7', async () => {
    const liveA = T.make({
      state: Wide,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.x, 1)],
    })
    const liveB1 = T.make({
      state: ZeroX,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.y, true)],
    })
    const liveB2 = T.make({
      state: Wide,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.y, true)],
    })

    const loadedA = await loadTransition(liveA)
    const loadedB1 = await loadTransition(liveB1)
    const loadedB2 = await loadTransition(liveB2)

    const m1 = Machine.make({ state: Wide, transitions: { A: loadedA, B: loadedB1 } })
    expect(Artifact.pairKeys(m1, Pairs.pairs(m1))['A/B']).toEqual(Option.none())

    // Lifted loaded arm also refuses reusable evidence key.
    const liftedB1 = T.lift(Path.from(Wrap).child, loadedB1)
    const liftedLiveA = T.lift(Path.from(Wrap).child, liveA)
    const mLifted = Machine.make({
      state: Wrap,
      transitions: { A: liftedLiveA, B: liftedB1 },
    })
    expect(Artifact.pairKeys(mLifted, Pairs.pairs(mLifted))['A/B']).toEqual(Option.none())

    // Pure live pair still hashes under +pairs@7.
    const liveM = Machine.make({ state: Wide, transitions: { A: liveA, B: liveB2 } })
    const livePairs = Pairs.pairs(liveM)
    // A machine gives an arm its state Schema alone: the loaded check of the input is still
    // beyond the Schemas, so the pairs are the live machine's and none has a key.
    const m2 = Machine.make({ state: Wide, transitions: { A: loadedA, B: loadedB2 } })
    expect(Pairs.pairs(m2).map(p => p.name)).toEqual(livePairs.map(p => p.name))
    expect(Object.values(Artifact.pairKeys(m2, Pairs.pairs(m2)))).toEqual(
      livePairs.map(() => Option.none()),
    )
    // Beside all their Schemas they owe nothing beyond them: the same pairs, under the same keys.
    const beside = (loaded: typeof loadedA) =>
      T.assemble({
        ...loaded,
        stateSchema: Option.some(Wide),
        inputSchema: Option.some(EmptyInput),
        suppliedSchema: liveA.suppliedSchema,
      })
    const m3 = Machine.make({
      state: Wide,
      transitions: { A: beside(loadedA), B: beside(loadedB2) },
    })
    expect(Artifact.pairKeys(m3, Pairs.pairs(m3))).toEqual(Artifact.pairKeys(liveM, livePairs))
    const liveKey = Artifact.pairKeys(liveM, livePairs)['A/A']
    const expected = Effect.runSync(
      Effect.gen(function* () {
        const contract = (yield* Artifact.transitionHashes(liveM.transitions.A)).contract
        return yield* Artifact.evidenceKey({
          fingerprint: contract,
          reader: { id: '@doeixd/metakit/pairs', version: `${PACKAGE_VERSION}+pairs@7` },
          schemaFingerprint: yield* Artifact.schemaFingerprint(Wide),
          assumptions: {
            first: 'A',
            second: 'A',
            other: contract,
            operation: 'commutes',
            evaluation: Expr.EVALUATION_VERSION,
          },
        })
      }),
    )
    expect(liveKey).toEqual(expected)
  })
})

describe('H3: deltasFromObserved structured-key ordering across permutations and end-to-end replay', () => {
  const TupleRow = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, v: Schema.Int })
  const TupleList = Arr.keyed(
    TupleRow,
    Key.by(r => [r.org, r.seq]),
  )

  const StructRow = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, v: Schema.Int })
  const StructList = Arr.keyed(
    StructRow,
    Key.by(r => ({ org: r.org, seq: r.seq })),
  )

  const permutations = (n: number): ReadonlyArray<ReadonlyArray<number>> => {
    const out: Array<ReadonlyArray<number>> = []
    const items = Array.from({ length: n }, (_, i) => i)
    const go = (start: number): void => {
      if (start === n) {
        out.push(items.slice())
        return
      }
      for (let i = start; i < n; i++) {
        ;[items[start], items[i]] = [items[i]!, items[start]!]
        go(start + 1)
        ;[items[start], items[i]] = [items[i]!, items[start]!]
      }
    }
    go(0)
    return out
  }

  it('replays Codex 4-row counterexample [0,1,2,3] -> [3,2,0,1] and all 5,912 permutations of 2..7 structured keys', () => {
    let total = 0
    for (let n = 2; n <= 7; n++) {
      const beforeRows = Array.from({ length: n }, (_, seq) => ({ org: 'acme', seq, v: seq * 10 }))
      const before = Keyed.make(TupleList, beforeRows)
      const perms = permutations(n)
      for (const perm of perms) {
        total++
        const afterRows = perm.map((seq, idx) => ({ org: 'acme', seq, v: idx * 100 }))
        const after = Keyed.make(TupleList, afterRows)
        // Observer emits removals in original order, then insertions in final order.
        const writes: Array<ObservedWrite> = [
          ...beforeRows.map((r): ObservedWrite => ({
            kind: 'keyed-remove',
            path: ['rows'],
            key: { field: TupleList.ast.annotations ? 'org' : 'org', value: [r.org, r.seq] },
          })),
          ...afterRows.map((r, index): ObservedWrite => ({
            kind: 'keyed-insert',
            path: ['rows'],
            key: { field: 'org', value: [r.org, r.seq] },
            index,
            value: r,
          })),
        ]
        const deltas = Kept.deltasFromObserved(['rows'], before, after, writes)
        const replayed = Kept.applyDeltas(before, deltas)
        expect(replayed.toArray()).toEqual(after.toArray())
      }
    }
    expect(total).toBe(5912)
  })

  it('handles mixed insertions, deletions, swaps, disjoint cycles, fixed points, and struct keys', () => {
    const before = Keyed.make(StructList, [
      { org: 'a', seq: 0, v: 0 },
      { org: 'a', seq: 1, v: 1 },
      { org: 'a', seq: 2, v: 2 },
      { org: 'a', seq: 3, v: 3 },
      { org: 'a', seq: 4, v: 4 },
      { org: 'a', seq: 5, v: 5 },
    ])
    // Remove 1, insert 6 at rank 2 and 7 at rank 0, swap 0<->4, keep 2 fixed, move 5 before 3.
    const after = Keyed.make(StructList, [
      { org: 'a', seq: 7, v: 70 },
      { org: 'a', seq: 4, v: 40 },
      { org: 'a', seq: 6, v: 60 },
      { org: 'a', seq: 2, v: 2 },
      { org: 'a', seq: 5, v: 50 },
      { org: 'a', seq: 3, v: 30 },
      { org: 'a', seq: 0, v: 10 },
    ])
    const writes: ReadonlyArray<ObservedWrite> = [
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'org', value: { org: 'a', seq: 1 } } },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'org', value: { org: 'a', seq: 0 } } },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'org', value: { org: 'a', seq: 4 } } },
      { kind: 'keyed-remove', path: ['rows'], key: { field: 'org', value: { org: 'a', seq: 5 } } },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 7 } },
        index: 0,
        value: { org: 'a', seq: 7, v: 70 },
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 4 } },
        index: 1,
        value: { org: 'a', seq: 4, v: 40 },
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 6 } },
        index: 2,
        value: { org: 'a', seq: 6, v: 60 },
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 5 } },
        index: 4,
        value: { org: 'a', seq: 5, v: 50 },
      },
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 0 } },
        index: 6,
        value: { org: 'a', seq: 0, v: 10 },
      },
      {
        kind: 'keyed-field',
        path: ['rows'],
        key: { field: 'org', value: { org: 'a', seq: 3 } },
        field: 'v',
        value: 30,
      },
    ]
    const deltas = Kept.deltasFromObserved(['rows'], before, after, writes)
    expect(Kept.applyDeltas(before, deltas).toArray()).toEqual(after.toArray())
  })

  it('replays end-to-end Machine.stepObserved key-rewriting patch into Kept pipeline cleanly', () => {
    const State = Schema.Struct({ rows: TupleList })
    // Remap seq: 0->3, 1->2, 2->0, 3->1 in a single transition patch.
    const Permute = T.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [
        T.patchWhere(
          state.rows,
          () => true,
          row => ({
            seq: Expr.when(Eq.is(row.seq, 0), {
              then: 3,
              else: Expr.when(Eq.is(row.seq, 1), {
                then: 2,
                else: Expr.when(Eq.is(row.seq, 2), { then: 0, else: 1 }),
              }),
            }),
          }),
        ),
      ],
    })
    const before = {
      rows: Keyed.make(TupleList, [
        { org: 'acme', seq: 0, v: 10 },
        { org: 'acme', seq: 1, v: 20 },
        { org: 'acme', seq: 2, v: 30 },
        { org: 'acme', seq: 3, v: 40 },
      ]),
    }
    const stepped = Result.getOrThrow(Machine.stepObserved(Permute, before, {}))
    const deltas = Kept.deltasFromObserved(
      ['rows'],
      before.rows,
      stepped.state.rows,
      stepped.writes,
    )
    expect(Kept.applyDeltas(before.rows, deltas).toArray()).toEqual(stepped.state.rows.toArray())

    // Downstream Kept pipeline (filter -> sum) stays in exact agreement.
    const pipeline = Kept.pipe(
      TupleList,
      Kept.filter(TupleRow, $ => Ord.gte($.v, 20)),
    )
    const entriesOf = (tbl: typeof before.rows) =>
      Kept.diffTables(Keyed.make(TupleList, []), tbl).flatMap(d =>
        d._tag === 'Added' ? [[d.key, d.row] as const] : [],
      )
    const state0 = Kept.initPipeline(pipeline, entriesOf(before.rows))
    const state1 = Kept.stepPipeline(state0, deltas).state
    expect(Kept.pipelineOutcome(state1)).toEqual(
      Kept.evaluatePipeline(pipeline, entriesOf(stepped.state.rows)),
    )
  })
})

describe('H4: immutable footprint caches cannot be poisoned by caller mutation', () => {
  const Item = Schema.Struct({ id: Schema.Int, n: Schema.Int })
  const Items = Arr.keyed(Item, row => row.id)
  const State = Schema.Struct({ x: Schema.Int, y: Schema.Int, items: Items })

  it('seals Transition.footprint, Graph.readsOf, Graph.ofState, and Change.plan evidence against mutation', () => {
    const SetX = T.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.x, 1)],
    })
    const fp = T.footprint(SetX)
    expect(Object.isFrozen(fp)).toBe(true)
    expect(Object.isFrozen(fp.writes)).toBe(true)
    expect(Object.isFrozen(fp.writes.must)).toBe(true)
    expect(Object.isFrozen(fp.writes.may)).toBe(true)
    expect(Object.isFrozen(fp.reads)).toBe(true)
    expect(Object.isFrozen(fp.reads.must)).toBe(true)
    expect(Object.isFrozen(fp.reads.may)).toBe(true)
    if (Option.isSome(fp.reads.may)) expect(Object.isFrozen(fp.reads.may.value)).toBe(true)
    expect(() => {
      ;(fp.writes.must as Array<unknown>).length = 0
    }).toThrow(TypeError)
    expect(() => {
      ;(fp.writes.must[0] as Array<unknown>).push('tampered')
    }).toThrow(TypeError)

    // Subsequent Change.plan over state.x must NOT produce a false Keep.
    const $ = Path.from(State)
    const readX = Graph.readsOf($.x, State)
    expect(Object.isFrozen(readX)).toBe(true)
    expect(Object.isFrozen(readX.must)).toBe(true)
    expect(Object.isFrozen(readX.may)).toBe(true)
    expect(() => {
      ;(readX.must as Array<unknown>).length = 0
    }).toThrow(TypeError)
    expect(() => {
      ;(readX.may as { value?: unknown }).value = []
    }).toThrow(TypeError)

    const planned = Effect.runSync(Change.plan(SetX, $.x))
    expect(planned._tag).toBe('Evaluate')
    expect(
      Change.next(planned, {
        held: 0,
        before: { state: { x: 0, y: 0, items: Keyed.make(Items, []) }, input: {}, supplied: {} },
        evaluate: () => 1,
      }),
    ).toBe(1)

    // Dynamic Key, Region, and Order segments are also sealed.
    const MoveItem = T.make({
      state: State,
      input: Schema.Struct({ id: Schema.Int, to: Schema.Int }),
      apply: ({ state, input }) => [T.move(state.items, input.id, input.to)],
    })
    const moveFp = Graph.ofState(T.footprint(MoveItem))
    expect(Object.isFrozen(moveFp.writes.may)).toBe(true)
    expect(Object.isFrozen(moveFp.writes.may[0])).toBe(true)
    expect(Object.isFrozen(moveFp.writes.may[0]![1])).toBe(true)
    expect(() => {
      ;(moveFp.writes.may[0]![1] as Record<string, unknown>)['key'] = undefined
    }).toThrow(TypeError)

    const regionReads = Graph.readsOf(
      Arr.count(Arr.keep($.items, row => Ord.gte(row.id, 10))),
      State,
    )
    expect(Option.isSome(regionReads.may)).toBe(true)
    if (Option.isSome(regionReads.may)) {
      const seg = regionReads.may.value[0]![1]!
      expect(Object.isFrozen(seg)).toBe(true)
      expect(() => {
        ;(seg as Record<string, unknown>)['fields'] = []
      }).toThrow(TypeError)
    }

    // Disjoint footprint evidence inside Change.plan is sealed too.
    const keepPlan = Effect.runSync(Change.plan(SetX, $.y))
    expect(keepPlan._tag).toBe('Keep')
    if (keepPlan._tag === 'Keep' && keepPlan.evidence._tag === 'Footprints') {
      expect(Object.isFrozen(keepPlan.evidence.writes.must)).toBe(true)
      expect(Object.isFrozen(keepPlan.evidence.reads.must)).toBe(true)
    }
  })
})

describe('H5: Kept.distinct canonical record identity and safe own-property construction', () => {
  const RecShape = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const Row = Schema.Struct({ id: Schema.String, payload: RecShape })
  const Rows = Schema.Array(Row)

  it('deduplicates records regardless of property insertion order across Map -> Distinct -> Count/Sort', () => {
    const ab = { a: 1, b: 2 }
    const ba = { b: 2, a: 1 }
    const r1 = { id: 'r1', payload: ab }
    const r2 = { id: 'r2', payload: ba }

    // Map -> Distinct -> Count: updating r2 from { b: 2, a: 1 } to { a: 1, b: 2 }
    // is suppressed by Map under sameStored, yet Distinct agrees with fresh evaluation.
    const pipeCount = Kept.pipeFold(
      Kept.pipe(
        Rows,
        Kept.map(Row, $ => $.payload),
        Kept.distinct(RecShape, $ => $),
      ),
      Kept.count(),
    )
    const pipeSort = Kept.pipe(
      Rows,
      Kept.map(Row, $ => $.payload),
      Kept.distinct(RecShape, $ => $),
      Kept.sort(RecShape, [{ by: $ => $.a }]),
    )
    const entries0 = [
      ['r1', r1],
      ['r2', r2],
    ] as const
    const r2Next = { id: 'r2', payload: { a: 1, b: 2 } }
    const entries1 = [
      ['r1', r1],
      ['r2', r2Next],
    ] as const
    const deltas = [Kept.updatedDelta('r2', r2, r2Next)]

    const c0 = Kept.initPipeline(pipeCount, entries0)
    expect(valueOf(Kept.pipelineOutcome(c0))).toBe(1)
    expect(Kept.pipelineOutcome(c0)).toEqual(Kept.evaluatePipeline(pipeCount, entries0))
    const c1 = Kept.stepPipeline(c0, deltas).state
    expect(valueOf(Kept.pipelineOutcome(c1))).toBe(1)
    expect(Kept.pipelineOutcome(c1)).toEqual(Kept.evaluatePipeline(pipeCount, entries1))

    // Removing r1 leaves r2 still holding the single canonical record.
    const c2 = Kept.stepPipeline(c1, [Kept.removedDelta('r1', r1, 0)]).state
    expect(valueOf(Kept.pipelineOutcome(c2))).toBe(1)

    const s0 = Kept.initPipeline(pipeSort, entries0)
    const s1 = Kept.stepPipeline(s0, deltas).state
    expect(Kept.pipelineOutcome(s1)).toEqual(Kept.evaluatePipeline(pipeSort, entries1))
    expect(valueOf(Kept.pipelineOutcome(s1))).toEqual([{ a: 1, b: 2 }])

    // Distinct ordering of path-read records is independent of runtime key insertion order.
    const r3 = { id: 'r3', payload: { b: 1, a: 9 } }
    const entriesA = [
      ['r1', { id: 'r1', payload: { a: 1, b: 2 } }],
      ['r3', r3],
    ] as const
    const entriesB = [
      ['r1', { id: 'r1', payload: { b: 2, a: 1 } }],
      ['r3', r3],
    ] as const
    const direct = Kept.distinct(Row, $ => $.payload)
    expect(valueOf(Kept.operatorOutcome(Kept.initOperator(Rows, direct, entriesA)))).toEqual(
      valueOf(Kept.operatorOutcome(Kept.initOperator(Rows, direct, entriesB))),
    )
  })

  it('preserves __proto__, constructor, prototype, missing/undefined/null, decoded Option inside records, and positional tuples', () => {
    const AnyRow = Schema.Struct({ id: Schema.String, val: Schema.Unknown })
    const AnyRows = Schema.Array(AnyRow)
    const op = Kept.distinct(AnyRow, () => Expr.opaque({}, (r: { readonly val: unknown }) => r.val))

    const p1 = Object.defineProperty({}, '__proto__', {
      value: 1,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    const p2 = Object.defineProperty({}, '__proto__', {
      value: 2,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    const protoState = Kept.initOperator(AnyRows, op, [
      ['a', { id: 'a', val: p1 }],
      ['b', { id: 'b', val: p2 }],
    ])
    const protoValues = valueOf(Kept.operatorOutcome(protoState)) as ReadonlyArray<
      Record<string, unknown>
    >
    expect(protoValues).toHaveLength(2)
    expect(Object.hasOwn(protoValues[0]!, '__proto__')).toBe(true)
    expect(Reflect.get(protoValues[0]!, '__proto__')).toBe(1)
    expect(Reflect.get(protoValues[1]!, '__proto__')).toBe(2)

    // constructor and prototype own fields survive intact.
    const special = { constructor: 'c', prototype: 'p' }
    const specialState = Kept.initOperator(AnyRows, op, [['s', { id: 's', val: special }]])
    const [outSpecial] = valueOf(Kept.operatorOutcome(specialState)) as ReadonlyArray<
      Record<string, unknown>
    >
    expect(Object.hasOwn(outSpecial!, 'constructor')).toBe(true)
    expect(Object.hasOwn(outSpecial!, 'prototype')).toBe(true)
    expect(outSpecial!['constructor']).toBe('c')
    expect(outSpecial!['prototype']).toBe('p')

    // Missing field stays distinct from explicit undefined/null; explicit undefined normalizes to null.
    const missingVsNull = Kept.initOperator(AnyRows, op, [
      ['m', { id: 'm', val: { a: 1 } }],
      ['u', { id: 'u', val: { a: 1, b: undefined } }],
      ['n', { id: 'n', val: { a: 1, b: null } }],
    ])
    expect(valueOf(Kept.operatorOutcome(missingVsNull))).toEqual([{ a: 1 }, { a: 1, b: null }])

    // Decoded Option fields inside a record normalize to their logical values (Some(1) -> 1, None -> null).
    const optInRec = Kept.initOperator(AnyRows, op, [
      ['o1', { id: 'o1', val: { a: Option.some(1) } }],
      ['o2', { id: 'o2', val: { a: 1 } }],
      ['o3', { id: 'o3', val: { a: Option.none() } }],
      ['o4', { id: 'o4', val: { a: null } }],
    ])
    expect(valueOf(Kept.operatorOutcome(optInRec))).toEqual([{ a: null }, { a: 1 }])

    // Nested records inside a record remain refused as ill-typed.
    const nestedRec = Kept.initOperator(AnyRows, op, [
      ['n1', { id: 'n1', val: { a: { nested: 1 } } }],
    ])
    expect(reasonOf(Kept.operatorOutcome(nestedRec))).toBe('ill-typed')

    // Tuples stay positional: [1, 2] and [2, 1] remain distinct.
    const tuples = Kept.initOperator(AnyRows, op, [
      ['t1', { id: 't1', val: [1, 2] }],
      ['t2', { id: 't2', val: [2, 1] }],
    ])
    expect(valueOf(Kept.operatorOutcome(tuples))).toEqual([
      [1, 2],
      [2, 1],
    ])
  })
})

describe('H6 & M2: Kept.reduce shared foreign implementations and interleaved refusal precedence', () => {
  const Row = Schema.Struct({ id: Schema.String, amount: Schema.Int, flag: Schema.Boolean })
  const Rows = Schema.Array(Row)

  const addOp = Operation.define({
    id: 'audit.add',
    args: [Schema.Int, Schema.Int] as const,
    returns: Schema.Int,
    claims: {
      commutative: true,
      associative: true,
      identity: { value: 0, side: 'both' },
    },
  })
  const doubleOp = Operation.define({
    id: 'audit.double',
    args: [Schema.Int] as const,
    returns: Schema.Int,
  })
  const isPosOp = Operation.define({
    id: 'audit.isPos',
    args: [Schema.Int] as const,
    returns: Schema.Boolean,
  })

  const impls = Operation.implementations(
    'audit',
    Operation.implement(addOp, (a, b) => a + b),
    Operation.implement(doubleOp, a => a * 2),
    Operation.implement(isPosOp, a => a > 0),
  )

  it('H6: passes implementations through value, where, both, and Kept.fromExpr + resume', () => {
    const entries = [
      ['r1', { id: 'r1', amount: 2, flag: true }],
      ['r2', { id: 'r2', amount: -3, flag: true }],
      ['r3', { id: 'r3', amount: 5, flag: false }],
    ] as const

    // Foreign op in value, in where, and in both.
    const inVal = Kept.reduce(Row, addOp, $ => doubleOp($.amount), impls)
    const inWhere = Kept.reduce(Row, addOp, $ => $.amount, impls, {
      where: $ => isPosOp($.amount),
    })
    const inBoth = Kept.reduce(Row, addOp, $ => doubleOp($.amount), impls, {
      where: $ => isPosOp($.amount),
    })

    for (const spec of [inVal, inWhere, inBoth]) {
      const fresh = Kept.evaluateFold(
        spec,
        entries.map(([, r]) => r),
      )
      let state = Kept.initFold(spec, entries)
      expect(Kept.foldOutcome(state)).toEqual(fresh)
      // Step add, update, remove.
      const r4 = { id: 'r4', amount: 7, flag: true }
      const r1Next = { id: 'r1', amount: -1, flag: true }
      state = Kept.stepFold(state, [
        Kept.addedDelta('r4', r4),
        Kept.updatedDelta('r1', entries[0][1], r1Next),
        Kept.removedDelta('r3', entries[2][1], 2),
      ])
      const finalRows = [r1Next, entries[1][1], r4]
      expect(Kept.foldOutcome(state)).toEqual(Kept.evaluateFold(spec, finalRows))
    }

    // Extracted via Kept.fromExpr and resumed through markUnknown -> readResumable.
    const State = Schema.Struct({ rows: Rows })
    const $ = Path.from(State)
    const expr = Arr.reduce(
      $.rows,
      addOp,
      row => doubleOp(row.amount),
      row => isPosOp(row.amount),
    )
    const { pipeline } = Kept.fromExpr(expr, { implementations: impls })
    const st = Kept.initPipeline(pipeline, entries)
    const expected = Expr.evaluate(expr, { rows: entries.map(([, r]) => r) }, { foreign: impls })
    expect(valueOf(Kept.pipelineOutcome(st))).toBe(expected)
    expect(Kept.pipelineOutcome(st)).toEqual(Kept.evaluatePipeline(pipeline, entries))

    const resumed = Kept.readResumable(Kept.markUnknown(st), () => entries)
    expect(resumed.rebuilt).toBe(true)
    expect(resumed.outcome).toEqual(Kept.keptValue(expected))
  })

  it('M2: preserves interleaved refusal precedence between row evaluation and combination', () => {
    const cappedAdd = Operation.define({
      id: 'audit.cappedAdd',
      args: [Schema.Int, Schema.Int] as const,
      returns: Schema.Int,
      claims: {
        commutative: true,
        associative: true,
        identity: { value: 0, side: 'both' },
      },
    })
    // Combination returns a non-integer float when sum > 10, triggering a checked-result ill-typed refusal.
    const cappedImpls = Operation.implementations(
      'audit-capped',
      Operation.implement(cappedAdd, (a, b) => (a + b > 10 ? 1.5 : a + b)),
    )
    const spec = Kept.reduce(Row, cappedAdd, $ => Num.add($.amount, 1), cappedImpls)

    // Row 0 combines 0 + 11 > 10 -> ill-typed combination refusal; Row 1 overflows MAX_SAFE_INTEGER -> unsafe-integer.
    const combFail = { id: 'a', amount: 11, flag: true }
    const rowFail = { id: 'b', amount: Number.MAX_SAFE_INTEGER, flag: true }

    const initAB = Kept.initFold(spec, [
      ['a', combFail],
      ['b', rowFail],
    ])
    const freshAB = Kept.evaluateFold(spec, [combFail, rowFail])
    expect(reasonOf(freshAB)).toBe('ill-typed')
    expect(Kept.foldOutcome(initAB)).toEqual(freshAB)

    // Reversed order: Row 0 overflows -> unsafe-integer wins before Row 1's combination runs.
    const initBA = Kept.initFold(spec, [
      ['b', rowFail],
      ['a', combFail],
    ])
    const freshBA = Kept.evaluateFold(spec, [rowFail, combFail])
    expect(reasonOf(freshBA)).toBe('unsafe-integer')
    expect(Kept.foldOutcome(initBA)).toEqual(freshBA)

    // Stepping into and out of the interleaved state keeps exact agreement.
    const stepped = Kept.stepFold(initBA, [Kept.movedDelta('a', 1, 0)])
    expect(Kept.foldOutcome(stepped)).toEqual(freshAB)
    const removed = Kept.stepFold(stepped, [Kept.removedDelta('a', combFail, 0)])
    expect(reasonOf(Kept.foldOutcome(removed))).toBe('unsafe-integer')
  })
})

describe('M1: Kept.countDistinct predicate-before-value refusal precedence', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int, x: Schema.Number })

  it('reports a later row predicate refusal ahead of an earlier row value refusal on init and step', () => {
    const spec = Kept.countDistinct(
      Row,
      $ => Num.add($.n, 1),
      $ => Ord.gt($.x, 0),
    )
    const valRefuse = { id: 'r0', n: Number.MAX_SAFE_INTEGER, x: 1 } // where: true, value: unsafe-integer
    const whereRefuse = { id: 'r1', n: 1, x: Number.NaN } // where: non-finite

    const entries = [
      ['r0', valRefuse],
      ['r1', whereRefuse],
    ] as const
    const fresh = Kept.evaluateFold(
      spec,
      entries.map(([, r]) => r),
    )
    expect(reasonOf(fresh)).toBe('non-finite')

    let state = Kept.initFold(spec, entries)
    expect(Kept.foldOutcome(state)).toEqual(fresh)

    // Removing the predicate-refusing row reveals the earlier value refusal.
    state = Kept.stepFold(state, [Kept.removedDelta('r1', whereRefuse, 1)])
    expect(reasonOf(Kept.foldOutcome(state))).toBe('unsafe-integer')
    expect(Kept.foldOutcome(state)).toEqual(Kept.evaluateFold(spec, [valRefuse]))

    // Re-adding a predicate-refusing row at the end restores predicate refusal precedence.
    state = Kept.stepFold(state, [Kept.addedDelta('r1', whereRefuse)])
    expect(reasonOf(Kept.foldOutcome(state))).toBe('non-finite')
    expect(Kept.foldOutcome(state)).toEqual(fresh)
  })
})

describe('M3: consistent strict delta algebra across applyDelta, composeDeltas, and kept readers', () => {
  const Row = Schema.Struct({ id: Schema.String, amount: Schema.Int })

  it('rejects duplicate Added and missing Removed/Updated/Moved across all readers', () => {
    const r1 = { id: 'k', amount: 1 }
    const r2 = { id: 'k', amount: 2 }
    const table = Kept.tableFromEntries('id', [['k', r1]])
    const sumSpec = Kept.sum(Row, $ => $.amount)
    const sumState = Kept.initFold(sumSpec, [['k', r1]])
    const distinctState = Kept.initOperator(
      Schema.Array(Row),
      Kept.distinct(Row, $ => $.amount),
      [['k', r1]],
    )

    // Duplicate Added rejected consistently everywhere.
    expect(() => Kept.applyDelta(table, Kept.addedDelta('k', r2))).toThrow(/absent/)
    expect(() => Kept.stepFold(sumState, [Kept.addedDelta('k', r2)])).toThrow(/absent/)
    expect(() => Kept.stepOperator(distinctState, [Kept.addedDelta('k', r2)])).toThrow(/absent/)
    expect(() => Kept.composeKeyDeltas(Kept.addedDelta('k', r1), Kept.addedDelta('k', r2))).toThrow(
      /Added after Added/,
    )
    expect(() =>
      Kept.composeDeltas([Kept.addedDelta('k', r1)], [Kept.addedDelta('k', r2)]),
    ).toThrow(/Added after Added/)
    expect(() =>
      Kept.composeKeyDeltas(Kept.updatedDelta('k', r1, r2), Kept.addedDelta('k', r2)),
    ).toThrow(/Added after Updated/)
    expect(() =>
      Kept.composeKeyDeltas(Kept.movedDelta('k', 0, 0), Kept.addedDelta('k', r2)),
    ).toThrow(/Added after Moved/)

    // Missing Removed / Updated / Moved rejected consistently everywhere.
    expect(() => Kept.applyDelta(table, Kept.removedDelta('missing', r1))).toThrow(/present/)
    expect(() => Kept.applyDelta(table, Kept.updatedDelta('missing', r1, r2))).toThrow(/present/)
    expect(() => Kept.applyDelta(table, Kept.movedDelta('missing', 0, 0))).toThrow(/present/)
    expect(() => Kept.stepFold(sumState, [Kept.removedDelta('missing', r1)])).toThrow(/present/)
    expect(() => Kept.stepFold(sumState, [Kept.updatedDelta('missing', r1, r2)])).toThrow(/present/)
    expect(() => Kept.stepFold(sumState, [Kept.movedDelta('missing', 0, 0)])).toThrow(/present/)
    expect(() =>
      Kept.composeKeyDeltas(Kept.removedDelta('k', r1), Kept.removedDelta('k', r1)),
    ).toThrow(/Removed after Removed/)
    expect(() =>
      Kept.composeKeyDeltas(Kept.removedDelta('k', r1), Kept.updatedDelta('k', r1, r2)),
    ).toThrow(/Updated after Removed/)
    expect(() =>
      Kept.composeKeyDeltas(Kept.removedDelta('k', r1), Kept.movedDelta('k', 0, 0)),
    ).toThrow(/Moved after Removed/)

    // Valid batch: sequential applyDeltas === composeDeltas === stepFold.
    const b1 = [Kept.updatedDelta('k', r1, r2), Kept.addedDelta('m', { id: 'm', amount: 5 })]
    const b2 = [Kept.removedDelta('k', r2, 0), Kept.addedDelta('k', { id: 'k', amount: 9 }, 1)]
    const seqTable = Kept.applyDeltas(Kept.applyDeltas(table, b1), b2)
    const comp = Kept.composeDeltas(b1, b2)
    expect(Kept.applyDeltas(table, comp).toArray()).toEqual(seqTable.toArray())
    const seqSum = Kept.stepFold(Kept.stepFold(sumState, b1), b2)
    const compSum = Kept.stepFold(sumState, comp)
    expect(Kept.foldOutcome(compSum)).toEqual(Kept.foldOutcome(seqSum))
    expect(valueOf(Kept.foldOutcome(compSum))).toBe(14)
  })
})

describe('M4, M5 & L1: single-snapshot ingress, keptHash capture, and Option leaf replacement', () => {
  const Item = Schema.Struct({ id: Schema.Int, n: Schema.Int })
  const Items = Arr.keyed(Item, row => row.id)
  const State = Schema.Struct({ x: Schema.Int, items: Items })

  it('M4: Change.next reads step.before and step.held once and refuses getter slices on before', () => {
    const PatchItem = T.make({
      state: State,
      input: Schema.Struct({ id: Schema.Int }),
      apply: ({ state, input }) => [
        T.patch(state.items, input.id, row => ({ n: Num.add(row.n, 1) })),
      ],
    })
    const $ = Path.from(State)
    const derived = Arr.sum(
      $.items,
      row => row.n,
      row => Ord.gte(row.id, 10),
    )
    const plan = Effect.runSync(Change.plan(PatchItem, derived))
    expect(plan._tag).toBe('KeepWhile')

    // Hostile step with flipping `before` and `held` getters: each must be read only once.
    let beforeReads = 0
    let heldReads = 0
    const envInRegion = {
      state: { x: 0, items: Keyed.make(Items, [{ id: 20, n: 1 }]) },
      input: { id: 20 },
      supplied: {},
    }
    const envOutOfRegion = {
      state: { x: 0, items: Keyed.make(Items, [{ id: 20, n: 1 }]) },
      input: { id: 1 },
      supplied: {},
    }
    const result = Change.next(plan, {
      get held() {
        heldReads++
        return heldReads === 1 ? 10 : 999
      },
      get before() {
        beforeReads++
        // First read says in-region (20 >= 10), subsequent reads try to flip out-of-region (1 < 10).
        return beforeReads === 1 ? envInRegion : envOutOfRegion
      },
      evaluate: () => 42,
    })
    expect(beforeReads).toBe(1)
    expect(heldReads).toBe(1)
    expect(result).toBe(42)

    // When first read is out-of-region, held is also read once and returned unchanged.
    beforeReads = 0
    heldReads = 0
    const kept = Change.next(plan, {
      get held() {
        heldReads++
        return heldReads === 1 ? 10 : 999
      },
      get before() {
        beforeReads++
        return beforeReads === 1 ? envOutOfRegion : envInRegion
      },
      evaluate: () => 42,
    })
    expect(beforeReads).toBe(1)
    expect(heldReads).toBe(1)
    expect(kept).toBe(10)

    // Accessor on `before.input` is rejected without invoking the getter (falls back to evaluate).
    let getterCalled = false
    const hostileBefore = Object.defineProperty(
      { state: envOutOfRegion.state, supplied: {} },
      'input',
      {
        enumerable: true,
        get() {
          getterCalled = true
          return { id: 1 }
        },
      },
    )
    const fallback = Change.next(plan, {
      held: 10,
      before: hostileBefore,
      evaluate: () => 77,
    })
    expect(getterCalled).toBe(false)
    expect(fallback).toBe(77)
  })

  it('M4: Change.plans snapshots inputs and options once before deferred Effect runs', () => {
    const IncX = T.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.x, Num.add(state.x, 1))],
    })
    const $ = Path.from(State)
    const values = { x: $.x }
    const transitions = [IncX]
    const over = { transitions, values }
    let budgetReads = 0
    const options: Change.PlansOptions<typeof IncX, never> = {
      get budget() {
        budgetReads++
        return { questions: 0 }
      },
    }
    expect(() => Change.plans(over, options)).toThrow('options.budget')
    expect(budgetReads).toBe(0)
    const effect = Change.plans(
      over,
      new Proxy(
        { budget: { questions: 0 } },
        {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'budget') budgetReads++
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      ),
    )
    // Mutate caller arrays/records AFTER Change.plans(...) returned the deferred Effect.
    transitions.length = 0
    ;(values as Record<string, unknown>)['extra'] = $.items
    const result = Effect.runSync(effect)
    expect(budgetReads).toBe(1)
    expect(result.rows).toHaveLength(1)
    expect(Object.keys(result.rows[0]!.plans)).toEqual(['x'])
  })

  it('M4: settleWalk snapshots seed, runs, and checks once at creation', () => {
    let seedReads = 0
    let runsReads = 0
    let checksReads = 0
    const walk = settleWalk({
      get seed() {
        seedReads++
        return seedReads
      },
      get runs() {
        runsReads++
        return runsReads * 10
      },
      get checks() {
        checksReads++
        return checksReads * 5
      },
    })
    const pUnknown: Pairs.Pair = {
      name: 'A/B',
      over: ['A', 'B'],
      verdict: Verdict.Unknown('u'),
      why: 'u',
    }
    const pTrue: Pairs.Pair = {
      name: 'A/A',
      over: ['A', 'A'],
      verdict: Verdict.True(),
      why: 't',
    }
    expect(walk(pUnknown)).toEqual({ seed: 1, runs: 10 })
    expect(walk(pUnknown)).toEqual({ seed: 1, runs: 10 })
    expect(walk(pTrue)).toEqual({ seed: 1, runs: 5 })
    expect(walk(pTrue)).toEqual({ seed: 1, runs: 5 })
    expect(seedReads).toBe(1)
    expect(runsReads).toBe(1)
    expect(checksReads).toBe(1)
  })

  it('M5: keptExecutable snapshots pipeline definition eagerly before Effect runs', () => {
    const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const Rows = Schema.Array(Row)
    const ops = [Kept.filter(Row, $ => Ord.gt($.n, 0))]
    const pipeline = {
      ...Kept.pipe(Rows, ops[0]!),
      operators: ops,
    }
    const eff = keptExecutable(pipeline)
    // Mutate the caller array after constructing the Effect.
    ops.length = 0
    const hashed = Effect.runSync(eff)
    expect(
      (hashed.payload as { readonly operators: ReadonlyArray<unknown> }).operators,
    ).toHaveLength(1)
  })

  it('L1: Pairs.walkPair targets Option-wrapped input fields consistently with leavesOf', () => {
    const OptState = Schema.Struct({
      target: Schema.Literal('needle-key-12345'),
      hit: Schema.Int,
    })
    const OptInput = Schema.Struct({
      id: Schema.Option(Schema.String),
      extra: Schema.String,
    })
    // A hits only when input.id is Some(state.target); B sets hit = 2.
    const A = T.make({
      state: OptState,
      input: OptInput,
      when: ({ state, input }) => Eq.is(input.id, state.target),
      apply: ({ state }) => [T.set(state.hit, 1)],
    })
    const B = T.make({
      state: OptState,
      input: EmptyInput,
      apply: ({ state }) => [T.set(state.hit, 2)],
    })
    const machine = Machine.make({ state: OptState, transitions: { A, B } })
    // With Option traversal fixed in withLeaf, meeting replaces input.id's Some string with 'needle-key-12345'.
    const walked = Pairs.walkPair(machine, [machine.transitions.A, machine.transitions.B], {
      seed: 1,
      runs: 40,
    })
    expect(walked._tag).toBe('Broken')
  })
})
