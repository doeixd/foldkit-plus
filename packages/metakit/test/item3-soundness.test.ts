/**
 * W12 items 3 and 21: the soundness property of change plans, over generated
 * transitions, derived terms, states and inputs. Each transition's terms are
 * planned together (`Change.plans`), so a part shown kept for one is kept for
 * every term that holds it. Each plan is followed as a runtime follows it,
 * by `Change.next`, and wherever it does not evaluate the value, what it gives
 * is the value's outcome after the step (a value, a null or a refusal and its
 * reason): kept as it was for `Keep`, and for `KeepWhile` at `stable`; moved
 * by the step's row changes (`Kept.fromExpr`) or by the plan's term for
 * `Update`. A transition shown never admitted admits no step. Seeded and
 * reproducible.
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
  plain: Schema.Array(Line),
  a: between(-1000, 1000),
  b: between(-1000, 1000),
  balance: between(-1000, 1000),
  big: Schema.Int,
  bigger: Schema.Int,
  f: Schema.Finite.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
  g: Schema.Finite.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
  flag: Schema.Boolean,
  // Not a number type, yet admitting fractions or anything: never exact (row 199 A).
  t: Schema.Literals([0.1, 0.2, 0.3]),
  u: Schema.Unknown,
  v: Schema.Any,
})
type State = typeof State.Type
const Id = Schema.Literals(['a', 'b', 'c', 'z'])
const Input = Schema.Struct({
  amount: between(0, 100),
  delta: between(-100, 100),
  id: Id,
  to: Id,
  r: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  rt: Schema.Literals([0.1, 0.2, 0.3]),
  ru: Schema.Unknown,
})
type Input = typeof Input.Type
const $ = Path.from(State)
/** `v` read as the number its states hold: `Schema.Any` types a read as `unknown`. */
const v = Expr.fromNode<State, number | null>(Path.nodeOf($.v))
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
  ['lines'],
  ['lines'],
  ['b'],
  ['t'],
  ['v'],
  ['u'],
  ['t', 'v'],
  ['plain'],
]
const WRITES = targets.length
const GUARDS = 5

/** A transition of one or two write groups from a menu, under one of five guards. */
const transitionOf = (groups: ReadonlyArray<number>, guard: number) =>
  Transition.make({
    state: State,
    input: Input,
    when: ({ state, input }) =>
      [
        Expr.lit(true),
        Ord.gte(state.a, input.amount),
        Bool.and(state.flag, true),
        // Both rows of a transfer held, and apart.
        Bool.and(
          Bool.and(
            Arr.any(state.lines, row => Eq.is(row.id, input.id)),
            Arr.any(state.lines, row => Eq.is(row.id, input.to)),
          ),
          Bool.not(Eq.is(input.id, input.to)),
        ),
        // Nothing the Schema admits passes it.
        Ord.gt(state.a, 5000),
      ][guard]!,
    apply: ({ state, input }) => {
      const transfer = (fee: number) =>
        Transition.patchWhere(
          state.lines,
          row => Bool.or(Eq.is(row.id, input.id), Eq.is(row.id, input.to)),
          row => ({
            qty: Expr.when(Eq.is(row.id, input.id), {
              then: Num.sub(row.qty, input.amount),
              else: Num.add(row.qty, Num.sub(input.amount, fee)),
            }),
          }),
        )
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
        () => [transfer(0)],
        () => [transfer(1)],
        () => [Transition.set(state.b, Num.add(state.b, input.delta))],
        () => [Transition.set(state.t, input.rt)],
        () => [
          Transition.set(
            state.v,
            Num.add(Expr.fromNode<never, number | null>(Path.nodeOf(state.v)), input.amount),
          ),
        ],
        () => [Transition.set(state.u, input.ru)],
        () => [Transition.set(state.t, input.rt), Transition.set(state.v, state.t)],
        () => [Transition.move(state.plain, input.id, 0, { key: row => row.id })],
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
      () => Arr.min($.lines, row => row.price),
      () => Arr.max($.lines, row => Num.mul(row.qty, row.price)),
      () => Num.rem($.a, 2),
      () => Num.add($.a, $.b),
      () => $.t,
      () => v,
    ]
    if (depth === 0 || draw(3) === 0) return leaves[draw(leaves.length)]!()
    const branch: ReadonlyArray<() => Num> = [
      () => Num.add(num(depth - 1), num(depth - 1)),
      () => Num.sub(num(depth - 1), num(depth - 1)),
      () => Num.mul(num(depth - 1), 2),
      () => Num.mul(num(depth - 1), num(depth - 1)),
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

const priced = Arr.keep($.lines, row => Ord.gt(row.price, 0))

/** The named terms each item 3 and item 21 clause is about, beside the generated ones. */
const named: ReadonlyArray<Expr.Expr<State, unknown>> = [
  Num.add($.a, $.b),
  Num.add($.big, $.bigger),
  Num.add($.f, $.g),
  Ord.gte($.balance, 1000),
  Ord.lt($.balance, 950),
  Arr.count($.lines),
  Arr.count($.plain),
  Arr.sum($.lines, row => Num.mul(row.qty, row.price)),
  Arr.find($.lines, () => true),
  Arr.find(
    $.lines,
    row => Eq.is(row.id, 'a'),
    row => row.qty,
  ),
  Expr.when($.flag, { then: $.a, else: $.b }),
  // A total over keyed rows, and values over one shared total.
  Arr.sum($.lines, row => row.qty),
  Num.mul(Num.add($.a, $.b), 3),
  Ord.gte(Num.add($.a, $.b), 0),
  Num.add(Num.add($.a, $.b), $.a),
  // A change carried through three operators.
  Num.mul(Num.add(Num.mul($.b, $.a), Num.mul($.a, 500)), 2),
  Num.mul($.a, $.big),
  // Fractions read through Schemas that are not number types (the review's High 1).
  Num.sub(Num.add($.a, $.t), $.t),
  Num.sub(Num.add($.t, v), v),
  Num.add($.t, v),
  Num.mul(Num.add(v, $.t), 2),
  Eq.is($.u, $.a),
  Eq.is(Num.rem(v, 2), 0),
  // A least and a greatest, which a keeper must give as evaluating does: a number or null.
  Arr.min($.lines, row => row.qty),
  Arr.max(priced, row => row.price),
  // Folds whose row terms read their own list outside the row.
  Arr.count(
    Arr.keep($.lines, row =>
      Ord.gt(
        row.qty,
        Arr.min($.lines, other => other.qty),
      ),
    ),
  ),
  Arr.max($.lines, row => Num.add(row.qty, Arr.count($.lines))),
  Arr.any($.lines, row => Ord.gt(row.qty, Arr.count($.lines))),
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
    plain: ids.map(id => ({ id, qty: draw(21), price: draw(101) - 50 })),
    a: draw(2001) - 1000,
    b: draw(2001) - 1000,
    balance: draw(2) === 0 ? 900 + draw(101) : draw(2001) - 1000,
    big: huge[draw(huge.length)]!,
    bigger: huge[draw(huge.length)]!,
    f: (draw(2001) - 1000) / 100,
    g: (draw(2001) - 1000) / 100,
    flag: draw(2) === 0,
    t: tenths[draw(3)]!,
    u: [0.1, 3, 'a', null][draw(4)],
    v: draw(2) === 0 ? draw(21) - 10 : (draw(2001) - 1000) / 100,
  }
}

const tenths = [0.1, 0.2, 0.3] as const

const ids = ['a', 'b', 'c', 'z'] as const
const inputOf = (draw: (below: number) => number): Input => ({
  amount: draw(101),
  delta: draw(201) - 100,
  id: ids[draw(4)]!,
  to: ids[draw(4)]!,
  r: draw(1001) / 1000,
  rt: tenths[draw(3)]!,
  ru: [0.2, 1, 'b', null][draw(4)],
})

/** An outcome as text: a value in the form it is given, or a refusal's reason. */
const outcome = (read: () => unknown): string => {
  try {
    return JSON.stringify(read(), (_, v) => (Object.is(v, -0) ? '-0' : v))
  } catch (error) {
    if (Node.isRefusal(error)) return `refused: ${error.reason}`
    throw error
  }
}

/** What `next` returns where a plan says to evaluate: a plan claims nothing there. */
const EVALUATED = 'evaluated, so nothing is claimed'

/** A kept value as `next` hands it back: its value, its refusal thrown, or a mark that it is incomplete. */
const keptValue = (kept: Kept.KeptOutcome<unknown>): unknown => {
  switch (kept._tag) {
    case 'Value':
      return kept.value
    case 'Refused':
      throw kept.refusal
    case 'Incomplete':
      return 'incomplete'
  }
}

/** A plan's action and what it rests on: `Keep Linear`, `KeepWhile`, `Update Rows`, `Evaluate Witness`. */
const kindOf = (plan: Change.Plan<unknown>): string =>
  Change.Plan.$match(plan, {
    Keep: ({ evidence }) => `Keep ${evidence._tag}`,
    KeepWhile: () => 'KeepWhile',
    Update: ({ change }) => `Update ${change._tag}`,
    Evaluate: ({ reason }) => `Evaluate ${reason._tag}`,
  })

const Flip = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.flag, Bool.not(state.flag))],
})

/**
 * `state` as a step gives it, equal to what was drawn. A step copies and
 * checks a state it did not make itself, whole, which for a state every
 * term steps from is most of this test's time: here that is done once each.
 */
const steppedTo = (state: State): State => {
  const made = Result.getOrThrow(Machine.stepObserved(Flip, { ...state, flag: !state.flag }, {}))
  expect(made.state).toEqual(state)
  return made.state
}

/** The generated transitions: every write group under every guard, then pairs of groups apart. */
const transitionsOf = (draw: (below: number) => number) => [
  ...Array.from({ length: WRITES * GUARDS }, (_, at) =>
    transitionOf([at % WRITES], Math.floor(at / WRITES)),
  ),
  ...Array.from({ length: 30 }, () => {
    const first = draw(WRITES)
    const second = draw(WRITES)
    const apart = !targets[first]!.some(target => targets[second]!.includes(target))
    return transitionOf(apart ? [first, second] : [first], draw(GUARDS))
  }),
]

describe('W12 items 3 and 21: every plan holds on the steps it answers', () => {
  it('each claim holds on every admitted step', () => {
    const draw = prng(20261207)
    const { num, truth } = termsOf(draw)
    const terms: ReadonlyArray<Expr.Expr<State, unknown>> = [
      ...named,
      ...Array.from({ length: 70 }, () => (draw(2) === 0 ? num(2) : truth(2))),
    ]
    const transitions = transitionsOf(draw)
    const states = Array.from({ length: 32 }, () => steppedTo(stateOf(draw)))
    // What a term gives before a step rests on the two alone, not on the transition.
    const held = terms.map(term => states.map(before => Expr.evalResult(term, before)))
    const steps: { checked: number } & Record<string, number> = { checked: 0 }
    const plans: Record<string, number> = {}
    for (const transition of transitions) {
      const {
        rows: [row],
      } = Effect.runSync(
        Change.plans({ transitions: [transition], values: terms }, { facts: () => facts }),
      )
      const never = Change.Admission.$is('Never')(row!.admission)
      if (never) plans.NeverAdmitted = (plans.NeverAdmitted ?? 0) + 1
      for (const [at, { plan }] of row!.plans.entries()) {
        const term = terms[at]!
        const label = kindOf(plan)
        plans[label] = (plans[label] ?? 0) + 1
        const rowsFallback = (p: Change.Plan<unknown>): boolean =>
          p._tag === 'Update'
            ? p.change._tag === 'Rows'
            : p._tag === 'KeepWhile' && rowsFallback(p.otherwise)
        const kept = rowsFallback(plan) ? Kept.fromExpr(term) : undefined
        for (const [from, before] of states.entries()) {
          const input = inputOf(draw)
          const stepped = Machine.stepObserved(transition, before, input)
          if (Result.isFailure(stepped)) continue
          const where = `${label} ${Expr.show(term)} on ${JSON.stringify({ input })}`
          if (never) expect.fail(`${where}: a step was admitted under a guard shown never to pass`)
          const after = stepped.success.state
          const is = outcome(() => Expr.eval(term, after))
          // Follow the plan as a runtime does, holding a refusal where the value was refused before.
          const was = held[at]![from]!
          const followed = outcome(() => {
            const next = Change.next(plan, {
              held: Result.isSuccess(was) ? was.success : was.failure,
              before: { state: before, input },
              evaluate: () => EVALUATED,
              rows: list => {
                expect(list, where).toEqual(kept!.sourcePath)
                const entries = before.lines.toArray().map(line => [line.id, line] as const)
                const start = Kept.initPipeline(kept!.pipeline, entries, before)
                const deltas = Kept.deltasFromObserved(
                  ['lines'],
                  before.lines,
                  after.lines,
                  stepped.success.writes,
                )
                return keptValue(Kept.pipelineOutcome(Kept.stepPipeline(start, deltas).state))
              },
            })
            if (Node.isRefusal(next)) throw next
            return next
          })
          steps[label] = (steps[label] ?? 0) + 1
          // Where the plan said to evaluate it claims nothing; anywhere else it claims the value after.
          if (followed === JSON.stringify(EVALUATED)) continue
          expect(followed, where).toBe(is)
          steps.checked++
        }
      }
    }
    console.info('items 3 and 21 soundness:', { plans, steps })
    expect(steps.checked).toBeGreaterThan(50_000)
    for (const label of [
      'Keep Footprints',
      'Keep Linear',
      'KeepWhile',
      'Update Rows',
      'Update Term',
    ])
      expect(steps[label] ?? 0, label).toBeGreaterThan(100)
    for (const label of ['Keep Rows', 'Keep Parts', 'Keep Permutation', 'NeverAdmitted'])
      expect(plans[label] ?? 0, label).toBeGreaterThan(0)
  }, 300_000)
})
