import { Equal, Hash, HashMap, Option, PrimaryKey, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Address from '../src/address.js'
import { Expr, Num, Path, Transition } from '../src/index.js'
import * as Kit from '../src/kit.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'

describe('@doeixd/metakit/kit', () => {
  describe('typed references (refs, resolve, has, isRef, table, lookup)', () => {
    it('turns a record of definitions into frozen Ref handles aligned with Address PrimaryKey', () => {
      const Tiers = Kit.refs('pricing.tier', {
        standard: { discountBps: 0 },
        vip: { discountBps: 1500 },
      })

      expect(Kit.isRef(Tiers.vip)).toBe(true)
      expect(Kit.isRef({ owner: 'pricing.tier', name: 'vip' })).toBe(false)
      expect(Kit.isRef(null)).toBe(false)

      expect(Tiers.vip.owner).toBe('pricing.tier')
      expect(Tiers.vip.name).toBe('vip')
      expect(Tiers.vip.def).toEqual({ discountBps: 1500 })
      expect(Object.isFrozen(Tiers)).toBe(true)
      expect(Object.isFrozen(Tiers.vip)).toBe(true)

      // PrimaryKey & address match @doeixd/metakit/address byte-for-byte
      const addr = Address.make(Address.define('pricing.tier', 'vip'))
      expect(Tiers.vip.address).toBe(Address.text(addr))
      expect(PrimaryKey.value(Tiers.vip)).toBe(Address.text(addr))
      expect(PrimaryKey.value(Tiers.vip)).toBe(PrimaryKey.value(addr))
      expect(JSON.stringify(Tiers.vip)).toBe('["pricing.tier","vip"]')
      expect(String(Tiers.vip)).toBe('Ref(pricing.tier.vip)')

      // Address.decode accepts PrimaryKey.value(ref)
      const decoded = Address.decode(Address.define('pricing.tier', 'vip'))(
        PrimaryKey.value(Tiers.vip),
      )
      expect(decoded._tag).toBe('Success')
    })

    it('uses identity equality across separate refs() calls even with the same owner string', () => {
      const A = Kit.refs('rules', { vip: 1, std: 2 })
      const B = Kit.refs('rules', { vip: 1, std: 2 })

      expect(Equal.equals(A.vip, A.vip)).toBe(true)
      expect(Equal.equals(A.vip, A.std)).toBe(false)
      expect(Equal.equals(A.vip, B.vip)).toBe(false)
      expect(Hash.hash(A.vip)).toBe(Hash.hash(A.vip))

      let map = HashMap.empty<Kit.AnyRef, string>()
      map = HashMap.set(map, A.vip, 'from-A')
      map = HashMap.set(map, B.vip, 'from-B')
      expect(Option.getOrUndefined(HashMap.get(map, A.vip))).toBe('from-A')
      expect(Option.getOrUndefined(HashMap.get(map, B.vip))).toBe('from-B')
      expect(HashMap.size(map)).toBe(2)

      expect(Kit.has(A, A.vip)).toBe(true)
      expect(Kit.has(A, B.vip)).toBe(false)
      expect(Kit.resolve(A, A.vip)).toBe(A.vip)
      expect(() => Kit.resolve(A, B.vip)).toThrow(/not a member of this definition/)
      expect(() => Kit.resolve(A, B.vip, 'Pricing.apply')).toThrow(/Pricing\.apply/)
    })

    it('rejects empty owner and reserved property names loudly', () => {
      expect(() => Kit.refs('', { a: 1 })).toThrow(/non-empty/)
      expect(() => Kit.refs('   ', { a: 1 })).toThrow(/non-empty/)
      expect(() => Kit.refs('ok', { then: 1 } as never)).toThrow(/reserved property name/)
      expect(() => Kit.refs('ok', { constructor: 1 } as never)).toThrow(/reserved property name/)
      expect(() => Kit.refs('ok', { prototype: 1 } as never)).toThrow(/reserved property name/)
    })

    it('builds exhaustive Ref-keyed tables and refuses missing, duplicate, or foreign refs', () => {
      const Coupons = Kit.refs('coupon', {
        welcome: 1000,
        vip: 2000,
      })
      const Other = Kit.refs('coupon', {
        welcome: 1000,
        vip: 2000,
      })

      const labels = Kit.table(Coupons, [
        [Coupons.welcome, 'Welcome'],
        [Coupons.vip, 'VIP'],
      ])

      expect(Kit.lookup(labels, Coupons.welcome)).toBe('Welcome')
      expect(Kit.lookup(labels, Coupons.vip)).toBe('VIP')
      expect(labels.entries).toHaveLength(2)
      expect(Object.isFrozen(labels)).toBe(true)

      expect(() => Kit.lookup(labels, Other.vip)).toThrow(/not a member/)
      expect(() => Kit.table(Coupons, [[Coupons.welcome, 'Welcome']] as never)).toThrow(
        /missing entries for "vip"/,
      )
      expect(() =>
        Kit.table(Coupons, [
          [Coupons.welcome, 'A'],
          [Coupons.welcome, 'B'],
          [Coupons.vip, 'C'],
        ] as never),
      ).toThrow(/duplicate entry/)
      expect(() =>
        Kit.table(Coupons, [
          [Other.welcome, 'A'],
          [Coupons.vip, 'B'],
        ] as never),
      ).toThrow(/not a member/)
    })
  })

  describe('value-carried readers (readerSlot, carry, readerOf, findReader, hasReader)', () => {
    it('attaches non-enumerable readers without mutating the original and composes multiple slots', () => {
      const EvalSlot = Kit.readerSlot<(x: number) => number>()('test/eval')
      const ShowSlot = Kit.readerSlot<() => string>()('test/show')

      const base = Object.freeze({ factor: 3 })
      const withEval = Kit.carry(base, EvalSlot, x => x * base.factor)
      const withBoth = Kit.carry(withEval, ShowSlot, () => `x * ${base.factor}`)

      expect(Kit.hasReader(base, EvalSlot)).toBe(false)
      expect(Option.isNone(Kit.findReader(base, EvalSlot))).toBe(true)

      expect(Kit.hasReader(withEval, EvalSlot)).toBe(true)
      expect(Kit.hasReader(withEval, ShowSlot)).toBe(false)
      expect(Kit.readerOf(withEval, EvalSlot)(4)).toBe(12)

      // Composing a second slot keeps the first slot intact
      expect(Kit.hasReader(withBoth, EvalSlot)).toBe(true)
      expect(Kit.hasReader(withBoth, ShowSlot)).toBe(true)
      expect(Kit.readerOf(withBoth, EvalSlot)(5)).toBe(15)
      expect(Kit.readerOf(withBoth, ShowSlot)()).toBe('x * 3')

      // Carried slots are non-enumerable so JSON/Object.keys only see the data
      expect(Object.keys(withBoth)).toEqual(['factor'])
      expect(JSON.stringify(withBoth)).toBe('{"factor":3}')
    })

    it('rejects empty slot id, duplicate carry on the same slot, non-objects, and missing readerOf', () => {
      expect(() => Kit.readerSlot<number>()('')).toThrow(/non-empty/)
      expect(() => Kit.readerSlot<number>()('  ')).toThrow(/non-empty/)

      const Slot = Kit.readerSlot<number>()('test/dup')
      const Put = Transition.make({
        state: Schema.Struct({ n: Schema.Int }),
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const put = Kit.carry(Put, Slot, 42)
      expect(Transition.isTransition(put)).toBe(true)
      expect(Result.getOrThrow(Transition.step(put, { n: 0 }, {})).state).toEqual({ n: 1 })
      expect(Transition.isTransition(Kit.carry({ ...Put }, Slot, 42))).toBe(false)
      const carried = Kit.carry({ a: 1 }, Slot, 42)
      expect(() => Kit.carry(carried, Slot, 99)).toThrow(/already carried/)
      expect(() => Kit.carry(null as never, Slot, 1)).toThrow(/non-null object/)
      expect(() => Kit.readerOf({} as never, Slot)).toThrow(/does not carry reader slot/)
    })
  })

  describe('staged builder (staged)', () => {
    it('accumulates dependency-ordered stages, branches immutably, attaches refs and carried reader', () => {
      const Order = Schema.Struct({ subtotal: Schema.Int, shipping: Schema.Int })
      type EvalFn = <Env, A>(expr: Kit.Expr<Env, A>, env: Env) => A
      const EvalSlot = Kit.readerSlot<EvalFn>()('staged-test/eval')

      const stage1 = Kit.staged<Kit.Expr<typeof Order.Type, unknown>>()(Path.from(Order), {
        owner: 'order.plan',
        carry: [EvalSlot, (expr, env) => Expr.eval(expr, env)],
        validate: (value, key) => {
          if (!Expr.isExpr(value)) throw new Error(`expected Expr for ${key}`)
        },
      }).step(({ base }) => ({
        withShipping: Num.add(base.subtotal, base.shipping),
      }))

      // Branching immutably from stage1 produces two independent plans
      const planA = stage1
        .step(({ derived }) => ({
          total: Num.add(derived.withShipping, 100),
        }))
        .build()

      const planB = stage1
        .step(({ derived }) => ({
          total: Num.sub(derived.withShipping, 50),
        }))
        .build()

      expect(planA.stages).toHaveLength(2)
      expect(planA.owner).toBe('order.plan')
      expect(PrimaryKey.value(planA.refs.total)).toBe('["order.plan","total"]')

      const run = Kit.readerOf(planA, EvalSlot)
      expect(run(planA.refs.total.def, { subtotal: 1000, shipping: 200 })).toBe(1300)
      expect(
        Kit.readerOf(planB, EvalSlot)(planB.refs.total.def, { subtotal: 1000, shipping: 200 }),
      ).toBe(1150)
      // Separate builds have distinct ref identities
      expect(Kit.has(planA.refs, planB.refs.total)).toBe(false)
    })

    it('supports unconstrained staged(base) with default build() and custom build(seal)', () => {
      const built = Kit.staged({ factor: 2 })
        .step(({ base }) => ({ a: base.factor + 1 }))
        .step(({ derived }) => ({ b: derived.a * 10 }))
        .build()

      expect(built.base).toEqual({ factor: 2 })
      expect(built.derived).toEqual({ a: 3, b: 30 })
      expect(built.stages).toEqual([{ a: 3 }, { b: 30 }])

      const sealed = Kit.staged({ factor: 2 })
        .step(({ base }) => ({ a: base.factor + 1 }))
        .build(({ derived }) => ({ sum: derived.a + 5 }))
      expect(sealed).toEqual({ sum: 8 })
    })

    it('refuses duplicate keys, reserved keys, empty owner, and failing validate callbacks', () => {
      expect(() => Kit.staged({}, { owner: '' })).toThrow(/non-empty/)

      const s1 = Kit.staged({}).step(() => ({ a: 1 }))
      expect(() => s1.step(() => ({ a: 2 }) as never)).toThrow(/duplicate key "a"/)
      expect(() => s1.step(() => ({ then: 2 }) as never)).toThrow(/reserved key "then"/)
      expect(() =>
        Kit.staged(
          {},
          {
            validate: (_v, key) => {
              throw new Error(`bad ${key}`)
            },
          },
        ).step(() => ({ x: 1 })),
      ).toThrow(/bad x/)
    })
  })

  describe('dual and dualLanguage re-exported from @doeixd/metakit/kit', () => {
    it('supports pipeable binary operations without importing reader modules', () => {
      const Sub = Operation.define({
        id: 'kit.sub',
        args: [Schema.Int, Schema.Int],
        returns: Schema.Int,
      })
      const L = Language.make({ math: { sub: Sub } })
      const impls = Language.complete(
        L,
        Operation.implementations(
          'kit-test',
          Operation.implement(Sub, (a, b) => a - b),
        ),
      )
      const D = Kit.dualLanguage(L)
      const subSecond = Kit.dual(Sub, { self: 1 })
      const S = Schema.Struct({ x: Schema.Int })
      const $ = Path.from(S)

      expect(Expr.eval(pipe($.x, D.math.sub(3)), { x: 10 }, { foreign: impls })).toBe(7)
      expect(Expr.eval(pipe($.x, subSecond(10)), { x: 3 }, { foreign: impls })).toBe(7)
    })
  })
})
