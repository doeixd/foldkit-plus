/**
 * Regression tests for the first soundness pass over `@doeixd/metakit/prove`,
 * `@doeixd/metakit/abstract`, and `@doeixd/metakit/policy` (H1-H16), plus a
 * seeded soundness property checking every `True` verdict against evaluation
 * and replaying every `False` counterexample.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
  Verdict,
  patchFold,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import { randomOf } from './support/generateTransitions.js'
import { under } from './support/witness.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const run = Effect.runPromise
const opts: Prove.ProveOptions = { timeoutMs: 10_000 }

const typed = <Env, T>(expr: { readonly node: Node.Node }): Expr.Expr<Env, T> =>
  Expr.fromNode<Env, T>(expr.node)

describe('prover and Abstract soundness pass (H1-H16)', () => {
  describe('H1: num.div and num.rem with onZero: "null" may return null', () => {
    const Pair = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    type Pair = typeof Pair.Type

    it('does not prove a non-nullable write from Num.div(..., { onZero: "null" })', async () => {
      const tr = Transition.make({
        state: Pair,
        input: Schema.Undefined,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            typed(Num.div(state.x, state.y, { rounding: 'floor', onZero: 'null' })),
          ),
        ],
      })
      const stepped = Transition.step(tr, { x: 1, y: 0 }, undefined)
      // The step refuses the null its write would leave in an Int field (W12 item 66).
      expect(Result.isFailure(stepped) && stepped.failure.why._tag === 'Invalid').toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(Pair, tr))).toBe(false)
      const proved = await run(Prove.transition(Pair, tr, opts))
      expect(Verdict.isTrue(proved)).toBe(false)
      if (Verdict.isFalse(proved)) expect(Option.isSome(proved.witness)).toBe(true)
    }, 30_000)

    it('does not prove a non-nullable write or goal from Num.rem(..., { onZero: "null" })', async () => {
      const tr = Transition.make({
        state: Pair,
        input: Schema.Undefined,
        apply: ({ state }) => [
          Transition.set(state.x, typed(Num.rem(state.x, state.y, { onZero: 'null' }))),
        ],
      })
      const next = Path.forEnv({ next: Pair }).next
      expect(Verdict.isTrue(Abstract.checkTransition(Pair, tr))).toBe(false)
      expect(
        Verdict.isTrue(
          Abstract.checkGoal(Pair, tr, {
            goal: Ord.gte(next.x, -Number.MAX_SAFE_INTEGER),
          }),
        ),
      ).toBe(false)
      expect(Verdict.isTrue(await run(Prove.transition(Pair, tr, opts)))).toBe(false)
    }, 30_000)

    it('does not prove Prove.fn returning Num.div(..., { onZero: "null" }) as non-nullable Schema.Int', async () => {
      const fn = Fn.params({ x: Schema.Int, y: Schema.Int })
        .returns(Schema.Int)
        .body(({ x, y }) =>
          typed<{ readonly x: number; readonly y: number }, number>(
            Num.div(x, y, { rounding: 'floor', onZero: 'null' }),
          ),
        )
      expect(Result.isFailure(Fn.runChecked(fn, { x: 1, y: 0 }))).toBe(true)
      const verdict = await run(Prove.fn(fn, opts))
      expect(Verdict.isTrue(verdict)).toBe(false)
      if (Verdict.isFalse(verdict)) expect(Option.isSome(verdict.witness)).toBe(true)
    }, 30_000)

    it('still proves Num.div(..., { onZero: "null" }) when divisor is guarded non-zero', async () => {
      const tr = Transition.make({
        state: Pair,
        input: Schema.Undefined,
        when: ({ state }) => Ord.gte(state.y, 1),
        apply: ({ state }) => [
          Transition.set(
            state.x,
            typed(Num.div(state.x, state.y, { rounding: 'floor', onZero: 'null' })),
          ),
        ],
      })
      expect(Verdict.isTrue(Abstract.checkTransition(Pair, tr))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.transition(Pair, tr, opts)))).toBe(true)
    }, 30_000)
  })

  describe('H2: recordFits checks variant field types, finiteness, and refinements', () => {
    it('does not prove writing Schema.Finite into a Schema.Int variant field', async () => {
      const m = Machine.make({
        states: Machine.states({ Idle: {}, Active: { count: Schema.Int } }),
        transitions: ({ state, on }) => ({
          activate: on(Schema.Finite)
            .from(state.Idle)
            .to(state.Active, ({ input }) => ({ count: typed(input) })),
        }),
      })
      const stepped = Transition.step(m.transitions.activate, { _tag: 'Idle' }, 1.5)
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(m.stateSchema, m.transitions.activate))).toBe(
        false,
      )
      const report = await run(Prove.machine(m, opts))
      expect(report.ok).toBe(false)
      expect(Verdict.isTrue(report.entries[0]!.verdict)).toBe(false)
    }, 30_000)

    it('does not prove writing Schema.Number (Infinity) into a Schema.Finite variant field', async () => {
      const m = Machine.make({
        states: Machine.states({ Idle: {}, Active: { score: Schema.Finite } }),
        transitions: ({ state, on }) => ({
          activate: on(Schema.Number)
            .from(state.Idle)
            .to(state.Active, ({ input }) => ({ score: typed(input) })),
        }),
      })
      const stepped = Transition.step(m.transitions.activate, { _tag: 'Idle' }, Infinity)
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(m.stateSchema, m.transitions.activate))).toBe(
        false,
      )
      const report = await run(Prove.machine(m, opts))
      expect(report.ok).toBe(false)
      expect(Verdict.isTrue(report.entries[0]!.verdict)).toBe(false)
    }, 30_000)

    it('does not prove writing a Finite variant field into an Int variant field in Z3', async () => {
      const m = Machine.make({
        states: Machine.states({
          Prev: { prev: Schema.Finite },
          Active: { count: Schema.Int },
        }),
        transitions: ({ state, on }) => ({
          activate: on(Schema.Undefined)
            .from(state.Prev)
            .to(state.Active, ({ state: s }) => ({ count: typed(s.prev) })),
        }),
      })
      const stepped = Transition.step(
        m.transitions.activate,
        { _tag: 'Prev', prev: 1.5 },
        undefined,
      )
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(m.stateSchema, m.transitions.activate))).toBe(
        false,
      )
      const report = await run(Prove.machine(m, opts))
      expect(report.ok).toBe(false)
      expect(Verdict.isTrue(report.entries[0]!.verdict)).toBe(false)
    }, 30_000)

    it('does not prove writing an unrefined Schema.Int into a refined variant field', async () => {
      const Even = Schema.Int.pipe(Expr.refine(x => Eq.is(Num.rem(x, 2), 0)))
      const m = Machine.make({
        states: Machine.states({ Idle: {}, Active: { score: Even } }),
        transitions: ({ state, on }) => ({
          activate: on(Schema.Int)
            .from(state.Idle)
            .to(state.Active, ({ input }) => ({ score: typed(input) })),
        }),
      })
      const stepped = Transition.step(m.transitions.activate, { _tag: 'Idle' }, 3)
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(m.stateSchema, m.transitions.activate))).toBe(
        false,
      )
      const report = await run(Prove.machine(m, opts))
      expect(report.ok).toBe(false)
      expect(Verdict.isTrue(report.entries[0]!.verdict)).toBe(false)
    }, 30_000)
  })

  describe('H3: recordFits checks If/Match nullability and union wrapper checks', () => {
    it('does not prove a conditional record write with a nullable condition to a non-nullable struct', async () => {
      const Inner = Schema.Struct({ n: Schema.Int })
      const S = Schema.Struct({ box: Inner, flag: Schema.NullOr(Schema.Boolean) })
      const tr = Transition.make({
        state: S,
        input: Schema.Undefined,
        apply: ({ state }) => [
          Transition.set(
            state.box,
            typed(
              Expr.when(state.flag, {
                then: Rec.make(Inner, { n: 1 }),
                else: Rec.make(Inner, { n: 2 }),
              }),
            ),
          ),
        ],
      })
      const stepped = Transition.step(tr, { box: { n: 0 }, flag: null }, undefined)
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(S, tr))).toBe(false)
      const verdict = await run(Prove.transition(S, tr, opts))
      expect(Verdict.isTrue(verdict)).toBe(false)
      if (Verdict.isFalse(verdict)) expect(Option.isSome(verdict.witness)).toBe(true)
    }, 30_000)

    it('does not prove a record write past a wrapper check on Schema.Union(...).check(...)', async () => {
      const A = Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Int })
      const B = Schema.Struct({ _tag: Schema.Literal('B'), n: Schema.Int })
      const U = Schema.Union([A, B]).check(Schema.makeFilter(v => v.n > 0, { title: 'positiveN' }))
      const S = Schema.Struct({ u: U })
      const tr = Transition.make({
        state: S,
        input: Schema.Int,
        apply: ({ state, input }) => [Transition.set(state.u, typed(Rec.make(B, { n: input })))],
      })
      const stepped = Transition.step(tr, { u: { _tag: 'A', n: 1 } }, -5)
      expect(refusedInvalid(stepped)).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(S, tr))).toBe(false)
      expect(Verdict.isTrue(await run(Prove.transition(S, tr, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H4: non-NaN non-finite numeric Schemas use IEEE-754 Float64, not exact Real', () => {
    it('does not prove false float64 associativity on Schema.Number.check(isGreaterThan(0))', async () => {
      const S = Schema.Struct({ x: Schema.Number.check(Schema.isGreaterThan(0)) })
      const E = Path.from(S)
      const goal = Expr.when(Ord.lte(E.x, 4503599627370497), {
        then: Eq.is(Num.add(Num.add(E.x, 0.25), 0.25), Num.add(E.x, 0.5)),
        else: true,
      })
      expect(Schema.is(S)({ x: 4503599627370497 })).toBe(true)
      expect(Expr.evalResult(goal, { x: 4503599627370497 })).toEqual(Result.succeed(false))
      const verdict = await run(Prove.invariant(S, goal, opts))
      expect(Verdict.isTrue(verdict)).toBe(false)
    }, 30_000)

    it('does not declare a satisfiable float64 rounding rule dead in Prove.policyConsistent', async () => {
      const NotNaN = Schema.Number.check(
        Schema.makeFilter(n => !Number.isNaN(n), { title: 'notNaN' }),
      )
      const pol = Policy.make({
        row: Schema.Struct({ x: NotNaN }),
        principal: Schema.Struct({ id: Schema.Int }),
        rules: ({ row }) => ({
          RoundingDiff: Bool.and(
            Bool.and(Ord.gte(row.x, 0), Ord.lte(row.x, 4503599627370497)),
            Bool.not(Eq.is(Num.add(Num.add(row.x, 0.25), 0.25), Num.add(row.x, 0.5))),
          ),
        }),
      })
      expect(
        Policy.allow(pol, pol.rules.RoundingDiff, {
          row: { x: 4503599627370497 },
          principal: { id: 1 },
        }),
      ).toBe(true)
      const verdict = await run(Prove.policyConsistent(pol, pol.rules.RoundingDiff, opts))
      expect(Verdict.isFalse(verdict)).toBe(false)
    }, 30_000)
  })

  describe('H5: Z3 propagates descendant NUL and NaN admissibility onto structs and unions', () => {
    it('does not prove Eq.is(box, box) when struct field admits NUL', async () => {
      const S = Schema.Struct({ box: Schema.Struct({ s: Schema.String }) })
      const E = Path.from(S)
      const goal = Eq.is(E.box, E.box)
      expect(Result.isFailure(Expr.evalResult(goal, { box: { s: '\0' } }))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.invariant(S, goal, opts)))).toBe(false)
      const env = { row: S }
      const pGoal = Eq.is(Path.forEnv(env).row.box, Path.forEnv(env).row.box)
      expect(Verdict.isTrue(await run(Prove.policy(env, pGoal, opts)))).toBe(false)
    }, 30_000)

    it('does not prove Eq.is(box, box) when struct field admits NaN', async () => {
      const S = Schema.Struct({ box: Schema.Struct({ n: Schema.Number }) })
      const E = Path.from(S)
      const goal = Eq.is(E.box, E.box)
      expect(Result.isFailure(Expr.evalResult(goal, { box: { n: Number.NaN } }))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.invariant(S, goal, opts)))).toBe(false)
    }, 30_000)

    it('does not prove Eq.is(u, u) when tagged union variant admits NaN or NUL', async () => {
      const U = Schema.Union([
        Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Number }),
        Schema.Struct({ _tag: Schema.Literal('B'), s: Schema.String }),
      ])
      const S = Schema.Struct({ u: U })
      const E = Path.from(S)
      const goal = Eq.is(E.u, E.u)
      expect(Result.isFailure(Expr.evalResult(goal, { u: { _tag: 'A', n: Number.NaN } }))).toBe(
        true,
      )
      expect(Verdict.isTrue(await run(Prove.invariant(S, goal, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H6: decideEqual compares eqFacts structurally, not by reference identity', () => {
    const Item = Schema.Struct({ a: Schema.Int })
    const S = Schema.Struct({ obj: Item }).pipe(Expr.refine(E => Eq.is(E.obj, { a: 1 })))
    const E = Path.from(S)

    it('proves structural equality and does not refute equal object literals', async () => {
      expect(Expr.evalResult(Bool.not(Eq.is(E.obj, { a: 1 })), { obj: { a: 1 } })).toEqual(
        Result.succeed(false),
      )
      expect(Verdict.isTrue(Abstract.checkInvariant(S, Bool.not(Eq.is(E.obj, { a: 1 }))))).toBe(
        false,
      )
      // The rule holds of the parsed `obj`, which drops keys storage may keep, so it is no fact
      // about the stored value (#758).
      expect(Verdict.isTrue(Abstract.checkInvariant(S, Eq.is(E.obj, { a: 1 })))).toBe(false)
      expect(Verdict.isFalse(await run(Prove.invariant(S, Eq.is(E.obj, { a: 1 }), opts)))).toBe(
        false,
      )

      const facts = Abstract.facts(Schema.Struct({ obj: Item }), {
        assume: [Eq.is(E.obj, { a: 1 })],
      })
      expect(Verdict.isTrue(facts.decide(Eq.is(E.obj, { a: 1 }).node))).toBe(true)
    }, 30_000)

    it('does not prove false implication or mark satisfiable rule dead in Policy', async () => {
      const pol = Policy.make({
        row: S,
        principal: Schema.Struct({ id: Schema.Int }),
        rules: ({ row }) => ({
          Read: Eq.is(row.obj, { a: 1 }),
          Write: Bool.not(Eq.is(row.obj, { a: 1 })),
        }),
      })
      const env = { row: { obj: { a: 1 } }, principal: { id: 1 } }
      expect(Policy.allow(pol, pol.rules.Read, env)).toBe(true)
      expect(Policy.allow(pol, pol.rules.Write, env)).toBe(false)
      expect(Verdict.isTrue(Policy.checkImplication(pol, pol.rules.Read, pol.rules.Write))).toBe(
        false,
      )
      expect(Verdict.isFalse(Policy.checkConsistent(pol, pol.rules.Read))).toBe(false)
      expect(
        Verdict.isTrue(await run(Prove.policyImplies(pol, pol.rules.Read, pol.rules.Write, opts))),
      ).toBe(false)
      expect(Verdict.isFalse(await run(Prove.policyConsistent(pol, pol.rules.Read, opts)))).toBe(
        false,
      )
    }, 30_000)
  })

  describe('H7: arr.count(arr.append(...)) respects Sets.of deduplication after transition writes', () => {
    it('does not prove next.tags count strictly increases when appending to Sets.of', async () => {
      const S = Schema.Struct({ tags: Sets.of(Schema.Int) })
      const append = (
        list: { readonly node: Node.Node },
        elem: { readonly node: Node.Node },
      ): Expr.Expr<unknown, ReadonlyArray<number>> =>
        Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [list.node, elem.node] }))
      const tr = Transition.make({
        state: S,
        input: Schema.Int,
        when: ({ state }) => Ord.lt(Arr.count(state.tags), 100),
        apply: ({ state, input }) => [Transition.set(state.tags, typed(append(state.tags, input)))],
        ensures: ({ state, next }) => Ord.gt(Arr.count(next.tags), Arr.count(state.tags)),
      })
      const stepped = Transition.step(tr, { tags: new Set([1]) }, 1)
      expect(Result.isSuccess(stepped) && stepped.success.state.tags.size).toBe(1)
      const next = Path.forEnv({ state: S, next: S }).next
      const st = Path.forEnv({ state: S, next: S }).state
      expect(
        Verdict.isTrue(
          Abstract.checkGoal(S, tr, {
            goal: Ord.gt(Arr.count(next.tags), Arr.count(st.tags)),
          }),
        ),
      ).toBe(false)
      expect(Verdict.isTrue(await run(Prove.transition(S, tr, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H8: arr.count(Rows.patch(...)) does not discard patch refusals', () => {
    const Row = Schema.Struct({ n: Schema.Int })
    const S = Schema.Struct({ xs: Schema.Array(Row), d: Schema.Int })
    type S = typeof S.Type
    const E = Path.from(S)
    const patched = Expr.fromNode<S, ReadonlyArray<{ readonly n: number }>>(
      Node.Rows({
        fold: patchFold,
        over: Node.RowsOver.List({ list: E.xs.node }),
        where: Option.none(),
        value: Option.none(),
        set: [['n', Num.div(1, E.d, { rounding: 'floor' }).node]],
        binder: Node.binder(),
      }),
    )

    it('does not prove invariants or Fn contracts over a refusing Rows.patch', async () => {
      const goal = Ord.gte(Arr.count(patched), 0)
      expect(Result.isFailure(Expr.evalResult(goal, { xs: [{ n: 1 }], d: 0 }))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, goal))).toBe(false)
      expect(
        Verdict.isTrue(await run(Prove.invariant(S, Bool.or(Eq.is(E.d, 999), goal), opts))),
      ).toBe(false)

      const fn = Fn.params({ xs: Schema.Array(Row), d: Schema.Int }).body(({ xs, d }) =>
        Arr.count(
          Expr.fromNode<
            { readonly xs: ReadonlyArray<{ readonly n: number }>; readonly d: number },
            ReadonlyArray<{ readonly n: number }>
          >(
            Node.Rows({
              fold: patchFold,
              over: Node.RowsOver.List({ list: xs.node }),
              where: Option.none(),
              value: Option.none(),
              set: [['n', Num.div(1, d, { rounding: 'floor' }).node]],
              binder: Node.binder(),
            }),
          ),
        ),
      )
      expect(Result.isFailure(Fn.runChecked(fn, { xs: [{ n: 1 }], d: 0 }))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.fn(fn, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H9: countBounds / hasValue on If(cond, list, append(list, elem)) checks cond and elem', () => {
    const append = <Env>(
      list: { readonly node: Node.Node },
      elem: { readonly node: Node.Node },
    ): Expr.Expr<Env, ReadonlyArray<number>> =>
      Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [list.node, elem.node] }))

    it('does not treat conditional append as valued when condition may be null', () => {
      const S = Schema.Struct({
        b: Schema.NullOr(Schema.Boolean),
        xs: Schema.Array(Schema.Int),
        y: Schema.Int,
      })
      const E = Path.from(S)
      const g = Ord.gte(
        Arr.count(Expr.when(E.b, { then: E.xs, else: append(E.xs, E.y) })),
        Arr.count(E.xs),
      )
      expect(Expr.evalResult(g, { b: null, xs: [1], y: 2 })).toEqual(Result.succeed(null))
      expect(Verdict.isTrue(Abstract.checkInvariant(S, g))).toBe(false)
    })

    it('does not treat conditional append as valued when appended element may refuse', () => {
      const S = Schema.Struct({
        b: Schema.Boolean,
        xs: Schema.Array(Schema.Int),
        y: Schema.Int,
      })
      const E = Path.from(S)
      const g = Ord.gte(
        Arr.count(
          Expr.when(E.b, {
            then: E.xs,
            else: append(E.xs, Num.div(1, E.y, { rounding: 'floor' })),
          }),
        ),
        0,
      )
      expect(Result.isFailure(Expr.evalResult(g, { b: false, xs: [1], y: 0 }))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, g))).toBe(false)
    })
  })

  describe('H10: runtime type checks on If conditions and Str.startsWith/endsWith/contains', () => {
    const S = Schema.Struct({ x: Schema.Int })
    type S = typeof S.Type
    const E = Path.from(S)

    it('does not prove or constant-fold an If with a non-boolean condition', () => {
      const gIf = Expr.when(typed<S, boolean>(E.x), { then: true, else: true })
      expect(Result.isFailure(Expr.evalResult(gIf, { x: 0 }))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, gIf))).toBe(false)

      const numIf = Expr.when(typed<S, boolean>(E.x), { then: 1, else: 1 })
      const facts = Abstract.facts(S)
      expect(facts.constant !== undefined && Option.isNone(facts.constant(numIf.node))).toBe(true)

      const pol = Policy.make({
        row: S,
        principal: Schema.Struct({ id: Schema.Int }),
        rules: ({ row }) => ({
          Always: Expr.lit(true),
          BadIf: Expr.when(typed<Policy.PolicyEnv<S, { readonly id: number }>, boolean>(row.x), {
            then: true,
            else: true,
          }),
        }),
      })
      expect(Policy.allow(pol, pol.rules.BadIf, { row: { x: 0 }, principal: { id: 1 } })).toBe(
        false,
      )
      expect(Verdict.isTrue(Policy.checkImplication(pol, pol.rules.Always, pol.rules.BadIf))).toBe(
        false,
      )
    })

    it('does not prove Str.startsWith/endsWith/contains(..., "") or Str.lte(x, x) on non-text', async () => {
      const gStarts = Str.startsWith(typed<S, string>(E.x), '')
      const gLte = Str.lte(typed<S, string>(E.x), typed<S, string>(E.x))
      expect(Result.isFailure(Expr.evalResult(gStarts, { x: 1 }))).toBe(true)
      expect(Result.isFailure(Expr.evalResult(gLte, { x: 1 }))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, gStarts))).toBe(false)
      expect(Verdict.isTrue(Abstract.checkInvariant(S, gLte))).toBe(false)
      expect(Verdict.isTrue(await run(Prove.invariant(S, gStarts, opts)))).toBe(false)
      expect(Verdict.isTrue(await run(Prove.invariant(S, gLte, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H11: UTF-16 text length bounds and no counterexample-free False in Prove.*', () => {
    it('does not falsely refute valid ASCII write of len 2 to isMaxLength(3)', async () => {
      const S = Schema.Struct({
        s: Schema.String.check(Schema.isMaxLength(3)),
        src: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(2)),
      })
      const tr = Transition.make({
        state: S,
        input: Schema.Undefined,
        when: ({ state }) => Eq.is(Str.len(state.src), 2),
        apply: ({ state }) => [Transition.set(state.s, state.src)],
      })
      const stepped = Transition.step(tr, { s: 'a', src: 'ab' }, undefined)
      expect(Result.isSuccess(stepped) && Schema.is(S)(stepped.success.state)).toBe(true)
      expect(Verdict.isFalse(Abstract.checkTransition(S, tr))).toBe(false)
      expect(Verdict.isFalse(await run(Prove.transition(S, tr, opts)))).toBe(false)
    }, 30_000)

    it('does not falsely refute valid 1-codepoint astral write to isMinLength(2) in Abstract', async () => {
      const S = Schema.Struct({
        s: Schema.String.check(Schema.isMinLength(2)),
        src: Schema.String,
      })
      const tr = Transition.make({
        state: S,
        input: Schema.Undefined,
        when: ({ state }) => Eq.is(Str.len(state.src), 1),
        apply: ({ state }) => [Transition.set(state.s, state.src)],
      })
      const stepped = Transition.step(tr, { s: '😀', src: '😀' }, undefined)
      expect(Result.isSuccess(stepped) && Schema.is(S)(stepped.success.state)).toBe(true)
      // Abstract's `False` claims EVERY input fails; '😀' succeeds, so Abstract must not return False.
      expect(Verdict.isFalse(Abstract.checkTransition(S, tr))).toBe(false)
      // Prove.transition may find a real 1-BMP-char counterexample (e.g. 'a'), which must carry a witness.
      const proved = await run(Prove.transition(S, tr, opts))
      expect(Verdict.isTrue(proved)).toBe(false)
      if (Verdict.isFalse(proved)) expect(Option.isSome(proved.witness)).toBe(true)
    }, 30_000)

    it('never returns counterexample-free False in Prove.invariant when Schema has constrained short text', async () => {
      const S = Schema.Struct({
        i1: Schema.Int,
        sShort: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(3)),
      })
      const E = Path.from(S)
      for (const goal of [Opt.isNone(E.i1), Ord.lt(-5, -5)]) {
        const verdict = await run(Prove.invariant(S, goal, opts))
        if (Verdict.isFalse(verdict)) {
          expect(Option.isSome(verdict.witness)).toBe(true)
          const witness = Option.getOrThrow(verdict.witness)
          expect(Schema.is(S)(witness)).toBe(true)
        }
      }
    }, 30_000)
  })

  describe('H12: unsupported assumptions call state.drop visibly instead of producing False', () => {
    it('names the unsupported comparison when the guard is unsatisfiable', () => {
      const S = Schema.Struct({ x: Schema.Int, b: Schema.Boolean })
      const tr = Transition.make({
        state: S,
        input: Schema.Undefined,
        when: ({ state }) => Ord.lt(Expr.when(state.b, { then: 5, else: 6 }), 0),
        apply: ({ state }) => [Transition.set(state.x, state.x)],
      })
      const verdict = Abstract.checkGoal(S, tr, { goal: Expr.lit(false) })
      if (!Verdict.isUnknown(verdict)) throw new Error(`expected Unknown, got ${verdict._tag}`)
      expect(Option.getOrThrow(verdict.obligation)).toEqual({
        kind: 'unsupported',
        detail: Ord.ltOp.id,
      })
    })

    it('does not return False when assuming Eq.is(Int, Infinity)', () => {
      const S = Schema.Struct({ x: Schema.Int })
      const facts = Abstract.facts(S, { assume: [Eq.is(Path.from(S).x, Infinity)] })
      expect(Verdict.isFalse(facts.decide(Expr.lit(false).node))).toBe(false)
    })
  })

  describe('H13: Opaque terms carry a free refusal flag in Z3', () => {
    it('does not prove Prove.fn or Prove.invariant True when an opaque term refuses', async () => {
      const S = Schema.Struct({ x: Schema.Int })
      const opq = Expr.fromNode<typeof S.Type, number | null>(
        Node.Opaque({
          gives: Node.termResult,
          name: 'boom',
          reads: Option.none(),
          run: () => Node.illTyped('boom', 'a number', 'bad'),
        }),
      )
      const fnBoom = Fn.params({ x: Schema.Int }).body(() =>
        Expr.fromNode<unknown, number | null>(
          Node.Opaque({
            gives: Node.termResult,
            name: 'boom',
            reads: Option.none(),
            run: () => Node.illTyped('boom', 'a number', 'bad'),
          }),
        ),
      )
      expect(Result.isFailure(Fn.runChecked(fnBoom, { x: 1 }))).toBe(true)
      const fnVerdict = await run(Prove.fn(fnBoom, opts))
      expect(Verdict.isTrue(fnVerdict)).toBe(false)
      if (Verdict.isUnknown(fnVerdict)) {
        expect(fnVerdict.reason.startsWith('z3 solver failed:')).toBe(false)
      }

      const goal = Bool.or(Opt.isNone(opq), Bool.not(Opt.isNone(opq)))
      expect(Result.isFailure(Expr.evalResult(goal, { x: 1 }))).toBe(true)
      const invVerdict = await run(Prove.invariant(S, goal, opts))
      expect(Verdict.isTrue(invVerdict)).toBe(false)
      if (Verdict.isUnknown(invVerdict)) {
        expect(invVerdict.reason.startsWith('z3 solver failed:')).toBe(false)
      }
    }, 30_000)
  })

  describe('H14: pre-null operator screening runs before null strictness in Z3', () => {
    it('does not prove Opt.isNone(Arr.has([NaN], null)) or Sets.union([NaN], null) True', async () => {
      const S = Schema.Struct({ x: Schema.Null })
      type S = typeof S.Type
      const E = Path.from(S)
      const hasGoal = Opt.isNone(
        Arr.has(
          typed<S, ReadonlyArray<number>>({ node: Node.Lit({ value: [Number.NaN] }) }),
          typed<S, number | null>(E.x),
        ),
      )
      expect(Result.isFailure(Expr.evalResult(hasGoal, { x: null }))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.invariant(S, hasGoal, opts)))).toBe(false)

      const unionGoal = Opt.isNone(
        Sets.union(
          typed<S, ReadonlyArray<number>>({ node: Node.Lit({ value: [Number.NaN] }) }),
          typed<S, ReadonlyArray<number> | null>(E.x),
        ),
      )
      expect(Result.isFailure(Expr.evalResult(unionGoal, { x: null }))).toBe(true)
      expect(Verdict.isTrue(await run(Prove.invariant(S, unionGoal, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H15: nested Option is not unwrapped to scalar sort in prove/shape.ts', () => {
    it('does not prove Ord.gte over Schema.Option(Schema.Option(Schema.Int))', async () => {
      const S = Schema.Struct({ x: Schema.Option(Schema.Option(Schema.Int)) })
      const rawX = Expr.fromNode<typeof S.Type, number | null>(
        Node.Path({ segments: ['x'], ast: Option.none() }),
      )
      const goal = Bool.or(Opt.isNone(rawX), Ord.gte(rawX, -Number.MAX_SAFE_INTEGER))
      expect(Schema.is(S)({ x: Option.some(Option.none()) })).toBe(true)
      // A path with no Schema opens an `Option` at every depth (row 296 C), so both goals hold; the
      // prover, which models no nested `Option`, still claims neither.
      expect(Expr.evalResult(rawX, { x: Option.some(Option.none()) })).toEqual(Result.succeed(null))
      expect(Expr.evalResult(goal, { x: Option.some(Option.none()) })).toEqual(Result.succeed(true))
      expect(Verdict.isTrue(await run(Prove.invariant(S, goal, opts)))).toBe(false)

      const refl = Bool.or(Opt.isNone(rawX), Ord.lte(rawX, rawX))
      expect(Expr.evalResult(rawX, { x: Option.some(Option.some(5)) })).toEqual(Result.succeed(5))
      expect(Expr.evalResult(refl, { x: Option.some(Option.some(5)) })).toEqual(
        Result.succeed(true),
      )
      expect(Verdict.isTrue(await run(Prove.invariant(S, refl, opts)))).toBe(false)
    }, 30_000)
  })

  describe('H16: witnessText does not crash on huge string lengths', () => {
    it('returns Unknown instead of dying with RangeError on Str.len(s) < 1e12', async () => {
      const S = Schema.Struct({ s: Schema.String })
      const E = Path.from(S)
      const verdict = await run(Prove.invariant(S, Ord.lt(Str.len(E.s), 1e12), opts))
      expect(Verdict.isTrue(verdict)).toBe(false)
      if (Verdict.isFalse(verdict)) {
        expect(Option.isSome(verdict.witness)).toBe(true)
      }
      if (Verdict.isUnknown(verdict)) {
        expect(verdict.reason.startsWith('z3 solver failed:')).toBe(false)
      }
    }, 30_000)
  })
})

describe('seeded soundness property (edge values, 3VL, sets, keyed lists, nested Option)', () => {
  const MAX = Number.MAX_SAFE_INTEGER
  const SEED = 20261206
  const propOpts: Prove.ProveOptions = { timeoutMs: 2_000 }

  const stateOf = (witness: Readonly<Record<string, unknown>>): unknown => {
    const prefixed = Object.fromEntries(
      Object.entries(witness).map(([path, value]) => [`state.${path}`, value]),
    )
    return under(prefixed, 'state')
  }

  const holds = <E>(goal: Expr.Expr<E, boolean | null>, env: E): boolean => {
    const res = Expr.evalResult(goal, env)
    return Result.isSuccess(res) && res.success === true
  }

  const acceptsWhole =
    <S extends Schema.Top>(schema: S) =>
    (value: unknown): value is S['Type'] =>
      Result.isSuccess(
        Schema.decodeUnknownResult(Schema.toType(schema))(value, { onExcessProperty: 'error' }),
      )

  const NumEdge = Schema.Struct({
    i: Schema.Int,
    j: Schema.Int,
    f: Schema.Finite,
    n: Schema.Number,
    pos: Schema.Number.check(Schema.isGreaterThan(0)),
    ni: Schema.NullOr(Schema.Int),
    nb: Schema.NullOr(Schema.Boolean),
    b: Schema.Boolean,
  })
  type NumEdge = typeof NumEdge.Type
  const $num = Path.from(NumEdge)

  const TextOptEdge = Schema.Struct({
    s: Schema.String,
    sShort: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(3)),
    sNull: Schema.NullOr(Schema.String),
    nestedOpt: Schema.Option(Schema.Option(Schema.Int)),
    box: Schema.Struct({ n: Schema.Number, s: Schema.String }),
    item: Schema.Struct({ a: Schema.Int }),
    i: Schema.Int,
  })
  type TextOptEdge = typeof TextOptEdge.Type
  const $txt = Path.from(TextOptEdge)

  const KeyedItem = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const KeyedRows = Arr.keyed(KeyedItem, item => item.id)
  const CollEdge = Schema.Struct({
    xs: Schema.Array(Schema.Int),
    tags: Sets.of(Schema.Int),
    rows: KeyedRows,
    d: Schema.Int,
    b: Schema.NullOr(Schema.Boolean),
  })
  type CollEdge = typeof CollEdge.Type
  const $coll = Path.from(CollEdge)

  const VariantA = Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Int })
  const VariantB = Schema.Struct({ _tag: Schema.Literal('B'), s: Schema.String })
  const CheckedUnion = Schema.Union([VariantA, VariantB]).check(
    Schema.makeFilter(v => (v._tag === 'A' ? v.n >= 0 : v.s.length >= 1), {
      title: 'checkedUnion',
    }),
  )
  const UnionEdge = Schema.Struct({
    u: CheckedUnion,
    box: Schema.Struct({ n: Schema.Int }),
    nb: Schema.NullOr(Schema.Boolean),
    k: Schema.Int,
  })
  type UnionEdge = typeof UnionEdge.Type

  const makeNumSamples = (): ReadonlyArray<NumEdge> => {
    const ints = [0, -0, 1, -1, 2, -2, MAX, -MAX]
    const finites = [-0, 0, 0.25, 0.5, 4503599627370497, MAX, -MAX, 1e100, -1e100]
    const nums = [Number.NaN, Infinity, -Infinity, -0, 0, 1.5, 4503599627370497]
    const posVals = [0.25, 1, 4503599627370497, Infinity]
    const nis: ReadonlyArray<number | null> = [null, 0, -1, 1, MAX, -MAX]
    const nbs: ReadonlyArray<boolean | null> = [null, true, false]
    const out: Array<NumEdge> = []
    for (let k = 0; k < 24; k++) {
      const candidate: NumEdge = {
        i: ints[k % ints.length]!,
        j: ints[(k * 3 + 1) % ints.length]!,
        f: finites[k % finites.length]!,
        n: nums[k % nums.length]!,
        pos: posVals[k % posVals.length]!,
        ni: nis[k % nis.length]!,
        nb: nbs[k % nbs.length]!,
        b: k % 2 === 0,
      }
      if (Schema.is(NumEdge)(candidate)) out.push(candidate)
    }
    return out
  }

  const makeTextSamples = (): ReadonlyArray<TextOptEdge> => {
    const texts = ['', 'a', '\0', 'a\0b', '\uD800', '\uDFFF', '😀', '😀a', 'ab']
    const shorts = ['a', 'ab', '😀', '\0', '\uD800', 'abc']
    const sNulls: ReadonlyArray<string | null> = [null, '', '\0', '\uD800', '😀', 'x']
    const nesteds: ReadonlyArray<Option.Option<Option.Option<number>>> = [
      Option.none(),
      Option.some(Option.none()),
      Option.some(Option.some(0)),
      Option.some(Option.some(5)),
      Option.some(Option.some(-1)),
    ]
    const boxes = [
      { n: 1, s: 'a' },
      { n: Number.NaN, s: 'a' },
      { n: 0, s: '\0' },
      { n: -0, s: '\uD800' },
      { n: Infinity, s: '😀' },
    ]
    const items = [{ a: 0 }, { a: 1 }, { a: -1 }]
    const ints = [0, 1, -1, MAX]
    const out: Array<TextOptEdge> = []
    for (let k = 0; k < 20; k++) {
      const candidate: TextOptEdge = {
        s: texts[k % texts.length]!,
        sShort: shorts[k % shorts.length]!,
        sNull: sNulls[k % sNulls.length]!,
        nestedOpt: nesteds[k % nesteds.length]!,
        box: boxes[k % boxes.length]!,
        item: items[k % items.length]!,
        i: ints[k % ints.length]!,
      }
      if (Schema.is(TextOptEdge)(candidate)) out.push(candidate)
    }
    return out
  }

  const makeCollSamples = (): ReadonlyArray<CollEdge> => {
    const xss: ReadonlyArray<ReadonlyArray<number>> = [[], [0], [1, -1], [MAX]]
    const tagSets: ReadonlyArray<ReadonlySet<number>> = [
      new Set(),
      new Set([1]),
      new Set([1, 2]),
      new Set([0, -1]),
    ]
    const rowLists = [
      Keyed.make(KeyedRows, []),
      Keyed.make(KeyedRows, [{ id: 'a', n: 1 }]),
      Keyed.make(KeyedRows, [
        { id: 'a', n: 0 },
        { id: 'b', n: -5 },
      ]),
      Keyed.make(KeyedRows, [{ id: '😀', n: 1 }]),
    ]
    const ds = [0, 1, -1, 2, MAX]
    const bs: ReadonlyArray<boolean | null> = [null, true, false]
    const out: Array<CollEdge> = []
    for (let k = 0; k < 18; k++) {
      const candidate: CollEdge = {
        xs: xss[k % xss.length]!,
        tags: tagSets[k % tagSets.length]!,
        rows: rowLists[k % rowLists.length]!,
        d: ds[k % ds.length]!,
        b: bs[k % bs.length]!,
      }
      if (Schema.is(CollEdge)(candidate)) out.push(candidate)
    }
    return out
  }

  const makeUnionSamples = (): ReadonlyArray<UnionEdge> => {
    const us: ReadonlyArray<typeof CheckedUnion.Type> = [
      { _tag: 'A', n: 0 },
      { _tag: 'A', n: 5 },
      { _tag: 'B', s: 'a' },
      { _tag: 'B', s: '\0' },
      { _tag: 'B', s: '😀' },
    ]
    const nbs: ReadonlyArray<boolean | null> = [null, true, false]
    const ks = [-5, 0, 1, MAX]
    const out: Array<UnionEdge> = []
    for (let k = 0; k < 15; k++) {
      const candidate: UnionEdge = {
        u: us[k % us.length]!,
        box: { n: ks[k % ks.length]! },
        nb: nbs[k % nbs.length]!,
        k: ks[(k + 1) % ks.length]!,
      }
      if (Schema.is(UnionEdge)(candidate)) out.push(candidate)
    }
    return out
  }

  const numSamples = makeNumSamples()
  const textSamples = makeTextSamples()
  const collSamples = makeCollSamples()
  const unionSamples = makeUnionSamples()

  const genNumClaim = <Env>(
    rng: ReturnType<typeof randomOf>,
    $: Path.PathAccessor<Env, NumEdge>,
  ): Expr.Expr<Env, boolean | null> => {
    const { pick } = rng
    const atom = (): Expr.Expr<Env, boolean | null> =>
      pick<() => Expr.Expr<Env, boolean | null>>([
        () => Ord.gte(Num.div($.i, $.j, { rounding: 'floor', onZero: 'null' }), -MAX),
        () => Opt.isSome(Num.rem($.i, $.j, { onZero: 'null' })),
        () => Ord.gte(Num.div($.i, $.j, { rounding: 'floor', onZero: 'refuse' }), -MAX),
        () => Eq.is(Num.add(Num.add($.pos, 0.25), 0.25), Num.add($.pos, 0.5)),
        () => Eq.is(Num.add(Num.add($.f, 0.25), 0.25), Num.add($.f, 0.5)),
        () => Eq.is(Num.neg($.f), $.f),
        () => Eq.is($.n, $.n),
        () => Ord.lte($.n, $.n),
        () => Ord.gte(Num.add($.i, $.j), $.i),
        () => Ord.gte(Num.abs(Num.neg($.i)), 0),
        () => Ord.gt($.ni, 0),
        () => Opt.isNone($.ni),
        () => Ord.gte(Opt.getOrElse($.ni, 0), 0),
        () => $.nb,
        () => $.b,
        () => Expr.when($.nb, { then: true, else: true }),
        () => Expr.when(typed<Env, boolean>($.i), { then: true, else: true }),
        () => Ord.lt($.i, $.i),
        () => Eq.is($.i, $.i),
        () => Ord.gt($.pos, 0),
      ])()
    const a = atom()
    const b = atom()
    return pick<() => Expr.Expr<Env, boolean | null>>([
      () => a,
      () => Bool.not(a),
      () => Bool.and(a, b),
      () => Bool.or(a, b),
      () => Expr.implies(a, b),
      () => Expr.when($.nb, { then: a, else: b }),
      () => Expr.when($.b, { then: a, else: b }),
    ])()
  }

  const genTextClaim = <Env>(
    rng: ReturnType<typeof randomOf>,
    $: Path.PathAccessor<Env, TextOptEdge>,
  ): Expr.Expr<Env, boolean | null> => {
    const { pick } = rng
    const rawNested = Expr.fromNode<Env, number | null>(
      Node.Path({ segments: [...$.segments, 'nestedOpt'], ast: Option.none() }),
    )
    const atom = (): Expr.Expr<Env, boolean | null> =>
      pick<() => Expr.Expr<Env, boolean | null>>([
        () => Eq.is($.box, $.box),
        () => Eq.is($.item, { a: 1 }),
        () => Bool.not(Eq.is($.item, { a: 1 })),
        () => Ord.gte(Str.len($.sShort), 1),
        () => Ord.lte(Str.len($.sShort), 3),
        () => Ord.lt(Str.len($.s), 1e12),
        () => Str.startsWith($.s, ''),
        () => Str.startsWith(typed<Env, string>($.i), ''),
        () => Str.lte(typed<Env, string>($.i), typed<Env, string>($.i)),
        () => Str.contains($.sNull, ''),
        () => Opt.isNone($.sNull),
        () => Opt.isNone(rawNested),
        () => Bool.or(Opt.isNone(rawNested), Ord.gte(rawNested, -MAX)),
        () => Bool.or(Opt.isNone(rawNested), Ord.lte(rawNested, rawNested)),
        () => Eq.is($.s, $.s),
      ])()
    const a = atom()
    const b = atom()
    return pick<() => Expr.Expr<Env, boolean | null>>([
      () => a,
      () => Bool.not(a),
      () => Bool.or(a, b),
      () => Bool.and(a, b),
    ])()
  }

  const genCollClaim = <Env>(
    rng: ReturnType<typeof randomOf>,
    $: Path.PathAccessor<Env, CollEdge>,
  ): Expr.Expr<Env, boolean | null> => {
    const { pick } = rng
    const append = (
      list: { readonly node: Node.Node },
      elem: { readonly node: Node.Node },
    ): Expr.Expr<Env, ReadonlyArray<number>> =>
      Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [list.node, elem.node] }))
    const patched = Expr.fromNode<Env, ReadonlyArray<{ readonly id: string; readonly n: number }>>(
      Node.Rows({
        fold: patchFold,
        over: Node.RowsOver.List({ list: $.rows.node }),
        where: Option.none(),
        value: Option.none(),
        set: [['n', Num.div(1, $.d, { rounding: 'floor' }).node]],
        binder: Node.binder(),
      }),
    )
    return pick<() => Expr.Expr<Env, boolean | null>>([
      () => Ord.gte(Arr.count($.xs), 0),
      () => Ord.gte(Arr.count($.tags), 0),
      () => Ord.gte(Arr.count($.rows), 0),
      () => Ord.gte(Arr.count(patched), 0),
      () => Ord.gt(Arr.count(append($.tags, $.d)), Arr.count($.tags)),
      () =>
        Ord.gte(
          Arr.count(Expr.when($.b, { then: $.xs, else: append($.xs, $.d) })),
          Arr.count($.xs),
        ),
      () =>
        Ord.gte(
          Arr.count(
            Expr.when($.b, {
              then: $.xs,
              else: append($.xs, Num.div(1, $.d, { rounding: 'floor' })),
            }),
          ),
          0,
        ),
      () => Opt.isSome(Arr.at($.xs, $.d)),
      () =>
        Opt.isNone(
          Arr.has(
            typed<Env, ReadonlyArray<number>>({ node: Node.Lit({ value: [Number.NaN] }) }),
            typed<Env, number | null>({ node: Node.Lit({ value: null }) }),
          ),
        ),
      () => Arr.has($.xs, $.d),
      () => Ord.gte(Arr.count(Sets.union($.xs, $.xs)), 0),
      () => Ord.gte(Arr.count(Sets.difference($.xs, $.xs)), 0),
    ])()
  }

  it('holds Abstract.checkInvariant, Abstract.facts, and Prove.invariant sound across 240 seeded edge cases', async () => {
    const rng = randomOf(SEED)
    let abstractCases = 0
    let proveCases = 0
    let replayedWitnesses = 0
    let truesChecked = 0

    const checkSchemaCase = async <S extends Schema.Top>(
      schema: S,
      samples: ReadonlyArray<S['Type']>,
      goal: Expr.Expr<S['Type'], boolean | null>,
      assume: ReadonlyArray<Expr.Expr<S['Type'], boolean | null>>,
      runSolver: boolean,
    ) => {
      const abs = Abstract.checkInvariant(schema, goal)
      abstractCases++
      if (Verdict.isTrue(abs)) {
        truesChecked++
        for (const sample of samples) {
          expect(
            holds(goal, sample),
            `Abstract True contradicted by ${JSON.stringify(sample)}`,
          ).toBe(true)
        }
      }
      if (Verdict.isFalse(abs)) {
        for (const sample of samples) {
          expect(
            holds(goal, sample),
            `Abstract False contradicted by ${JSON.stringify(sample)}`,
          ).toBe(false)
        }
      }

      if (assume.length > 0) {
        const facts = Abstract.facts(schema, { assume })
        const decided = facts.decide(goal.node)
        const matching = samples.filter(s => assume.every(a => holds(a, s)))
        if (Verdict.isTrue(decided)) {
          truesChecked++
          for (const sample of matching) {
            expect(holds(goal, sample)).toBe(true)
          }
        }
        if (Verdict.isFalse(decided)) {
          for (const sample of matching) {
            expect(holds(goal, sample)).toBe(false)
          }
        }
      }

      if (runSolver) {
        proveCases++
        const proved = await run(Prove.invariant(schema, goal, propOpts))
        if (Verdict.isTrue(proved)) {
          truesChecked++
          for (const sample of samples) {
            expect(holds(goal, sample), `Prove.invariant True contradicted`).toBe(true)
          }
        }
        if (Verdict.isFalse(proved)) {
          expect(Option.isSome(proved.witness), 'Prove.invariant False must carry a witness').toBe(
            true,
          )
          const witness = stateOf(Option.getOrThrow(proved.witness))
          expect(Schema.is(schema)(witness), 'Prove.invariant witness must satisfy Schema').toBe(
            true,
          )
          if (Schema.is(schema)(witness)) {
            expect(holds(goal, witness), 'Prove.invariant witness must refute goal').toBe(false)
            replayedWitnesses++
          }
        }
      }
    }

    for (let k = 0; k < 90; k++) {
      const goal = genNumClaim(rng, $num)
      const assume =
        k % 3 === 0
          ? [
              rng.pick([
                Eq.is($num.i, Infinity),
                Ord.gte($num.j, 1),
                $num.b,
                Ord.lt(Expr.when($num.b, { then: 5, else: 6 }), 0),
              ]),
            ]
          : []
      await checkSchemaCase(NumEdge, numSamples, goal, assume, k < 25)
    }

    for (let k = 0; k < 50; k++) {
      const goal = genTextClaim(rng, $txt)
      const assume = k % 3 === 0 ? [Eq.is($txt.item, { a: 1 })] : []
      await checkSchemaCase(TextOptEdge, textSamples, goal, assume, k < 20)
    }

    for (let k = 0; k < 40; k++) {
      const goal = genCollClaim(rng, $coll)
      await checkSchemaCase(CollEdge, collSamples, goal, [], k < 15)
    }

    expect(abstractCases).toBe(180)
    expect(proveCases).toBe(60)
    expect(truesChecked).toBeGreaterThan(0)
    expect(replayedWitnesses).toBeGreaterThan(0)
  }, 60_000)

  it('holds Abstract.checkTransition, Abstract.checkGoal, Prove.transition, and Prove.fn sound across 160 seeded edge cases', async () => {
    const rng = randomOf(SEED + 1)
    const InputStruct = Schema.Struct({
      v: Schema.Int,
      f: Schema.Finite,
      s: Schema.String,
      b: Schema.NullOr(Schema.Boolean),
    })
    type InputStruct = typeof InputStruct.Type
    const inputSamples: ReadonlyArray<InputStruct> = [
      { v: 0, f: 0, s: 'a', b: null },
      { v: 1, f: 1.5, s: '😀', b: true },
      { v: -5, f: -0, s: '\0', b: false },
      { v: MAX, f: 4503599627370497, s: '\uD800', b: true },
    ]

    let abstractCases = 0
    let proveTrCases = 0
    let proveFnCases = 0
    let replayedWitnesses = 0

    const checkTransitionCase = async <S extends Schema.Top>(
      stateSchema: S,
      samples: ReadonlyArray<S['Type']>,
      tr: Transition.Transition<S['Type'], InputStruct>,
      goal: Option.Option<
        Expr.Expr<{ readonly state: S['Type']; readonly next: S['Type'] }, boolean | null>
      >,
      runSolver: boolean,
    ) => {
      const accepts = acceptsWhole(stateSchema)
      const absTr = Abstract.checkTransition(stateSchema, tr)
      abstractCases++
      if (Verdict.isTrue(absTr)) {
        for (const s of samples) {
          for (const i of inputSamples) {
            const stepped = Transition.run(tr, s, i)
            if (Result.isSuccess(stepped)) {
              expect(accepts(stepped.success)).toBe(true)
            }
          }
        }
      }
      if (Option.isSome(goal)) {
        const absGoal = Abstract.checkGoal(stateSchema, tr, { goal: goal.value })
        if (Verdict.isTrue(absGoal)) {
          for (const s of samples) {
            for (const i of inputSamples) {
              const stepped = Transition.run(tr, s, i)
              if (Result.isSuccess(stepped)) {
                expect(holds(goal.value, { state: s, next: stepped.success })).toBe(true)
              }
            }
          }
        }
      }
      if (runSolver) {
        proveTrCases++
        const proved = await run(Prove.transition(stateSchema, tr, propOpts))
        if (Verdict.isTrue(proved)) {
          for (const s of samples) {
            for (const i of inputSamples) {
              const stepped = Transition.run(tr, s, i)
              expect(refusedInvalid(stepped)).toBe(false)
              if (Result.isSuccess(stepped)) {
                expect(accepts(stepped.success)).toBe(true)
              }
            }
          }
        }
        if (Verdict.isFalse(proved)) {
          expect(Option.isSome(proved.witness), 'Prove.transition False must carry a witness').toBe(
            true,
          )
          const raw = Option.getOrThrow(proved.witness)
          const before = under(raw, 'state')
          const inp = under(raw, 'input')
          expect(Schema.is(stateSchema)(before)).toBe(true)
          expect(Schema.is(InputStruct)(inp)).toBe(true)
          if (Schema.is(stateSchema)(before) && Schema.is(InputStruct)(inp)) {
            const stepped = Transition.run(tr, before, inp)
            // A witness of a broken Schema replays as the step's refusal (W12 item 66).
            if (refusedInvalid(stepped)) replayedWitnesses++
            else expect(Result.isSuccess(stepped)).toBe(true)
            if (Result.isSuccess(stepped)) {
              const schemaOk = accepts(stepped.success)
              const ensuresOk = Option.match(tr.ensures, {
                onNone: () => true,
                onSome: e =>
                  holds(e, {
                    state: before,
                    input: inp,
                    supplied: {},
                    next: stepped.success,
                  }),
              })
              expect(schemaOk && ensuresOk).toBe(false)
              replayedWitnesses++
            }
          }
        }
      }
    }

    for (let k = 0; k < 35; k++) {
      const kind = k % 5
      const guarded = rng.random() < 0.4
      const tr = Transition.make({
        state: NumEdge,
        input: InputStruct,
        when: ({ state, input }) => {
          if (kind === 4) return Ord.lt(Expr.when(state.b, { then: 5, else: 6 }), 0)
          return guarded ? Ord.gte(input.v, 1) : Expr.lit(true)
        },
        apply: ({ state, input }) => {
          if (kind === 0) {
            return [
              Transition.set(
                state.i,
                typed(Num.div(state.i, input.v, { rounding: 'floor', onZero: 'null' })),
              ),
            ]
          }
          if (kind === 1) {
            return [Transition.set(state.i, typed(Num.rem(state.i, input.v, { onZero: 'null' })))]
          }
          if (kind === 2) {
            return [Transition.set(state.i, typed(input.f))]
          }
          if (kind === 3) {
            return [Transition.set(state.f, typed(state.n))]
          }
          return [Transition.set(state.i, state.i)]
        },
      })
      const next = Path.forEnv({ state: NumEdge, next: NumEdge }).next
      const goal = Option.some(Ord.gte(next.i, -MAX))
      await checkTransitionCase(NumEdge, numSamples, tr, goal, k < 14)
    }

    for (let k = 0; k < 35; k++) {
      const kind = k % 3
      const append = (
        list: { readonly node: Node.Node },
        elem: { readonly node: Node.Node },
      ): Expr.Expr<unknown, ReadonlyArray<number>> =>
        Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [list.node, elem.node] }))
      const tr =
        kind === 0
          ? Transition.make({
              state: CollEdge,
              input: InputStruct,
              when: ({ state }) => Ord.lt(Arr.count(state.tags), 100),
              apply: ({ state, input }) => [
                Transition.set(state.tags, typed(append(state.tags, input.v))),
              ],
              ensures: ({ state, next }) => Ord.gt(Arr.count(next.tags), Arr.count(state.tags)),
            })
          : Transition.make({
              state: CollEdge,
              input: InputStruct,
              when: () => Expr.lit(true),
              apply: ({ state, input }) => {
                if (kind === 1) {
                  return [Transition.set(state.xs, typed(append(state.xs, input.v)))]
                }
                return [Transition.set(state.d, input.v)]
              },
            })
      const env = Path.forEnv({ state: CollEdge, next: CollEdge })
      const goal = Option.some(
        kind === 0
          ? Ord.gt(Arr.count(env.next.tags), Arr.count(env.state.tags))
          : Ord.gte(Arr.count(env.next.xs), Arr.count(env.state.xs)),
      )
      await checkTransitionCase(CollEdge, collSamples, tr, goal, k < 14)
    }

    for (let k = 0; k < 30; k++) {
      const kind = k % 3
      const tr = Transition.make({
        state: UnionEdge,
        input: InputStruct,
        apply: ({ state, input }) => {
          if (kind === 0) {
            return [
              Transition.set(
                state.box,
                typed(
                  Expr.when(input.b, {
                    then: Rec.make(Schema.Struct({ n: Schema.Int }), { n: 1 }),
                    else: Rec.make(Schema.Struct({ n: Schema.Int }), { n: 2 }),
                  }),
                ),
              ),
            ]
          }
          if (kind === 1) {
            return [Transition.set(state.u, typed(Rec.make(VariantA, { n: input.v })))]
          }
          return [Transition.set(state.u, typed(Rec.make(VariantB, { s: input.s })))]
        },
      })
      await checkTransitionCase(UnionEdge, unionSamples, tr, Option.none(), k < 12)
    }

    const fnParams = { x: Schema.Int, y: Schema.Int, f: Schema.Finite, s: Schema.String }
    const fnSamples = [
      { x: 1, y: 0, f: -0, s: '\0' },
      { x: -1, y: 2, f: 4503599627370497, s: '😀' },
      { x: MAX, y: 1, f: 0.5, s: '\uD800' },
      { x: -MAX, y: -1, f: 1e100, s: '' },
    ]
    const makeFn = (kind: number) => {
      if (kind === 0) {
        return Fn.params(fnParams)
          .returns(Schema.Int)
          .body(({ x, y }) =>
            typed<
              { readonly x: number; readonly y: number; readonly f: number; readonly s: string },
              number
            >(Num.div(x, y, { rounding: 'floor', onZero: 'null' })),
          )
      }
      if (kind === 1) {
        return Fn.params(fnParams)
          .returns(Schema.Int)
          .body(({ x, y }) => Num.div(x, y, { rounding: 'floor', onZero: 'refuse' }))
      }
      if (kind === 2) {
        return Fn.params(fnParams)
          .returns(Schema.Int)
          .body(({ x }) => Num.abs(x))
      }
      if (kind === 3) {
        return Fn.params(fnParams)
          .returns(Schema.Int)
          .body(({ s }) => Str.len(s))
      }
      return Fn.params(fnParams)
        .returns(Schema.Int)
        .body(() =>
          Expr.fromNode<unknown, number>(
            Node.Opaque({
              gives: Node.termResult,
              name: 'prop-opaque',
              reads: Option.none(),
              run: () => Node.illTyped('prop-opaque', 'number', 'bad'),
            }),
          ),
        )
    }
    for (let k = 0; k < 20; k++) {
      proveFnCases++
      const fn = makeFn(k % 5)
      const verdict = await run(Prove.fn(fn, propOpts))
      if (Verdict.isTrue(verdict)) {
        for (const args of fnSamples) {
          expect(Result.isSuccess(Fn.runChecked(fn, args))).toBe(true)
        }
      }
      if (Verdict.isFalse(verdict)) {
        expect(Option.isSome(verdict.witness), 'Prove.fn False must carry a witness').toBe(true)
        const witness = under(Option.getOrThrow(verdict.witness), 'params')
        expect(Schema.is(fn.paramsSchema)(witness)).toBe(true)
        if (Schema.is(fn.paramsSchema)(witness)) {
          expect(Result.isFailure(Fn.runChecked(fn, witness))).toBe(true)
          replayedWitnesses++
        }
      }
    }

    expect(abstractCases).toBe(100)
    expect(proveTrCases).toBe(40)
    expect(proveFnCases).toBe(20)
    expect(replayedWitnesses).toBeGreaterThan(0)
  }, 60_000)

  it('holds Policy.check* and Prove.policy* sound across 120 seeded edge cases', async () => {
    const rng = randomOf(SEED + 2)
    const Principal = Schema.Struct({ id: Schema.Int, active: Schema.Boolean })
    const principalSamples = [
      { id: 0, active: false },
      { id: 1, active: true },
      { id: MAX, active: true },
    ]
    const numEnvs = numSamples.flatMap(row =>
      principalSamples.map(principal => ({ row, principal })),
    )
    const textEnvs = textSamples.flatMap(row =>
      principalSamples.map(principal => ({ row, principal })),
    )

    let checkCases = 0
    let proveCases = 0
    let replayedWitnesses = 0

    for (let k = 0; k < 80; k++) {
      checkCases++
      const useText = k % 2 === 1
      if (!useText) {
        const pol = Policy.make({
          row: NumEdge,
          principal: Principal,
          rules: ({ row }) => ({
            From: typed<Policy.PolicyEnv<NumEdge, typeof Principal.Type>, boolean>(
              genNumClaim(rng, row),
            ),
            To: typed<Policy.PolicyEnv<NumEdge, typeof Principal.Type>, boolean>(
              genNumClaim(rng, row),
            ),
          }),
        })
        const imp = Policy.checkImplication(pol, pol.rules.From, pol.rules.To)
        if (Verdict.isTrue(imp)) {
          for (const env of numEnvs) {
            if (Policy.allow(pol, pol.rules.From, env)) {
              expect(Policy.allow(pol, pol.rules.To, env)).toBe(true)
            }
          }
        }
        const cons = Policy.checkConsistent(pol, pol.rules.From)
        if (Verdict.isFalse(cons)) {
          for (const env of numEnvs) {
            expect(Policy.allow(pol, pol.rules.From, env)).toBe(false)
          }
        }
        if (k < 40) {
          proveCases++
          const pImp = await run(Prove.policyImplies(pol, pol.rules.From, pol.rules.To, propOpts))
          if (Verdict.isTrue(pImp)) {
            for (const env of numEnvs) {
              if (Policy.allow(pol, pol.rules.From, env)) {
                expect(Policy.allow(pol, pol.rules.To, env)).toBe(true)
              }
            }
          }
          if (Verdict.isFalse(pImp)) {
            expect(
              Option.isSome(pImp.witness),
              'Prove.policyImplies False must carry a witness',
            ).toBe(true)
            const raw = Option.getOrThrow(pImp.witness)
            const row = under(raw, 'row')
            const principal = under(raw, 'principal')
            expect(Schema.is(NumEdge)(row) && Schema.is(Principal)(principal)).toBe(true)
            if (Schema.is(NumEdge)(row) && Schema.is(Principal)(principal)) {
              expect(Policy.allow(pol, pol.rules.From, { row, principal })).toBe(true)
              expect(Policy.allow(pol, pol.rules.To, { row, principal })).toBe(false)
              replayedWitnesses++
            }
          }
          const pCons = await run(Prove.policyConsistent(pol, pol.rules.From, propOpts))
          if (Verdict.isFalse(pCons)) {
            for (const env of numEnvs) {
              expect(Policy.allow(pol, pol.rules.From, env)).toBe(false)
            }
          }
        }
      } else {
        const pol = Policy.make({
          row: TextOptEdge,
          principal: Principal,
          rules: ({ row }) => ({
            From: typed<Policy.PolicyEnv<TextOptEdge, typeof Principal.Type>, boolean>(
              genTextClaim(rng, row),
            ),
            To: typed<Policy.PolicyEnv<TextOptEdge, typeof Principal.Type>, boolean>(
              genTextClaim(rng, row),
            ),
          }),
        })
        const imp = Policy.checkImplication(pol, pol.rules.From, pol.rules.To)
        if (Verdict.isTrue(imp)) {
          for (const env of textEnvs) {
            if (Policy.allow(pol, pol.rules.From, env)) {
              expect(Policy.allow(pol, pol.rules.To, env)).toBe(true)
            }
          }
        }
        const cons = Policy.checkConsistent(pol, pol.rules.From)
        if (Verdict.isFalse(cons)) {
          for (const env of textEnvs) {
            expect(Policy.allow(pol, pol.rules.From, env)).toBe(false)
          }
        }
        if (k < 40) {
          proveCases++
          const pImp = await run(Prove.policyImplies(pol, pol.rules.From, pol.rules.To, propOpts))
          if (Verdict.isTrue(pImp)) {
            for (const env of textEnvs) {
              if (Policy.allow(pol, pol.rules.From, env)) {
                expect(Policy.allow(pol, pol.rules.To, env)).toBe(true)
              }
            }
          }
          if (Verdict.isFalse(pImp)) {
            expect(
              Option.isSome(pImp.witness),
              'Prove.policyImplies False must carry a witness',
            ).toBe(true)
            const raw = Option.getOrThrow(pImp.witness)
            const row = under(raw, 'row')
            const principal = under(raw, 'principal')
            expect(Schema.is(TextOptEdge)(row) && Schema.is(Principal)(principal)).toBe(true)
            if (Schema.is(TextOptEdge)(row) && Schema.is(Principal)(principal)) {
              expect(Policy.allow(pol, pol.rules.From, { row, principal })).toBe(true)
              expect(Policy.allow(pol, pol.rules.To, { row, principal })).toBe(false)
              replayedWitnesses++
            }
          }
          const pCons = await run(Prove.policyConsistent(pol, pol.rules.From, propOpts))
          if (Verdict.isFalse(pCons)) {
            for (const env of textEnvs) {
              expect(Policy.allow(pol, pol.rules.From, env)).toBe(false)
            }
          }
        }
      }
    }

    expect(checkCases).toBe(80)
    expect(proveCases).toBe(40)
    expect(replayedWitnesses).toBeGreaterThan(0)
  }, 60_000)
})
