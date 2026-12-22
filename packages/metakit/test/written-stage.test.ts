/**
 * The `Written` stage of W12 item 66 (a): a step never gives a state a Schema
 * it keeps rejects. Each case is a review's probe (`.rreview-215e/`,
 * `.rreview-215d/`, `.rreview-225a/`) turned into a test.
 */
import { Effect, Option, Result, Schema, SchemaIssue } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition, Verdict, type TransitionDef } from '@doeixd/metakit'
import * as Pairs from '@doeixd/metakit/pairs'
import { stepCheckOf, stepCopyOf } from '../src/stepCheck.js'
import { evaluateStep } from '../src/transitionRun.js'
import { writtenStage } from '../src/writtenStage.js'

const Int = Schema.Int
const Positive = Int.check(Schema.isGreaterThan(0))
const NoInput = Schema.Struct({})
const field = (name: string) => Path.Segment.Field({ name })

const whyOf = <S, I, E>(
  transition: TransitionDef<S, I, E>,
  state: S,
  input: I,
): Option.Option<Transition.Why> => {
  const stepped = Transition.step(transition, state, input)
  return Result.isFailure(stepped) ? Option.some(stepped.failure.why) : Option.none()
}

const invalid = (origin: Transition.Origin, at: ReadonlyArray<Path.Segment>) =>
  Option.some(Transition.Why.Invalid({ origin, at }))

describe('the stage runs after every write', () => {
  const Pair = Schema.Struct({ x: Int, y: Int }).pipe(Expr.refine($ => Ord.lte($.x, $.y)))
  const State = Schema.Struct({ r: Pair })

  it('lets two writes meet a parent rule together (parent.ts)', () => {
    const both = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.r.x, 2), Transition.set(state.r.y, 3)],
    })
    expect(Transition.step(both, { r: { x: 0, y: 0 } }, {})).toEqual(
      Result.succeed({ state: { r: { x: 2, y: 3 } }, emitted: [] }),
    )
  })

  it('refuses where the writes together leave it invalid, blaming the first write that reaches it', () => {
    const short = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.r.x, 2), Transition.set(state.r.y, 1)],
    })
    expect(whyOf(short, { r: { x: 0, y: 0 } }, {})).toEqual(
      invalid(Transition.Origin.Write({ target: ['r', 'x'] }), [field('r')]),
    )
  })

  it('refuses a write past a field bound, at the field, blaming its write', () => {
    const State = Schema.Struct({ x: Positive, y: Int })
    const lower = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(state.y, 1),
        Transition.set(state.x, Num.sub(state.x, 5)),
      ],
    })
    expect(whyOf(lower, { x: 1, y: 0 }, {})).toEqual(
      invalid(Transition.Origin.Write({ target: ['x'] }), [field('x')]),
    )
  })

  it('tells onWrite of each write only once the stage passes', () => {
    const State = Schema.Struct({ x: Positive })
    const by = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
    })
    const heard: Array<unknown> = []
    const hear = (write: { readonly target: ReadonlyArray<string> }) => heard.push(write.target)
    expect(Result.isFailure(evaluateStep(by, { x: 1 }, { n: 0 }, [undefined], hear))).toBe(true)
    expect(heard).toEqual([])
    expect(Result.isSuccess(evaluateStep(by, { x: 1 }, { n: 2 }, [undefined], hear))).toBe(true)
    expect(heard).toEqual([['x']])
  })
})

describe('a projection the parser computes (view.ts)', () => {
  it('refuses after child.x = 0 under a declaration that computes y = min(x, y)', () => {
    const Normal = Schema.declareConstructor<{ readonly x: number; readonly y: number }>()(
      [],
      () => (input, ast, options) =>
        typeof input === 'object' && input !== null && 'x' in input && 'y' in input
          ? Effect.succeed({
              x: Number(input.x),
              y: Math.min(Number(input.x), Number(input.y)),
            })
          : Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options)),
    )
    const State = Schema.Struct({ child: Normal }).pipe(Expr.refine($ => Ord.gt($.child.y, 0)))
    const write = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.child, { x: 0, y: 1 })],
    })
    expect(Schema.is(State)({ child: { x: 1, y: 1 } })).toBe(true)
    expect(whyOf(write, { child: { x: 1, y: 1 } }, {})).toEqual(
      invalid(Transition.Origin.Write({ target: ['child'] }), []),
    )
  })

  it('refuses where a longer tuple moves xs[0] into the rest part, whose view drops y', () => {
    const Short = Schema.Struct({ x: Int })
    const Pair = Schema.Struct({ x: Int, y: Int })
    const Seq = Schema.Struct({ xs: Schema.TupleWithRest(Schema.Tuple([]), [Short, Pair]) })
    const State = Seq.check(
      Schema.makeFilter(({ xs }) => {
        const first = xs[0]
        return first !== undefined && 'y' in first && first.y > 0
      }),
    )
    const replace = Transition.make({
      state: State,
      input: Seq,
      apply: ({ state, input }) => [Transition.set(state.xs, input.xs)],
    })
    const before = { xs: [{ x: 1, y: 1 }] as const }
    expect(Schema.is(State)(before)).toBe(true)
    const longer = {
      xs: [
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
    } as const
    expect(whyOf(replace, before, longer)).toEqual(
      invalid(Transition.Origin.Write({ target: ['xs'] }), []),
    )
  })
})

describe('a check that cannot finish synchronously (sync.ts)', () => {
  const Late = Schema.declareConstructor<number>()(
    [],
    () => (input, ast, options) =>
      typeof input !== 'number'
        ? Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options))
        : input === 1
          ? Effect.as(Effect.sleep(1), input)
          : Effect.succeed(input),
  )

  it('refuses as Unavailable at the stage, never as Invalid', () => {
    const State = Schema.Struct({ x: Late })
    const one = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    expect(whyOf(one, { x: 0 }, {})).toEqual(
      Option.some(Transition.Why.Unavailable({ stage: 'Written', at: [] })),
    )
  })

  it('refuses as Unavailable at the input', () => {
    const take = Transition.make({
      state: Schema.Struct({ x: Int }),
      input: Schema.Struct({ x: Late }),
      apply: ({ state, input }) => [Transition.set(state.x, input.x)],
    })
    expect(whyOf(take, { x: 0 }, { x: 1 })).toEqual(
      Option.some(Transition.Why.Unavailable({ stage: 'Input', at: [] })),
    )
  })
})

describe('the input and supplied values are checked whole, in decoded form', () => {
  const take = Transition.make({
    state: Schema.Struct({ n: Int }),
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })

  it('refuses an input with a hidden required field', () => {
    const hidden = Object.defineProperty({ n: 0 }, 'n', { value: 1, enumerable: false })
    expect(Schema.is(Schema.Struct({ n: Int }))(hidden)).toBe(true)
    expect(whyOf(take, { n: 0 }, hidden)).toEqual(Option.some(Transition.Why.Input()))
  })

  it('refuses a class instance whose field fails its Schema, built with checks off', () => {
    class Box extends Schema.Class<Box>('Box')({ n: Positive }) {}
    const put = Transition.make({
      state: Schema.Struct({ n: Int }),
      input: Box,
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    expect(whyOf(put, { n: 0 }, new Box({ n: -1 }, { disableChecks: true }))).toEqual(
      Option.some(Transition.Why.Input()),
    )
    expect(whyOf(put, { n: 0 }, new Box({ n: 1 }))).toEqual(Option.none())
  })
})

describe('a carried Schema is checked at its place', () => {
  const Data = Schema.Struct({ x: Int, y: Int })
  const Checked = Schema.Struct({ x: Int, y: Positive })
  const arm = Transition.make({
    state: Checked,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.x, 1)],
  })

  it('refuses a raw Path.of lift from { c: { x: 0, y: 0 } }, which the child Schema refuses', () => {
    const raw = Transition.lift(Path.of<{ readonly c: typeof Data.Type }>().c, arm)
    expect(whyOf(raw, { c: { x: 0, y: 0 } }, {})).toEqual(
      Option.some(Transition.Why.State({ at: [field('c'), field('y')] })),
    )
    expect(whyOf(raw, { c: { x: 0, y: 2 } }, {})).toEqual(Option.none())
  })

  it('refuses a lift bound to a looser outer Schema, by the child Schema, at its start (placement.ts)', () => {
    const State = Schema.Struct({ c: Data })
    const bound = Transition.lift(Path.from(State).c, arm)
    expect(whyOf(bound, { c: { x: 0, y: 0 } }, {})).toEqual(
      Option.some(Transition.Why.State({ at: [field('c'), field('y')] })),
    )
  })

  it('hands back the state a child that writes nothing was given: it makes none (row 241)', () => {
    const noWrite = Transition.make({ state: Checked, input: NoInput, apply: () => [] })
    const raw = Transition.lift(Path.of<{ readonly c: typeof Data.Type }>().c, noWrite)
    const given = { c: { x: 0, y: 1 } }
    const stepped = Transition.step(raw, given, {})
    expect(Result.isSuccess(stepped) && stepped.success.state).toBe(given)
    // One the child's Schema refuses is refused, though no write changes it (row 291).
    expect(whyOf(raw, { c: { x: 0, y: 0 } }, {})).toEqual(
      Option.some(Transition.Why.State({ at: [field('c'), field('y')] })),
    )
  })

  it('blames the write inside the place that moved another part under a rule it fails', () => {
    // [...Positive[], Int]: the last position is any Int, every one before it Positive.
    const Child = Schema.Struct({ xs: Schema.TupleWithRest(Schema.Tuple([]), [Positive, Int]) })
    const stage = writtenStage([
      { at: ['child'], check: stepCheckOf(Child), copy: stepCopyOf(Child) },
    ])
    const checked = stage.check({ child: { xs: [-1] } }, { child: { xs: [-1, 5] } }, [
      { target: ['child', 'xs', '1'] },
    ])
    expect(Result.isFailure(checked) && checked.failure.why).toEqual(
      Transition.Why.Invalid({
        origin: Transition.Origin.Write({ target: ['child', 'xs', '1'] }),
        at: [field('child'), field('xs'), Path.Segment.Index({ index: 0 })],
      }),
    )
  })

  it('blames the selection of a place no write reached', () => {
    const stage = writtenStage([
      { at: ['c'], check: stepCheckOf(Checked), copy: stepCopyOf(Checked) },
    ])
    const checked = stage.check({ c: { x: 0, y: 1 } }, { c: { x: 0, y: 0 } }, [])
    expect(Result.isFailure(checked) && checked.failure.why).toEqual(
      Transition.Why.Invalid({
        origin: Transition.Origin.Selection({ place: [field('c')] }),
        at: [field('c'), field('y')],
      }),
    )
  })
})

describe('pairs under the stage', () => {
  const State = Schema.Struct({ n: Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })) })
  const by = (amount: number) =>
    Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.add(state.n, amount)],
    })

  it('walks add(n, 1) and add(n, -1) under [0, 2], which one order refuses from 2', () => {
    const [up, down] = [by(1), by(-1)]
    expect(Verdict.isUnknown(Pairs.commutes(up, down))).toBe(true)
    expect(Result.isFailure(Transition.step(up, { n: 2 }, {}))).toBe(true)
    expect(Result.isSuccess(Transition.step(down, { n: 2 }, {}))).toBe(true)
  })

  it('keeps a constant write idempotent', () => {
    const one = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    expect(Verdict.isTrue(Pairs.idempotent(one))).toBe(true)
  })
})

describe('binding declines what the whole check cannot walk', () => {
  // A ReadonlyMap is walked (its keys and values), so a Chunk stands for a declaration it cannot.
  it('throws at definition for a state holding a Chunk', () => {
    expect(() =>
      Transition.make({
        state: Schema.Struct({ c: Schema.Chunk(Int) }),
        input: NoInput,
        apply: () => [],
      }),
    ).toThrow('whose parameters the whole check cannot walk')
  })
})
