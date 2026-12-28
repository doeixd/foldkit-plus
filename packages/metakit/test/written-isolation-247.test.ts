/**
 * Row 247 (the thirteenth soundness review of W12 item 66, `probe-247`).
 * The lowered whole check gives the copy it checked as the state, and opens
 * a page's plain `Option` on the way to a carried Schema's place only where a
 * check declares one there: a struct tagged `None` or `Some` is never taken
 * for one. Every side agrees with the oracle, and a state a step gives shares
 * no object with the caller's value.
 */
import { Arbitrary, Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { frozen } from '../src/schemaFreeze.js'
import { admits as admitsCheck, portableCheck, type PortableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'
import { unfrozenIn } from './support/frozenReach.js'

const Int = Schema.Int

/** What a side gave: its verdict and the state it gave, or `threw`. */
type Given =
  | { readonly verdict: 'admitted'; readonly state: unknown }
  | { readonly verdict: 'refused' | 'threw' }

const given = (
  side: () => Result.Result<{ readonly state: unknown }, unknown> | Outcome,
): Given => {
  try {
    const result = side()
    if ('ok' in result)
      return result.ok ? { verdict: 'admitted', state: result.state } : { verdict: 'refused' }
    return Result.isSuccess(result)
      ? { verdict: 'admitted', state: result.success.state }
      : { verdict: 'refused' }
  } catch {
    return { verdict: 'threw' }
  }
}

type Outcome = { readonly ok: true; readonly state: unknown } | { readonly ok: false }

const portable = (schema: Schema.Top): PortableCheck =>
  Option.getOrThrow(portableCheck(checkOf(schema)))

/** Whether `schema`'s oracle admits `value`. */
const admits = (schema: Schema.Top, value: unknown): boolean =>
  Result.isSuccess(checkerOf(schema)(value))

/** Every object `value` reaches by own data properties, a `Set`'s and a `Map`'s items included. */
const reached = (value: unknown, into: Set<object> = new Set()): Set<object> => {
  if (typeof value !== 'object' || value === null || into.has(value)) return into
  into.add(value)
  if (value instanceof Set) for (const item of value) reached(item, into)
  else if (value instanceof Map) for (const [k, v] of value) (reached(k, into), reached(v, into))
  else
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
      if (descriptor !== undefined && 'value' in descriptor) reached(descriptor.value, into)
    }
  return into
}

/** Whether the state a side gave shares an object with the caller's value. */
const shares = (state: unknown, caller: unknown): boolean => {
  const mine = reached(caller)
  for (const each of reached(state)) if (mine.has(each)) return true
  return false
}

describe('H-1: the lowered check gives the copy it checked as the state', () => {
  it('a root struct tagged Some keeps its shape on every side, step after step', () => {
    const State = Schema.TaggedStruct('Some', { value: Int, n: Int })
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const compiled = Compile.transition(Count)
    const start = { _tag: 'Some' as const, value: 1, n: 0 }
    const sides = [
      given(() => written([[portable(State), []]], undefined, start, [['n']])),
      given(() => Transition.step(Count, start, {})),
      given(() => compiled(start, {})),
    ]
    for (const side of sides) {
      expect(side.verdict).toBe('admitted')
      if (side.verdict === 'admitted') expect(admits(State, side.state)).toBe(true)
    }
    const first = compiled(start, {})
    const again = first.ok ? compiled(first.state, {}) : first
    expect(again.ok && again.state).toEqual({ _tag: 'Some', value: 1, n: 2 })
  })

  it('a root union of None and Some, and a struct whose caller value holds its own _tag and value', () => {
    const Union = Schema.Union([
      Schema.TaggedStruct('None', { n: Int }),
      Schema.TaggedStruct('Some', { value: Int, n: Int }),
    ])
    const Plain = Schema.Struct({ n: Int })
    const cases: ReadonlyArray<readonly [Schema.Top, object]> = [
      [Union, { _tag: 'Some', value: 2, n: 0 }],
      [Plain, { n: 0, _tag: 'Some', value: 7 }],
      [Plain, { n: 0, _tag: 'None', extra: { deep: 1 } }],
    ]
    for (const [schema, state] of cases) {
      const side = given(() => written([[portable(schema), []]], undefined, state, [['n']]))
      expect(side.verdict).toBe('admitted')
      if (side.verdict !== 'admitted') continue
      expect(side.state).toEqual(state)
      expect(admits(schema, side.state)).toBe(true)
      expect(shares(side.state, state)).toBe(false)
    }
  })

  describe('a root struct tagged None whose inner part the caller holds', () => {
    const Inner = Schema.Struct({ q: Int })
    const State = Schema.TaggedStruct('None', { inner: Inner, n: Int })
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const compiled = Compile.transition(Count)

    it('a proxy whose get lies: the state given is the copy, which holds what was read', () => {
      const inner = new Proxy(
        { q: 1 },
        { get: (t, k, r) => (k === 'q' ? 1.5 : Reflect.get(t, k, r)) },
      )
      const start = { _tag: 'None' as const, inner, n: 0 }
      for (const side of [
        given(() => written([[portable(State), []]], undefined, start, [['n']])),
        given(() => compiled(start, {})),
        given(() => Transition.step(Count, start, {})),
      ]) {
        expect(side.verdict).toBe('admitted')
        if (side.verdict !== 'admitted') continue
        expect(shares(side.state, start)).toBe(false)
        expect(Reflect.get(Object(Reflect.get(Object(side.state), 'inner')), 'q')).toBe(1)
        expect(admits(State, side.state)).toBe(true)
      }
    })

    it('a plain inner the caller changes after the step reaches no state a step gave', () => {
      const start = { _tag: 'None' as const, inner: { q: 1 }, n: 0 }
      const first = compiled(start, {})
      start.inner.q = -0.5
      expect(first.ok && admits(State, first.state)).toBe(true)
      expect(first.ok && compiled(first.state, {}).ok).toBe(true)
    })
  })
})

describe('H-2, M-2: a plain Option is opened only where a check declares one', () => {
  // A machine whose root declares `child` as anything, with a step lifted to it that adds `d` to the child's `q`.
  const Root = Schema.Struct({ child: Schema.Any })
  const By = Schema.Struct({ d: Schema.Number })
  const None = Schema.TaggedStruct('None', { q: Int })
  const Some = Schema.TaggedStruct('Some', { value: Int, q: Int })
  const SomeHolding = Schema.TaggedStruct('Some', { value: Schema.Struct({ q: Int }), q: Int })
  const OfNone = Machine.make({
    state: Root,
    transitions: {
      Bump: Transition.lift(
        Path.of<{ readonly child: typeof None.Type }>().child,
        Transition.make({
          state: None,
          input: By,
          apply: ({ state, input }) => [Transition.set(state.q, Num.add(state.q, input.d))],
        }),
      ),
    },
  })
  const OfSome = Machine.make({
    state: Root,
    transitions: {
      Bump: Transition.lift(
        Path.of<{ readonly child: typeof Some.Type }>().child,
        Transition.make({
          state: Some,
          input: By,
          apply: ({ state, input }) => [Transition.set(state.q, Num.add(state.q, input.d))],
        }),
      ),
    },
  })
  const OfSomeHolding = Machine.make({
    state: Root,
    transitions: {
      Bump: Transition.lift(
        Path.of<{ readonly child: typeof SomeHolding.Type }>().child,
        Transition.make({
          state: SomeHolding,
          input: By,
          apply: ({ state, input }) => [Transition.set(state.q, Num.add(state.q, input.d))],
        }),
      ),
    },
  })

  /** Each side's verdict, an admitted state's child read by the child's own Schema. */
  const verdicts = (child: Schema.Top, sides: ReadonlyArray<Given>) =>
    sides.map(side =>
      side.verdict === 'admitted'
        ? admits(child, Reflect.get(Object(side.state), 'child'))
          ? 'admitted'
          : 'admitted a child its Schema refuses'
        : side.verdict,
    )
  const both = (verdict: string) => [verdict, verdict]

  it('the child is a struct tagged None: made 1.5 it is refused, made 2 admitted', () => {
    const start = { child: { _tag: 'None' as const, q: 1 } }
    const at = (d: number) =>
      verdicts(None, [
        given(() => Machine.dispatch(OfNone, start, { _tag: 'Bump', input: { d } })),
        given(() => Compile.machine(OfNone)(start, { _tag: 'Bump', input: { d } })),
      ])
    expect([at(0.5), at(1)]).toEqual([both('refused'), both('admitted')])
  })

  it('the child is a struct tagged Some: made 2 it is admitted, made 1.5 refused', () => {
    const start = { child: { _tag: 'Some' as const, value: 3, q: 1 } }
    const at = (d: number) =>
      verdicts(Some, [
        given(() => Machine.dispatch(OfSome, start, { _tag: 'Bump', input: { d } })),
        given(() => Compile.machine(OfSome)(start, { _tag: 'Bump', input: { d } })),
      ])
    expect([at(1), at(0.5)]).toEqual([both('admitted'), both('refused')])
  })

  it('the child is a struct tagged Some whose value is a struct its own Schema declares', () => {
    const start = { child: { _tag: 'Some' as const, value: { q: 1 }, q: 1 } }
    const input = { _tag: 'Bump' as const, input: { d: 1 } }
    expect(
      verdicts(SomeHolding, [
        given(() => Machine.dispatch(OfSomeHolding, start, input)),
        given(() => Compile.machine(OfSomeHolding)(start, input)),
      ]),
    ).toEqual(both('admitted'))
  })

  it('a plain None still owes the check of a child with a required field', () => {
    const owners = [
      [portable(Root), []],
      [portable(None), ['child']],
    ] as const
    const check = (child: object) => written(owners, undefined, { child }, [['child']])
    expect(check({ _tag: 'None', q: 1 }).ok).toBe(true)
    expect(check({ _tag: 'None' })).toMatchObject({
      ok: false,
      why: {
        _tag: 'Invalid',
        at: [
          { _tag: 'Field', name: 'child' },
          { _tag: 'Field', name: 'q' },
        ],
      },
    })
  })

  describe('where the root declares an Option at the child, the lowered check opens it', () => {
    const Child = Schema.Struct({ q: Int })
    const owners = [
      [portable(Schema.Struct({ child: Schema.Option(Schema.Unknown), n: Int })), []],
      [portable(Child), ['child']],
    ] as const

    it.each([
      ['a some whose value passes', { _tag: 'Some', value: { q: 1 } }, true],
      ['a some whose value fails', { _tag: 'Some', value: { q: 1.5 } }, false],
      ['a none, which owes nothing', { _tag: 'None' }, true],
    ])('%s', (_, child, ok) => {
      const state = { child, n: 0 }
      const checked = written(owners, undefined, state, [['n']])
      expect(checked.ok).toBe(ok)
      if (checked.ok) expect(checked.state).toEqual(state)
      else
        expect(checked.why).toEqual({
          _tag: 'Invalid',
          origin: { _tag: 'Selection', place: [{ _tag: 'Field', name: 'child' }] },
          at: [
            { _tag: 'Field', name: 'child' },
            { _tag: 'Field', name: 'q' },
          ],
        })
    })
  })
})

describe('M-1: a step reads the state it is given once, through its copy', () => {
  const State = Schema.Struct({ n: Int, m: Int })
  const Count = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
  })
  const SetM = Transition.make({
    state: State,
    input: Schema.Struct({ m: Int }),
    apply: ({ state, input }) => [Transition.set(state.m, input.m)],
  })
  const machine = Machine.make({ state: State, transitions: { Count, SetM } })
  const compiledCount = Compile.transition(Count)
  const compiledSetM = Compile.transition(SetM)
  const check = portable(State)

  it('increments the number admitted by State even when its descriptor changes', () => {
    const make = () => {
      let reads = 0
      return new Proxy(
        { n: 1, m: 0 },
        {
          getOwnPropertyDescriptor(target, key) {
            const field = Reflect.getOwnPropertyDescriptor(target, key)
            return key === 'n' && field && ++reads > 1 ? { ...field, value: 10 } : field
          },
        },
      )
    }
    const expected = { n: 2, m: 0 }
    expect(Result.getOrThrow(Transition.step(Count, make(), {})).state).toEqual(expected)
    expect(compiledCount(make(), {})).toMatchObject({ ok: true, state: expected })
  })

  /** Every side's verdict on `make()`'s state: the oracle, `written`, each step and each compiled step, the dispatch. */
  const sides = (make: () => { readonly n: number; readonly m: number }) => {
    const verdict = (side: Given) =>
      side.verdict !== 'admitted'
        ? side.verdict
        : admits(State, side.state)
          ? 'admitted'
          : 'admitted a state the oracle refuses'
    return [
      verdict(given(() => Result.map(checkerOf(State)(make()), state => ({ state })))),
      verdict(given(() => written([[check, []]], undefined, make(), [['n']]))),
      verdict(given(() => Transition.step(Count, make(), {}))),
      verdict(given(() => Transition.step(SetM, make(), { m: 3 }))),
      verdict(given(() => compiledCount(make(), {}))),
      verdict(given(() => compiledSetM(make(), { m: 3 }))),
      verdict(given(() => Machine.dispatch(machine, make(), { _tag: 'Count', input: {} }))),
    ]
  }
  const all = (verdict: string) => Array.from({ length: 7 }, () => verdict)

  /** A proxy of `{ n: 1, m: 0 }` whose `get` throws the first `times` times. */
  const getThrows = (times: number) => {
    let left = times
    return new Proxy(
      { n: 1, m: 0 },
      {
        get: (t, k, r) => {
          if (left-- > 0) throw new Error('get')
          return Reflect.get(t, k, r)
        },
      },
    )
  }

  it.each([
    ['throws once (A1, A4, A5)', 1],
    ['always throws (B1)', Number.POSITIVE_INFINITY],
  ])('a state whose get %s is read by its own data, never by get', (_, times) => {
    expect(sides(() => getThrows(times))).toEqual(all('admitted'))
  })

  it('a state whose own data says n is 1.5 and whose get says 1 is refused (B2)', () => {
    const make = () =>
      new Proxy({ n: 1.5, m: 0 }, { get: (t, k, r) => (k === 'n' ? 1 : Reflect.get(t, k, r)) })
    expect(sides(make)).toEqual(all('refused'))
  })

  it('a state whose own data says n is 1 and whose get says 1.5 is admitted (B3)', () => {
    const make = () =>
      new Proxy({ n: 1, m: 0 }, { get: (t, k, r) => (k === 'n' ? 1.5 : Reflect.get(t, k, r)) })
    expect(sides(make)).toEqual(all('admitted'))
  })

  it('an invalid state whose first read throws and whose descriptor lies valid after is refused where it is read (A2)', () => {
    const make = () => {
      let calls = 0
      return new Proxy(
        { n: 1.5, m: 0 },
        {
          getOwnPropertyDescriptor: (t, k) => {
            if (calls++ === 0) throw new Error('first')
            const d = Reflect.getOwnPropertyDescriptor(t, k)
            return k === 'n' && d ? { ...d, value: 1 } : d
          },
        },
      )
    }
    expect(sides(make)).toEqual(all('refused'))
  })

  it('a read that throws refuses the step as Unreadable at the State stage, on every step side', () => {
    const make = () =>
      new Proxy(
        { n: 1, m: 0 },
        {
          ownKeys: () => {
            throw new Error('trap')
          },
        },
      )
    const why = { _tag: 'Unreadable', stage: 'State', at: [], kind: 'a value whose reading throws' }
    const stepped = Transition.step(Count, make(), {})
    expect(Result.isFailure(stepped) && { ...stepped.failure.why }).toEqual(why)
    const compiled = compiledCount(make(), {})
    expect(!compiled.ok && compiled.why).toEqual(why)
  })

  it('a step that changes nothing hands back the state it was given', () => {
    const Same = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })
    const start = { n: 1, m: 0 }
    const stepped = Transition.step(Same, start, {})
    expect(Result.isSuccess(stepped) && stepped.success.state).toBe(start)
    const compiled = Compile.transition(Same)(start, {})
    expect(compiled.ok && compiled.state).toBe(start)
  })
})

describe('H-3: a Schema MetaKit takes is frozen', () => {
  /** A state whose `junk` is a proxy that runs `attack` when its keys are read, and what the attack did. */
  const trapped = (attack: () => void) => {
    const did = { attack: 'not run' }
    const junk = new Proxy(
      {},
      {
        ownKeys: target => {
          try {
            attack()
            did.attack = 'done'
          } catch (error) {
            did.attack = error instanceof TypeError ? 'TypeError' : 'threw'
          }
          return Reflect.ownKeys(target)
        },
      },
    )
    return { junk, did }
  }

  it('F1: a trap that replaces the run of a filter the program made fails, and the step refuses', () => {
    const Q = Schema.Number.check(Schema.isInt())
    const S = Schema.Struct({ q: Q, n: Int, junk: Schema.Unknown })
    const SetQ = Transition.make({
      state: S,
      input: Schema.Struct({ q: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.q, input.q)],
    })
    const filter = Q.ast.checks?.[0]
    const { junk, did } = trapped(() => {
      Object.defineProperty(filter, 'run', { value: () => undefined })
    })
    const stepped = Transition.step(SetQ, { q: 1, n: 0, junk }, { q: 1.5 })
    expect([did.attack, Result.isSuccess(stepped)]).toEqual(['TypeError', false])
  })

  it("F2: a trap that replaces a check of Effect's Schema.Int fails, and the step refuses", () => {
    const S = Schema.Struct({ q: Int, n: Int, junk: Schema.Unknown })
    const SetQ = Transition.make({
      state: S,
      input: Schema.Struct({ q: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.q, input.q)],
    })
    const { junk, did } = trapped(() => {
      Object.defineProperty(Int.ast.checks, 0, { value: Schema.isFinite() })
    })
    const stepped = Transition.step(SetQ, { q: 1, n: 0, junk }, { q: 1.5 })
    expect([did.attack, Result.isSuccess(stepped)]).toEqual(['TypeError', false])
  })

  it('every node, check and filter a Schema reaches, and each annotation a reader answers from, is frozen once a transition takes it', () => {
    // A payload's own keys, named as two of Effect's: data like any other.
    const payload = {
      minimum: 0,
      maximum: 9,
      annotations: { kept: { min: 1 } },
      constructorDefault: { kept: { max: 9 } },
    }
    const between = Schema.makeFilter<number>(() => true, {
      representation: { id: 'effect/schema/isBetween', payload },
    })
    const Tree = Schema.Struct({
      n: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)).annotate({ title: 'n' }),
      kids: Schema.Array(
        Schema.suspend((): Schema.Codec<string> => Schema.String.check(Schema.isMinLength(1))),
      ),
      at: Schema.NumberFromString,
      within: Schema.Number.check(between),
    })
    expect(unfrozenIn(Tree.ast).length).toBeGreaterThan(10)
    Transition.make({
      state: Tree,
      input: Schema.Struct({}),
      apply: () => [],
    })
    expect(unfrozenIn(Tree.ast)).toEqual([])
    expect(Object.isFrozen(payload.annotations.kept)).toBe(true)
    expect(Object.isFrozen(payload.constructorDefault.kept)).toBe(true)
  })

  it('Effect reads a frozen Schema as before: decode, encode, JSON Schema, Arbitrary, Equivalence, Standard Schema', () => {
    class Item extends Schema.Class<Item>('Item247')({ qty: Int }) {}
    interface Node {
      readonly name: string
      readonly kids: ReadonlyArray<Node>
    }
    const make = () => {
      const NodeSchema: Schema.Codec<Node> = Schema.Struct({
        name: Schema.String.check(Schema.isMinLength(1)),
        kids: Schema.Array(Schema.suspend(() => NodeSchema)),
      })
      return Schema.Struct({
        at: Schema.NumberFromString,
        item: Item,
        maybe: Schema.OptionFromNullOr(Int),
        pick: Schema.Union([Schema.Literal('a'), Schema.Literal('b')]),
        tree: NodeSchema,
      })
    }
    const encoded = {
      at: '2',
      item: { qty: 1 },
      maybe: 3,
      pick: 'a',
      tree: { name: 'r', kids: [{ name: 'k', kids: [] }] },
    }
    const answers = (S: ReturnType<typeof make>) => {
      const decoded = Schema.decodeUnknownSync(S)(encoded)
      const json = Schema.toJsonSchemaDocument(S)
      const sample = Effect.runSync(
        Arbitrary.sampleEffect(Arbitrary.schema(S), { count: 3, seed: 7 }),
      )
      const validated = Schema.toStandardSchemaV1(S)['~standard'].validate(encoded)
      return {
        decoded: JSON.stringify(decoded),
        encoded: JSON.stringify(Schema.encodeSync(S)(decoded)),
        refused: Result.isFailure(Schema.decodeUnknownResult(S)({ ...encoded, at: 'x' })),
        json: JSON.stringify(json),
        sampled: sample.length,
        same: Schema.toEquivalence(S)(decoded, Schema.decodeUnknownSync(S)(encoded)),
        standard: 'value' in validated ? 'valid' : 'issues',
      }
    }
    const open = answers(make())
    const taken = make()
    frozen(taken)
    expect(Object.isFrozen(taken.ast)).toBe(true)
    expect(answers(taken)).toEqual(open)
  })
})

describe('L-1: a key Object.prototype holds is read as no annotation and no parse option', () => {
  /** Runs `body` with `Object.prototype[key]` defined as `value`, removed after. */
  const inherited = <A>(key: string, value: unknown, body: () => A): A => {
    Object.defineProperty(Object.prototype, key, { value, configurable: true, writable: true })
    try {
      return body()
    } finally {
      Reflect.deleteProperty(Object.prototype, key)
    }
  }

  it("a declaration's representation: a declared Date is not taken for Effect's ReadonlySet", () => {
    const made = inherited('representation', { id: 'effect/schema/ReadonlySet' }, () =>
      given(() => {
        // A declaration whose annotations hold no representation of their own.
        const When = Schema.declare((u): u is Date => u instanceof Date).annotate({
          title: 'when',
        })
        const State = Schema.Struct({ at: When, n: Int })
        const SetN = Transition.make({
          state: State,
          input: Schema.Struct({ n: Int }),
          apply: ({ state, input }) => [Transition.set(state.n, input.n)],
        })
        return Transition.step(SetN, { at: new Date(0), n: 0 }, { n: 1 })
      }),
    )
    expect(made.verdict).toBe('admitted')
  })

  it('disableChecks: a check with no plain form still runs its filter', () => {
    const Positive = Schema.Number.check(
      Schema.makeFilter((n: number) => (n > 0 ? undefined : 'not positive')),
    )
    const check = checkOf(Positive)
    expect(
      inherited('disableChecks', true, () => [admitsCheck(check, -1), admitsCheck(check, 1)]),
    ).toEqual([false, true])
  })
})

/** A seeded generator, so a failure names the seed that found it. */
const seeded = (seed: number) => {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { pick: <A>(items: ReadonlyArray<A>): A => items[Math.floor(next() * items.length)]! }
}

describe('the differential law over states shaped like an Option', () => {
  const D = Schema.Struct({ d: Schema.Number })
  const SomeRoot = Schema.TaggedStruct('Some', { value: Int, n: Int })
  const NoneRoot = Schema.TaggedStruct('None', { inner: Schema.Struct({ q: Int }), n: Int })
  const Either = Schema.Union([
    Schema.TaggedStruct('None', { n: Int }),
    Schema.TaggedStruct('Some', { value: Int, n: Int }),
  ])
  const Plain = Schema.Struct({ n: Int })
  const AddSome = Transition.make({
    state: SomeRoot,
    input: D,
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
  })
  const AddNone = Transition.make({
    state: NoneRoot,
    input: D,
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
  })
  const AddEither = Transition.make({
    state: Either,
    input: D,
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
  })
  const AddPlain = Transition.make({
    state: Plain,
    input: D,
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.d))],
  })
  const number = [0, 1, 2, -1, 1.5]

  /** Each side's verdict on one step: admitted states pass the oracle and share nothing with `start`. */
  const law = (schema: Schema.Top, start: { readonly n: number }, sides: ReadonlyArray<Given>) => {
    const verdicts = sides.map(side => {
      if (side.verdict !== 'admitted') return side.verdict
      if (!admits(schema, side.state)) return 'admitted a state the oracle refuses'
      return shares(side.state, start) ? 'admitted a state sharing the caller value' : 'admitted'
    })
    return verdicts.every(each => each === verdicts[0]) ? verdicts[0] : verdicts.join(' / ')
  }

  /** The lowered check of `start` (a start its Schema refuses is refused, row 291), then of it with `d` added to its `n`, as a step's write leaves it. */
  const lowered = (schema: Schema.Top, start: { readonly n: number }, d: number) =>
    given(() => {
      const owners = [[portable(schema), []]] as const
      const started = written(owners, undefined, start, [])
      return started.ok
        ? written(owners, undefined, { ...start, n: start.n + d }, [['n']])
        : started
    })

  it('written, the compiled step, Transition.step and Machine.dispatch agree with the oracle', () => {
    const counts = { admitted: 0, refused: 0 }
    const found: Array<string> = []
    const record = (label: string, verdict: string | undefined) => {
      if (verdict === 'admitted') counts.admitted++
      else if (verdict === 'refused') counts.refused++
      else found.push(`${label}: ${verdict}`)
    }
    const machines = {
      some: Machine.make({ state: SomeRoot, transitions: { Add: AddSome } }),
      none: Machine.make({ state: NoneRoot, transitions: { Add: AddNone } }),
      either: Machine.make({ state: Either, transitions: { Add: AddEither } }),
      plain: Machine.make({ state: Plain, transitions: { Add: AddPlain } }),
    }
    const compiled = {
      some: Compile.transition(AddSome),
      none: Compile.transition(AddNone),
      either: Compile.transition(AddEither),
      plain: Compile.transition(AddPlain),
    }
    for (let seed = 1; seed <= 60; seed++) {
      const gen = seeded(seed)
      const d = gen.pick([1, 0.5, 2])
      const message = { _tag: 'Add' as const, input: { d } }
      const some = { _tag: 'Some' as const, value: gen.pick(number), n: gen.pick(number) }
      record(
        `${seed} some ${JSON.stringify(some)} +${d}`,
        law(SomeRoot, some, [
          lowered(SomeRoot, some, d),
          given(() => compiled.some(some, { d })),
          given(() => Transition.step(AddSome, some, { d })),
          given(() => Machine.dispatch(machines.some, some, message)),
        ]),
      )
      const none = {
        _tag: 'None' as const,
        inner: { q: gen.pick(number) },
        n: gen.pick(number),
      }
      record(
        `${seed} none ${JSON.stringify(none)} +${d}`,
        law(NoneRoot, none, [
          lowered(NoneRoot, none, d),
          given(() => compiled.none(none, { d })),
          given(() => Transition.step(AddNone, none, { d })),
          given(() => Machine.dispatch(machines.none, none, message)),
        ]),
      )
      const either = gen.pick([
        { _tag: 'None' as const, n: gen.pick(number) },
        { _tag: 'Some' as const, value: gen.pick(number), n: gen.pick(number) },
      ])
      record(
        `${seed} either ${JSON.stringify(either)} +${d}`,
        law(Either, either, [
          lowered(Either, either, d),
          given(() => compiled.either(either, { d })),
          given(() => Transition.step(AddEither, either, { d })),
          given(() => Machine.dispatch(machines.either, either, message)),
        ]),
      )
      // A struct whose caller value holds its own `_tag` and `value`, the value an object.
      const plain = {
        n: gen.pick(number),
        _tag: gen.pick(['Some', 'None']),
        value: { deep: gen.pick(number) },
      }
      record(
        `${seed} plain ${JSON.stringify(plain)} +${d}`,
        law(Plain, plain, [
          lowered(Plain, plain, d),
          given(() => compiled.plain(plain, { d })),
          given(() => Transition.step(AddPlain, plain, { d })),
          given(() => Machine.dispatch(machines.plain, plain, message)),
        ]),
      )
    }
    expect(found).toEqual([])
    expect(counts.admitted).toBeGreaterThan(40)
    expect(counts.refused).toBeGreaterThan(40)
  })
})
