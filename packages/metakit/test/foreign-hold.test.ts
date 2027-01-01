import { parameterOf } from '../src/operationParameter.js'
import { Option, Result, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import * as Kept from '../src/kept.js'
import { Arr, Eq, Expr, Path, Sets, Verdict } from '../src/index.js'
import * as Operation from '../src/operation.js'
import { applyForeign, askTable } from '../src/implementationTable.js'
import { watched } from '../src/implementationTableMake.js'
import { foreignCallArgsWithin } from '../src/passes/shapeKind.js'
import { abstractOf } from '../src/abstract/rowOf.js'
import { SET_ANNOTATION_KEY } from '../src/pathSchemaLists.js'

const Item = Schema.Struct({ n: Schema.Option(Schema.Int) })
const State = Schema.Struct({ item: Item })
const plus = Operation.validate(
  Operation.define({ id: 'sample.plus', args: [Item], returns: Schema.Int }),
)
const foreign = Operation.implementations(
  'foreign-hold',
  Operation.implement(plus, item => Option.getOrElse(item.n, () => 0) + 1),
)
const raw = Path.of<typeof State.Type>().item

it.each([
  ['Some', Option.some(7), 8],
  ['None', Option.none<number>(), 1],
] as const)(
  'hands the same %s to the operation from stored and logical arguments',
  (_, n, answer) => {
    const env = { item: { n } }
    for (const term of [
      Path.forSchema(State).item,
      raw,
      Expr.opaque({ name: 'item' }, () => env.item),
    ]) {
      expect(Expr.evalResult(plus(term), env, { foreign })).toEqual(Result.succeed(answer))
    }
    const viaCaller = Expr.opaque({ name: 'read', reads: [] }, () => env.item)
    const predicate = Eq.is(plus(viaCaller), answer)
    expect(Verdict.isTrue(Expr.judge(predicate, env, { foreign }))).toBe(true)
    expect(Path.nodeOf(Expr.residualize(predicate, env, { foreign }))).toMatchObject({
      _tag: 'Lit',
      value: true,
    })
    const partial = Eq.is(plus(Path.forSchema(State).item), answer)
    expect(Verdict.isUnknown(Expr.judge(partial, {}, { foreign }))).toBe(true)
    expect(Path.nodeOf(Expr.residualize(partial, {}, { foreign }))._tag).toBe('Call')
  },
)

it('holds nested absence forms, with an undeclared key only where no Schema reads it, and leaves the input', () => {
  const Row = Schema.Struct({
    n: Schema.Option(Schema.Int),
    vacant: Schema.UndefinedOr(Schema.Int),
    absent: Schema.optionalKey(Schema.Int),
  })
  const Params = Schema.Struct({ rows: Schema.Array(Row) })
  const env = { arg: { rows: [{ n: Option.none<number>(), vacant: undefined, extra: 'kept' }] } }
  const schema = Schema.Struct({ arg: Params })
  const observe = Operation.validate(
    Operation.define({
      id: 'sample.inspect',
      args: [Params],
      returns: Schema.Boolean,
    }),
  )
  const received = vi.fn((arg: typeof Params.Type) => {
    const row = arg.rows[0]!
    return (
      Option.isNone(row.n) &&
      Object.hasOwn(row, 'vacant') &&
      row.vacant === undefined &&
      !Object.hasOwn(row, 'absent')
    )
  })
  const impls = Operation.implementations('inspect', Operation.implement(observe, received))
  for (const item of [Path.forSchema(schema).arg, Path.of<typeof schema.Type>().arg]) {
    expect(Expr.evalResult(observe(item), env, { foreign: impls })).toEqual(Result.succeed(true))
  }
  const extras = received.mock.calls.map(([arg]) => Object.hasOwn(arg.rows[0]!, 'extra'))
  expect(extras).toEqual([false, true])
  expect(env.arg.rows[0]).toStrictEqual({ n: Option.none(), vacant: undefined, extra: 'kept' })
})

it('checks the held record once and refuses a bad field before calling the implementation', () => {
  const checked = vi.fn((item: typeof Item.Type) => Option.isSome(item.n))
  const param = Item.check(Schema.makeFilter(checked))
  const read = Operation.validate(
    Operation.define({
      id: 'sample.checked',
      args: [param],
      returns: Schema.Int,
    }),
  )
  const run = vi.fn((item: typeof Item.Type) => Option.getOrThrow(item.n))
  const impls = Operation.implementations('checked', Operation.implement(read, run))
  const expr = read(raw)
  expect(checked).not.toHaveBeenCalled()
  expect(Expr.evalResult(expr, { item: { n: Option.some(7) } }, { foreign: impls })).toEqual(
    Result.succeed(7),
  )
  expect(checked).toHaveBeenCalledTimes(1)
  expect(checked.mock.calls[0]![0]).toEqual({ n: Option.some(7) })
  for (const n of [Option.some(0.5), Option.none<number>()]) {
    const result = Expr.evalResult(expr, { item: { n } }, { foreign: impls })
    expect(Result.isFailure(result) && result.failure).toMatchObject({
      reason: 'ill-typed',
      at: read.descriptor.id,
      detail: expect.stringContaining('argument 1'),
    })
  }
  expect(run).toHaveBeenCalledTimes(1)
})

it('preserves strict null propagation and delivers an own null unchanged', () => {
  const own = Operation.validate(
    Operation.define({
      id: 'sample.own',
      args: [Item],
      returns: Schema.Int,
      nulls: 'own',
    }),
  )
  const impls = Operation.implementations(
    'nulls',
    Operation.implement(own, arg => (arg === null ? 2 : 1)),
  )
  expect(Expr.evalResult(plus(null), {}, { foreign })).toEqual(Result.succeed(null))
  expect(Expr.evalResult(own(null), {}, { foreign: impls })).toEqual(Result.succeed(2))
})

// A set parameter is usable in memory. Operation.validate excludes it from portable signatures.
it('rebuilds a declared set inside a record at an in-memory call', () => {
  const group = Schema.Struct({ items: Sets.of(Schema.Int) })
  const count = Operation.define({ id: 'sample.size', args: [group], returns: Schema.Int })
  const impls = Operation.implementations(
    'size',
    Operation.implement(count, arg => arg.items.size),
  )
  const item = { items: new Set([3, 2]) }
  const term = Expr.opaque({ name: 'items' }, () => item)
  expect(Expr.evalResult(count(term), {}, { foreign: impls })).toEqual(Result.succeed(2))
})

it('does not run a set constructor supplied in caller annotations', () => {
  const hold = vi.fn(() => [99])
  const items = Schema.Array(Schema.Int)
  const declared = Schema.declare(Schema.is(items), {
    [SET_ANNOTATION_KEY]: { element: Schema.Int.ast, list: items.ast, hold },
  })
  const count = Operation.define({ id: 'sample.count', args: [declared], returns: Schema.Int })
  const impls = Operation.implementations(
    'count',
    Operation.implement(count, data => data.length),
  )
  const result = Expr.evalResult(
    count(Expr.opaque({ name: 'input' }, () => [3, 5])),
    {},
    { foreign: impls },
  )
  expect(hold).not.toHaveBeenCalled()
  expect(result).toEqual(Result.succeed(2))
})

it('stops on the first failure and never counts an argument rejection as an implementation fault', () => {
  const check = vi.fn((item: typeof Item.Type) => Option.isSome(item.n))
  const Checked = Item.check(Schema.makeFilter(check))
  const pair = Operation.define({
    id: 'sample.pair',
    args: [Checked, Checked],
    returns: Schema.Boolean,
  })
  const run = vi.fn(() => true)
  const { table, faults } = watched(
    Operation.implementations('pair', Operation.implement(pair, run)),
  )
  expect(applyForeign(pair.descriptor, [{ n: 7 }, { n: null }], table)).toMatchObject({
    at: 'sample.pair',
    reason: 'ill-typed',
    detail: expect.stringContaining('argument 2'),
  })
  expect(check).toHaveBeenCalledTimes(2)
  expect(run).not.toHaveBeenCalled()
  check.mockClear()
  expect(applyForeign(pair.descriptor, [{ n: null }, { n: 7 }], table)).toMatchObject({
    reason: 'ill-typed',
    detail: expect.stringContaining('argument 1'),
  })
  expect(check).toHaveBeenCalledTimes(1)
  expect(applyForeign(pair.descriptor, [{ n: null }, null], table)).toBeNull()
  expect(check).toHaveBeenCalledTimes(1)
  expect(faults).toEqual([])
})
it('shares descriptor reads across parameter aliases and does not invoke accessors', () => {
  const op = Operation.define({ id: 'sample.alias', args: [Item, Item], returns: Schema.Boolean })
  const run = vi.fn(
    (a: typeof Item.Type, b: typeof Item.Type) => Option.isSome(a.n) && Option.isSome(b.n),
  )
  const impl = Operation.implementations('alias', Operation.implement(op, run))
  let descriptors = 0
  const obj = new Proxy(
    { n: 7 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'n' && ++descriptors > 1) throw Error('twice')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  expect(applyForeign(op.descriptor, [obj, obj], impl)).toBe(true)
  expect(descriptors).toBe(1)
  let calls = 0
  const accessor = {
    get n() {
      calls++
      return 1
    },
  }
  expect(applyForeign(op.descriptor, [accessor, obj], impl)).toMatchObject({
    at: 'sample.alias',
    reason: 'unsupported',
    detail: expect.stringContaining('argument 1'),
  })
  expect(calls).toBe(0)
  expect(run).toHaveBeenCalledTimes(1)
})
it('admits both interval corners exactly once before running either', () => {
  const events: string[] = []
  const param = Schema.Number.check(
    Schema.makeFilter(x => {
      events.push('check ' + x)
      return x < 10
    }),
  )
  const op = Operation.define({
    id: 'sample.monotone',
    args: [param],
    returns: Schema.Number,
    claims: { monotone: ['up'], total: true },
  })
  const impl = Operation.implementations(
    'monotone',
    Operation.implement(op, x => {
      events.push('run ' + x)
      return x
    }),
  )
  const row = abstractOf(op.descriptor, {
    foreign: askTable(impl, 'interval'),
    rewritePolicy: Expr.RewritePolicy.trusted,
  })
  if (row._tag !== 'Term') throw Error('expected interval transfer')
  expect(row.forward([{ lo: 1, hi: 4 }])).toEqual({ lo: 1, hi: 4 })
  expect(events).toEqual(['check 1', 'check 4', 'run 1', 'run 4'])
  events.length = 0
  expect(row.forward([{ lo: 1, hi: 10 }])).toEqual({ lo: -Infinity, hi: Infinity })
  expect(events).toEqual(['check 1', 'check 10'])
})
it('isolates mutable built-ins lent to a successful Schema check', () => {
  let borrowed: Date | undefined
  const capture = Schema.Date.check(
    Schema.makeFilter(date => {
      borrowed = date
      return true
    }),
  )
  const mutate = Schema.Int.check(
    Schema.makeFilter(() => {
      borrowed?.setTime(99)
      return true
    }),
  )
  const pair = Operation.define({
    id: 'sample.dates',
    args: [capture, mutate],
    returns: Schema.Number,
  })
  const table = Operation.implementations(
    'dates',
    Operation.implement(pair, date => date.getTime()),
  )
  const input = new Date(7)
  expect(applyForeign(pair.descriptor, [input, 1], table)).toBe(7)
  expect(input.getTime()).toBe(7)
})

it('observes one set of descriptors at an evaluated parameter and its check', () => {
  const R = Schema.Struct({ n: Schema.Int })
  const P = Schema.Struct({ r: R })
  const op = Operation.define({ id: 'sample.readOnce', args: [R], returns: Schema.Boolean })
  const impl = Operation.implementations(
    'observe',
    Operation.implement(op, row => row.n === 7),
  )
  const predicate = op(Path.forSchema(P).r)
  const readers = [
    (env: typeof P.Type) => Result.isSuccess(Expr.evalResult(predicate, env, { foreign: impl })),
    (env: typeof P.Type) => Verdict.isTrue(Expr.judge(predicate, env, { foreign: impl })),
    (env: typeof P.Type) =>
      Path.nodeOf(Expr.residualize(predicate, env, { foreign: impl }))._tag === 'Lit',
  ]
  for (const read of readers) {
    let descriptors = 0
    const r = new Proxy(
      { n: 7 },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'n' && ++descriptors > 1) throw Error('twice')
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    expect(read({ r })).toBe(true)
    expect(descriptors).toBe(1)
  }
})

it('keeps a thrown argument check out of implementation accounting', () => {
  const check = vi.fn(() => {
    throw Error('failed check')
  })
  const op = Operation.define({
    id: 'sample.throwing',
    args: [Schema.Int.check(Schema.makeFilter(check))],
    returns: Schema.Int,
  })
  const run = vi.fn((x: number) => x)
  const { table, faults } = watched(
    Operation.implementations('throwing', Operation.implement(op, run)),
  )
  expect(applyForeign(op.descriptor, [7], table)).toMatchObject({
    at: 'sample.throwing',
    reason: 'ill-typed',
    detail: expect.stringContaining('argument 1'),
  })
  expect(check).toHaveBeenCalledTimes(1)
  expect(run).not.toHaveBeenCalled()
  expect(faults).toEqual([])
})

it('prepares reduction arguments, including the inverse used to remove a row', () => {
  const Total = Schema.Struct({ n: Schema.optionalKey(Schema.Option(Schema.Int)) })
  const Rows = Schema.Struct({ items: Schema.Array(Total) })
  const sub = Operation.define({ id: 'sample.sub', args: [Total, Total], returns: Total })
  const add = Operation.define({
    id: 'sample.add',
    args: [Total, Total],
    returns: Total,
    claims: {
      commutative: true,
      associative: true,
      identity: { value: {}, side: 'both' },
      invertible: { inverse: sub },
    },
  })
  const n = (x: typeof Total.Type) => Option.getOrElse(x.n ?? Option.none(), () => 0)
  const minus = vi.fn((a: typeof Total.Type, b: typeof Total.Type) => ({
    n: Option.some(n(a) - n(b)),
  }))
  const impl = Operation.implementations(
    'sum',
    Operation.implement(add, (a, b) => ({ n: Option.some(n(a) + n(b)) })),
    Operation.implement(sub, minus),
  )
  const a = { n: Option.some(2) }
  const b = { n: Option.some(5) }
  const sum = Arr.reduce(Path.of<typeof Rows.Type>().items, add, item => item)
  expect(Expr.evalResult(sum, { items: [a, b] }, { foreign: impl })).toEqual(
    Result.succeed({ n: 7 }),
  )
  const fold = Kept.reduce(Total, add, () => Path.of<typeof Total.Type>(), impl, {
    rewritePolicy: Expr.RewritePolicy.trusted,
  })
  const initial = Kept.initFold(fold, [
    ['a', a],
    ['b', b],
  ])
  expect(Kept.foldOutcome(initial)).toEqual(Kept.keptValue({ n: 7 }))
  const after = Kept.stepFold(initial, [Kept.removedDelta('a', a)])
  expect(Kept.foldOutcome(after)).toEqual(Kept.keptValue({ n: 5 }))
  expect(minus).toHaveBeenCalledWith({ n: Option.some(7) }, a)
})

it('refuses an invalid declaration before validation in execution and proof', () => {
  const op = Operation.define({
    id: 'sample.raw',
    args: [Schema.ReadonlySet(Schema.Int)],
    returns: Schema.Int,
  })
  const run = vi.fn(() => 1)
  const table = Operation.implementations('raw', Operation.implement(op, run))
  expect(() => Operation.validate(op)).toThrow(/Sets.of/)
  expect(applyForeign(op.descriptor, [new Set([1])], table)).toMatchObject({
    reason: 'unsupported',
  })
  expect(foreignCallArgsWithin(op.descriptor, [Path.nodeOf(Path.forSchema(Schema.Int))])).toBe(
    false,
  )
  expect(run).not.toHaveBeenCalled()
})

it('refuses unsupported union plans despite identical source and target', () => {
  const Wide = Schema.Union([
    Schema.Struct({ a: Schema.Option(Schema.Int), required: Schema.Int }),
    Schema.Struct({ b: Schema.Int }),
  ])
  const x = Path.forSchema(Wide)
  const op = Operation.define({ id: 'sample.wide', args: [Wide], returns: Schema.Boolean })
  const impl = Operation.implementations(
    'wide',
    Operation.implement(op, () => true),
  )
  expect(applyForeign(op.descriptor, [{ b: 1, a: 7 }], impl)).toMatchObject({
    reason: 'unsupported',
  })
  expect(foreignCallArgsWithin(op.descriptor, [Path.nodeOf(x)])).toBe(false)
  expect(foreignCallArgsWithin(plus.descriptor, [Path.nodeOf(Path.forSchema(Item))])).toBe(true)
})
it('never accepts a replacement preparation after declaration', () => {
  const plan = parameterOf(plus.descriptor.checkArgs![0]!).prepare
  expect(Reflect.set(plan, 'success', () => Result.succeed({ n: Option.some(99) }))).toBe(false)
  expect(applyForeign(plus.descriptor, [{ n: 1 }], foreign)).toBe(2)
})

it('refuses a forged execution frame even when null skips the checker', () => {
  const own = Operation.validate(
    Operation.define({
      id: 'sample.unsafe',
      args: [Schema.Int],
      returns: Schema.Int,
      nulls: 'own',
    }),
  )
  const run = vi.fn(() => 1)
  const impl = Operation.implementations('unsafe', Operation.implement(own, run))
  const trap = vi.fn(() => {
    throw Error('forged callback')
  })
  const frame = new Proxy({}, { get: trap, has: trap, getPrototypeOf: trap })
  // @ts-expect-error A public caller cannot manufacture a frame.
  const actual = applyForeign(own.descriptor, [null], impl, frame)
  expect(actual).toMatchObject({
    reason: 'unsupported',
    detail: expect.stringContaining('call frame'),
  })
  expect(run).not.toHaveBeenCalled()
  expect(trap).not.toHaveBeenCalled()
})

it('checks arity before strict nulls and argument preparation', () => {
  const op = Operation.define({ id: 'sample.single', args: [Schema.Unknown], returns: Schema.Int })
  const run = vi.fn(() => 1)
  const table = Operation.implementations('single', Operation.implement(op, run))
  for (const args of [[], [7, 8], [7, null]]) {
    expect(applyForeign(op.descriptor, args, table)).toMatchObject({
      reason: 'ill-typed',
      detail: expect.stringContaining('expects 1'),
    })
  }
  expect(run).not.toHaveBeenCalled()
  expect(applyForeign(op.descriptor, [7], table)).toBe(1)
})

it('checks and invokes with one snapshot of the argument list', () => {
  const op = Operation.define({ id: 'sample.only', args: [Schema.Int], returns: Schema.Int })
  const run = vi.fn((n: number) => n)
  const table = Operation.implementations('only', Operation.implement(op, run))
  let lengths = 0
  let first = 0
  const args = new Proxy([7, 8], {
    get(target, key, receiver) {
      if (key === 'length') return ++lengths === 3 ? 2 : 1
      if (key === '0') return ++first === 1 ? 7 : 9
      return Reflect.get(target, key, receiver)
    },
  })
  expect(applyForeign(op.descriptor, args, table)).toBe(7)
  expect([lengths, first]).toEqual([1, 1])
})

it('does not retry a throwing result check when recording a fault', () => {
  let calls = 0
  const checked = Schema.Int.check(
    Schema.makeFilter(() => {
      if (++calls === 1) throw new Error('first check')
      return true
    }),
  )
  const op = Operation.define({ id: 'sample.throw', args: [Schema.Int], returns: checked })
  const { table, faults } = watched(
    Operation.implementations(
      'throw',
      Operation.implement(op, n => n),
    ),
  )
  expect(applyForeign(op.descriptor, [1], table)).toMatchObject({ reason: 'failed' })
  expect(calls).toBe(1)
  expect(faults).toMatchObject([{ fault: 'ill-typed' }])
})

it('refuses an unreadable argument list before invoking the implementation', () => {
  const args = new Proxy([1], {
    get() {
      throw new Error('not readable')
    },
  })
  expect(applyForeign(plus.descriptor, args, foreign)).toMatchObject({ reason: 'unsupported' })
})

it('a result filter borrows a copy of a returned mutable value', () => {
  const given = { at: new Date(7) }
  const ResultRow = Schema.Struct({ at: Schema.Date }).check(
    Schema.makeFilter(row => {
      row.at.setTime(100)
      return true
    }),
  )
  const op = Operation.define({ id: 'sample.given', args: [Schema.Int], returns: ResultRow })
  const table = Operation.implementations(
    'given',
    Operation.implement(op, () => given),
  )
  expect(applyForeign(op.descriptor, [1], table)).toStrictEqual({ at: new Date(7) })
  expect(given.at.getTime()).toBe(7)
})
