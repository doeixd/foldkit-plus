import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Abstract } from '../src/abstract.js'
import { Text } from '../src/domain.js'
import * as Expr from '../src/expr.js'
import { apartWithReceipt, regionGuard } from '../src/footprintApart.js'
import * as Graph from '../src/graph.js'
import * as Key from '../src/key.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const Item = Schema.Struct({
  tenant: Text.wellFormed,
  warehouse: Text.wellFormed,
  sku: Text.wellFormed,
  qty: Schema.Int,
  reserved: Schema.Int,
  price: Schema.Finite,
})

const Inventory = Schema.Struct({
  items: Arr.keyed(
    Item,
    Key.by(each => [each.tenant, each.warehouse, each.sku]),
  ),
  cutoff: Schema.Int,
})

const SeqRow = Schema.Struct({
  seq: Schema.Int,
  amount: Schema.Int,
  tag: Schema.String,
  note: Schema.NullOr(Schema.String),
})

const SeqState = Schema.Struct({
  rows: Arr.keyed(SeqRow, each => each.seq),
  limit: Schema.Int,
})

const hasRegion = (reads: Graph.Reads<Graph.Root>): boolean =>
  [...reads.must, ...Option.getOrElse(reads.may, () => [])].some(place =>
    place.some(seg => typeof seg !== 'string' && Graph.Dynamic.$is('Region')(seg)),
  )

const regionsOf = (reads: Graph.Reads<Graph.Root>) =>
  [...reads.must, ...Option.getOrElse(reads.may, () => [])].flatMap(place =>
    place.flatMap(seg =>
      typeof seg !== 'string' && Graph.Dynamic.$is('Region')(seg) ? [seg] : [],
    ),
  )

const addQtyOp = Operation.define({
  id: 'test.addQty',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})

const foreignIsEast = Operation.define({
  id: 'test.isEast',
  version: 1,
  args: [Text.wellFormed],
  returns: Schema.Boolean,
})

describe('W12 Item 57: Region extraction, order independence, and apartness', () => {
  const $inv = Path.forSchema(Inventory)
  const $seq = Path.forSchema(SeqState)

  describe('region extraction on keyed-list folds', () => {
    const bostonPred = (each: Arr.Each<typeof Item.Type>) =>
      Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston'))

    it('extracts Dynamic.Region on admitted folds and refuses every', () => {
      const admitted = [
        Arr.count($inv.items, bostonPred),
        Arr.sum($inv.items, each => each.qty, bostonPred),
        Arr.min($inv.items, each => each.qty, bostonPred),
        Arr.max($inv.items, each => each.qty, bostonPred),
        Arr.any($inv.items, bostonPred),
        Arr.the($inv.items, each => each.qty, bostonPred),
        Arr.countDistinct($inv.items, each => each.qty, bostonPred),
        Arr.find($inv.items, bostonPred, each => each.qty),
        Arr.keep($inv.items, bostonPred),
        Arr.reduce($inv.items, addQtyOp, each => each.qty, bostonPred),
      ]
      for (const expr of admitted) {
        const reads = Graph.readsOf(expr, Inventory)
        expect(hasRegion(reads)).toBe(true)
        for (const r of regionsOf(reads)) {
          expect(r.termRoot).toBe(Graph.Root.State)
        }
      }

      // `every` is falsified by a row outside the region, so it must NOT extract a region.
      const everyReads = Graph.readsOf(Arr.every($inv.items, bostonPred), Inventory)
      expect(hasRegion(everyReads)).toBe(false)
    })

    it('rejects disjunction, negation, mixed If, refusing conjunct, and foreign calls', () => {
      // Disjunction
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each =>
              Bool.or(Eq.is(each.warehouse, 'boston'), Eq.is(each.warehouse, 'nyc')),
            ),
            Inventory,
          ),
        ),
      ).toBe(false)

      // Negation
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each => Bool.not(Eq.is(each.warehouse, 'boston'))),
            Inventory,
          ),
        ),
      ).toBe(false)

      // Mixed If (otherwise !== false)
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each =>
              Expr.when(Eq.is(each.warehouse, 'boston'), {
                then: Ord.gt(each.qty, 0),
                else: Ord.gt(each.reserved, 0),
              }),
            ),
            Inventory,
          ),
        ),
      ).toBe(false)

      // Short-circuit If(R, nonKey, false) IS admitted even when then-arm may refuse
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each =>
              Expr.when(Eq.is(each.warehouse, 'boston'), {
                then: Ord.gt(Num.div(each.qty, each.reserved, { rounding: 'toward-zero' }), 0),
                else: false,
              }),
            ),
            Inventory,
          ),
        ),
      ).toBe(true)

      // Conjunction with a refusing other conjunct is rejected
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each =>
              Bool.and(
                Eq.is(each.warehouse, 'boston'),
                Ord.gt(Num.div(each.qty, each.reserved, { rounding: 'toward-zero' }), 0),
              ),
            ),
            Inventory,
          ),
        ),
      ).toBe(false)

      // Conjunction with a safe non-key conjunct IS admitted (region keeps only the key conjunct)
      const safeConjReads = Graph.readsOf(
        Arr.count($inv.items, each =>
          Bool.and(Eq.is(each.warehouse, 'boston'), Ord.gt(each.qty, 0)),
        ),
        Inventory,
      )
      expect(hasRegion(safeConjReads)).toBe(true)

      // Foreign call inside key test is rejected
      expect(
        hasRegion(
          Graph.readsOf(
            Arr.count($inv.items, each => foreignIsEast(each.warehouse)),
            Inventory,
          ),
        ),
      ).toBe(false)
    })

    it('propagates narrowing through keep at the same list level without stacking segments', () => {
      const bostonKept = Arr.keep($inv.items, each => Eq.is(each.warehouse, 'boston'))
      const countKept = Graph.readsOf(Arr.count(bostonKept), Inventory)
      const regs = regionsOf(countKept)
      expect(regs.length).toBeGreaterThan(0)
      expect(regs.every(r => !r.ordered)).toBe(true)

      // `Arr.every(Arr.keep(L, R), Q)` scopes reads to R
      const everyKept = Graph.readsOf(
        Arr.every(bostonKept, each => Ord.gte(each.qty, 0)),
        Inventory,
      )
      expect(hasRegion(everyKept)).toBe(true)

      // Nested region conjoins into a single segment at the same list level
      const nested = Graph.readsOf(
        Arr.sum(
          bostonKept,
          each => each.qty,
          each => Eq.is(each.tenant, 'acme'),
        ),
        Inventory,
      )
      const allPlaces = [...nested.must, ...Option.getOrElse(nested.may, () => [])]
      for (const place of allPlaces) {
        const regionCount = place.filter(
          seg => typeof seg !== 'string' && Graph.Dynamic.$is('Region')(seg),
        ).length
        expect(regionCount).toBeLessThanOrEqual(1)
      }
      expect(hasRegion(nested)).toBe(true)
    })
  })

  describe('order independence and Dynamic.Order (move)', () => {
    const moveRow = Transition.make({
      state: Inventory,
      input: Schema.Struct({ to: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.move(state.items, ['acme', 'boston', 'sku-1'], input.to),
      ],
    })
    const moveOutside = Transition.make({
      state: Inventory,
      input: Schema.Struct({ to: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.move(state.items, ['acme', 'providence', 'sku-1'], input.to),
      ],
    })

    it('keeps order-independent folds apart from move', () => {
      const moveWrites = Graph.ofState(Transition.footprint(moveRow)).writes
      const orderIndependentExprs = [
        Arr.count($inv.items, each => Eq.is(each.warehouse, 'boston')),
        Arr.sum(
          $inv.items,
          each => each.qty,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Arr.min(
          $inv.items,
          each => each.qty,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Arr.max(
          $inv.items,
          each => each.qty,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Arr.any($inv.items, each => Eq.is(each.warehouse, 'boston')),
        Arr.the(
          $inv.items,
          each => each.qty,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Arr.countDistinct(
          $inv.items,
          each => each.qty,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Arr.count($inv.items),
        Arr.byKey($inv.items, ['acme', 'boston', 'sku-1']),
      ]
      for (const expr of orderIndependentExprs) {
        expect(Graph.disjoint(moveWrites, Graph.readsOf(expr, Inventory))).toBe(true)
      }
    })

    it('meets order-dependent folds inside region and stays apart outside region', () => {
      const moveInWrites = Graph.ofState(Transition.footprint(moveRow)).writes
      const moveOutWrites = Graph.ofState(Transition.footprint(moveOutside)).writes

      const findBoston = Graph.readsOf(
        Arr.find(
          $inv.items,
          each => Eq.is(each.warehouse, 'boston'),
          each => each.qty,
        ),
        Inventory,
      )
      const keepBoston = Graph.readsOf(
        Arr.keep($inv.items, each => Eq.is(each.warehouse, 'boston')),
        Inventory,
      )
      // Non-integral sum (`price: Schema.Number`) is order-dependent
      const floatSumBoston = Graph.readsOf(
        Arr.sum(
          $inv.items,
          each => each.price,
          each => Eq.is(each.warehouse, 'boston'),
        ),
        Inventory,
      )

      expect(Graph.disjoint(moveInWrites, findBoston)).toBe(false)
      expect(Graph.disjoint(moveOutWrites, findBoston)).toBe(true)

      expect(Graph.disjoint(moveInWrites, keepBoston)).toBe(false)
      expect(Graph.disjoint(moveOutWrites, keepBoston)).toBe(true)

      expect(Graph.disjoint(moveInWrites, floatSumBoston)).toBe(false)
      expect(Graph.disjoint(moveOutWrites, floatSumBoston)).toBe(true)
    })
  })

  describe('#747 warehouse example: providence / boston / reserved', () => {
    const bostonSum = Graph.readsOf(
      Arr.sum(
        $inv.items,
        each => each.qty,
        each => Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.warehouse, 'boston')),
      ),
      Inventory,
    )
    const tenantTotal = Graph.readsOf(
      Arr.sum(
        $inv.items,
        each => each.qty,
        each => Eq.is(each.tenant, 'acme'),
      ),
      Inventory,
    )

    const patchProvidenceQty = Transition.make({
      state: Inventory,
      input: Schema.Struct({ qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, ['acme', 'providence', 'sku-1'], () => ({
          qty: input.qty,
        })),
      ],
    })
    const patchBostonReserved = Transition.make({
      state: Inventory,
      input: Schema.Struct({ reserved: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, ['acme', 'boston', 'sku-1'], () => ({
          reserved: input.reserved,
        })),
      ],
    })
    const patchBostonQty = Transition.make({
      state: Inventory,
      input: Schema.Struct({ qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, ['acme', 'boston', 'sku-1'], () => ({
          qty: input.qty,
        })),
      ],
    })

    it('providence qty write is apart from boston sum and meets tenant total', () => {
      const writes = Graph.ofState(Transition.footprint(patchProvidenceQty)).writes
      expect(Verdict.isTrue(Graph.apart(writes, bostonSum))).toBe(true)
      expect(Graph.disjoint(writes, bostonSum)).toBe(true)
      expect(Verdict.isFalse(Graph.apart(writes, tenantTotal))).toBe(true)
      expect(Graph.disjoint(writes, tenantTotal)).toBe(false)
    })

    it('boston reserved write meets neither boston qty sum nor tenant qty total', () => {
      const writes = Graph.ofState(Transition.footprint(patchBostonReserved)).writes
      expect(Graph.disjoint(writes, bostonSum)).toBe(true)
      expect(Graph.disjoint(writes, tenantTotal)).toBe(true)
    })

    it('boston qty write meets both boston sum and tenant total', () => {
      const writes = Graph.ofState(Transition.footprint(patchBostonQty)).writes
      expect(Graph.disjoint(writes, bostonSum)).toBe(false)
      expect(Graph.disjoint(writes, tenantTotal)).toBe(false)
    })

    it('count over kept region stays apart from non-key field write inside region', () => {
      const countBoston = Graph.readsOf(
        Arr.count(Arr.keep($inv.items, each => Eq.is(each.warehouse, 'boston'))),
        Inventory,
      )
      const reservedWrites = Graph.ofState(Transition.footprint(patchBostonReserved)).writes
      expect(Graph.disjoint(reservedWrites, countBoston)).toBe(true)
    })
  })

  describe('insert, remove, removeWhere, patchWhere, and key-changing patch', () => {
    const bostonSum = Graph.readsOf(
      Arr.sum(
        $inv.items,
        each => each.qty,
        each => Eq.is(each.warehouse, 'boston'),
      ),
      Inventory,
    )

    it('insert inside region meets; insert outside region is apart', () => {
      const insertProv = Transition.make({
        state: Inventory,
        input: Schema.Struct({ qty: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.insert(state.items, {
            tenant: 'acme',
            warehouse: 'providence',
            sku: 'sku-9',
            qty: input.qty,
            reserved: 0,
            price: 10,
          }),
        ],
      })
      const insertBoston = Transition.make({
        state: Inventory,
        input: Schema.Struct({ qty: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.insert(state.items, {
            tenant: 'acme',
            warehouse: 'boston',
            sku: 'sku-9',
            qty: input.qty,
            reserved: 0,
            price: 10,
          }),
        ],
      })
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(insertProv)).writes, bostonSum),
      ).toBe(true)
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(insertBoston)).writes, bostonSum),
      ).toBe(false)
    })

    it('remove and removeWhere outside region are apart; inside region meet', () => {
      const removeProv = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.remove(state.items, ['acme', 'providence', 'sku-1'])],
      })
      const removeBoston = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.remove(state.items, ['acme', 'boston', 'sku-1'])],
      })
      const removeWhereProv = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.removeWhere(state.items, each => Eq.is(each.warehouse, 'providence')),
        ],
      })
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(removeProv)).writes, bostonSum),
      ).toBe(true)
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(removeBoston)).writes, bostonSum),
      ).toBe(false)
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(removeWhereProv)).writes, bostonSum),
      ).toBe(true)
    })

    it('key-changing patch emits whole-row old + new keys and meets if either enters region', () => {
      const rekeyOutside = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patch(state.items, ['acme', 'providence', 'sku-1'], () => ({
            warehouse: 'nyc',
          })),
        ],
      })
      const rekeyIntoBoston = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patch(state.items, ['acme', 'providence', 'sku-1'], () => ({
            warehouse: 'boston',
          })),
        ],
      })
      const rekeyOutOfBoston = Transition.make({
        state: Inventory,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patch(state.items, ['acme', 'boston', 'sku-1'], () => ({
            warehouse: 'nyc',
          })),
        ],
      })
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(rekeyOutside)).writes, bostonSum),
      ).toBe(true)
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(rekeyIntoBoston)).writes, bostonSum),
      ).toBe(false)
      expect(
        Graph.disjoint(Graph.ofState(Transition.footprint(rekeyOutOfBoston)).writes, bostonSum),
      ).toBe(false)
    })
  })

  describe('intervals, Abstract.facts, two-region conjunctions, and Unknown', () => {
    const midWindow = Graph.readsOf(
      Arr.sum(
        $seq.rows,
        each => each.amount,
        each => Bool.and(Ord.gte(each.seq, 10), Ord.lt(each.seq, 20)),
      ),
      SeqState,
    )

    it('decides concrete interval membership without /abstract', () => {
      const patch25 = Transition.make({
        state: SeqState,
        input: Schema.Struct({ amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 25, () => ({ amount: input.amount })),
        ],
      })
      const patch15 = Transition.make({
        state: SeqState,
        input: Schema.Struct({ amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 15, () => ({ amount: input.amount })),
        ],
      })
      expect(Graph.disjoint(Graph.ofState(Transition.footprint(patch25)).writes, midWindow)).toBe(
        true,
      )
      expect(Graph.disjoint(Graph.ofState(Transition.footprint(patch15)).writes, midWindow)).toBe(
        false,
      )
    })

    it('uses Abstract.facts for symbolic interval keys and records receipt', () => {
      const HighInput = Schema.Struct({
        seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(20)),
        amount: Schema.Int,
      })
      const patchHigh = Transition.make({
        state: SeqState,
        input: HighInput,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, input.seq, () => ({ amount: input.amount })),
        ],
      })
      const writes = Graph.ofState(Transition.footprint(patchHigh)).writes

      // Without facts: Unknown, never apart
      const withoutFacts = Graph.apart(writes, midWindow)
      expect(Verdict.isUnknown(withoutFacts)).toBe(true)
      expect(Graph.disjoint(writes, midWindow)).toBe(false)

      // With sliced Abstract.facts: proven apart with non-empty assumptions receipt
      const facts = Abstract.facts({ state: SeqState, input: HighInput })
      const withFacts = apartWithReceipt(writes, midWindow, { facts })
      expect(Verdict.isTrue(withFacts.verdict)).toBe(true)
      expect(withFacts.receipt.assumptions.length).toBeGreaterThan(0)
      expect(Graph.disjoint(writes, midWindow, { facts })).toBe(true)
    })

    it('decides two disjoint interval regions via FactSource.withSlice (collision-free)', () => {
      const patchLow = Transition.make({
        state: SeqState,
        input: Schema.Struct({ amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.rows,
            each => Ord.lt(each.seq, 10),
            () => ({ amount: input.amount }),
          ),
        ],
      })
      const writes = Graph.ofState(Transition.footprint(patchLow)).writes

      // Even when caller already has a `__key` slice, withSlice allocates `__key_0` cleanly
      const facts = Abstract.facts({
        __key: Schema.Struct({ seq: Schema.Int }),
        state: SeqState,
      })
      expect(Verdict.isTrue(Graph.apart(writes, midWindow, { facts }))).toBe(true)
      expect(Graph.disjoint(writes, midWindow, { facts })).toBe(true)

      // Direct prefix collision on withSlice returns undefined
      expect(facts.withSlice?.(['__key'], Schema.Struct({ x: Schema.Int }))).toBeUndefined()
      expect(facts.withSlice?.(['__key_0'], Schema.Struct({ x: Schema.Int }))).toBeDefined()

      // Overlapping interval regions stay Unknown, never apart
      const patchOverlap = Transition.make({
        state: SeqState,
        input: Schema.Struct({ amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patchWhere(
            state.rows,
            each => Ord.lt(each.seq, 15),
            () => ({ amount: input.amount }),
          ),
        ],
      })
      const overlapWrites = Graph.ofState(Transition.footprint(patchOverlap)).writes
      expect(Verdict.isUnknown(Graph.apart(overlapWrites, midWindow, { facts }))).toBe(true)
      expect(Graph.disjoint(overlapWrites, midWindow, { facts })).toBe(false)
    })

    it('never skips on null evaluation or Unknown', () => {
      const patchNull = Transition.make({
        state: SeqState,
        input: Schema.Struct({ amount: Schema.Int }),
        apply: ({ state, input }) => [
          Transition.patch(state.rows, null as unknown as number, () => ({
            amount: input.amount,
          })),
        ],
      })
      const writes = Graph.ofState(Transition.footprint(patchNull)).writes
      const verdict = Graph.apart(writes, midWindow)
      expect(Verdict.isUnknown(verdict)).toBe(true)
      expect(Graph.disjoint(writes, midWindow)).toBe(false)
    })

    it('cannot use a private slice as a fact about a row', () => {
      const Row = Schema.Struct({ seq: Schema.Int, amount: Schema.Int })
      const Rows = Schema.Struct({ rows: Arr.keyed(Row, each => each.seq) })
      const patch = Transition.make({
        state: Rows,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patchWhere(
            state.rows,
            each => Ord.gt(each.seq, 10),
            () => ({ amount: 77 }),
          ),
        ],
      })
      const total = Arr.sum(
        Path.forSchema(Rows).rows,
        each => each.amount,
        each => Ord.gt(each.seq, 15),
      )
      const before = Schema.decodeUnknownSync(Rows)({ rows: [{ seq: 20, amount: 1 }] })
      const after = Result.getOrThrow(Transition.step(patch, before, {})).state
      expect(Expr.evalResult(total, before)).toEqual(Result.succeed(1))
      expect(Expr.evalResult(total, after)).toEqual(Result.succeed(77))
      const base = Abstract.facts({ state: Rows })
      const facts = base.withSlice?.(
        ['__key'],
        Schema.Struct({ seq: Schema.Int.check(Schema.isLessThan(5)) }),
      )
      if (!facts) throw new Error('expected an unused slice')
      const writes = Graph.ofState(Transition.footprint(patch)).writes
      expect(Graph.disjoint(writes, Graph.readsOf(total, Rows), { facts })).toBe(false)
    })

    it('keeps region binders separate from caller slices omitted from partial facts', () => {
      const Row = Schema.Struct({ seq: Schema.Int, amount: Schema.Int })
      const Rows = Schema.Struct({ rows: Arr.keyed(Row, each => each.seq) })
      const Cutoff = Schema.Struct({ seq: Schema.Int })
      const shape = { state: Rows, __key: Cutoff, __key_0: Cutoff }
      const env = Path.forEnv(shape)
      const patchLow = Transition.make({
        state: Rows,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patchWhere(
            state.rows,
            each => Ord.lt(each.seq, 10),
            () => ({ amount: 99 }),
          ),
        ],
      })
      const writes = Transition.footprint(patchLow).writes
      const before = Schema.decodeUnknownSync(Rows)({ rows: [{ seq: 1, amount: 2 }] })
      const after = Result.getOrThrow(Transition.step(patchLow, before, {})).state
      const slices = { __key: { seq: 5 }, __key_0: { seq: 5 } }
      const cases = [
        [env.__key.seq, Abstract.facts({ state: Rows })],
        [env.__key_0.seq, Abstract.facts({ state: Rows, __key: Cutoff })],
      ] as const
      for (const [cutoff, facts] of cases) {
        const term = Arr.sum(
          env.state.rows,
          each => each.amount,
          each => Ord.lt(each.seq, cutoff),
        )
        const reads = Graph.readsOf(term, shape)
        expect(Expr.evalResult(term, { state: before, ...slices })).toEqual(Result.succeed(2))
        expect(Expr.evalResult(term, { state: after, ...slices })).toEqual(Result.succeed(99))
        expect(Graph.disjoint(writes, reads, { facts })).toBe(false)
      }
    })

    it('builds regionGuard for dynamic symbolic write key', () => {
      const AnyInput = Schema.Struct({ seq: Schema.Int, amount: Schema.Int })
      const patchDynamic = Transition.make({
        state: SeqState,
        input: AnyInput,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, input.seq, () => ({ amount: input.amount })),
        ],
      })
      const writes = Graph.ofState(Transition.footprint(patchDynamic)).writes
      const guard = regionGuard(writes, midWindow)
      expect(Option.isSome(guard)).toBe(true)
      if (Option.isSome(guard)) {
        expect(guard.value.list).toEqual(['rows'])
        expect(guard.value.writeKeys).toHaveLength(1)
        expect(Node.$is('Call')(guard.value.when)).toBe(true)
      }
    })
  })
})
