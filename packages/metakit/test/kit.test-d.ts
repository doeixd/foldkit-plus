import { Function, Schema, pipe } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition } from '../src/index.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Policy from '../src/policy.js'

describe('@doeixd/metakit/kit types', () => {
  it('Ref and Refs preserve exact owner, name, def, and AddressText; cross-owner refs fail', () => {
    const Coupons = Kit.refs('billing.coupon', {
      welcome: { bps: 1000 },
      vip: { bps: 2000 },
    })
    const Roles = Kit.refs('auth.role', {
      vip: { level: 5 },
    })

    expectTypeOf(Coupons.vip.owner).toEqualTypeOf<'billing.coupon'>()
    expectTypeOf(Coupons.vip.name).toEqualTypeOf<'vip'>()
    expectTypeOf(Coupons.vip.def).toEqualTypeOf<{ readonly bps: 2000 }>()
    expectTypeOf(Coupons.vip.address).toEqualTypeOf<Kit.AddressText>()

    expectTypeOf<Kit.RefOwner<typeof Coupons>>().toEqualTypeOf<'billing.coupon'>()
    expectTypeOf<Kit.RefOwner<typeof Coupons.vip>>().toEqualTypeOf<'billing.coupon'>()
    expectTypeOf<Kit.RefName<typeof Coupons>>().toEqualTypeOf<'welcome' | 'vip'>()
    expectTypeOf<Kit.RefName<typeof Coupons.vip>>().toEqualTypeOf<'vip'>()
    expectTypeOf<Kit.RefDef<typeof Coupons.vip>>().toEqualTypeOf<{ readonly bps: 2000 }>()

    const resolved = Kit.resolve(Coupons, Coupons.vip)
    expectTypeOf(resolved).toEqualTypeOf(Coupons.vip)

    // Ref from another owner does not compile
    // @ts-expect-error wrong owner ref
    Kit.resolve(Coupons, Roles.vip)

    // Raw string does not compile (rule 22)
    // @ts-expect-error raw string is not a Ref
    Kit.resolve(Coupons, 'vip')

    // Reserved property name does not compile
    Kit.refs('bad', {
      // @ts-expect-error reserved key
      then: 1,
    })
  })

  it('RefTable enforces exhaustiveness, narrows lookup return type, and rejects wrong-owner refs', () => {
    const Coupons = Kit.refs('billing.coupon', {
      welcome: { bps: 1000 },
      vip: { bps: 2000 },
    })
    const Other = Kit.refs('other.coupon', {
      welcome: { bps: 1000 },
      vip: { bps: 2000 },
    })

    const labels = Kit.table(Coupons, [
      [Coupons.welcome, 'Welcome' as const],
      [Coupons.vip, 42 as const],
    ])

    expectTypeOf(Kit.lookup(labels, Coupons.welcome)).toEqualTypeOf<'Welcome'>()
    expectTypeOf(Kit.lookup(labels, Coupons.vip)).toEqualTypeOf<42>()

    const lookupAny = (coupon: Kit.RefOf<typeof Coupons>) => Kit.lookup(labels, coupon)
    expectTypeOf(lookupAny).returns.toEqualTypeOf<'Welcome' | 42>()

    // @ts-expect-error wrong owner ref
    Kit.lookup(labels, Other.vip)

    // Missing ref fails at compile time
    // @ts-expect-error missing entry for 'vip'
    Kit.table(Coupons, [[Coupons.welcome, 'Welcome']])
  })

  it('ReaderSlot and Carried preserve slot types and reject uncarried or wrong-slot values', () => {
    const EvalSlot = Kit.readerSlot<(x: number) => string>()('dsl/eval')
    const SqlSlot = Kit.readerSlot<() => boolean>()('dsl/sql')

    expectTypeOf<Kit.ReaderOf<typeof EvalSlot>>().toEqualTypeOf<(x: number) => string>()

    const plain = { id: 'p1' }
    const carried = Kit.carry(plain, EvalSlot, x => String(x))
    const both = Kit.carry(carried, SqlSlot, () => true)

    expectTypeOf(Kit.readerOf(carried, EvalSlot)).toEqualTypeOf<(x: number) => string>()
    expectTypeOf(Kit.readerOf(both, EvalSlot)).toEqualTypeOf<(x: number) => string>()
    expectTypeOf(Kit.readerOf(both, SqlSlot)).toEqualTypeOf<() => boolean>()

    // @ts-expect-error plain object does not carry EvalSlot
    Kit.readerOf(plain, EvalSlot)

    // @ts-expect-error carried does not carry SqlSlot
    Kit.readerOf(carried, SqlSlot)
  })

  it('staged builder infers across stages without annotations and rejects collisions, forward refs, and wrong member types', () => {
    const Order = Schema.Struct({
      subtotal: Schema.Int,
      tax: Schema.Int,
    })
    const EvalSlot = Kit.readerSlot<<E, A>(e: Kit.Expr<E, A>, env: E) => A>()('order/eval')

    const plan = Kit.staged<Kit.Expr<typeof Order.Type, unknown>>()(Path.from(Order), {
      owner: 'order',
      carry: [EvalSlot, (e, env) => Expr.eval(e, env)],
    })
      .step(({ base }) => ({
        withTax: Num.add(base.subtotal, base.tax),
      }))
      .step(({ derived }) => ({
        isLarge: Ord.gte(derived.withTax, 10_000),
      }))
      .build()

    expectTypeOf(plan.refs.withTax).toEqualTypeOf<
      Kit.Ref<'order', 'withTax', Kit.Expr<typeof Order.Type, number>>
    >()
    expectTypeOf(plan.refs.isLarge).toEqualTypeOf<
      Kit.Ref<'order', 'isLarge', Kit.Expr<typeof Order.Type, boolean>>
    >()
    expectTypeOf(Kit.readerOf(plan, EvalSlot)).toEqualTypeOf<
      <E, A>(e: Kit.Expr<E, A>, env: E) => A
    >()

    // Duplicate key is an error on that key
    Kit.staged(Path.from(Order))
      .step(({ base }) => ({ a: base.subtotal }))
      .step(() => ({
        // @ts-expect-error duplicate key 'a'
        a: 123,
      }))

    // Forward reference to a member not yet defined fails
    Kit.staged(Path.from(Order)).step(({ derived }) => ({
      // @ts-expect-error 'future' does not exist on earlier stages
      a: derived.future,
    }))

    // Constrained builder rejects a non-matching value type on the offending key
    Kit.staged<Kit.Expr<typeof Order.Type, unknown>>()(Path.from(Order)).step(() => ({
      // @ts-expect-error number is not Expr<Order, unknown>
      bad: 42,
    }))
  })

  it('curated utility types do not widen and stay exact under inference', () => {
    const A = Schema.Struct({ x: Schema.Int, opt: Schema.NullOr(Schema.Int) })
    const B = Schema.Struct({ y: Schema.String })
    type EnvA = typeof A.Type
    type EnvB = typeof B.Type

    // EnvOf
    expectTypeOf<Kit.EnvOf<{ readonly a: typeof A; readonly b: typeof B }>>().toEqualTypeOf<{
      readonly a: EnvA
      readonly b: EnvB
    }>()

    // TermInput, EnvOfInput, ValueOfInput, NullOf, EnvOfAll, NullOfAll, StrictExpr
    const $a = Path.from(A)
    const $b = Path.from(B)
    expectTypeOf<Kit.EnvOfInput<typeof $a.x>>().toEqualTypeOf<EnvA>()
    expectTypeOf<Kit.EnvOfInput<42>>().toEqualTypeOf<unknown>()
    expectTypeOf<Kit.ValueOfInput<typeof $a.x>>().toEqualTypeOf<number>()
    expectTypeOf<Kit.ValueOfInput<typeof $a.opt>>().toEqualTypeOf<number | null>()
    expectTypeOf<Kit.NullOf<typeof $a.x>>().toEqualTypeOf<never>()
    expectTypeOf<Kit.NullOf<typeof $a.opt>>().toEqualTypeOf<null>()
    expectTypeOf<Kit.EnvOfAll<readonly [typeof $a.x, typeof $b.y]>>().toEqualTypeOf<EnvA & EnvB>()
    expectTypeOf<Kit.EnvOfAll<readonly [typeof $a.x, 5]>>().toEqualTypeOf<EnvA>()
    expectTypeOf<Kit.NullOfAll<readonly [typeof $a.x, 5]>>().toEqualTypeOf<never>()
    expectTypeOf<Kit.NullOfAll<readonly [typeof $a.opt, 5]>>().toEqualTypeOf<null>()
    expectTypeOf<Kit.StrictExpr<readonly [typeof $a.x, 5], number>>().toEqualTypeOf<
      Kit.Expr<EnvA, number>
    >()
    expectTypeOf<Kit.StrictExpr<readonly [typeof $a.opt, 5], number>>().toEqualTypeOf<
      Kit.Expr<EnvA, number | null>
    >()

    // EnvOfValues & UnionToIntersection
    expectTypeOf<Kit.EnvOfValues<typeof $a.x | typeof $b.y>>().toEqualTypeOf<EnvA & EnvB>()
    expectTypeOf<Kit.EnvOfValues<1 | 'hi'>>().toEqualTypeOf<unknown>()
    expectTypeOf<Kit.UnionToIntersection<{ a: 1 } | { b: 2 }>>().toEqualTypeOf<
      { a: 1 } & { b: 2 }
    >()

    // Custom dual combinator using TermInput + StrictExpr infers without annotations
    const capAt: {
      <const Cap extends Kit.TermInput<number | null>>(
        cap: Cap,
      ): <const Val extends Kit.TermInput<number | null>>(
        value: Val,
      ) => Kit.StrictExpr<readonly [Val, Cap], number>
      <
        const Val extends Kit.TermInput<number | null>,
        const Cap extends Kit.TermInput<number | null>,
      >(
        value: Val,
        cap: Cap,
      ): Kit.StrictExpr<readonly [Val, Cap], number>
    } = Function.dual(2, (value: Kit.TermInput<number | null>, cap: Kit.TermInput<number | null>) =>
      Expr.when(Ord.gt(value, cap), { then: cap, else: value }),
    )

    const nonNull = pipe($a.x, capAt(100))
    const nullable = pipe($a.opt, capAt(100))
    expectTypeOf(nonNull).toEqualTypeOf<Kit.Expr<EnvA, number>>()
    expectTypeOf(nullable).toEqualTypeOf<Kit.Expr<EnvA, number | null>>()

    // MessageOf, InputOf, StateOf, RuleOf, Operation ArgsOf/ResultOf/NullsOf
    const AddOp = Operation.define({
      id: 'kit.typecheck.add',
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
    })
    expectTypeOf<Kit.ArgsOf<typeof AddOp>>().toEqualTypeOf<
      readonly [typeof Schema.Int, typeof Schema.Int]
    >()
    expectTypeOf<Kit.ResultOf<typeof AddOp>>().toEqualTypeOf<typeof Schema.Int>()
    expectTypeOf<Kit.NullsOf<typeof AddOp>>().toEqualTypeOf<'strict'>()

    const Inc = Transition.make({
      state: A,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [Transition.add(state.x, input.by)],
    })
    const M = Machine.make({ state: A, transitions: { Inc } })
    expectTypeOf<Kit.MessageOf<typeof M.transitions>>().toEqualTypeOf<{
      readonly _tag: 'Inc'
      readonly input: { readonly by: number }
    }>()
    expectTypeOf<Kit.InputOf<typeof Inc>>().toEqualTypeOf<{ readonly by: number }>()

    const States = Machine.states({ Idle: {}, Active: { count: Schema.Int } })
    type SShape = typeof States extends Machine.States<infer Shape, any> ? Shape : never
    expectTypeOf<Kit.StateOf<SShape>>().toEqualTypeOf<
      { readonly _tag: 'Idle' } | { readonly _tag: 'Active'; readonly count: number }
    >()

    const P = Policy.make({
      row: A,
      principal: B,
      rules: ({ row }) => ({ positive: Ord.gt(row.x, 0) }),
    })
    expectTypeOf<Kit.RuleOf<typeof P.rules>>().toEqualTypeOf<
      Kit.Expr<Kit.PolicyEnv<EnvA, EnvB>, boolean> & { readonly name: 'positive' }
    >()

    // ExactKeys & NoCollisions
    type CheckedExact = Kit.ExactKeys<'a' | 'b', { a: 1; c: 2 }>
    expectTypeOf<CheckedExact>().toEqualTypeOf<{ readonly c: never }>()
    type CheckedCollision = Kit.NoCollisions<{ a: 1 }, { a: 2; b: 3 }>
    expectTypeOf<CheckedCollision>().toEqualTypeOf<{
      readonly a: { readonly 'duplicate key': 'a' }
    }>()
  })
})
