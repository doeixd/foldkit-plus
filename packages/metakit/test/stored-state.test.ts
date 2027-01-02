/** What a step's code leaves is a stored state: a write takes it whole, in the form it was left, and no term reads it. */
import { Effect, Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { rowsOver } from '../src/ops/arr.js'
import { evalNode } from '../src/ops/eval.js'
import { patchFold } from '../src/ops/folds.js'

const Row = Schema.Struct({
  id: Schema.String,
  key: Schema.optionalKey(Schema.UndefinedOr(Schema.Int)),
  option: Schema.Option(Schema.Int),
  map: Schema.ReadonlyMap(Schema.String, Schema.Number),
  number: Schema.Number,
  below: Schema.Struct({ key: Schema.optionalKey(Schema.UndefinedOr(Schema.Int)) }),
})
type Row = typeof Row.Type
const row: Row = {
  id: 'a',
  key: 1,
  option: Option.some(1),
  map: new Map([['x', 1]]),
  number: 1,
  below: { key: 1 },
}
const Rows = Arr.keyed(Row, each => each.id)
const List = Schema.Struct({ rows: Rows })

const without = <R extends { readonly key?: unknown }>({ key: _, ...rest }: R): Omit<R, 'key'> =>
  rest

type Change = (state: Row) => Row
const left: ReadonlyArray<readonly [string, Change]> = [
  ['an own undefined', state => ({ ...state, key: undefined })],
  ['a key left out', state => without(state)],
  ['a none', state => ({ ...state, option: Option.none() })],
  ['a some', state => ({ ...state, option: Option.some(2) })],
  ['a map', state => ({ ...state, map: new Map([['x', -0]]) })],
  ['a minus zero', state => ({ ...state, number: -0 })],
  ['an own undefined below', state => ({ ...state, below: { key: undefined } })],
  ['a key left out below', state => ({ ...state, below: {} })],
]

const config = { name: 'code', state: Row, input: Schema.Struct({}), reads: () => [] }

const declared = [
  [
    'each field',
    (run: Change) =>
      Transition.opaque({
        ...config,
        writes: ({ state }) => [state.key, state.option, state.map, state.number, state.below],
        run,
      }),
  ],
  [
    'a field below another',
    (run: Change) =>
      Transition.opaque({
        ...config,
        writes: ({ state }) => [state.key, state.option, state.map, state.number, state.below.key],
        run,
      }),
  ],
  [
    'the row whole',
    (run: Change) => Transition.opaque({ ...config, writes: ({ state }) => [state], run }),
  ],
] as const

describe.each(left)('%s a step leaves', (_, change) => {
  describe.each(declared)('where it writes %s', (_, make) => {
    const code = make(change)

    it('is stored as it was left', () => {
      const step = Transition.step(code, row, {})
      expect(Result.getOrThrow(step).state).toStrictEqual(change(row))
    })

    it('is stored so where the step is lifted to a field', () => {
      const Outer = Schema.Struct({ at: Row })
      const child = Machine.make({ state: Row, transitions: { code } })
      const { code: placed } = Machine.lift(Path.from(Outer).at, child).transitions
      const step = Transition.step(placed, { at: row }, {})
      expect(Result.getOrThrow(step).state).toStrictEqual({ at: change(row) })
    })

    it('is stored so in a row of a list', () => {
      const child = Machine.make({ state: Row, transitions: { code } })
      const { code: placed } = Machine.each(Path.from(List).rows, child).transitions
      const step = Transition.step(placed, { rows: Keyed.make(Rows, [row]) }, { id: 'a' })
      expect([...Result.getOrThrow(step).state.rows]).toStrictEqual([change(row)])
    })
  })
})

describe('a node that gives a stored state', () => {
  const Env = Schema.Struct({ rows: Rows, n: Schema.Int })
  const $ = Path.from(Env)
  const env: typeof Env.Type = { rows: Keyed.make(Rows, [row]), n: 1 }
  const stored = Node.Opaque({
    name: 'left',
    gives: Node.storedResult,
    reads: Option.some([]),
    run: () => Option.some(1),
  })
  const given = <A>() => Expr.fromNode<unknown, A>(stored)
  const refusal = { reason: 'unsupported', at: 'opaque' }

  const terms: ReadonlyArray<readonly [string, Expr.Expr<typeof Env.Type, unknown>]> = [
    ['alone', given()],
    [
      'the test of a fold',
      Expr.fromNode(
        rowsOver(patchFold, Path.nodeOf($.rows), { where: stored, set: [], binder: Node.binder() }),
      ),
    ],
    ['an operator', Num.add(given<number>(), 1)],
    [
      'a condition',
      Expr.fromNode(Node.If({ cond: stored, then: Path.nodeOf($.n), otherwise: Path.nodeOf($.n) })),
    ],
    [
      'an arm',
      Expr.fromNode(
        Node.If({ cond: Node.Lit({ value: true }), then: stored, otherwise: Path.nodeOf($.n) }),
      ),
    ],
    [
      'a field a patch sets',
      Expr.fromNode(
        rowsOver(patchFold, Path.nodeOf($.rows), {
          set: [['number', stored]],
          binder: Node.binder(),
        }),
      ),
    ],
  ]

  it.each(terms)('is refused by name under every reader of a term: %s', (_, term) => {
    expect(evalNode(Path.nodeOf(term), env)).toMatchObject(refusal)
    expect(Expr.evalResult(term, env)).toMatchObject({ failure: refusal })
    expect(Effect.runSync(Interpreter.prepare(term)).evaluateSync(env)).toMatchObject(refusal)
    const left = Expr.residualize(term, env)
    expect(Expr.evalResult(left, env)).toMatchObject({ failure: refusal })
  })

  it('is never judged true or false', () => {
    for (const holds of [given<boolean>(), Bool.not(given<boolean>()), Opt.isNone(given())]) {
      expect(Verdict.isUnknown(Expr.judge(holds, env))).toBe(true)
    }
  })

  it('is refused by a step anywhere but as a write whole', () => {
    const base = { state: Row, input: Schema.Struct({}) }
    const asGuard = Transition.make({ ...base, when: () => given<boolean>(), apply: () => [] })
    const inside = Transition.make({
      ...base,
      apply: ({ state }) => [Transition.set(state.number, Num.add(given<number>(), 1))],
    })
    const emitted = Transition.make({
      ...base,
      apply: () => [],
      emits: () => [Transition.emit('Left', { left: given() })],
    })
    for (const each of [asGuard, inside, emitted]) {
      const why = Result.getFailure(Transition.step(each, row, {}))
      expect(Option.getOrThrow(why).why).toMatchObject({ refusal })
    }
    const whole = Transition.make({
      ...base,
      apply: ({ state }) => [Transition.set(state.option, given())],
    })
    expect(Result.getOrThrow(Transition.step(whole, row, {})).state.option).toEqual(Option.some(1))
  })

  it('is another node than one that gives a term, by key and by print', () => {
    const term = Node.Opaque({ ...stored, gives: Node.termResult })
    expect(Node.key(stored)).not.toBe(Node.key(term))
    expect(Equal.equals(Expr.fromNode(stored), Expr.fromNode(term))).toBe(false)
    expect(Expr.show(Expr.fromNode(stored))).toBe('<stored state:left>')
    expect(Expr.show(Expr.fromNode(term))).toBe('<opaque:left>')
  })

  it.each([
    ['put under a place', () => Node.inSlice(stored, ['at'])],
    ['mapped', () => Node.mapPaths(stored, path => path)],
  ])('gives one still when %s', (_, rewritten) => {
    const node = rewritten()
    expect(Node.$is('Opaque')(node) && node.gives).toBe(Node.storedResult)
  })
})

describe('a function that gives a term has no stored state to read', () => {
  const stored = Node.Opaque({
    name: 'stored',
    gives: Node.storedResult,
    reads: Option.none(),
    run: () => Option.some(42),
  })
  const asking = Node.Opaque({
    name: 'asking',
    gives: Node.termResult,
    reads: Option.none(),
    // @ts-expect-error a term's function asks for terms alone
    run: (env, _, evaluate) => evaluate(stored, env, 'state'),
  })
  const State = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
  const term = Expr.fromNode<{ readonly state: typeof State.Type }, number>(asking)
  const env = { state: { n: 1 } }
  const refused = { _tag: 'Refusal', reason: 'unsupported' }

  it('whichever reader runs it: evaluation, a prepared term, a guard, a write and an operator', async () => {
    expect(Result.flip(Expr.evalResult(term, env))).toMatchObject({ success: refused })
    const prepared = await Effect.runPromise(Interpreter.prepare(term))
    expect(prepared.evaluateSync(env)).toMatchObject(refused)
    for (const value of [term, Num.add(term, 1)]) {
      const write = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, value)],
      })
      expect(Result.isFailure(Transition.step(write, { n: 1 }, {}))).toBe(true)
    }
    const guarded = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Eq.is(term, 42),
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    expect(Result.isFailure(Transition.step(guarded, { n: 1 }, {}))).toBe(true)
  })

  it('and no name makes the key of one kind the key of the other', () => {
    const run = () => 1
    const nodes = ['x', 'state:x', 'term:x', ':x'].flatMap(name =>
      [Node.termResult, Node.storedResult].map(gives =>
        Node.Opaque({ name, gives, reads: Option.none(), run }),
      ),
    )
    expect(new Set(nodes.map(node => Node.key(node))).size).toBe(nodes.length)
    const [first, ...rest] = nodes.map(node => Expr.fromNode(node))
    expect(rest.some(each => Equal.equals(first, each))).toBe(false)
  })
})

it('a Machine.each patch with a held list field takes its opaque value in storage', () => {
  const Items = Arr.keyed(Schema.Struct({ id: Schema.Int }), item => item.id)
  const Child = Schema.Struct({ name: Schema.String, items: Items, number: Schema.Int })
  const Children = Arr.keyed(Child, child => child.name)
  const Root = Schema.Struct({ children: Children })
  const stored = Node.Opaque({
    name: 'held',
    gives: Node.storedResult,
    reads: Option.some([]),
    run: () => 7,
  })
  const replace = Transition.make({
    state: Child,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.number, Expr.fromNode<unknown, number>(stored)),
      Transition.append(state.items, { id: 1 }),
    ],
  })
  const child = Machine.make({ state: Child, transitions: { replace } })
  const placed = Machine.each(Path.from(Root).children, child).transitions.replace
  const initial = {
    children: Keyed.make(Children, [{ name: 'a', items: Keyed.empty(Items), number: 1 }]),
  }
  const next = Result.getOrThrow(Transition.step(placed, initial, { name: 'a' }))
  const updated = Keyed.toArray(next.state.children)[0]!
  expect(updated.number).toBe(7)
  expect(Keyed.toArray(updated.items)).toEqual([{ id: 1 }])
})
