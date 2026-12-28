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
import { copyRead } from '../src/readOnce.js'
import { views } from '../src/stateCopyMarks.js'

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

describe('an opaque guard sees the frozen data of the step', () => {
  const State = Schema.Struct({
    ns: Schema.Array(Schema.Int),
    item: Schema.Struct({ n: Schema.Int }),
  })
  type State = typeof State.Type

  const cloneable = (ns: State['ns']) => {
    try {
      return structuredClone(ns)[0] === 1
    } catch (error) {
      if (error instanceof Error && error.name === 'DataCloneError') return false
      throw error
    }
  }

  it('materializes a repeated view once without reading the caller again', () => {
    const read = Expr.in({ state: State }, ({ state }) =>
      Expr.opaque({ reads: [state.ns] }, env => ({ a: env.state.ns, b: env.state.ns })),
    )
    let reads = 0
    const ns = flipping([1], [2], () => reads++)
    const answer = Expr.evaluate(read, { state: { ns, item: { n: 2 } } })
    expect(structuredClone(answer)).toEqual({ a: [1], b: [1] })
    expect(answer.a).toBe(answer.b)
    expect(reads).toBe(2)
    const normalized = Expr.evaluate(read, { state: { ns: [-0], item: { n: 2 } } })
    expect(normalized.a).toEqual([0])
    expect(normalized.a).toBe(normalized.b)
  })

  it('keeps the guard view out of writes and emissions', () => {
    const T = Transition.make({
      state: State,
      input: none,
      when: ({ state }) =>
        Expr.opaque({ reads: [state.ns] }, env => Reflect.preventExtensions(env.state.ns)),
      apply: ({ state }) => [
        Transition.set(
          state.ns,
          Expr.opaque({ reads: [state.ns] }, env => env.state.ns),
        ),
      ],
      emits: ({ state }) => [
        Transition.emit(
          'Seen',
          { ns: Expr.opaque({ reads: [state.ns] }, env => env.state.ns) },
          {
            when: Expr.opaque({ reads: [state.ns] }, env =>
              Reflect.preventExtensions(env.state.ns),
            ),
          },
        ),
      ],
    })
    const seed = Transition.make({
      state: State,
      input: none,
      apply: ({ state }) => [Transition.set(state.item.n, 2)],
    })
    const before = Result.getOrThrow(Transition.step(seed, { ns: [1], item: { n: 1 } }, {})).state
    const after = Result.getOrThrow(Transition.step(T, before, {}))
    expect(after.state).toBe(before)
    expect(after.emitted[0]!.ns).toBe(before.ns)
    expect(after.emitted).toEqual([{ _tag: 'Seen', ns: [1] }])
    expect(views.has(after.state.ns)).toBe(false)
    expect(views.has(after.emitted[0]!.ns)).toBe(false)
  })

  it('allows closing a field reached through an Option again', () => {
    const OptionState = Schema.Struct({ item: Schema.Option(Schema.Struct({ n: Schema.Int })) })
    const T = Transition.make({
      state: OptionState,
      input: none,
      when: ({ state }) =>
        Expr.opaque({ reads: [state.item.n] }, env =>
          Option.exists(env.state.item, each => Reflect.preventExtensions(each)),
        ),
      apply: () => [],
    })
    const state = { item: Option.some({ n: 2 }) }
    expect(Verdict.isTrue(Transition.can(T, { state }))).toBe(true)
    expect(Result.isSuccess(Transition.step(T, state, {}))).toBe(true)
  })

  it('returns only unchanged parts of a previous step by identity', () => {
    const Dated = Schema.Struct({ row: Schema.Struct({ at: Schema.Date }), n: Schema.Int })
    const seed = Transition.make({
      state: Dated,
      input: none,
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const first = Result.getOrThrow(
      Transition.step(seed, { row: { at: new Date(4) }, n: 0 }, {}),
    ).state
    const setTime = Transition.make({
      state: Dated,
      input: Schema.Struct({ time: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(
          state.row,
          Expr.opaque({ reads: [state.row.at, input.time] }, env => {
            env.state.row.at.setTime(env.input.time)
            return env.state.row
          }),
        ),
      ],
    })
    const write = (time: number) =>
      Result.getOrThrow(Transition.step(setTime, first, { time })).state
    expect(write(4)).toBe(first)
    expect(write(8).row.at.getTime()).toBe(8)
    expect(first.row.at.getTime()).toBe(4)
  })

  it('keeps one view within a lifted guard nested under an operator', () => {
    const Child = Transition.make({
      state: State,
      input: none,
      when: ({ state }) =>
        Bool.and(
          Eq.is(state.item.n, 2),
          Expr.opaque({ reads: [state.ns] }, ({ state: value }) => {
            const descriptor = Object.getOwnPropertyDescriptor(value, 'ns')
            return (
              descriptor?.value === value.ns &&
              !cloneable(value.ns) &&
              Reflect.preventExtensions(value.ns) &&
              Object.getOwnPropertyDescriptor(value, 'ns')?.value === value.ns
            )
          }),
        ),
      apply: () => [],
    })
    const Outer = Schema.Struct({ child: State })
    const lifted = Transition.lift(Path.from(Outer).child, Child)
    const state = { child: { ns: [1], item: { n: 2 } } }
    expect(Verdict.isTrue(Transition.can(lifted, { state, input: {} }))).toBe(true)
    expect(Result.isSuccess(Transition.step(lifted, state, {}))).toBe(true)
  })

  it.each([
    ['clone a list', ({ ns }: State) => cloneable(ns), false],
    ['detect a view by cloning', ({ ns }: State) => !cloneable(ns), true],
    ['frozen list', ({ ns }: State) => Object.isFrozen(ns), true],
    ['extensible list', ({ ns }: State) => Object.isExtensible(ns), false],
    ['prevent extensions', ({ ns }: State) => Reflect.preventExtensions(ns), true],
    ['delete a missing index', ({ ns }: State) => Reflect.deleteProperty(ns, '7'), true],
    ['freeze again', ({ item }: State) => Object.freeze(item) === item, true],
    [
      'keep the prototype',
      ({ ns }: State) => Reflect.setPrototypeOf(ns, Object.getPrototypeOf(ns)),
      true,
    ],
    [
      'keep a field',
      ({ item }: State) => Reflect.defineProperty(item, 'n', { value: item.n }),
      true,
    ],
    [
      'configurable index',
      ({ ns }: State) => Object.getOwnPropertyDescriptor(ns, '0')?.configurable === true,
      false,
    ],
    [
      'writable length',
      ({ ns }: State) => Object.getOwnPropertyDescriptor(ns, 'length')?.writable === true,
      false,
    ],
    ['frozen record', ({ item }: State) => Object.isFrozen(item), true],
    [
      'configurable field',
      ({ item }: State) => Object.getOwnPropertyDescriptor(item, 'n')?.configurable === true,
      false,
    ],
  ] as const)('%s', (name, predicate, expected) => {
    const T = Transition.make({
      state: State,
      input: none,
      when: ({ state }) =>
        Expr.opaque({ name, reads: [state.ns, state.item.n] }, env => predicate(env.state)),
      apply: () => [],
    })
    const machine = Machine.make({ state: State, transitions: { T } })
    const state = { ns: [1], item: { n: 2 } }
    const env = { state, input: {}, supplied: {} }
    const step = Transition.step(T, state, {})
    expect(Result.isSuccess(step)).toBe(expected)
    if (Result.isFailure(step))
      expect(step.failure).toMatchObject({ why: { _tag: 'Guard', answer: false } })
    const agrees = expected ? Verdict.isTrue : Verdict.isFalse
    expect(agrees(Transition.can(T, env))).toBe(true)
    expect(agrees(Machine.intent(machine.transitions.T).can({ state, input: {} }))).toBe(true)
    expect(Machine.affordances(machine, state)).toEqual({
      available: expected ? ['T'] : [],
      disabled: expected ? [] : ['T'],
      pending: [],
    })
    expect(Transition.refusal(T, env).outcome).toBe(expected ? 'allowed' : 'refused')
    expect(agrees(Expr.judge(T.when, env))).toBe(true)
    expect(Expr.evaluate(T.when, env)).toBe(expected)
    expect(Expr.evaluate(Expr.residualize(T.when, env), env)).toBe(expected)
  })
})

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

  it.each([true, false])('shares keys with the whole read (whole first: %s)', first => {
    let reads = 0
    const box = new Proxy({ n: 1 }, { ownKeys: () => (++reads === 1 ? ['n'] : []) })
    const walk = reading()
    if (first) expect(copyRead(box, walk)).toBe(box)
    expect(
      throughView(box, walk, view => {
        if (typeof view !== 'object' || view === null) throw new Error('missing view')
        Reflect.preventExtensions(view)
        return Reflect.ownKeys(view)
      }),
    ).toEqual(['n'])
    if (!first) expect(copyRead(box, walk)).toBe(box)
    expect(reads).toBe(1)
  })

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
      const changes = [
        Reflect.set(view, 'added', 9),
        Reflect.setPrototypeOf(view, null),
        Reflect.deleteProperty(view, 'shown'),
        Reflect.defineProperty(view, 'shown', { value: 9 }),
        Reflect.defineProperty(view, 'added', { value: 9 }),
      ]
      const kept = Reflect.preventExtensions(view)
      return {
        changes,
        keys: Object.keys(view),
        frozen: Object.isFrozen(view),
        descriptor: Object.getOwnPropertyDescriptor(view, 'hidden'),
        kept,
        closedAgain: Reflect.preventExtensions(view),
        own: [Object.hasOwn(view, 'hidden'), Object.hasOwn(view, 'shown')],
        set: [Reflect.set(view, 'shown', 9), Reflect.set(view, 'added', 9)],
        shown: view.shown,
      }
    })
    expect(seen).toEqual({
      keys: ['shown'],
      frozen: true,
      descriptor: { value: 2, writable: false, enumerable: false, configurable: false },
      changes: [false, false, false, false, false],
      kept: true,
      closedAgain: true,
      own: [true, true],
      set: [false, false],
      shown: 1,
    })
  })

  it('reserves keys without reading siblings, and a descriptor sees the very same view', () => {
    let reads = 0
    const source = flipping(
      {
        nested: { n: 1 },
        get unused() {
          throw new Error('unread')
        },
      },
      { nested: { n: 2 } },
      () => reads++,
    )
    expect(
      through(source, view => {
        const closed = Reflect.preventExtensions(view) && !Object.isExtensible(view)
        const field = Object.getOwnPropertyDescriptor(view, 'nested')
        return (
          closed &&
          field?.value === view.nested &&
          Reflect.defineProperty(view, 'nested', { value: view.nested }) &&
          Object.getOwnPropertyDescriptor(view, 'nested')?.value === view.nested &&
          !field?.configurable &&
          Object.isFrozen(view.nested)
        )
      }),
    ).toBe(true)
    expect(reads).toBe(1)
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
    expect(through([loop], ([view]) => Object.isFrozen(view) && view?.self === view)).toBe(true)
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

describe('a rewrite policy this copy did not make', () => {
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
  let asked = 0
  const spy = {
    applies: () => {
      asked += 1
      return true
    },
    rewrite: () => {
      asked += 1
      return Option.none()
    },
    // Not in the published type: what the pair reader asks a policy why it applies no claim.
    diagnose: () => {
      asked += 1
      return Option.none()
    },
  }
  const rewritePolicy: Expr.RewritePolicy.ForeignRewritePolicy = {
    ...Expr.RewritePolicy.trusted,
    ...spy,
  }

  it('is refused by name, and none of its functions runs', () => {
    const detail = 'the rewrite policy this copy of MetaKit did not make'
    expect(() => Expr.residualize(term, {}, { foreign, rewritePolicy })).toThrow(detail)
    const verdict = Expr.judge(term, {}, { foreign, rewritePolicy })
    expect(Verdict.isUnknown(verdict) && verdict.reason).toContain(detail)
    const merge = Operation.define({
      id: 'test.view.merge',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, idempotent: true, total: true },
    })
    const N = Schema.Struct({ n: Schema.Int })
    const absorb = Transition.make({
      state: N,
      input: N,
      apply: ({ state, input }) => [Transition.combine(state.n, merge, input.n)],
    })
    const merged = Operation.implementations(
      'view-merge',
      Operation.implement(merge, (a, b) => Math.max(a, b)),
    )
    const commutes = Pairs.commutes(absorb, absorb, { foreign: merged, rewritePolicy })
    expect(Verdict.isUnknown(commutes) && commutes.reason).toContain(detail)
    expect(() =>
      Expr.RewritePolicy.diagnose(rewritePolicy, merge.descriptor, 'commutative', merged),
    ).toThrow(detail)
    expect(asked).toBe(0)
  })
})

describe('what a callback answers is read whole or refused', () => {
  const S = Schema.Struct({ n: Schema.Int })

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
    const foreign = Operation.implementations(
      'soundness-opaque-view',
      Operation.implement(pair, () => hostile),
    )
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
