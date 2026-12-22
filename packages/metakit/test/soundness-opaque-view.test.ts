/**
 * What a deciding reader hands a caller's own code, and what it takes back
 * (row 298, rule 35). An `Opaque` term's function reads the caller's state
 * through a view of the reader's one traversal (`src/callerView.ts`), so
 * it and the paths beside it see one value, whatever a class instance, a
 * proxy or an Option answers the second time; an admission is read the same
 * way. A policy's or an implementation's answer is rebuilt whole or refused.
 */
import { Bool, Eq, Expr, Node, Num, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'
import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { throughView } from '../src/callerView.js'
import { isStop, reading } from '../src/copyWalk.js'

const none = Schema.Struct({})

const refusalOf = (verdict: Verdict.Verdict<Node.Refusal>) =>
  Verdict.match(verdict, {
    True: () => Option.none<Node.Refusal>(),
    False: ({ witness }) => witness,
    Unknown: () => Option.none<Node.Refusal>(),
  })

/** `target` whose own data properties answer `flips(key, read)` from the second read on. */
const flipping = <T extends object>(target: T, later: Partial<T>, onRead?: () => void): T => {
  const reads = new Map<PropertyKey, number>()
  return new Proxy(target, {
    get: (held, key, receiver) =>
      Object.hasOwn(later, key) ? Reflect.get(later, key) : Reflect.get(held, key, receiver),
    getOwnPropertyDescriptor(held, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(held, key)
      if (descriptor === undefined || !Object.hasOwn(later, key)) return descriptor
      onRead?.()
      const read = (reads.get(key) ?? 0) + 1
      reads.set(key, read)
      return read === 1 ? descriptor : { ...descriptor, value: Reflect.get(later, key) }
    },
  })
}

class Counter {
  n = 1
  doubled() {
    return this.n * 2
  }
}

class Sealed {
  #n = 1
  n = 1
  secret() {
    return this.#n
  }
}

describe('an Opaque reads what the paths beside it read', () => {
  const Counted = Schema.Struct({ n: Schema.Int })
  const isOne = Expr.in({ state: Counted }, ({ state }) => Eq.is(state.n, 1))
  const Plain = Transition.make({
    state: Counted,
    input: none,
    when: ({ state }) => Eq.is(state.n, 1),
    apply: () => [],
  })
  const Opaque = Transition.make({
    state: Counted,
    input: none,
    when: ({ state }) =>
      Expr.opaque({ name: 'is one', reads: [state.n] }, env => env.state.n === 1),
    apply: () => [],
  })
  const M = Machine.make({ state: Counted, transitions: { Plain, Opaque } })

  it.each([
    ['a class instance', () => flipping(new Counter(), { n: 2 })],
    ['a record', () => flipping({ n: 1 }, { n: 2 })],
  ])('of %s that answers differently the second time', (_, stateOf) => {
    expect(Machine.affordances(M, stateOf())).toEqual({
      available: ['Plain', 'Opaque'],
      disabled: [],
      pending: [],
    })
    for (const arm of [Plain, Opaque]) {
      expect(Verdict.isTrue(Transition.can(arm, { state: stateOf() }))).toBe(true)
      expect(Expr.evalResult(arm.when, { state: stateOf(), input: {}, supplied: {} })).toEqual(
        Result.succeed(true),
      )
    }
    const both = Bool.and(isOne, Opaque.when)
    expect(
      Expr.evalResult(Expr.residualize(both, { state: stateOf() }), {
        state: { n: 1 },
        input: {},
        supplied: {},
      }),
    ).toEqual(Result.succeed(true))
  })

  it('and calls the methods of a class instance on what it read', () => {
    const doubled = Expr.opaque<{ readonly state: Counter }, number>({ name: 'doubled' }, env =>
      env.state.doubled(),
    )
    expect(Expr.evalResult(doubled, { state: flipping(new Counter(), { n: 5 }) })).toEqual(
      Result.succeed(2),
    )
  })

  it('and refuses an instance whose code needs private state, in every reader', () => {
    const { state: path } = Path.from(Schema.Struct({ state: Schema.instanceOf(Sealed) }))
    const secret = Expr.opaque(
      { name: 'secret', reads: [path] },
      env => env.state.n === 1 && env.state.secret() === 1,
    )
    const state = new Sealed()
    const evaluated = Expr.evalResult(secret, { state })
    expect(evaluated).toMatchObject({ failure: { reason: 'unsupported', at: 'path' } })
    const verdict = Expr.judge(secret, { state })
    expect(refusalOf(verdict)).toEqual(Result.getFailure(evaluated))
    expect(Expr.evalResult(Expr.residualize(secret, { state }), { state })).toEqual(evaluated)
  })

  it('and gives a step a value of the logical domain or a refusal, as it gives every reader', () => {
    const State = Schema.Struct({ n: Schema.Unknown })
    const writing = (answer: unknown) =>
      Transition.make({
        state: State,
        input: none,
        apply: ({ state }) => [
          Transition.set(
            state.n,
            Expr.opaque({ name: 'given' }, () => answer),
          ),
        ],
      })
    const nested = Transition.step(writing([Option.some(1)]), { n: 0 }, {})
    expect(Result.getOrThrow(nested).state).toEqual({ n: [1] })
    const refused = Result.getFailure(Transition.step(writing(new Map()), { n: 0 }, {}))
    expect(Option.getOrThrow(refused).why).toMatchObject({ refusal: { reason: 'unsupported' } })
  })

  it('and rethrows what the function itself throws', () => {
    const broken = Expr.opaque<{ readonly state: { readonly n: number } }, boolean>(
      { name: 'broken' },
      env => {
        if (env.state.n === 1) throw new TypeError('its own')
        return true
      },
    )
    expect(() => Expr.evalResult(broken, { state: { n: 1 } })).toThrow('its own')
  })
})

describe('a view keeps what it is a view of', () => {
  const through = <T, A>(value: T, read: (view: T) => A) =>
    // cast: a view answers as the value it is of, which is what these tests check
    throughView(value, reading(), view => read(view as T))

  it('refuses keys that cannot be listed, though the function catches it', () => {
    const state = new Proxy(
      { n: 1 },
      {
        ownKeys() {
          throw new Error('no keys')
        },
      },
    )
    const { state: path } = Path.from(Schema.Struct({ state: Schema.Struct({ n: Schema.Int }) }))
    const empty = Expr.opaque({ name: 'empty', reads: [path.n] }, env => {
      try {
        return Object.keys(env.state).length === 0
      } catch {
        return true
      }
    })
    expect(Expr.evalResult(empty, { state })).toMatchObject({ failure: { reason: 'unsupported' } })
    expect(Verdict.isFalse(Expr.judge(empty, { state }))).toBe(true)
  })

  it('refuses an accessor the function reads, unrun', () => {
    let runs = 0
    const state = {
      get n() {
        runs++
        return 1
      },
    }
    expect(isStop(through(state, view => view.n))).toBe(true)
    expect(runs).toBe(0)
  })

  it('keeps which properties are enumerable, and takes no change', () => {
    const hidden = Object.defineProperty({ shown: 1 }, 'hidden', { value: 2, enumerable: false })
    const seen = through(hidden, view => {
      const kept = Reflect.preventExtensions(view)
      return {
        keys: Object.keys(view),
        kept,
        own: [Object.hasOwn(view, 'hidden'), Object.hasOwn(view, 'shown')],
        set: [Reflect.set(view, 'shown', 9), Reflect.set(view, 'added', 9)],
        shown: view.shown,
      }
    })
    expect(seen).toEqual({
      keys: ['shown'],
      kept: false,
      own: [true, true],
      set: [false, false],
      shown: 1,
    })
  })

  it('rebuilds a list, an Option, a Redacted and the built-ins around what was read', () => {
    const at = new Date(5)
    const value = {
      list: [1, 2, 3],
      some: Option.some({ n: 1 }),
      none: Option.none<number>(),
      secret: Redacted.make('s'),
      map: new Map([['a', { n: 1 }]]),
      set: new Set([1]),
      at,
    }
    expect(
      through(value, view => [
        view.list.map(each => each * 2),
        view.list.length,
        Array.isArray(view.list),
        Option.map(view.some, each => each.n),
        Option.isNone(view.none),
        Redacted.value(view.secret),
        view.map.get('a')?.n,
        view.set.has(1),
        view.at.getTime(),
      ]),
    ).toEqual([[2, 4, 6], 3, true, Option.some(1), true, 's', 1, true, 5])
  })

  it('refuses an Option that holds itself, and follows a record that does', () => {
    const some: { value?: unknown } = Object.assign(Option.some<unknown>(0))
    some.value = some
    const held = Expr.opaque<{ readonly state: unknown }, boolean>(
      { name: 'reads' },
      env => env.state !== undefined,
    )
    expect(Expr.evalResult(held, { state: some })).toMatchObject({
      failure: { reason: 'unsupported', detail: 'a value that holds itself' },
    })
    const loop: { self?: unknown } = {}
    loop.self = loop
    expect(through(loop, view => view.self === view)).toBe(true)
  })
})

describe('an answer of an Opaque is one logical value', () => {
  it.each<readonly [string, unknown, unknown]>([
    ['a negative zero', -0, 0],
    ['a Some', Option.some(3), 3],
    ['a None', Option.none(), null],
    ['nothing', undefined, null],
  ])('%s, in evaluation, judge and residualize alike', (_, answer, logical) => {
    const { state } = Path.from(Schema.Struct({ state: Schema.Struct({ n: Schema.Int }) }))
    const term = Expr.opaque({ name: 'answer', reads: [state.n] }, () => answer)
    const env = { state: { n: 1 } }
    const evaluated = Expr.evalResult(term, env)
    expect(evaluated).toEqual(Result.succeed(logical))
    expect(Object.is(Result.getOrNull(evaluated), logical)).toBe(true)
    const residual = Expr.residualize(term, env)
    expect(Object.is(Expr.eval(residual, env), logical)).toBe(true)
    // What a law of the operator reads of it: `judge` answers of the value evaluation gives.
    const same = Opt.isNone(term)
    expect(Verdict.isTrue(Expr.judge(same, env))).toBe(logical === null)
  })
})

it('a step takes the answer of an Opaque as evaluation does', () => {
  const S = Schema.Struct({ n: Schema.Int })
  const Step = Transition.make({
    state: S,
    input: none,
    when: () => Expr.opaque({ name: 'held' }, () => true),
    apply: ({ state }) => [
      Transition.set(
        state.n,
        Expr.opaque({ name: 'zero' }, () => -0),
      ),
    ],
  })
  const next = Transition.step(Step, { n: 1 }, {})
  expect(Result.isSuccess(next) && Object.is(next.success.state.n, 0)).toBe(true)
})

describe("a policy's rewrite is taken whole or not at all", () => {
  const flag = Operation.define({
    id: 'test.view.flag',
    version: 1,
    args: [Schema.Boolean, Schema.Boolean],
    returns: Schema.Boolean,
    nulls: 'strict',
    claims: { identity: { value: true, side: 'right' } },
  })
  const foreign = Operation.implementations(
    'view-flag',
    Operation.implement(flag, a => a === false),
  )
  const S = Schema.Struct({ x: Schema.Boolean })
  const term = Expr.in({ state: S }, ({ state }) => flag(state.x, true))
  const equality = Node.$match(Expr.in({ state: S }, ({ state }) => Eq.is(state.x, false)).node, {
    Call: ({ op }) => (Node.isForeign(op) ? Option.none() : Option.some(op)),
    Path: () => Option.none(),
    Lit: () => Option.none(),
    If: () => Option.none(),
    Match: () => Option.none(),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })
  const policy = (extra: object): Expr.RewritePolicy.ForeignRewritePolicy => ({
    applies: () => true,
    callCannotRefuse: () => true,
    rewrite: (_, _op, args) =>
      Option.map(equality, op => ({
        call: { ...op, ...extra },
        operand: args[0]!,
        literal: false,
      })),
  })

  it('keeps the operator and literal of a call it makes', () => {
    const residual = Expr.residualize(term, {}, { foreign, rewritePolicy: policy({}) })
    expect(Expr.show(residual)).toBe(
      Expr.show(Expr.in({ state: S }, ({ state }) => Eq.is(state.x, false))),
    )
    for (const x of [true, false]) {
      expect(Expr.eval(residual, { state: { x } })).toBe(!x)
      // `x` itself, which the rewrite was cut down to, is the other answer.
      const guard = Bool.or(
        term,
        Expr.in({ state: S }, ({ state }) => state.x),
      )
      expect(
        Verdict.isFalse(
          Expr.judge(guard, { state: { x } }, { foreign, rewritePolicy: policy({}) }),
        ),
      ).toBe(false)
    }
  })

  it('refuses an operator holding what the reader would drop', () => {
    const rewritePolicy = policy({ evaluateCall: () => true })
    const residual = Expr.residualize(term, {}, { foreign, rewritePolicy })
    expect(Expr.show(residual)).toBe(Expr.show(term))
  })
})

describe('what a callback answers is read whole or refused', () => {
  const add0 = Operation.define({
    id: 'test.view.add0',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
    claims: { identity: { value: 0, side: 'both' } },
  })
  const S = Schema.Struct({ n: Schema.Int })
  const term = Expr.in({ state: S }, ({ state }) => add0(state.n, 0))
  const run = ([a, b]: ReadonlyArray<unknown>) => Number(a) + Number(b)

  it.each<readonly [string, unknown, string]>([
    ['a variant without its field', { _tag: 'WrongOperation' }, 'did not apply'],
    [
      'a field of the wrong kind',
      { _tag: 'MissingClaim', attested: ['no claim'] },
      'did not apply',
    ],
    ['a whole variant', { _tag: 'WrongOperation', attested: ['other'] }, 'operation(s): other'],
  ])('a rejection: %s', (_, rejection, said) => {
    const merge = Operation.define({
      id: 'test.view.merge',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, idempotent: true, total: true },
    })
    const absorb = Transition.make({
      state: S,
      input: S,
      apply: ({ state, input }) => [Transition.combine(state.n, merge, input.n)],
    })
    const rewritePolicy = {
      applies: () => false,
      callCannotRefuse: () => false,
      rewrite: () => Option.none(),
      diagnose: () => rejection,
    }
    const foreign = Operation.implementations(
      'view-merge',
      Operation.implement(merge, (a, b) => Math.max(a, b)),
    )
    const verdict = Pairs.commutes(absorb, absorb, { foreign, rewritePolicy })
    expect(Verdict.isUnknown(verdict) && verdict.reason).toContain(said)
  })

  it('an Option whose tag contradicts what it is', () => {
    const forged: Option.Option<string> = Object.create(Object.getPrototypeOf(Option.none()), {
      _tag: { value: 'Some' },
    })
    const foreign = { 'test.view.add0@1': { run, mismatch: () => forged } }
    expect(Expr.evalResult(term, { state: { n: 1 } }, { foreign })).toMatchObject({
      failure: { reason: 'unsupported' },
    })
  })

  it('a result whose own reading throws is a failed call', () => {
    const pair = Operation.define({
      id: 'test.view.pair',
      version: 1,
      args: [Schema.Int],
      returns: S,
      nulls: 'strict',
    })
    const hostile = new Proxy(
      { n: 1 },
      {
        ownKeys() {
          throw new Error('no keys')
        },
      },
    )
    const read = Expr.in({ state: S }, ({ state }) => pair(state.n))
    const foreign = { 'test.view.pair@1': { run: () => hostile } }
    expect(Expr.evalResult(read, { state: { n: 1 } }, { foreign })).toMatchObject({
      failure: { at: 'test.view.pair' },
    })
  })
})

describe('an admission reads a class instance once, as the guard does', () => {
  class Amounts {
    amount = 5
  }
  const Amount = Schema.Struct({ amount: Schema.Int.check(Schema.isGreaterThan(0)) })
  const T = Transition.make({
    state: Schema.Struct({ n: Schema.Int }),
    input: Amount,
    supplied: { fee: Schema.Int },
    when: ({ input, supplied }) => Bool.and(Eq.is(input.amount, 5), Eq.is(supplied.fee, 5)),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
  })

  class Fees {
    fee = 5
  }

  it('for the input and the supplied values', () => {
    let reads = 0
    const count = () => {
      reads++
    }
    expect(
      Transition.refusal(T, {
        state: { n: 1 },
        input: flipping(new Amounts(), { amount: -1 }, count),
        supplied: flipping(new Fees(), { fee: 0.5 }, count),
      }),
    ).toEqual({ outcome: 'allowed', fields: [], labels: [] })
    expect(reads).toBe(2)
  })

  it('and names the field of the one value it read', () => {
    expect(
      Transition.refusal(T, {
        state: { n: 1 },
        input: flipping(Object.assign(new Amounts(), { amount: -1 }), { amount: 5 }),
        supplied: { fee: 5 },
      }),
    ).toEqual({
      outcome: 'refused',
      fields: [{ field: ['amount'], reason: 'invalid', label: Option.none() }],
      labels: [],
    })
  })
})
