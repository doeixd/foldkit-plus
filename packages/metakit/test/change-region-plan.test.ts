import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Abstract } from '../src/abstract.js'
import * as Change from '../src/change.js'
import { Text } from '../src/domain.js'
import * as Expr from '../src/expr.js'
import * as Graph from '../src/graph.js'
import * as Kept from '../src/kept.js'
import * as Key from '../src/key.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import type { FactSource } from '../src/ops/factSource.js'
import * as Num from '../src/ops/num.js'
import { divOp } from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -1_000, maximum: 1_000 }))

const StockKey = Schema.Tuple([Text.wellFormed, Text.wellFormed, Text.wellFormed])

const StockRow = Schema.Struct({
  tenant: Text.wellFormed,
  warehouse: Text.wellFormed,
  sku: Text.wellFormed,
  qty: Small,
  reserved: Small,
  divisor: Small,
})

const Inventory = Schema.Struct({
  items: Arr.keyed(
    StockRow,
    Key.by(each => [each.tenant, each.warehouse, each.sku]),
  ),
  activeWarehouse: Text.wellFormed,
})
type InventoryState = typeof Inventory.Type

const SeqRow = Schema.Struct({
  seq: Small,
  amount: Small,
})

const SeqState = Schema.Struct({
  rows: Arr.keyed(SeqRow, each => each.seq),
})
type SeqStateType = typeof SeqState.Type

const $inv = Path.forSchema(Inventory)
const $seq = Path.forSchema(SeqState)

const decodeInventory = Schema.decodeSync(Inventory)
const decodeSeqState = Schema.decodeSync(SeqState)

const bostonSum = Arr.sum(
  $inv.items,
  each => each.qty,
  each => Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston')),
)
const tenantTotal = Arr.sum(
  $inv.items,
  each => each.qty,
  each => Eq.is(each.tenant, 'acme'),
)
const bostonCount = Arr.count($inv.items, each =>
  Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston')),
)
const bostonFirst = Arr.find(
  $inv.items,
  each => Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston')),
  each => each.qty,
)
const activeWarehouseSum = Arr.sum(
  $inv.items,
  each => each.qty,
  each => Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, $inv.activeWarehouse)),
)

const prng = (seed: number) => {
  let s = seed >>> 0
  return (below: number): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return (s >>> 16) % below
  }
}

const TENANTS = ['acme', 'beta'] as const
const WAREHOUSES = ['boston', 'providence', 'nyc'] as const
const SKUS = ['bolt', 'nut', 'gear', 'pin'] as const

const makeInventory = (draw: (below: number) => number): InventoryState => {
  const rows: Array<typeof StockRow.Type> = []
  const seen = new Set<string>()
  const count = 3 + draw(6)
  for (let i = 0; i < count; i++) {
    const tenant = TENANTS[draw(TENANTS.length)]!
    const warehouse = WAREHOUSES[draw(WAREHOUSES.length)]!
    const sku = SKUS[draw(SKUS.length)]!
    const k = `${tenant}|${warehouse}|${sku}`
    if (seen.has(k)) continue
    seen.add(k)
    rows.push({
      tenant,
      warehouse,
      sku,
      qty: draw(40) - 5,
      reserved: draw(15),
      divisor: draw(3),
    })
  }
  return decodeInventory({
    items: rows,
    activeWarehouse: WAREHOUSES[draw(WAREHOUSES.length)]!,
  })
}

const evalOutcome = <S, A>(expr: Expr.Expr<S, A>, state: S): string => {
  const res = Expr.evalResult(expr, state)
  return Result.isSuccess(res)
    ? JSON.stringify({ ok: res.success })
    : JSON.stringify({ refused: res.failure.reason })
}

const keptValue = (outcome: ReturnType<typeof Kept.pipelineOutcome>): unknown => {
  switch (outcome._tag) {
    case 'Value':
      return outcome.value
    case 'Refused':
      return outcome.refusal
    case 'Incomplete':
      throw new Error('unexpected Incomplete keeper outcome')
  }
}

describe('W12 Item 57 Phase 3 & 4: Identity Law 10 agreement and generalized KeepWhile', () => {
  describe('Identity Law 10: apart steps evaluate derived values 0 times and preserve outcome', () => {
    const QtyInput = Schema.Struct({ qty: Small })
    const EmptyInput = Schema.Struct({})
    const DynamicPatchInput = Schema.Struct({
      key: StockKey,
      warehouse: Text.wellFormed,
      qty: Small,
    })

    // #747 named cases: providence qty write, boston reserved write
    const PatchProvidenceQty = Transition.make({
      state: Inventory,
      input: QtyInput,
      apply: ({ state, input }) => [
        Transition.patch(state.items, ['acme', 'providence', 'bolt'], () => ({ qty: input.qty })),
      ],
    })
    const PatchBostonReserved = Transition.make({
      state: Inventory,
      input: QtyInput,
      apply: ({ state, input }) => [
        Transition.patch(state.items, ['acme', 'boston', 'bolt'], () => ({ reserved: input.qty })),
      ],
    })
    const InsertProvidence = Transition.make({
      state: Inventory,
      input: Schema.Struct({ sku: Text.wellFormed, qty: Small }),
      apply: ({ state, input }) => [
        Transition.insert(state.items, {
          tenant: 'acme',
          warehouse: 'providence',
          sku: input.sku,
          qty: input.qty,
          reserved: 0,
          divisor: 1,
        }),
      ],
    })
    const InsertBoston = Transition.make({
      state: Inventory,
      input: Schema.Struct({ sku: Text.wellFormed, qty: Small }),
      apply: ({ state, input }) => [
        Transition.insert(state.items, {
          tenant: 'acme',
          warehouse: 'boston',
          sku: input.sku,
          qty: input.qty,
          reserved: 0,
          divisor: 1,
        }),
      ],
    })
    const RemoveProvidence = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [Transition.remove(state.items, ['acme', 'providence', 'bolt'])],
    })
    const RemoveBoston = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [Transition.remove(state.items, ['acme', 'boston', 'bolt'])],
    })
    const MoveProvidence = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [Transition.move(state.items, ['acme', 'providence', 'bolt'], 0)],
    })
    const MoveBoston = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [Transition.move(state.items, ['acme', 'boston', 'bolt'], 0)],
    })
    const RelocateProvToNyc = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.patch(state.items, ['acme', 'providence', 'bolt'], () => ({
          warehouse: 'nyc',
        })),
      ],
    })
    const RelocateProvToBoston = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.patch(state.items, ['acme', 'providence', 'bolt'], () => ({
          warehouse: 'boston',
        })),
      ],
    })
    const RelocateBostonToProv = Transition.make({
      state: Inventory,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.patch(state.items, ['acme', 'boston', 'bolt'], () => ({
          warehouse: 'providence',
        })),
      ],
    })

    it('holds the named #747 cases: providence qty apart from bostonSum, meets tenantTotal; reserved meets neither', () => {
      const provWrites = Graph.ofState(Transition.footprint(PatchProvidenceQty)).writes
      const resWrites = Graph.ofState(Transition.footprint(PatchBostonReserved)).writes
      const bostonReads = Graph.readsOf(bostonSum, Inventory)
      const tenantReads = Graph.readsOf(tenantTotal, Inventory)

      expect(Graph.disjoint(provWrites, bostonReads)).toBe(true)
      expect(Graph.disjoint(provWrites, tenantReads)).toBe(false)
      expect(Graph.disjoint(resWrites, bostonReads)).toBe(true)
      expect(Graph.disjoint(resWrites, tenantReads)).toBe(true)

      const planProvBoston = Effect.runSync(Change.plan(PatchProvidenceQty, bostonSum))
      expect(planProvBoston._tag).toBe('Keep')
      const planProvTenant = Effect.runSync(Change.plan(PatchProvidenceQty, tenantTotal))
      expect(planProvTenant._tag).toBe('Update')
      const planResBoston = Effect.runSync(Change.plan(PatchBostonReserved, bostonSum))
      expect(planResBoston._tag).toBe('Keep')
      const planResTenant = Effect.runSync(Change.plan(PatchBostonReserved, tenantTotal))
      expect(planResTenant._tag).toBe('Keep')
    })

    it('sweeps generated inventory states: 0 evaluations whenever Graph.disjoint answers true, outcome unchanged', () => {
      const draw = prng(20261215)
      const states = Array.from({ length: 24 }, () => makeInventory(draw))

      const deriveds: ReadonlyArray<readonly [string, Expr.Expr<InventoryState, unknown>]> = [
        ['bostonSum', bostonSum],
        ['tenantTotal', tenantTotal],
        ['bostonCount', bostonCount],
        ['bostonFirst', bostonFirst],
      ]

      const cases: ReadonlyArray<{
        readonly name: string
        readonly transition: Transition.Transition<InventoryState, any, any>
        readonly input: () => any
        readonly expectApart: Readonly<Record<string, boolean>>
      }> = [
        {
          name: 'PatchProvidenceQty',
          transition: PatchProvidenceQty,
          input: () => ({ qty: draw(50) }),
          expectApart: {
            bostonSum: true,
            tenantTotal: false,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'PatchBostonReserved',
          transition: PatchBostonReserved,
          input: () => ({ qty: draw(50) }),
          expectApart: {
            bostonSum: true,
            tenantTotal: true,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'InsertProvidence',
          transition: InsertProvidence,
          input: () => ({ sku: SKUS[draw(SKUS.length)]!, qty: draw(50) }),
          expectApart: {
            bostonSum: true,
            tenantTotal: false,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'InsertBoston',
          transition: InsertBoston,
          input: () => ({ sku: SKUS[draw(SKUS.length)]!, qty: draw(50) }),
          expectApart: {
            bostonSum: false,
            tenantTotal: false,
            bostonCount: false,
            bostonFirst: false,
          },
        },
        {
          name: 'RemoveProvidence',
          transition: RemoveProvidence,
          input: () => ({}),
          expectApart: {
            bostonSum: true,
            tenantTotal: false,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'RemoveBoston',
          transition: RemoveBoston,
          input: () => ({}),
          expectApart: {
            bostonSum: false,
            tenantTotal: false,
            bostonCount: false,
            bostonFirst: false,
          },
        },
        {
          name: 'MoveProvidence',
          transition: MoveProvidence,
          input: () => ({}),
          expectApart: {
            bostonSum: true,
            tenantTotal: true,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'MoveBoston',
          transition: MoveBoston,
          input: () => ({}),
          expectApart: {
            bostonSum: true,
            tenantTotal: true,
            bostonCount: true,
            bostonFirst: false,
          },
        },
        {
          name: 'RelocateProvToNyc',
          transition: RelocateProvToNyc,
          input: () => ({}),
          expectApart: {
            bostonSum: true,
            tenantTotal: false,
            bostonCount: true,
            bostonFirst: true,
          },
        },
        {
          name: 'RelocateProvToBoston',
          transition: RelocateProvToBoston,
          input: () => ({}),
          expectApart: {
            bostonSum: false,
            tenantTotal: false,
            bostonCount: false,
            bostonFirst: false,
          },
        },
        {
          name: 'RelocateBostonToProv',
          transition: RelocateBostonToProv,
          input: () => ({}),
          expectApart: {
            bostonSum: false,
            tenantTotal: false,
            bostonCount: false,
            bostonFirst: false,
          },
        },
      ]

      let apartSteps = 0
      for (const tc of cases) {
        const writes = Graph.ofState(Transition.footprint(tc.transition)).writes
        for (const [label, derived] of deriveds) {
          const reads = Graph.readsOf(derived, Inventory)
          const apart = Graph.disjoint(writes, reads)
          expect(apart, `${tc.name} vs ${label}`).toBe(tc.expectApart[label])
          const plan = Effect.runSync(Change.plan(tc.transition, derived))
          if (apart) expect(plan._tag, `${tc.name} vs ${label}`).toBe('Keep')

          for (const state of states) {
            const input = tc.input()
            const stepped = Transition.step(tc.transition, state, input)
            if (Result.isFailure(stepped)) continue
            const beforeRes = Expr.evalResult(derived, state)
            const held = Result.isSuccess(beforeRes) ? beforeRes.success : beforeRes.failure
            let evals = 0
            const nextVal = Change.next(plan, {
              held,
              before: { state, input },
              evaluate: () => {
                evals++
                const r = Expr.evalResult(derived, stepped.success.state)
                return Result.isSuccess(r) ? r.success : r.failure
              },
            })
            if (apart) {
              expect(evals, `${tc.name} vs ${label} must evaluate 0 times`).toBe(0)
              expect(evalOutcome(derived, stepped.success.state), `${tc.name} vs ${label}`).toBe(
                evalOutcome(derived, state),
              )
              apartSteps++
            }
            const actualAfter = Expr.evalResult(derived, stepped.success.state)
            const expectedVal = Result.isSuccess(actualAfter)
              ? actualAfter.success
              : actualAfter.failure
            expect(nextVal, `${tc.name} vs ${label} Change.next agreement`).toEqual(expectedVal)
          }
        }
      }
      expect(apartSteps).toBeGreaterThan(400)
    })

    it('handles ordering tests on a key part with Abstract.facts and never skips on Unknown', () => {
      const bandSum = Arr.sum(
        $seq.rows,
        each => each.amount,
        each => Bool.and(Ord.gte(each.seq, 10), Ord.lt(each.seq, 20)),
      )
      const SeqInput = Schema.Struct({ seq: Small, amount: Small })
      const PatchLow = Transition.make({
        state: SeqState,
        input: SeqInput,
        when: ({ input }) => Ord.lt(input.seq, 10),
        apply: ({ state, input }) => [
          Transition.patch(state.rows, input.seq, () => ({ amount: input.amount })),
        ],
      })
      const PatchAny = Transition.make({
        state: SeqState,
        input: SeqInput,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, input.seq, () => ({ amount: input.amount })),
        ],
      })

      const facts = Abstract.facts({ state: SeqState, input: SeqInput })

      // Guard narrows input.seq < 10 -> apart from [10, 20) at Stage 1 with receipt
      const planLow = Effect.runSync(Change.plan(PatchLow, bandSum, { facts }))
      expect(planLow._tag).toBe('Keep')
      if (planLow._tag === 'Keep') {
        expect(planLow.evidence._tag).toBe('Footprints')
        expect(planLow.receipt.assumptions.length).toBeGreaterThan(0)
      }

      // Without facts and with symbolic key -> Graph.apart returns Unknown, never apart
      const writesAny = Graph.ofState(Transition.footprint(PatchAny)).writes
      const readsBand = Graph.readsOf(bandSum, SeqState)
      const verdict = Graph.apart(writesAny, readsBand)
      expect(Verdict.isUnknown(verdict)).toBe(true)
      expect(Graph.disjoint(writesAny, readsBand)).toBe(false)

      // Plan for PatchAny emits KeepWhile (not Keep), agreeing on every step
      const planAny = Effect.runSync(Change.plan(PatchAny, bandSum, { facts }))
      expect(planAny._tag).toBe('KeepWhile')
      if (planAny._tag === 'KeepWhile') {
        expect(planAny.evidence._tag).toBe('Region')
      }

      const s0: SeqStateType = decodeSeqState({
        rows: [
          { seq: 5, amount: 10 },
          { seq: 12, amount: 30 },
          { seq: 25, amount: 50 },
        ],
      })
      for (const seq of [5, 12, 25]) {
        const input = { seq, amount: 99 }
        const after = Result.getOrThrow(Transition.step(PatchAny, s0, input)).state
        let evals = 0
        const held = Expr.eval(bandSum, s0)
        const got = Change.next(planAny, {
          held,
          before: { state: s0, input },
          evaluate: () => {
            evals++
            return Expr.eval(bandSum, after)
          },
        })
        expect(got).toBe(Expr.eval(bandSum, after))
        expect(evals).toBe(seq >= 10 && seq < 20 ? 1 : 0)
      }
    })

    it('covers Row 202 cases: disjunction, negation, mixed If, refusing conjunct, and state-read-in-region', () => {
      const disj = Arr.sum(
        $inv.items,
        each => each.qty,
        each => Bool.or(Eq.is(each.warehouse, 'boston'), Eq.is(each.warehouse, 'nyc')),
      )
      const neg = Arr.sum(
        $inv.items,
        each => each.qty,
        each => Bool.not(Eq.is(each.warehouse, 'nyc')),
      )
      const mixedIf = Arr.sum(
        $inv.items,
        each => each.qty,
        each =>
          Expr.when(Eq.is(each.warehouse, 'boston'), {
            then: true,
            else: Ord.gt(each.qty, 100),
          }),
      )
      const refusingOther = Arr.sum(
        $inv.items,
        each => each.qty,
        each =>
          Bool.and(
            Eq.is(each.warehouse, 'boston'),
            Ord.gt(Num.div(each.qty, each.divisor, { rounding: 'toward-zero' }), 0),
          ),
      )

      const provWrites = Graph.ofState(Transition.footprint(PatchProvidenceQty)).writes
      for (const expr of [disj, neg, mixedIf, refusingOther]) {
        expect(Graph.disjoint(provWrites, Graph.readsOf(expr, Inventory))).toBe(false)
        const plan = Effect.runSync(Change.plan(PatchProvidenceQty, expr))
        expect(plan._tag).not.toBe('Keep')
      }

      // Demonstrate why refusingOther must not skip: inserting a providence row with divisor=0 causes refusal
      const InsertZeroDivisorProv = Transition.make({
        state: Inventory,
        input: Schema.Struct({ sku: Text.wellFormed }),
        apply: ({ state, input }) => [
          Transition.insert(state.items, {
            tenant: 'acme',
            warehouse: 'providence',
            sku: input.sku,
            qty: 10,
            reserved: 0,
            divisor: 0,
          }),
        ],
      })
      const base: InventoryState = decodeInventory({
        items: [
          {
            tenant: 'acme',
            warehouse: 'boston',
            sku: 'bolt',
            qty: 10,
            reserved: 0,
            divisor: 2,
          },
        ],
        activeWarehouse: 'boston',
      })
      const afterRefuse = Result.getOrThrow(
        Transition.step(InsertZeroDivisorProv, base, { sku: 'nut' }),
      ).state
      expect(Result.isSuccess(Expr.evalResult(refusingOther, base))).toBe(true)
      expect(Result.isFailure(Expr.evalResult(refusingOther, afterRefuse))).toBe(true)

      // Region reading a state field that the step also writes: neither Keep nor KeepWhile
      const SwitchAndPatch = Transition.make({
        state: Inventory,
        input: DynamicPatchInput,
        apply: ({ state, input }) => [
          Transition.set(state.activeWarehouse, input.warehouse),
          Transition.patch(state.items, input.key, () => ({ qty: input.qty })),
        ],
      })
      const switchPlan = Effect.runSync(Change.plan(SwitchAndPatch, activeWarehouseSum))
      expect(switchPlan._tag).not.toBe('Keep')
      expect(switchPlan._tag).not.toBe('KeepWhile')
    })
  })

  describe('KeepWhile dynamic-key plan: 1,000-step counted test and H5 slice safety', () => {
    const DynPatchInput = Schema.Struct({
      key: StockKey,
      qty: Small,
    })

    const DynamicPatchQty = Transition.make({
      state: Inventory,
      input: DynPatchInput,
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.key, () => ({ qty: input.qty })),
      ],
    })

    const DynamicMove = Transition.make({
      state: Inventory,
      input: Schema.Struct({ key: StockKey }),
      apply: ({ state, input }) => [Transition.move(state.items, input.key, 0)],
    })

    it('chains KeepWhile into Update(Rows) for sum and into Evaluate for find, preserving A with zero casts', () => {
      const sumPlan: Change.Plan<number> = Effect.runSync(Change.plan(DynamicPatchQty, bostonSum))
      expect(sumPlan._tag).toBe('KeepWhile')
      if (sumPlan._tag === 'KeepWhile') {
        expect(sumPlan.evidence._tag).toBe('Region')
        expect(sumPlan.otherwise._tag).toBe('Update')
      }

      const findPlan: Change.Plan<number | null> = Effect.runSync(
        Change.plan(DynamicMove, bostonFirst),
      )
      expect(findPlan._tag).toBe('KeepWhile')
      if (findPlan._tag === 'KeepWhile') {
        expect(findPlan.evidence._tag).toBe('Region')
        expect(findPlan.otherwise._tag).toBe('Evaluate')
      }
    })

    it('runs 1,000 dynamic inventory steps with 0 static reader calls during Change.next and tracks false-positive invalidations', () => {
      let staticReaderCalls = 0
      const baseFacts = Abstract.facts({ state: Inventory, input: DynPatchInput })
      const wrapSource = <E>(src: FactSource<E>): FactSource<E> => ({
        ...src,
        decide: node => {
          staticReaderCalls++
          return src.decide(node)
        },
        ...(src.narrow === undefined
          ? {}
          : {
              narrow: (node, truth) => {
                staticReaderCalls++
                return wrapSource(src.narrow!(node, truth))
              },
            }),
        ...(src.withSlice === undefined
          ? {}
          : {
              withSlice: (at, schema) => {
                staticReaderCalls++
                const ext = src.withSlice!(at, schema)
                return ext === undefined ? undefined : wrapSource(ext)
              },
            }),
      })
      const countingFacts = wrapSource(baseFacts)
      let deciderCalls = 0
      const countingDecider: Change.Decider = () => {
        deciderCalls++
        return Effect.succeed(Verdict.Unknown('counted'))
      }

      const plan = Effect.runSync(
        Change.plan(DynamicPatchQty, bostonSum, {
          facts: countingFacts,
          decide: countingDecider,
        }),
      )
      expect(plan._tag).toBe('KeepWhile')

      // Reset counters before the 1,000-step runtime loop
      staticReaderCalls = 0
      deciderCalls = 0

      const draw = prng(2026121501)
      let state: InventoryState = decodeInventory({
        items: TENANTS.flatMap(tenant =>
          WAREHOUSES.flatMap(warehouse =>
            SKUS.map(sku => ({
              tenant,
              warehouse,
              sku,
              qty: 10,
              reserved: 0,
              divisor: 1,
            })),
          ),
        ),
        activeWarehouse: 'boston',
      })

      let regionKeptSteps = 0
      let regionEvaluatedSteps = 0
      let regionFalsePositives = 0
      let plainKeyFalsePositives = 0

      let held: number = Expr.eval(bostonSum, state)

      for (let stepIdx = 0; stepIdx < 1_000; stepIdx++) {
        const key: readonly [string, string, string] = [
          TENANTS[draw(TENANTS.length)]!,
          WAREHOUSES[draw(WAREHOUSES.length)]!,
          SKUS[draw(SKUS.length)]!,
        ]
        const input = { key, qty: draw(25) }
        const stepped = Result.getOrThrow(Machine.stepObserved(DynamicPatchQty, state, input))
        const after = stepped.state
        const expected = Expr.eval(bostonSum, after)
        const unchanged = expected === held

        if (unchanged) plainKeyFalsePositives++

        let evaluated = false
        const nextVal = Change.next(plan, {
          held,
          before: { state, input },
          evaluate: () => {
            evaluated = true
            return Expr.eval(bostonSum, after)
          },
        })

        expect(nextVal).toBe(expected)
        if (!evaluated) {
          regionKeptSteps++
        } else {
          regionEvaluatedSteps++
          if (unchanged) regionFalsePositives++
        }
        held = nextVal
        state = after
      }

      expect(staticReaderCalls).toBe(0)
      expect(deciderCalls).toBe(0)
      expect(regionKeptSteps).toBeGreaterThan(750)
      expect(regionEvaluatedSteps).toBeGreaterThan(100)
      expect(regionFalsePositives).toBeLessThan(plainKeyFalsePositives)
    })

    it('chains KeepWhile into Update(Rows) with a live Kept keeper on scalar-keyed intervals', () => {
      const bandSum = Arr.sum(
        $seq.rows,
        each => each.amount,
        each => Bool.and(Ord.gte(each.seq, 10), Ord.lt(each.seq, 20)),
      )
      const SeqInput = Schema.Struct({ seq: Small, amount: Small })
      const PatchSeq = Transition.make({
        state: SeqState,
        input: SeqInput,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, input.seq, () => ({ amount: input.amount })),
        ],
      })
      const plan = Effect.runSync(Change.plan(PatchSeq, bandSum))
      expect(plan._tag).toBe('KeepWhile')
      if (plan._tag === 'KeepWhile') expect(plan.otherwise._tag).toBe('Update')

      const kept = Kept.fromExpr(bandSum)
      let state: SeqStateType = decodeSeqState({
        rows: [
          { seq: 5, amount: 10 },
          { seq: 12, amount: 30 },
          { seq: 18, amount: 20 },
          { seq: 25, amount: 50 },
        ],
      })
      let keeper = Kept.initPipeline(
        kept.pipeline,
        state.rows.toArray().map(row => [row.seq, row] as const),
        state,
      )
      let held = Expr.eval(bandSum, state)
      let rowsCalls = 0
      let evalCalls = 0

      for (const input of [
        { seq: 5, amount: 99 },
        { seq: 12, amount: 40 },
        { seq: 25, amount: 88 },
        { seq: 18, amount: 5 },
      ]) {
        const stepped = Result.getOrThrow(Machine.stepObserved(PatchSeq, state, input))
        const after = stepped.state
        held = Change.next(plan, {
          held,
          before: { state, input },
          evaluate: () => {
            evalCalls++
            return Expr.eval(bandSum, after)
          },
          rows: () => {
            rowsCalls++
            const deltas = Kept.deltasFromObserved(['rows'], state.rows, after.rows, stepped.writes)
            keeper = Kept.stepPipeline(keeper, deltas).state
            return keptValue(Kept.pipelineOutcome(keeper)) as number
          },
        })
        expect(held).toBe(Expr.eval(bandSum, after))
        state = after
      }
      expect(evalCalls).toBe(0)
      expect(rowsCalls).toBe(2)
    })

    it('falls through KeepWhile safely when step.before is malformed or missing a required slice (H5)', () => {
      const plan = Effect.runSync(Change.plan(DynamicPatchQty, bostonSum))
      expect(plan._tag).toBe('KeepWhile')

      const state: InventoryState = decodeInventory({
        items: [
          {
            tenant: 'acme',
            warehouse: 'boston',
            sku: 'bolt',
            qty: 10,
            reserved: 0,
            divisor: 1,
          },
        ],
        activeWarehouse: 'boston',
      })

      const malformedBefores: ReadonlyArray<unknown> = [
        undefined,
        null,
        42,
        [],
        {},
        { state },
        { state, input: undefined },
        Object.create({
          state,
          input: { key: ['acme', 'providence', 'bolt'], qty: 5 },
        }),
      ]

      for (const before of malformedBefores) {
        let evaluated = false
        const out = Change.next(plan, {
          held: 10,
          before,
          evaluate: () => {
            evaluated = true
            return 999
          },
        })
        expect(evaluated).toBe(true)
        expect(out).toBe(999)
      }

      // Also test when `when` reads `state` slice (activeWarehouseSum) and `state` is missing
      const planWithState = Effect.runSync(Change.plan(DynamicPatchQty, activeWarehouseSum))
      expect(planWithState._tag).toBe('KeepWhile')
      let stateMissingEval = false
      const res = Change.next(planWithState, {
        held: 10,
        before: { input: { key: ['acme', 'providence', 'bolt'], qty: 5 } },
        evaluate: () => {
          stateMissingEval = true
          return 777
        },
      })
      expect(stateMissingEval).toBe(true)
      expect(res).toBe(777)

      // Strict `=== true`: if `when` evaluates to `null` or `Refusal`, fall through to `otherwise`
      const nullWhenPlan = Change.Plan.KeepWhile<number>({
        when: Node.Lit({ value: null }),
        otherwise: Change.Plan.Evaluate({
          reason: Change.Reason.Reaches({ detail: 'test' }),
        }),
        evidence: Change.KeepCondition.Region({ list: ['items'], writeKeys: [] }),
        receipt: { assumptions: [], applied: [], leftAlone: [] },
      })
      const refusalWhenPlan = Change.Plan.KeepWhile<number>({
        when: Node.Call({
          op: divOp,
          args: [Node.Lit({ value: 1 }), Node.Lit({ value: 0 })],
        }),
        otherwise: Change.Plan.Evaluate({
          reason: Change.Reason.Reaches({ detail: 'test' }),
        }),
        evidence: Change.KeepCondition.Region({ list: ['items'], writeKeys: [] }),
        receipt: { assumptions: [], applied: [], leftAlone: [] },
      })

      for (const p of [nullWhenPlan, refusalWhenPlan]) {
        let fell = false
        const val = Change.next(p, {
          held: 10,
          before: { state, input: {} },
          evaluate: () => {
            fell = true
            return 555
          },
        })
        expect(fell).toBe(true)
        expect(val).toBe(555)
      }
    })
  })

  describe('H1 soundness: inner keep with refusable predicate preserves order sensitivity under Transition.move', () => {
    const RefusalRow = Schema.Struct({
      id: Schema.Int,
      a: Schema.Int,
      b: Schema.Int,
      score: Schema.Int,
    })
    const RefusalState = Schema.Struct({
      items: Arr.keyed(RefusalRow, each => each.id),
    })
    const MoveInput = Schema.Struct({ id: Schema.Int, to: Schema.Int })
    const $ref = Path.forSchema(RefusalState)
    const decodeRefusalState = Schema.decodeUnknownSync(RefusalState)

    const MoveRow = Transition.make({
      state: RefusalState,
      input: MoveInput,
      apply: ({ state, input }) => [Transition.move(state.items, input.id, input.to)],
    })

    const stateBefore = decodeRefusalState({
      items: [
        { id: 5, a: 1, b: 1, score: 1 },
        { id: 10, a: 1, b: 0, score: 10 },
        { id: 20, a: 10, b: 2, score: Number.MAX_SAFE_INTEGER },
      ],
    })
    const moveInsideInput = { id: 20, to: 0 }
    const moveOutsideInput = { id: 5, to: 2 }

    const refusableUnnarrowed = Arr.keep($ref.items, r =>
      Bool.and(
        Ord.gt(Num.div(r.a, r.b, { rounding: 'floor', onZero: 'refuse' }), 0),
        Ord.gt(Num.add(r.score, 1), 0),
      ),
    )
    const refusableRegion = Arr.keep($ref.items, r =>
      Expr.when(Ord.gte(r.id, 10), {
        then: Bool.and(
          Ord.gt(Num.div(r.a, r.b, { rounding: 'floor', onZero: 'refuse' }), 0),
          Ord.gt(Num.add(r.score, 1), 0),
        ),
        else: false,
      }),
    )

    it('never emits Plan.Keep for un-narrowed refusable keep under Transition.move and matches fresh refusal', () => {
      const after = Result.getOrThrow(Transition.step(MoveRow, stateBefore, moveInsideInput)).state
      const deriveds: ReadonlyArray<
        readonly [string, Expr.Expr<typeof RefusalState.Type, unknown>]
      > = [
        ['count', Arr.count(refusableUnnarrowed)],
        ['isEmpty', Arr.isEmpty(refusableUnnarrowed)],
        ['sum', Arr.sum(refusableUnnarrowed, r => r.score)],
        ['any', Arr.any(refusableUnnarrowed, r => Eq.is(r.id, 999))],
      ]

      for (const [label, derived] of deriveds) {
        const plan = Effect.runSync(Change.plan(MoveRow, derived))
        expect(plan._tag, label).not.toBe('Keep')

        const beforeRes = Expr.evalResult(derived, stateBefore)
        const afterRes = Expr.evalResult(derived, after)
        expect(Result.isFailure(beforeRes), `${label} before refused`).toBe(true)
        expect(Result.isFailure(afterRes), `${label} after refused`).toBe(true)
        if (Result.isFailure(beforeRes) && Result.isFailure(afterRes)) {
          expect(beforeRes.failure.reason, label).toBe('ill-typed')
          expect(afterRes.failure.reason, label).toBe('unsafe-integer')
          let evals = 0
          const nextVal = Change.next(plan, {
            held: beforeRes.failure,
            before: { state: stateBefore, input: moveInsideInput },
            evaluate: () => {
              evals++
              const r = Expr.evalResult(derived, after)
              return Result.isSuccess(r) ? r.success : r.failure
            },
          })
          expect(evals, `${label} must evaluate`).toBe(1)
          expect(nextVal, label).toEqual(afterRes.failure)
        }
      }
    })

    it('preserves ordered: true on region-narrowed count/sum over refusable keep, guarding moves inside the region', () => {
      const afterInside = Result.getOrThrow(
        Transition.step(MoveRow, stateBefore, moveInsideInput),
      ).state
      const afterOutside = Result.getOrThrow(
        Transition.step(MoveRow, stateBefore, moveOutsideInput),
      ).state

      const deriveds: ReadonlyArray<
        readonly [string, Expr.Expr<typeof RefusalState.Type, unknown>]
      > = [
        ['regionCount', Arr.count(refusableRegion)],
        ['regionSum', Arr.sum(refusableRegion, r => r.score)],
      ]

      for (const [label, derived] of deriveds) {
        const plan = Effect.runSync(Change.plan(MoveRow, derived))
        expect(plan._tag, label).toBe('KeepWhile')
        if (plan._tag === 'KeepWhile') {
          expect(plan.evidence._tag, label).toBe('Region')
        }

        const beforeRes = Expr.evalResult(derived, stateBefore)
        const insideRes = Expr.evalResult(derived, afterInside)
        const outsideRes = Expr.evalResult(derived, afterOutside)
        expect(Result.isFailure(beforeRes), label).toBe(true)
        expect(Result.isFailure(insideRes), label).toBe(true)
        expect(Result.isFailure(outsideRes), label).toBe(true)
        if (
          Result.isFailure(beforeRes) &&
          Result.isFailure(insideRes) &&
          Result.isFailure(outsideRes)
        ) {
          expect(beforeRes.failure.reason, label).toBe('ill-typed')
          expect(insideRes.failure.reason, label).toBe('unsafe-integer')
          expect(outsideRes.failure.reason, label).toBe('ill-typed')

          let insideEvals = 0
          const nextInside = Change.next(plan, {
            held: beforeRes.failure,
            before: { state: stateBefore, input: moveInsideInput },
            evaluate: () => {
              insideEvals++
              const r = Expr.evalResult(derived, afterInside)
              return Result.isSuccess(r) ? r.success : r.failure
            },
          })
          expect(insideEvals, `${label} inside region must evaluate`).toBe(1)
          expect(nextInside, `${label} inside region`).toEqual(insideRes.failure)

          let outsideEvals = 0
          const nextOutside = Change.next(plan, {
            held: beforeRes.failure,
            before: { state: stateBefore, input: moveOutsideInput },
            evaluate: () => {
              outsideEvals++
              const r = Expr.evalResult(derived, afterOutside)
              return Result.isSuccess(r) ? r.success : r.failure
            },
          })
          expect(outsideEvals, `${label} outside region keeps`).toBe(0)
          expect(nextOutside, `${label} outside region`).toEqual(outsideRes.failure)
        }
      }

      // emitNarrowedCount preserves narrowed.ordered: every Region read of refusable count is ordered: true
      const refusableCountRegions = [
        ...Graph.readsOf(Arr.count(refusableRegion), RefusalState).must,
        ...Option.getOrElse(Graph.readsOf(Arr.count(refusableRegion), RefusalState).may, () => []),
      ].flatMap(place =>
        place.flatMap(seg =>
          typeof seg !== 'string' && Graph.Dynamic.$is('Region')(seg) ? [seg] : [],
        ),
      )
      expect(refusableCountRegions.length).toBeGreaterThan(0)
      expect(refusableCountRegions.every(reg => reg.ordered)).toBe(true)

      // Non-refusable region-narrowed count remains order-independent (Plan.Keep under move)
      const safeRegionCount = Arr.count(Arr.keep($ref.items, r => Ord.gte(r.id, 10)))
      const safeCountRegions = [
        ...Graph.readsOf(safeRegionCount, RefusalState).must,
        ...Option.getOrElse(Graph.readsOf(safeRegionCount, RefusalState).may, () => []),
      ].flatMap(place =>
        place.flatMap(seg =>
          typeof seg !== 'string' && Graph.Dynamic.$is('Region')(seg) ? [seg] : [],
        ),
      )
      expect(safeCountRegions.length).toBeGreaterThan(0)
      expect(safeCountRegions.every(reg => !reg.ordered)).toBe(true)
      const safePlan = Effect.runSync(Change.plan(MoveRow, safeRegionCount))
      expect(safePlan._tag).toBe('Keep')
    })
  })
})
