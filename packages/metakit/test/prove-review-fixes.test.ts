import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import { shapeOf } from '../src/prove/shape.js'
import { expectUnknown } from './support/unknownVerdict.js'

const TIMEOUT = { timeoutMs: 10_000 }

describe('shared Z3 lowering and prover soundness review fixes', () => {
  it('1. finds the branch where floating-point addition rounds past the decimal sum', async () => {
    const S = Schema.Struct({ flag: Schema.Boolean })
    const { flag } = Path.from(S)
    const sum = Num.add(Expr.when(flag, { then: 0.1, else: 0.3 }), 0.2)
    const goal = Eq.is(sum, Expr.when(flag, { then: 0.3, else: 0.5 }))
    expect(Expr.eval(goal, { flag: false })).toBe(true)
    expect(Expr.eval(goal, { flag: true })).toBe(false)
    const verdict = await Effect.runPromise(Prove.invariant(S, goal, TIMEOUT))
    if (verdict._tag !== 'False') throw new Error(`expected False, got ${verdict._tag}`)
    expect(Option.getOrThrow(verdict.witness)).toEqual({ flag: true })
  })

  it('1. refuses non-integer float literals against Schema.Int instead of exact Real arithmetic', async () => {
    const S = Schema.Struct({
      a: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
    })
    const s = Path.from(S)

    const goalA = Eq.is(Num.add(Num.add(s.a, 0.1), 0.2), Num.add(s.a, 0.3))
    const goalB = Eq.is(Num.mul(Num.mul(s.a, 0.1), 10), s.a)
    const goalC = Ord.lte(Num.add(Num.add(s.a, 0.1), 0.2), Num.add(s.a, 0.3))

    for (const goal of [goalA, goalB, goalC]) {
      const verdict = await Effect.runPromise(Prove.invariant(S, goal, TIMEOUT))
      expect(verdict._tag).not.toBe('True')
    }
  })

  it('2a. rejects mixed num/text branches in If and null.coalesce instead of colliding codes', async () => {
    const S1 = Schema.Struct({ flag: Schema.Boolean })
    const s1 = Path.from(S1)
    const goal1 = Eq.is(
      Expr.when(s1.flag, { then: Expr.lit(1) as any, else: Expr.lit('hello') as any }),
      1,
    )
    const v1 = await Effect.runPromise(Prove.invariant(S1, goal1, TIMEOUT))
    expectUnknown(v1, 'mixed branch kinds num and text')

    const S2 = Schema.Struct({ optNum: Schema.NullOr(Schema.Literal(1)) })
    const s2 = Path.from(S2)
    const goal2 = Eq.is(Opt.getOrElse(s2.optNum as any, Expr.lit('hello') as any), 1)
    const v2 = await Effect.runPromise(Prove.invariant(S2, goal2, TIMEOUT))
    expectUnknown(v2, 'mixed branch kinds num and text')
  })

  it('2b. rejects Match on kind === "other" (untagged union) instead of colliding with int', async () => {
    const Row = Schema.Struct({ u: Schema.Union([Schema.String, Schema.Int]) })
    const Principal = Schema.Struct({})
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ row }) => ({
        MatchA: Expr.fromNode(
          Node.Match({
            on: Path.nodeOf(row.u),
            cases: [['a', Path.nodeOf(Expr.lit(true))]],
            otherwise: Option.some(Path.nodeOf(Expr.lit(false))),
          }),
        ),
        EqOne: Eq.is(row.u as any, 1),
        MatchAAndNotOne: Bool.and(
          Expr.fromNode(
            Node.Match({
              on: Path.nodeOf(row.u),
              cases: [['a', Path.nodeOf(Expr.lit(true))]],
              otherwise: Option.some(Path.nodeOf(Expr.lit(false))),
            }),
          ),
          Bool.not(Eq.is(row.u as any, 1)),
        ),
      }),
    })

    const imp = await Effect.runPromise(
      Prove.policyImplies(pol, pol.rules.MatchA, pol.rules.EqOne, TIMEOUT),
    )
    expectUnknown(imp, 'a match on a other')

    const cons = await Effect.runPromise(
      Prove.policyConsistent(pol, pol.rules.MatchAAndNotOne, TIMEOUT),
    )
    expect(cons._tag).not.toBe('False')
  })

  it('3. preserves index refusals on empty fixed tuple Schema.Tuple([]) in elementAt', async () => {
    const S = Schema.Struct({ t: Schema.Tuple([]), a: Schema.Int })
    const s = Path.from(S)
    const goal = Opt.isNone(Arr.at(s.t, Num.add(s.a, 1)))
    const verdict = await Effect.runPromise(Prove.invariant(S, goal, TIMEOUT))
    expect(verdict._tag).not.toBe('True')
  })

  it('4. lowers base tuple in arr.with position writes so untouched NaN slots are tracked', async () => {
    const S = Schema.Struct({ t: Schema.Tuple([Schema.Int, Schema.Number]) })
    const s = Path.from(S)
    const goal = Eq.is(Arr.with(s.t, 0, 1), Arr.with(s.t, 0, 1))
    const verdict = await Effect.runPromise(Prove.invariant(S, goal, TIMEOUT))
    expectUnknown(verdict, '"t" may hold NaN')
  })

  it('5. checks per-element safe-integer bounds in rows.sum even when elements cancel', async () => {
    const BIG = Number.MAX_SAFE_INTEGER + 2
    const S = Schema.Struct({ t: Schema.Tuple([Schema.Literal(BIG), Schema.Literal(-BIG)]) })
    const s = Path.from(S)
    const goal = Eq.is(
      Arr.sum(s.t, x => x),
      0,
    )
    const verdict = await Effect.runPromise(Prove.invariant(S, goal, TIMEOUT))
    expect(verdict._tag).not.toBe('True')
  })

  it('6. does not rewrite arr.count(arr.append(base, el)) on Keyed lists in Policy', async () => {
    const Item = Schema.Struct({ id: Schema.Int, v: Schema.Int })
    const Items = Arr.keyed(Item, r => r.id).check(Schema.isMaxLength(5))
    const Row = Schema.Struct({ items: Items, newItem: Item })
    const Principal = Schema.Struct({})
    const pol = Policy.make({
      row: Row,
      principal: Principal,
      rules: ({ row }) => ({
        Always: Expr.lit(true),
        AppendCountPos: Ord.gt(
          Arr.count(
            Expr.fromNode(
              Node.Call({
                op: Arr.appendOp,
                args: [Path.nodeOf(row.items), Path.nodeOf(row.newItem)],
              }),
            ) as Expr.Expr<unknown, ReadonlyArray<unknown>>,
          ),
          0,
        ) as Expr.Expr<any, boolean>,
      }),
    })
    const verdict = await Effect.runPromise(
      Prove.policyImplies(pol, pol.rules.Always, pol.rules.AppendCountPos, TIMEOUT),
    )
    expectUnknown(verdict, 'arr.append')
  })

  it('7. checks arr.append base matches target list before assuming keysDistinct', async () => {
    const PosInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))
    const Row = Schema.Struct({ id: Schema.Int, x: PosInt })
    const KeyedRows = Arr.keyed(Row, r => r.id).check(Schema.isMaxLength(2))
    const State = Schema.Struct({ a: KeyedRows, b: KeyedRows })
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({ row: Row }),
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(Arr.count(state.a), 1),
          Eq.is(Arr.count(state.b), 0),
          Arr.any(state.a, r => Eq.is(r.id, input.row.id)),
        ),
      apply: ({ state, input }) => [
        Transition.set(
          state.a,
          Expr.fromNode(
            Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(state.b), Path.nodeOf(input.row)] }),
          ) as never,
        ),
      ],
      ensures: ({ next }) => Eq.is(Arr.count(next.a), 99),
    })
    const verdict = await Effect.runPromise(Prove.transition(State, tr, TIMEOUT))
    expect(verdict._tag).toBe('False')
  })

  it('8a. does not skip listFits for unchecked Array/Tuple writes in Prove.transition', async () => {
    const State1 = Schema.Struct({ tup: Schema.Tuple([Schema.Number, Schema.String]) })
    const tr1 = Transition.make({
      state: State1,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.tup, Arr.with(state.tup, 0, Expr.lit('oops') as never) as never),
      ],
    })
    expect((await Effect.runPromise(Prove.transition(State1, tr1, TIMEOUT)))._tag).not.toBe('True')

    const State2 = Schema.Struct({ nums: Schema.Array(Schema.Number) })
    const tr2 = Transition.make({
      state: State2,
      input: Schema.Struct({ s: Schema.String }),
      apply: ({ state, input }) => [
        Transition.set(
          state.nums,
          Expr.fromNode(
            Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(state.nums), Path.nodeOf(input.s)] }),
          ) as never,
        ),
      ],
    })
    expect((await Effect.runPromise(Prove.transition(State2, tr2, TIMEOUT)))._tag).not.toBe('True')

    const A = Schema.TaggedStruct('a', { strs: Schema.Array(Schema.String) })
    const B = Schema.TaggedStruct('b', { nums: Schema.Array(Schema.Number) })
    const State3 = Schema.Struct({ u: Schema.Union([A, B]) })
    const tr3 = Transition.make({
      state: State3,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is((state.u as any)._tag, 'a'),
      apply: ({ state }) => [
        Transition.set(state.u, Rec.make(B, { nums: (state.u as any).strs }) as any),
      ],
    })
    expect((await Effect.runPromise(Prove.transition(State3, tr3, TIMEOUT)))._tag).not.toBe('True')
  })

  it('8b. preserves Sets.of Declaration checks in Prove.transition', async () => {
    const TagSet = Sets.of(Schema.Int).pipe(
      Expr.refine(s => Ord.gte(Arr.count(s), 2), { message: 'at least 2' }),
    )
    const State1 = Schema.Struct({ tags: TagSet })
    const tr1 = Transition.make({
      state: State1,
      input: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(
          state.tags,
          Expr.fromNode(
            Node.Call({
              op: Arr.appendOp,
              args: [
                Node.Call({
                  op: Arr.appendOp,
                  args: [Path.nodeOf(Expr.lit([])), Path.nodeOf(input.a)],
                }),
                Path.nodeOf(input.b),
              ],
            }),
          ) as never,
        ),
      ],
    })
    expect((await Effect.runPromise(Prove.transition(State1, tr1, TIMEOUT)))._tag).not.toBe('True')

    const EvenSizeSet = Sets.of(Schema.Int).check(
      Schema.makeFilter(s => s.size % 2 === 0, { identifier: 'EvenSizeSet' }),
    )
    const State2 = Schema.Struct({ tags: EvenSizeSet })
    const setShape = shapeOf([[['state'], State2]])
    expect((setShape.paths.get('state.tags')?.ast.checks ?? []).length).toBeGreaterThan(0)
    const tr2 = Transition.make({
      state: State2,
      input: Schema.Struct({ a: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(
          state.tags,
          Expr.fromNode(
            Node.Call({ op: Arr.includeOp, args: [Path.nodeOf(state.tags), Path.nodeOf(input.a)] }),
          ) as never,
        ),
      ],
    })
    expect((await Effect.runPromise(Prove.transition(State2, tr2, TIMEOUT)))._tag).not.toBe('True')
  })

  it('8c. checks Sets.of literals, mismatched array paths, and copyFits leaf types in Prove.machine', async () => {
    const States1 = Machine.states({
      Idle: {},
      Active: { tags: Sets.of(Schema.String) },
    })
    const m1 = Machine.make({
      states: States1,
      start: ({ state }) => state.Idle({}),
      transitions: ({ state, from }) => ({
        go: from(state.Idle).to(state.Active, () => ({ tags: 42 as never })),
      }),
    })
    expect((await Effect.runPromise(Prove.machine(m1, TIMEOUT))).ok).toBe(false)

    const States2 = Machine.states({
      Idle: { nums: Schema.Array(Schema.Int) },
      Active: { tags: Sets.of(Schema.String), strs: Schema.Array(Schema.String) },
    })
    const m2 = Machine.make({
      states: States2,
      start: ({ state }) => state.Idle({ nums: [1] }),
      transitions: ({ state, from }) => ({
        go: from(state.Idle).to(state.Active, ({ state: s }) => ({
          tags: s.nums as never,
          strs: ['ok'],
        })),
      }),
    })
    expect((await Effect.runPromise(Prove.machine(m2, TIMEOUT))).ok).toBe(false)

    const States3 = Machine.states({
      Idle: { src: Schema.Struct({ x: Schema.Int }) },
      Active: { dst: Schema.Struct({ x: Schema.String }) },
    })
    const m3 = Machine.make({
      states: States3,
      start: ({ state }) => state.Idle({ src: { x: 42 } }),
      transitions: ({ state, from }) => ({
        go: from(state.Idle).to(state.Active, ({ state: s }) => ({ dst: s.src as never })),
      }),
    })
    expect((await Effect.runPromise(Prove.machine(m3, TIMEOUT))).ok).toBe(false)
  })

  it('9. guards writtenFits for Schema.Literal containing U+FFFD against lone surrogates', async () => {
    const State = Schema.Struct({ s: Schema.Literal('\uFFFD') })
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({ a: Schema.String }),
      when: ({ input }) => Eq.is(input.a, '\uFFFD'),
      apply: ({ state, input }) => [Transition.set(state.s, input.a as never)],
    })
    const verdict = await Effect.runPromise(Prove.transition(State, tr, TIMEOUT))
    expectUnknown(verdict, 'U+FFFD cannot distinguish lone surrogates')
  })

  it('10. Prove.fn fixes Option/Sets.of returns, mixed literal unions, and transforming param replay', async () => {
    // H1: Option / OptionFromNullOr return
    const optId = Fn.identity(Schema.Option(Schema.Int))
    expect((await Effect.runPromise(Prove.fn(optId, TIMEOUT)))._tag).not.toBe('True')

    const optNullId = Fn.identity(Schema.OptionFromNullOr(Schema.Int))
    expect((await Effect.runPromise(Prove.fn(optNullId, TIMEOUT)))._tag).not.toBe('True')

    // H2: Sets.of return
    const setId = Fn.identity(Sets.of(Schema.Int))
    expect((await Effect.runPromise(Prove.fn(setId, TIMEOUT)))._tag).not.toBe('True')

    // H3: mixed-kind literal union return
    const mixedLit = Fn.params({ x: Schema.Int })
      .returns(Schema.Union([Schema.Literal(1), Schema.Literal('a')]))
      .body(({ x }) => x as never)
    expect((await Effect.runPromise(Prove.fn(mixedLit, TIMEOUT)))._tag).not.toBe('True')

    // H5a: transforming param schema on a mathematically True function must not return False
    const transformTrue = Fn.params({
      x: Schema.OptionFromNullOr(Schema.Int),
      s: Schema.String.check(Schema.isMaxLength(2)),
    })
      .returns(Schema.String.check(Schema.isMaxLength(2)))
      .body(({ s }) => Expr.when(true, { then: s, else: '' }))
    expect((await Effect.runPromise(Prove.fn(transformTrue, TIMEOUT)))._tag).not.toBe('False')

    // H5b: transforming param schema on a False function must not return an invalid params witness
    const transformFalse = Fn.params({ x: Schema.NumberFromString })
      .returns(Schema.Number)
      .body(({ x }) => x)
      .ensures(({ result }) => Ord.gt(result, 0))
    expect((await Effect.runPromise(Prove.fn(transformFalse, TIMEOUT)))._tag).not.toBe('False')
  })
})
