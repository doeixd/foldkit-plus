/**
 * W12 item 3's soundness property, over generated transitions, derived terms,
 * states and inputs: wherever a plan says `Unaffected` or `Preserved`, the
 * step leaves the value's outcome (a value, a null or a refusal and its
 * reason) as it was; where it says `Conditional`, a value held at `stable`
 * stays; where it says `Delta`, the value kept from the step's row changes
 * (`Kept.fromExpr`) is the value evaluated afresh. Seeded and reproducible.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }))
const Line = Schema.Struct({ id: Schema.String, qty: between(0, 20), price: between(-50, 50) })
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({
  lines: Lines,
  a: between(-1000, 1000),
  b: between(-1000, 1000),
  balance: between(-1000, 1000),
  big: Schema.Int,
  bigger: Schema.Int,
  f: Schema.Finite.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
  g: Schema.Finite.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
  flag: Schema.Boolean,
})
type State = typeof State.Type
const Input = Schema.Struct({
  amount: between(0, 100),
  delta: between(-100, 100),
  id: Schema.Literals(['a', 'b', 'c', 'z']),
  r: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
})
type Input = typeof Input.Type
const $ = Path.from(State)
const facts = Abstract.facts({ state: State, input: Input })

/** What each write group of `transitionOf`'s menu writes, so two groups are combined only apart. */
const targets: ReadonlyArray<ReadonlyArray<string>> = [
  ['a'],
  ['a', 'b'],
  ['a'],
  ['b'],
  ['balance'],
  ['balance'],
  ['balance'],
  ['flag'],
  ['f', 'g'],
  ['lines'],
  ['lines'],
  ['lines'],
  ['lines'],
  ['lines'],
  ['big', 'bigger'],
  ['lines'],
  ['a'],
  ['a'],
  ['balance'],
]
const WRITES = targets.length
const GUARDS = 3

/** A transition of one or two write groups from a menu, under one of three guards. */
const transitionOf = (groups: ReadonlyArray<number>, guard: number) =>
  Transition.make({
    state: State,
    input: Input,
    when: ({ state, input }) =>
      [Expr.lit(true), Ord.gte(state.a, input.amount), Bool.and(state.flag, true)][guard]!,
    apply: ({ state, input }) => {
      const menu: ReadonlyArray<() => ReadonlyArray<Transition.WriteEquation<State, Input>>> = [
        () => [Transition.set(state.a, Num.add(state.a, input.amount))],
        () => [
          Transition.set(state.a, Num.sub(state.a, input.amount)),
          Transition.set(state.b, Num.add(state.b, input.amount)),
        ],
        () => [Transition.set(state.a, Num.mul(state.a, 2))],
        () => [Transition.set(state.b, input.delta)],
        () => [Transition.set(state.balance, Num.add(state.balance, input.amount))],
        () => [Transition.set(state.balance, Num.add(state.balance, input.delta))],
        () => [Transition.set(state.balance, Num.sub(state.balance, input.amount))],
        () => [Transition.set(state.flag, Bool.not(state.flag))],
        () => [
          Transition.set(state.f, Num.sub(state.f, input.r)),
          Transition.set(state.g, Num.add(state.g, input.r)),
        ],
        () => [Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) }))],
        () => [Transition.patch(state.lines, input.id, () => ({ id: 'z' }))],
        () => [Transition.append(state.lines, { id: 'n', qty: 1, price: 2 })],
        () => [Transition.remove(state.lines, input.id)],
        () => [Transition.move(state.lines, input.id, 0)],
        () => [
          Transition.set(state.big, Num.sub(state.big, input.amount)),
          Transition.set(state.bigger, Num.add(state.bigger, input.amount)),
        ],
        () => [Transition.patch(state.lines, input.id, () => ({ price: input.delta }))],
        () => [Transition.set(state.a, Num.add(state.a, 0))],
        () => [Transition.set(state.a, Num.add(Num.sub(state.a, input.amount), input.amount))],
        () => [Transition.set(state.balance, Num.sub(input.amount, state.balance))],
      ]
      return groups.flatMap(group => menu[group]!())
    },
  })

type Num = Expr.Expr<State, number | null>
type Truth = Expr.Expr<State, boolean | null>

const termsOf = (draw: (below: number) => number) => {
  const num = (depth: number): Num => {
    const leaves: ReadonlyArray<() => Num> = [
      () => $.a,
      () => $.b,
      () => $.balance,
      () => $.big,
      () => $.bigger,
      () => $.f,
      () => $.g,
      () => Expr.lit(draw(11) - 5),
      () => Arr.count($.lines),
      () => Arr.sum($.lines, row => row.qty),
      () => Arr.sum($.lines, row => Num.mul(row.qty, row.price)),
      () => Arr.count($.lines, row => Ord.gt(row.qty, 3)),
      () => Num.rem($.a, 2),
    ]
    if (depth === 0 || draw(3) === 0) return leaves[draw(leaves.length)]!()
    const branch: ReadonlyArray<() => Num> = [
      () => Num.add(num(depth - 1), num(depth - 1)),
      () => Num.sub(num(depth - 1), num(depth - 1)),
      () => Num.mul(num(depth - 1), 2),
      () => Expr.when(truth(depth - 1), { then: num(depth - 1), else: num(depth - 1) }),
    ]
    return branch[draw(branch.length)]!()
  }
  const truth = (depth: number): Truth => {
    const options: ReadonlyArray<() => Truth> = [
      () => $.flag,
      () => Ord.gte(num(depth), draw(2) === 0 ? 1000 : draw(21) - 10),
      () => Ord.lt(num(depth), num(depth)),
      () => Bool.not(depth > 0 ? truth(depth - 1) : $.flag),
      () => Arr.any($.lines, row => Ord.gt(row.qty, 5)),
      () => Eq.is(Num.rem($.a, 2), 0),
    ]
    return options[draw(options.length)]!()
  }
  return { num, truth }
}

/** The named terms each item 3 clause is about, beside the generated ones. */
const named: ReadonlyArray<Expr.Expr<State, unknown>> = [
  Num.add($.a, $.b),
  Num.add($.big, $.bigger),
  Num.add($.f, $.g),
  Ord.gte($.balance, 1000),
  Ord.lt($.balance, 950),
  Arr.count($.lines),
  Arr.sum($.lines, row => Num.mul(row.qty, row.price)),
  Arr.find($.lines, () => true),
  Arr.find(
    $.lines,
    row => Eq.is(row.id, 'a'),
    row => row.qty,
  ),
  Expr.when($.flag, { then: $.a, else: $.b }),
]

const stateOf = (draw: (below: number) => number): State => {
  const ids = ['a', 'b', 'c'].filter(() => draw(4) > 0)
  if (draw(2) === 0) ids.reverse()
  const huge = [0, 1, 2 ** 52, Number.MAX_SAFE_INTEGER - 3, -Number.MAX_SAFE_INTEGER + 3]
  return {
    lines: Keyed.make(
      Lines,
      ids.map(id => ({ id, qty: draw(21), price: draw(101) - 50 })),
    ),
    a: draw(2001) - 1000,
    b: draw(2001) - 1000,
    balance: draw(2) === 0 ? 900 + draw(101) : draw(2001) - 1000,
    big: huge[draw(huge.length)]!,
    bigger: huge[draw(huge.length)]!,
    f: (draw(2001) - 1000) / 100,
    g: (draw(2001) - 1000) / 100,
    flag: draw(2) === 0,
  }
}

const inputOf = (draw: (below: number) => number): Input => ({
  amount: draw(101),
  delta: draw(201) - 100,
  id: (['a', 'b', 'c', 'z'] as const)[draw(4)]!,
  r: draw(1001) / 1000,
})

/** An outcome as text: a value (an `Option` read as its value or null), or a refusal's reason. */
const outcome = (read: () => unknown): string => {
  try {
    const value = read()
    const plain = Option.isOption(value) ? Option.getOrNull(value) : value
    return JSON.stringify(plain, (_, v) => (Object.is(v, -0) ? '-0' : v))
  } catch (error) {
    if (Node.isRefusal(error)) return `refused: ${error.reason}`
    throw error
  }
}

const keptOutcome = (kept: Kept.KeptOutcome<unknown>): string =>
  kept._tag === 'Value'
    ? outcome(() => kept.value)
    : kept._tag === 'Refused'
      ? `refused: ${kept.refusal.reason}`
      : 'incomplete'

describe('W12 item 3: every plan holds on the steps it answers', () => {
  it('Unaffected and Preserved leave the value, Conditional keeps a stable value, Delta keeps it', () => {
    const draw = prng(20261207)
    const { num, truth } = termsOf(draw)
    const terms: ReadonlyArray<Expr.Expr<State, unknown>> = [
      ...named,
      ...Array.from({ length: 70 }, () => (draw(2) === 0 ? num(2) : truth(2))),
    ]
    const transitions = Array.from({ length: 70 }, (_, at) => {
      const first = at < WRITES ? at : draw(WRITES)
      const second = draw(WRITES)
      const apart = !targets[first]!.some(target => targets[second]!.includes(target))
      const groups = draw(3) === 0 && apart ? [first, second] : [first]
      return transitionOf(groups, draw(GUARDS))
    })
    const states = Array.from({ length: 32 }, () => stateOf(draw))
    const tally = {
      checked: 0,
      Unaffected: 0,
      Preserved: 0,
      Conditional: 0,
      Delta: 0,
      Recompute: 0,
    }
    const plans = { Unaffected: 0, Preserved: 0, Conditional: 0, Delta: 0, Recompute: 0 }
    for (const transition of transitions) {
      for (const term of terms) {
        const plan = Effect.runSync(Change.plan(transition, term, { facts }))
        plans[plan._tag]++
        const kept = plan._tag === 'Delta' ? Kept.fromExpr(term) : undefined
        for (const before of states) {
          const input = inputOf(draw)
          const stepped = Machine.stepObserved(transition, before, input)
          if (Result.isFailure(stepped)) continue
          const after = stepped.success.state
          const was = outcome(() => Expr.eval(term, before))
          const is = outcome(() => Expr.eval(term, after))
          const at = `${plan._tag} ${Expr.show(term)} on ${JSON.stringify({ input })}`
          tally[plan._tag]++
          Change.Plan.$match(plan, {
            Unaffected: () => expect(is, at).toBe(was),
            Preserved: () => expect(is, at).toBe(was),
            Conditional: ({ stable }) => {
              if (was === JSON.stringify(stable)) expect(is, at).toBe(was)
            },
            Delta: ({ source }) => {
              expect(source).toEqual(kept!.sourcePath)
              const entries = before.lines.toArray().map(row => [row.id, row] as const)
              const start = Kept.initPipeline(kept!.pipeline, entries, before)
              const deltas = Kept.deltasFromObserved(
                ['lines'],
                before.lines,
                after.lines,
                stepped.success.writes,
              )
              const moved = Kept.stepPipeline(start, deltas).state
              expect(keptOutcome(Kept.pipelineOutcome(moved)), at).toBe(is)
            },
            Recompute: () => {},
          })
          if (plan._tag !== 'Recompute') tally.checked++
        }
      }
    }
    console.info('item 3 soundness:', { plans, steps: tally })
    expect(tally.checked).toBeGreaterThan(20_000)
    for (const tag of ['Unaffected', 'Preserved', 'Conditional', 'Delta'] as const)
      expect(tally[tag], tag).toBeGreaterThan(100)
  }, 120_000)
})
