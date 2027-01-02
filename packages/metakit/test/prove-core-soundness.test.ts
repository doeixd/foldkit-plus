import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Rec, Sets, Str, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Verdict from '@doeixd/metakit/verdict'
import { afterWritesRead, stepState } from '../src/abstract/stepCheck.js'
import { ownTransition } from '../src/transitionMade.js'

describe('Abstract.checkTransition & Prove core soundness review (H1–H5, M1–M2)', () => {
  it('H1: does not prove True when a struct write contains a nested Sets.of field that deduplicates', async () => {
    const Box = Schema.Struct({ tags: Sets.of(Schema.Int) })
    const State = Schema.Struct({ box: Box }).pipe(
      Expr.refine($ => Ord.gte(Arr.count($.box.tags), 2)),
    )
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.box, Rec.make(Box, { tags: [1, 1] }))],
    })

    // Runtime rejects because [1, 1] deduplicates to Set { 1 } (count 1 < 2).
    const step = Transition.step(tr, { box: { tags: new Set([1, 2]) } }, {})
    expect(Result.isFailure(step)).toBe(true)

    // A literal is already canonicalized by the builder. An input list can still
    // contain duplicates when the checker projects the nested field.
    const dynamic = Transition.make({
      state: State,
      input: Schema.Struct({ tags: Schema.Array(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.box, Rec.make(Box, { tags: input.tags }))],
    })
    const { writes } = stepState(State, ownTransition(dynamic), [], () => [])
    const { state } = Path.from(Schema.Struct({ state: State }))
    expect(Transition.step(dynamic, { box: { tags: new Set([1, 2]) } }, { tags: [1, 1] })).toEqual(
      step,
    )
    expect(afterWritesRead(Path.nodeOf(state.box.tags), State.ast, writes)).toMatchObject({
      _tag: 'Opaque',
      name: 'written:state.box.tags',
    })
    expect(Verdict.isTrue(Abstract.checkTransition(State, tr))).toBe(false)
    const proved = await Effect.runPromise(Prove.transition(State, tr))
    expect(Verdict.isTrue(proved)).toBe(false)
  })

  it('H2: does not prove True when Sets.include receives a non-distinct list and nullable element', async () => {
    const State = Schema.Struct({ s: Sets.of(Schema.Int) })
    const Input = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
    const tr = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.s, Sets.include([1, 1], input.x))],
      ensures: ({ input, next }) =>
        Eq.is(Arr.count(next.s), Arr.count(Sets.include([1, 1], input.x))),
    })

    const step = Transition.step(tr, { s: new Set<number>() }, { x: null })
    expect(Result.isSuccess(step)).toBe(true)
    if (Result.isSuccess(step) && Option.isSome(tr.ensures)) {
      const holds = Expr.evalResult(tr.ensures.value, {
        state: { s: new Set<number>() },
        input: { x: null },
        supplied: {},
        next: step.success.state,
      })
      expect(Result.isSuccess(holds) && holds.success).toBe(false)
    }

    const proved = await Effect.runPromise(Prove.transition(State, tr))
    expect(Verdict.isTrue(proved)).toBe(false)
  })

  it('H3: does not prove Relation.countDistinct >= 1 when a nested path passes through a nullable ancestor', async () => {
    const Child = Schema.Struct({
      id: Schema.String,
      parentId: Schema.String,
      box: Schema.NullOr(Schema.Struct({ v: Schema.Int })),
    })
    const Parent = Schema.Struct({ id: Schema.String })
    const R = Relation.define({
      name: 'children',
      parent: Parent,
      child: Child,
      foreignKey: c => c.parentId,
    })
    const p = Path.from(Parent)
    const goal = Bool.or(
      Ord.lt(Relation.count(p, R), 1),
      Ord.gte(
        Relation.countDistinct(
          p,
          R,
          row => (row.box as unknown as { readonly v: Expr.Expr<unknown, number> }).v,
        ),
        1,
      ),
    )

    const live = Expr.evalResult(
      goal,
      Relation.withRows({ id: 'p1' }, R, [{ id: 'c1', parentId: 'p1', box: null }]),
    )
    expect(Result.isSuccess(live) && live.success).toBe(false)

    const proved = await Effect.runPromise(
      Prove.invariant(Parent, goal, { facts: [Prove.whole(p, R)] }),
    )
    expect(Verdict.isTrue(proved)).toBe(false)
  })

  it('H4: does not prove True when Z3 string/array operators receive non-string/non-array operands', async () => {
    const Mixed = Schema.Union([Schema.Array(Schema.Int), Schema.Int])
    const fnCount = Fn.make({ x: Mixed }, ({ x }) =>
      Arr.count(x as unknown as Expr.Expr<unknown, ReadonlyArray<number>>),
    )
    expect(Result.isFailure(Fn.runChecked(fnCount, { x: 5 }))).toBe(true)
    const countVerdict = await Effect.runPromise(Prove.fn(fnCount))
    expect(Verdict.isTrue(countVerdict)).toBe(false)

    const IntStruct = Schema.Struct({ x: Schema.Int })
    const p = Path.from(IntStruct)
    const lenGoal = Ord.gte(Str.len(p.x as unknown as Expr.Expr<unknown, string>), 0)
    expect(Result.isFailure(Expr.evalResult(lenGoal, { x: 5 }))).toBe(true)
    const lenVerdict = await Effect.runPromise(Prove.invariant(IntStruct, lenGoal))
    expect(Verdict.isTrue(lenVerdict)).toBe(false)

    const fnTrim = Fn.make({ x: Schema.Int }, ({ x }) =>
      Str.trim(x as unknown as Expr.Expr<unknown, string>),
    )
    expect(Result.isFailure(Fn.runChecked(fnTrim, { x: 5 }))).toBe(true)
    const trimVerdict = await Effect.runPromise(Prove.fn(fnTrim))
    expect(Verdict.isTrue(trimVerdict)).toBe(false)

    const fnConcat = Fn.make({ x: Schema.Int }, ({ x }) =>
      Str.concat(x as unknown as Expr.Expr<unknown, string>, 'a'),
    )
    expect(Result.isFailure(Fn.runChecked(fnConcat, { x: 5 }))).toBe(true)
    const concatVerdict = await Effect.runPromise(Prove.fn(fnConcat))
    expect(Verdict.isTrue(concatVerdict)).toBe(false)

    const fnEmpty = Fn.make({ x: Schema.Int }, ({ x }) =>
      Arr.isEmpty(x as unknown as Expr.Expr<unknown, ReadonlyArray<number>>),
    )
    expect(Result.isFailure(Fn.runChecked(fnEmpty, { x: 5 }))).toBe(true)
    const emptyVerdict = await Effect.runPromise(Prove.fn(fnEmpty))
    expect(Verdict.isTrue(emptyVerdict)).toBe(false)
  })

  it('H5: Abstract.checkTransition does not falsely refute a vacuously valid transition whose other write always refuses', () => {
    const State = Schema.Struct({
      x: Schema.Int.check(Schema.isGreaterThan(0)),
      y: Schema.Int,
    })
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({ d: Schema.Int }),
      when: ({ input }) => Eq.is(input.d, 0),
      apply: ({ state, input }) => [
        Transition.set(state.x, -5),
        Transition.set(state.y, Num.div(1, input.d, { rounding: 'floor', onZero: 'refuse' })),
      ],
    })

    const step = Transition.step(tr, { x: 1, y: 0 }, { d: 0 })
    expect(Result.isFailure(step)).toBe(true)

    expect(stepState(State, ownTransition(tr), [], () => []).reachable).toBe(false)
    const verdict = Abstract.checkTransition(State, tr)
    expect(Verdict.isFalse(verdict)).toBe(false)
  })

  it('M1: Prove.fn prefixes options.facts with params so Prove.assume works', async () => {
    const fn = Fn.make({ n: Schema.Int.check(Schema.isLessThanOrEqualTo(100)) }, ({ n }) =>
      Num.add(n, 1),
    ).ensures(({ result }) => Ord.gte(result, 1))
    const p = Path.from(fn.paramsSchema)
    const verdict = await Effect.runPromise(
      Prove.fn(fn, { facts: [Prove.assume(Ord.gte(p.n, 0), 'trusted')] }),
    )
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('M2: Prove.fn replays OptionFromNullOr witnesses cleanly as False', async () => {
    const fn = Fn.make({ opt: Schema.OptionFromNullOr(Schema.Int) }, ({ opt }) => opt).ensures(
      ({ result }) => Bool.not(Eq.is(result, null)),
    )
    const verdict = await Effect.runPromise(Prove.fn(fn))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      expect(Option.isSome(verdict.witness)).toBe(true)
      if (Option.isSome(verdict.witness)) {
        const opt = verdict.witness.value['params.opt']
        expect(Option.isOption(opt) && Option.isNone(opt)).toBe(true)
      }
    }
  })
})
