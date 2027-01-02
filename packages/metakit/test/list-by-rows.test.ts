/**
 * A list is read row by row, and an operator refuses for a row it reads
 * (`docs/semantics.md`, "Lists are read row by row"). Every reader is asked
 * the same questions over lists with a row no reader converts, and the rows
 * each one opens are counted, so an operator that walks the whole list fails
 * here and not only where time is measured.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Ord,
  Path,
  Sets,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import { prepare } from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'
import { sliced } from '../src/platform.js'
import { evaluate as specified } from './spec/evaluate.js'

const high = '\ud800'
const low = '\udfff'
const formed = '\ufffd'

const Row = Schema.Struct({ id: Schema.Int, any: Schema.Unknown })
const Rows = Arr.keyed(Row, row => row.id)
const Held = Schema.Struct({ xs: Rows })
const Plain = Schema.Struct({ xs: Schema.Array(Row) })
const heldRows = Path.forSchema(Held).xs
const plainRows = Path.forSchema(Plain).xs
const freeRows = Path.of<{ readonly xs: ReadonlyArray<typeof Row.Type> }>().xs

const good = { id: 1, any: 'a' }
const bad = {
  'keys that read alike': { id: 2, any: { [high]: 1, [formed]: 2 } },
  'an accessor': {
    id: 2,
    any: {
      get x(): number {
        throw new Error('no reader runs an accessor')
      },
    },
  },
}

const valueOrReason = (answer: unknown) => (Node.isRefusal(answer) ? answer.reason : answer)

/** What each reader answers over a whole environment: the value, or the reason it refuses. */
const answers = (term: Expr.Expr<never, unknown>, env: unknown): Record<string, unknown> => {
  const node = Path.nodeOf(term)
  const plan = Effect.runSync(prepare(Expr.fromNode<unknown, unknown>(node)))
  return {
    evaluated: valueOrReason(Build.evalNode(node, env)),
    prepared: valueOrReason(plan.evaluateSync(env)),
    specialized: valueOrReason(Build.evalNode(Build.residualizeNode(node, env), env)),
  }
}

const agreed = (value: unknown) => ({ evaluated: value, prepared: value, specialized: value })

type Item = typeof Row.Type

/** The questions asked of a list of rows, whatever form holds it. */
const asked = <Env>(xs: Expr.Expr<Env, ReadonlyArray<Item>>) => ({
  count: Arr.count(xs),
  isEmpty: Arr.isEmpty(xs),
  first: Arr.at(xs, 0),
  second: Arr.at(xs, 1),
  third: Arr.at(xs, 2),
  far: Arr.at(xs, 30),
  anyFirst: Arr.any(xs, row => Eq.is(row.id, 1)),
  countFirst: Arr.count(xs, row => Eq.is(row.id, 1)),
  findSecond: Arr.find(xs, row => Eq.is(row.id, 2)),
  isTwo: Eq.is(Arr.count(xs), 2),
  isThree: Eq.is(Arr.count(xs), 3),
  twoOrItself: Bool.or(Eq.is(Arr.count(xs), 2), Eq.is(xs, xs)),
  itselfOrTwo: Bool.or(Eq.is(xs, xs), Eq.is(Arr.count(xs), 2)),
})

const ofHeld = asked(heldRows)
const ofPlain = asked(plainRows)
const ofFree = asked(freeRows)

const forms = [
  {
    form: 'keyed',
    ask: ofHeld,
    hold: (rows: ReadonlyArray<Item>) => Keyed.make(Rows, rows),
  },
  { form: 'plain', ask: ofPlain, hold: (rows: ReadonlyArray<Item>) => rows },
  {
    form: 'keyed read with no Schema',
    ask: ofFree,
    hold: (rows: ReadonlyArray<Item>) => Keyed.make(Rows, rows),
  },
  {
    form: 'plain read with no Schema',
    ask: ofFree,
    hold: (rows: ReadonlyArray<Item>) => rows,
  },
]

describe.each(Object.entries(bad))('a list with a row that holds %s', (_, row) => {
  const rows: ReadonlyArray<Item> = [good, row]

  it.each(forms)('$form: refuses for the rows it reads and no other', ({ ask, hold }) => {
    const env = { xs: hold(rows) }
    expect.soft(answers(ask.count, env)).toEqual(agreed(2))
    expect.soft(answers(ask.isEmpty, env)).toEqual(agreed(false))
    expect.soft(answers(ask.first, env)).toEqual(agreed(good))
    expect.soft(answers(ask.second, env)).toEqual(agreed('unsupported'))
    expect.soft(answers(ask.third, env)).toEqual(agreed(null))
    // A fold answers by the same rule: the row it gives back is a row it reads.
    expect.soft(answers(ask.anyFirst, env)).toEqual(agreed(true))
    expect.soft(answers(ask.countFirst, env)).toEqual(agreed(1))
    expect.soft(answers(ask.findSecond, env)).toEqual(agreed('unsupported'))
  })

  it.each(forms)('$form: the judge never contradicts evaluation', ({ ask, hold }) => {
    const env = { xs: hold(rows) }
    expect.soft(Build.judgeNode(Path.nodeOf(ask.isTwo), env)._tag).not.toBe('False')
    expect.soft(Build.judgeNode(Path.nodeOf(ask.isThree), env)._tag).not.toBe('True')
    expect.soft(Build.judgeNode(Path.nodeOf(ask.anyFirst), env)._tag).not.toBe('False')
  })

  it('a compiled fold answers as evaluation does', () => {
    const held = Compile.expr(ofHeld.anyFirst)
    const plain = Compile.expr(ofPlain.anyFirst)
    expect.soft(held({ xs: Keyed.make(Rows, rows) })).toEqual({ ok: true, value: true })
    expect(plain({ xs: rows })).toEqual({ ok: true, value: true })
  })

  it('no value the provers claim an answer of holds such a row', () => {
    expect.soft(covers(Plain)({ xs: rows })).toBe(false)
    expect(covers(Held)({ xs: Keyed.make(Rows, rows) })).toBe(false)
  })
})

it('a goal either prover calls true holds in every state its claim covers', async () => {
  const isSame = Eq.is(ofPlain.second, ofPlain.second)
  const isCounted = Ord.gte(ofPlain.count, 0)
  const states = [{ xs: [good, good] }, ...Object.values(bad).map(row => ({ xs: [good, row] }))]
  // Evaluation refuses the first goal for a row it reads and answers the second.
  expect(states.map(state => Result.isSuccess(Expr.evalResult(isSame, state)))).toEqual([
    true,
    false,
    false,
  ])
  expect(states.map(state => Expr.evaluate(isCounted, state))).toEqual([true, true, true])
  let proved = 0
  for (const goal of [ofPlain.isTwo, ofPlain.anyFirst, isSame, isCounted]) {
    const byZ3 = await Effect.runPromise(Prove.invariant(Plain, goal, { timeoutMs: 10_000 }))
    for (const verdict of [Abstract.checkInvariant(Plain, goal), byZ3]) {
      if (!Verdict.isTrue(verdict)) continue
      proved++
      for (const state of states.filter(covers(Plain)))
        expect.soft(Expr.evaluate(goal, state)).toBe(true)
    }
  }
  expect(proved).toBeGreaterThan(0)
}, 40_000)

it('a whole read refused for a row settles nothing of a later read by position', () => {
  const env = { xs: [good, bad['an accessor']] }
  // The first operand refuses, and the second is evaluated all the same.
  const { itselfOrTwo, twoOrItself, isTwo } = ofPlain
  expect.soft(answers(isTwo, env)).toEqual(agreed(true))
  expect.soft(answers(twoOrItself, env)).toEqual(answers(itselfOrTwo, env))
})

it('a step counts a list and copies one row of it, and refuses the row it cannot read', () => {
  const State = Schema.Struct({ n: Schema.Int, row: Schema.NullOr(Row) })
  const step = (at: number) =>
    Transition.step(
      Transition.make({
        state: State,
        input: Plain,
        apply: ({ state, input }) => [
          Transition.set(state.n, Arr.count(input.xs)),
          Transition.set(state.row, Arr.at(input.xs, at)),
        ],
      }),
      { n: 0, row: null },
      { xs: [good, bad['keys that read alike']] },
      {},
    )
  expect(Result.getOrThrow(step(0)).state).toEqual({ n: 2, row: good })
  expect(Result.isFailure(step(1))).toBe(true)
})

it('the independent specification answers as evaluation does', () => {
  const env = { xs: [good, bad['keys that read alike'], { id: 3, any: { [low]: high } }] }
  const told = (node: Node.Node) => {
    const answer = specified(node, Plain, env)
    return Result.isSuccess(answer)
      ? answer.success
      : 'reason' in answer.failure && answer.failure.reason
  }
  const { count, isEmpty, first, second, third } = ofPlain
  for (const term of [count, isEmpty, first, second, third]) {
    const node = Path.nodeOf(term)
    expect.soft(told(node)).toEqual(valueOrReason(Build.evalNode(node, env)))
  }
  expect(told(Path.nodeOf(second))).toBe('unsupported')
})

it('the row given back is converted as the list`s own read converts it', () => {
  const Optional = Schema.Struct({
    xs: Schema.Array(Schema.Struct({ v: Schema.Option(Schema.String) })),
  })
  const env = { xs: [{ v: Option.some(high) }] }
  const declared = Arr.at(Path.forSchema(Optional).xs, 0)
  const free = Arr.at(Path.of<typeof Optional.Type>().xs, 0)
  expect.soft(answers(declared, env)).toEqual(agreed({ v: formed }))
  expect(answers(free, env)).toEqual(agreed({ v: formed }))
})

it('an element of a list that is no read is given as a read gives it', () => {
  const Held = Schema.Struct({
    xs: Schema.Array(Schema.Option(Schema.String)),
    pick: Schema.Boolean,
  })
  const $ = Path.forSchema(Held)
  const chosen = Arr.at(Expr.when($.pick, { then: $.xs, else: $.xs }), 0)
  const env = { xs: [Option.some('a')], pick: true }
  expect(answers(Arr.at($.xs, 0), env)).toEqual(agreed('a'))
  expect(answers(chosen, env)).toEqual(agreed('a'))
})

it('a row a step appends is read whole, a list among them', () => {
  const Lists = Schema.Struct({ xs: Schema.Array(Schema.Array(Schema.String)) })
  const Row = Schema.Struct({ row: Schema.Array(Schema.String) })
  const append = Transition.make({
    state: Lists,
    input: Row,
    apply: ({ state, input }) => [Transition.append(state.xs, input.row)],
  })
  const step = Transition.step(append, { xs: [] }, { row: [high] }, {})
  // Compared by its own text: an equality would call the two one.
  expect(JSON.stringify(Result.getOrThrow(step).state)).toBe(JSON.stringify({ xs: [[formed]] }))
})

describe('a set is converted before it is counted', () => {
  const free = Path.of<{ readonly xs: ReadonlyArray<unknown> }>().xs
  const questions = <Env>(xs: Expr.Expr<Env, ReadonlyArray<unknown>>) => ({
    count: Arr.count(xs),
    second: Arr.at(xs, 1),
    each: Arr.count(xs, () => Eq.is(1, 1)),
  })
  const Any = Sets.of(Schema.Unknown)
  const untyped = Path.forSchema(Schema.Struct({ xs: Schema.Any })).xs
  it.each([Option.some(3), Option.none<number>()])('reads %s only when a term selects it', held => {
    const env = { xs: new Set([held]) }
    for (const term of [
      Arr.at(declared, 0),
      Arr.find(declared, () => true),
      Arr.any(declared, x => Opt.isSome(x)),
    ])
      expect(answers(term, env)).toEqual(agreed('unsupported'))
    const found = Arr.find(declared, () => true)
    expect(Expr.judge(Opt.isSome(found), env)).toMatchObject({
      _tag: 'False',
      witness: { value: { reason: 'unsupported' } },
    })
    expect(answers(Arr.count(declared), env)).toEqual(agreed(1))
    expect(answers(Arr.at(untyped, 0), env)).toEqual(agreed(Option.getOrNull(held)))
  })
  const declared = Path.forSchema(Schema.Struct({ xs: Any })).xs
  it.each([
    { name: 'text', set: new Set<unknown>([high, formed, low]) },
    { name: 'records', set: new Set<unknown>([{ [high]: 1 }, { [formed]: 1 }]) },
  ])('$name that reads as one member counts once', ({ set }) => {
    const env = { xs: set }
    for (const { count, second, each } of [questions(free), questions(declared)]) {
      expect.soft(answers(count, env)).toEqual(agreed(1))
      expect.soft(answers(second, env)).toEqual(agreed(null))
      expect.soft(answers(each, env)).toEqual(agreed(1))
    }
    const compiled = Compile.expr(questions(declared).each)
    expect(compiled(env)).toEqual({ ok: true, value: 1 })
  })
})

it('a set whose member holds two keys that read alike is refused by a compiled fold too', () => {
  const declared = Path.forSchema(Schema.Struct({ xs: Sets.of(Schema.Unknown) })).xs
  const each = Arr.count(declared, () => Eq.is(1, 1))
  const env = { xs: new Set<unknown>([{ [high]: 1, [formed]: 2 }]) }
  expect(answers(each, env)).toEqual(agreed('unsupported'))
  expect(Compile.expr(each)(env)).toMatchObject({
    ok: false,
    refusal: { reason: 'unsupported', at: 'path' },
  })
})

it('two rows whose keys read as one text are no keyed list', () => {
  const Texts = Arr.keyed(Schema.Struct({ id: Schema.String }), row => row.id)
  for (const second of [formed, low])
    expect(() => Keyed.make(Texts, [{ id: high }, { id: second }])).toThrowError(
      expect.objectContaining({ reason: 'duplicate-key' }),
    )
})

/** A row that records that anything of it was read. */
const watched = <A extends object>(row: A, opened: Set<object>): A => {
  const saw = <T>(answer: T): T => {
    opened.add(row)
    return answer
  }
  return new Proxy(row, {
    getPrototypeOf: target => saw(Reflect.getPrototypeOf(target)),
    ownKeys: target => saw(Reflect.ownKeys(target)),
    getOwnPropertyDescriptor: (target, key) => saw(Reflect.getOwnPropertyDescriptor(target, key)),
    get: (target, key, receiver) => saw(Reflect.get(target, key, receiver)),
    has: (target, key) => saw(Reflect.has(target, key)),
  })
}

describe('the rows an operator opens do not grow with the list', () => {
  const opens = (hold: (rows: ReadonlyArray<Item>) => unknown, run: (env: unknown) => unknown) => {
    const opened = new Set<object>()
    const rows = Array.from({ length: 64 }, (_, id) => watched({ id, any: 'a' }, opened))
    const env = { xs: hold(rows) }
    opened.clear()
    run(env)
    return opened.size
  }

  it.each(forms)('$form', ({ ask, hold }) => {
    for (const [term, most] of [
      [ask.count, 0],
      [ask.isEmpty, 0],
      [ask.far, 1],
    ] as const) {
      const plan = Effect.runSync(prepare(Expr.fromNode<unknown, unknown>(Path.nodeOf(term))))
      expect.soft(opens(hold, env => Build.evalNode(Path.nodeOf(term), env))).toBe(most)
      expect.soft(opens(hold, plan.evaluateSync)).toBe(most)
    }
  })

  it('a pinned lookup opens the row it names, evaluated and compiled', () => {
    const compiled = Compile.expr(ofHeld.anyFirst)
    const hold = (rows: ReadonlyArray<Item>) => Keyed.make(Rows, rows)
    expect
      .soft(opens(hold, env => Build.evalNode(Path.nodeOf(ofHeld.anyFirst), env)))
      .toBeLessThanOrEqual(1)
    const opened = new Set<object>()
    const env = {
      xs: hold(Array.from({ length: 64 }, (_, id) => watched({ id, any: 'a' }, opened))),
    }
    opened.clear()
    expect(compiled(env)).toEqual({ ok: true, value: true })
    expect(opened.size).toBeLessThanOrEqual(1)
  })
})

it('cutting a list into parts reads each element once', () => {
  let reads = 0
  const list = new Proxy(
    Array.from({ length: 1_024 }, (_, at) => at),
    {
      get: (target, key, receiver) => {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    },
  )
  const parts = Array.from({ length: 32 }, (_, at) => sliced(list, at * 32, at * 32 + 32))
  expect(parts.flat()).toEqual(Array.from({ length: 1_024 }, (_, at) => at))
  expect(reads).toBe(1_024)
})
