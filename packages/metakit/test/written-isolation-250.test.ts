/**
 * Row 250 (the fourteenth soundness review of W12 item 66, `probe-248`).
 * Everything a step reads from its caller is read once, into a copy, by own
 * data properties: the way to a carried place where no Schema binds the root
 * (M-1), the message, the input, the supplied values and the host's options
 * (M-2), on every side, the compiled one included (M-3), and a machine's
 * start (L-1). A read that throws is a `Refused`; nothing reads the caller's
 * object after its copy.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { keyed } from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import { checkOf } from '../src/checkOf.js'
import { copied } from '../src/loweredWritten.js'
import { produced } from '../src/transitionRecorded.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Int = Schema.Int

type Trap = 'get' | 'has' | 'ownKeys' | 'getOwnPropertyDescriptor' | 'getPrototypeOf'

/** How a caller's object behaves: plainly, with one trap that throws, or with one that answers differently at each read. */
type Wrap =
  | { readonly _tag: 'Plain' }
  | { readonly _tag: 'Throws'; readonly trap: Trap }
  | {
      readonly _tag: 'Lies'
      readonly trap: 'get' | 'getOwnPropertyDescriptor'
      readonly then: number
    }

/** `target` behind a proxy that logs each trap it runs (`trap key`) until `seal` is on, behaving as `wrap` says. */
const wrapped = <A extends object>(
  target: A,
  wrap: Wrap,
  log: Array<string>,
  seal: { readonly on: boolean } = { on: false },
): A => {
  const reads = new Map<PropertyKey, number>()
  const nth = (key: PropertyKey): number => {
    const n = reads.get(key) ?? 0
    reads.set(key, n + 1)
    return n
  }
  const enter = (trap: Trap, key?: PropertyKey) => {
    if (!seal.on) log.push(key === undefined ? trap : `${trap} ${String(key)}`)
    if (wrap._tag === 'Throws' && wrap.trap === trap) throw new Error(`${trap} trap`)
  }
  return new Proxy(target, {
    get: (t, k, r) => {
      enter('get', k)
      const value = Reflect.get(t, k, r)
      return wrap._tag === 'Lies' && wrap.trap === 'get' && typeof value === 'number' && nth(k) > 0
        ? wrap.then
        : value
    },
    has: (t, k) => (enter('has', k), Reflect.has(t, k)),
    ownKeys: t => (enter('ownKeys'), Reflect.ownKeys(t)),
    getPrototypeOf: t => (enter('getPrototypeOf'), Reflect.getPrototypeOf(t)),
    getOwnPropertyDescriptor: (t, k) => {
      enter('getOwnPropertyDescriptor', k)
      const descriptor = Reflect.getOwnPropertyDescriptor(t, k)
      return wrap._tag === 'Lies' &&
        wrap.trap === 'getOwnPropertyDescriptor' &&
        descriptor !== undefined &&
        typeof descriptor.value === 'number' &&
        nth(k) > 0
        ? { ...descriptor, value: wrap.then }
        : descriptor
    },
  })
}

/**
 * What a side gave, as plain data: the state it gave (`'given'` where that
 * is the state it was `given`, which a step that changes nothing hands
 * back), or why it refused, or that it threw.
 */
const verdictOf = (side: () => unknown, given?: unknown): unknown => {
  try {
    const result = side() as
      | { readonly ok: boolean; readonly state?: unknown; readonly why?: unknown }
      | Result.Result<{ readonly state: unknown }, { readonly why: unknown }>
    const plain = (value: unknown): unknown =>
      given !== undefined && value === given ? 'given' : JSON.parse(JSON.stringify(value))
    if ('ok' in result)
      return result.ok ? { state: plain(result.state) } : { why: plain(result.why) }
    return Result.isSuccess(result)
      ? { state: plain(result.success.state) }
      : { why: plain(result.failure.why) }
  } catch (error) {
    return { threw: String(error) }
  }
}

/** `value` as JSON with each object's keys in order, so two sides' reasons compare whatever order they were built in. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, held: unknown) =>
    typeof held === 'object' && held !== null && !Array.isArray(held)
      ? Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1)))
      : held,
  )

/** The reads a log shows the caller's object was read by after a copy: any `get`, and any own key or key list read twice. */
const readAgain = (log: ReadonlyArray<string>): ReadonlyArray<string> =>
  log.filter(
    (entry, at) =>
      entry.startsWith('get ') ||
      (entry !== 'getPrototypeOf' && !entry.startsWith('has ') && log.indexOf(entry) !== at),
  )

const unreadable = (stage: string) => ({
  why: { _tag: 'Unreadable', stage, at: [], kind: 'a value whose reading throws' },
})

describe('M-1: a lifted step with no root Schema reads the way to its place once, by own data', () => {
  const Count = Transition.make({
    state: Int,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state, Num.add(state, 1))],
  })
  type Root = { readonly count: number; readonly other: unknown }
  const Lifted = Transition.lift(Path.of<Root>().count, Count)
  const Same = Transition.lift(
    Path.of<Root>().count,
    Transition.make({
      state: Int,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state, state)],
    }),
  )

  it.each([0, 1, 2, 5])('a root whose get throws after %i reads is never read by get', times => {
    const log: Array<string> = []
    let left = times
    const root = new Proxy(
      { count: 1, other: 0 },
      {
        get: (t, k, r) => {
          log.push(`get ${String(k)}`)
          if (left-- <= 0) throw new Error('get after the copy')
          return Reflect.get(t, k, r)
        },
      },
    )
    expect(verdictOf(() => Transition.step(Lifted, root, {}))).toEqual({
      state: { count: 2, other: 0 },
    })
    expect(log).toEqual([])
  })

  it('a root whose own data says 1.5 and whose get says 1 is refused at its place', () => {
    const root = new Proxy(
      { count: 1.5, other: 0 },
      { get: (t, k, r) => (k === 'count' ? 1 : Reflect.get(t, k, r)) },
    )
    // Its own data is what the step reads, and the Schema refuses it as the start (row 291).
    expect(verdictOf(() => Transition.step(Lifted, root, {}))).toEqual({
      why: { _tag: 'State', at: [{ _tag: 'Field', name: 'count' }] },
    })
  })

  it('the next root is a copy of the way, and what lies beside it is kept unread', () => {
    const other = { deep: 1 }
    const root = { count: 1, other }
    const stepped = Transition.step(Lifted, root, {})
    expect(Result.isSuccess(stepped) && stepped.success.state).not.toBe(root)
    expect(Result.isSuccess(stepped) && stepped.success.state.other).toBe(other)
  })

  it('a getter on the way is refused where it is; a read that throws, as Unreadable at State', () => {
    const getter: Root = Object.defineProperty({ count: 0, other: 0 }, 'count', {
      get: () => 1,
      enumerable: true,
    })
    expect(verdictOf(() => Transition.step(Lifted, getter, {}))).toEqual({
      why: {
        _tag: 'State',
        at: [{ _tag: 'Field', name: 'count' }],
      },
    })
    const log: Array<string> = []
    const throwing = wrapped({ count: 1, other: 0 }, { _tag: 'Throws', trap: 'ownKeys' }, log)
    expect(verdictOf(() => Transition.step(Lifted, throwing, {}))).toEqual({
      why: {
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ _tag: 'Field', name: 'count' }],
        kind: 'a value whose reading throws',
      },
    })
  })

  it('a step that changes nothing hands back the root it was given', () => {
    const root = { count: 1, other: 0 }
    const stepped = Transition.step(Same, root, {})
    expect(Result.isSuccess(stepped) && stepped.success.state).toBe(root)
  })

  describe('the lowered State stage under an unbound root', () => {
    const kept = [[Option.getOrThrow(portableCheck(checkOf(Int))), ['count']] as const]

    it('copies the way, reading the root once by its own data', () => {
      const log: Array<string> = []
      const seal = { on: false }
      const root = wrapped({ count: 1, other: { deep: 1 } }, { _tag: 'Plain' }, log, seal)
      const read = copied(kept, root)
      seal.on = true
      expect(read.ok && read.state).toEqual({ count: 1, other: { deep: 1 } })
      expect(read.ok && read.state).not.toBe(root)
      expect(readAgain(log)).toEqual([])
      expect(log.filter(entry => entry.startsWith('get '))).toEqual([])
    })

    it('tells an instance of a class from a value of Effect without asking it by `in`', () => {
      class Row {
        readonly id = 1
      }
      const anything = Option.getOrThrow(portableCheck(checkOf(Schema.Unknown)))
      const log: Array<string> = []
      const read = copied([[anything, ['row']] as const], {
        row: wrapped(new Row(), { _tag: 'Throws', trap: 'has' }, log),
      })
      expect(!read.ok && read.why).toMatchObject({
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ name: 'row' }],
      })
      expect(!read.ok && JSON.stringify(read.why)).not.toContain('a value whose reading throws')
      expect(log).toContain('getPrototypeOf')
      expect(log.filter(entry => entry.startsWith('has '))).toEqual([])
    })

    it('refuses a getter on the way, and a keyed table no Schema declares', () => {
      const getter = Object.defineProperty({}, 'count', { get: () => 1, enumerable: true })
      expect(copied(kept, getter)).toEqual({
        ok: false,
        why: {
          _tag: 'State',
          at: [{ _tag: 'Field', name: 'count' }],
        },
      })
      const anything = Option.getOrThrow(portableCheck(checkOf(Schema.Unknown)))
      const table = copied([[anything, ['0', 'count']] as const], keyed('id', [{ id: 'a' }]))
      expect(!table.ok && table.why).toMatchObject({
        _tag: 'Unreadable',
        stage: 'State',
        kind: 'a keyed list no Schema above it declares',
      })
    })
  })
})

describe('M-2: a throw while the message, the input or the options are read refuses the step on every side', () => {
  const State = Schema.Struct({ m: Int })
  const SetM = Transition.make({
    state: State,
    input: Schema.Struct({ m: Int }),
    apply: ({ state, input }) => [Transition.set(state.m, input.m)],
  })
  const machine = Machine.make({ state: State, transitions: { SetM } })
  const compiledMachine = Compile.machine(machine)
  const compiledStep = Compile.transition(SetM)
  const start = { m: 0 }
  const admitted = { state: { m: 1 } }
  const traps = ['get', 'has', 'ownKeys', 'getOwnPropertyDescriptor'] as const

  /** Every side's verdict, which must agree, and the reads after a copy, which must be none. */
  const agreed = (
    sides: ReadonlyArray<(log: Array<string>) => unknown>,
  ): { readonly verdict: unknown; readonly again: ReadonlyArray<string> } => {
    const verdicts: Array<unknown> = []
    const again: Array<string> = []
    for (const side of sides) {
      const log: Array<string> = []
      verdicts.push(verdictOf(() => side(log)))
      again.push(...readAgain(log))
    }
    for (const each of verdicts) expect(each).toEqual(verdicts[0])
    return { verdict: verdicts[0], again }
  }

  const message = (trap: Trap, log: Array<string>) =>
    wrapped({ _tag: 'SetM' as const, input: { m: 1 } }, { _tag: 'Throws', trap }, log)
  const messageSides = (trap: Trap) => [
    (log: Array<string>) => Machine.dispatch(machine, start, message(trap, log)),
    (log: Array<string>) => compiledMachine(start, message(trap, log)),
  ]

  it.each([
    ['get', admitted],
    ['has', unreadable('Supplied')],
    ['ownKeys', admitted],
    ['getOwnPropertyDescriptor', { why: { _tag: 'UnknownMessage', tag: '' } }],
  ] as const)('a message whose %s trap throws', (trap, expected) => {
    expect(agreed(messageSides(trap))).toEqual({ verdict: expected, again: [] })
    const [next] = Machine.update(machine, start, message(trap, []))
    expect(next).toEqual(expected === admitted ? { m: 1 } : start)
  })

  it.each([
    ['get', admitted],
    ['has', admitted],
    ['ownKeys', unreadable('Input')],
    ['getOwnPropertyDescriptor', unreadable('Input')],
  ] as const)('an input whose %s trap throws', (trap, expected) => {
    const input = (log: Array<string>) => wrapped({ m: 1 }, { _tag: 'Throws', trap }, log)
    expect(
      agreed([
        log => Transition.step(SetM, start, input(log)),
        log => compiledStep(start, input(log)),
        log => Machine.dispatch(machine, start, { _tag: 'SetM', input: input(log) }),
        log => compiledMachine(start, { _tag: 'SetM', input: input(log) }),
      ]),
    ).toEqual({ verdict: expected, again: [] })
  })

  it.each([
    ['get', admitted],
    ['has', unreadable('Supplied')],
    ['ownKeys', admitted],
    ['getOwnPropertyDescriptor', unreadable('Supplied')],
  ] as const)("the host's options whose %s trap throws", (trap, expected) => {
    const sent = { _tag: 'SetM', input: { m: 1 } } as const
    const options = (log: Array<string>) => wrapped({}, { _tag: 'Throws', trap }, log)
    expect(
      agreed([
        log => Machine.dispatch(machine, start, sent, options(log)),
        log => compiledMachine(start, sent, options(log)),
      ]),
    ).toEqual({ verdict: expected, again: [] })
    // The supplied values are an argument of their own here: what these options hold is the table.
    const table = {
      why: {
        _tag: 'Evaluation',
        refusal: { _tag: 'Refusal', reason: 'unsupported', at: 'options.foreign' },
      },
    }
    expect(
      verdictOf(() => Transition.step(SetM, start, { m: 1 }, undefined, options([]))),
    ).toMatchObject(expected === admitted ? admitted : table)
  })

  it('the reference step refuses a table it cannot read, and the compiled one, which takes none, is not given it', () => {
    const sent = { _tag: 'SetM', input: { m: 1 } } as const
    const options = new Proxy(
      {},
      {
        has: (held, key) => {
          if (key === 'foreign') throw new Error('asked for the table')
          return Reflect.has(held, key)
        },
      },
    )
    expect(verdictOf(() => Machine.dispatch(machine, start, sent, options))).toMatchObject({
      why: { _tag: 'Evaluation', refusal: { at: 'options.foreign' } },
    })
    expect(verdictOf(() => compiledMachine(start, sent, options))).toEqual(admitted)
  })

  it('a message that is no object, a tag or input read by a getter, supplied values behind a getter or inherited', () => {
    const tagGetter = Object.defineProperty({ input: { m: 1 } }, '_tag', { get: () => 'SetM' })
    const inputGetter = Object.defineProperty({ _tag: 'SetM' }, 'input', { get: () => ({ m: 1 }) })
    const suppliedGetter = Object.defineProperty({}, 'supplied', { get: () => ({}) })
    const cases: ReadonlyArray<readonly [unknown, unknown, unknown]> = [
      [null, undefined, { why: { _tag: 'UnknownMessage', tag: '' } }],
      ['SetM', undefined, { why: { _tag: 'UnknownMessage', tag: '' } }],
      [tagGetter, undefined, { why: { _tag: 'UnknownMessage', tag: '' } }],
      [inputGetter, undefined, { why: { _tag: 'Input' } }],
      [{ _tag: 'SetM', input: { m: 1 } }, suppliedGetter, { why: { _tag: 'Supplied' } }],
      [
        { _tag: 'SetM', input: { m: 1 } },
        Object.create({ supplied: {} }),
        { why: { _tag: 'Supplied' } },
      ],
      [{ _tag: 'SetM', input: { m: 1 } }, { supplied: undefined }, admitted],
    ]
    for (const [message, options, expected] of cases) {
      expect(
        verdictOf(() => Machine.dispatch(machine, start, message as never, options as never)),
      ).toEqual(expected)
      expect(verdictOf(() => compiledMachine(start, message as never, options as never))).toEqual(
        expected,
      )
    }
  })

  it('an input read by a getter is refused even where its Schema admits anything', () => {
    const Any = Transition.make({ state: State, input: Schema.Unknown, apply: () => [] })
    const open = Machine.make({ state: State, transitions: { Any } })
    const message = Object.defineProperty({ _tag: 'Any' as const, input: 1 }, 'input', {
      get: () => 1,
    })
    expect(verdictOf(() => Machine.dispatch(open, start, message))).toEqual({
      why: { _tag: 'Input' },
    })
    expect(verdictOf(() => Compile.machine(open)(start, message))).toEqual({
      why: { _tag: 'Input' },
    })
  })

  it('a loaded transition copies its input like reference and compiled, and a throwing admits check refuses Unreadable', async () => {
    const written = await Effect.runPromise(
      Artifact.encodeLoadable(SetM, { profile: Language.safeIntK3 }),
    )
    const loaded = Result.getOrThrow(Interpreter.load(written, []))
    for (const [trap, expected] of [
      ['get', admitted],
      ['has', admitted],
      ['ownKeys', unreadable('Input')],
      ['getOwnPropertyDescriptor', unreadable('Input')],
    ] as const) {
      const log: Array<string> = []
      const input = wrapped({ m: 1 }, { _tag: 'Throws', trap }, log)
      expect(verdictOf(() => Transition.step(loaded, start, input))).toEqual(expected)
      expect(readAgain(log)).toEqual([])
    }
    const throwingCheck = produced<typeof start, { readonly m: number }>({
      ...loaded,
      accepts: {
        ...loaded.accepts,
        input: [
          Transition.Check.Tested({
            test: () => {
              throw new Error('admits check threw')
            },
          }),
        ],
      },
    })
    expect(verdictOf(() => Transition.step(throwingCheck, start, { m: 1 }))).toEqual(
      unreadable('Input'),
    )
  })
})

describe('M-3: the compiled step checks a copy of its input and reads only that copy', () => {
  const State = Schema.Struct({ m: Int, total: Schema.Number })
  const Input = Schema.Struct({ m: Int })
  const Add = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.total, Num.add(state.total, input.m))],
  })
  const machine = Machine.make({ state: State, transitions: { Add } })
  const sides = (make: () => { readonly m: number }) => [
    verdictOf(() => Transition.step(Add, { m: 0, total: 0 }, make())),
    verdictOf(() => Compile.transition(Add)({ m: 0, total: 0 }, make())),
    verdictOf(() => Machine.dispatch(machine, { m: 0, total: 0 }, { _tag: 'Add', input: make() })),
    verdictOf(() => Compile.machine(machine)({ m: 0, total: 0 }, { _tag: 'Add', input: make() })),
  ]

  it('an input whose own data says 1.5 and whose get says 1 is refused, as the oracle refuses it', () => {
    const make = () =>
      new Proxy({ m: 1.5 }, { get: (t, k, r) => (k === 'm' ? 1 : Reflect.get(t, k, r)) })
    expect(Result.isSuccess(checkerOf(Input)(make()))).toBe(false)
    expect(sides(make)).toEqual(Array.from({ length: 4 }, () => ({ why: { _tag: 'Input' } })))
  })

  it('an input whose get drifts after its first read is admitted as its own data says', () => {
    const make = () => {
      let calls = 0
      return new Proxy(
        { m: 1 },
        { get: (t, k, r) => (k === 'm' && calls++ > 0 ? 1.5 : Reflect.get(t, k, r)) },
      )
    }
    expect(sides(make)).toEqual(Array.from({ length: 4 }, () => ({ state: { m: 0, total: 1 } })))
  })
})

describe("L-1: a machine's start is read once, and its refusal told from the copy", () => {
  const State = Schema.Struct({ n: Int })
  const Noop = Transition.make({ state: State, input: Schema.Struct({}), apply: () => [] })

  it('a start whose own data says 1.5 and whose get says 1 is refused naming n, read by get never', () => {
    const log: Array<string> = []
    const start = wrapped({ n: 1.5 }, { _tag: 'Lies', trap: 'get', then: 1 }, log)
    expect(() => Machine.make({ state: State, start, transitions: { Noop } })).toThrow(
      /Machine\.make start is not a state of the machine: n: /,
    )
    expect(readAgain(log)).toEqual([])
  })

  it('a start whose reading throws is refused as one, not thrown on', () => {
    const start = wrapped({ n: 1 }, { _tag: 'Throws', trap: 'ownKeys' }, [])
    expect(() => Machine.make({ state: State, start, transitions: { Noop } })).toThrow(
      /Machine\.make start is not a state of the machine: it holds a value whose reading throws/,
    )
  })
})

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

describe('the differential law over callers whose traps lie or throw', () => {
  const State = Schema.Struct({ m: Int, total: Schema.Number })
  const Input = Schema.Struct({ m: Int })
  const Supplied = Schema.Struct({ k: Int })
  const Add = Transition.make({
    state: State,
    input: Input,
    supplied: { k: Int },
    when: ({ supplied }) => Num.lt(supplied.k, 5),
    apply: ({ state, input, supplied }) => [
      Transition.set(state.total, Num.add(Num.add(state.total, input.m), supplied.k)),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { Add } })
  const compiledStep = Compile.transition(Add)
  const compiledMachine = Compile.machine(machine)
  const wraps: ReadonlyArray<Wrap> = [
    { _tag: 'Plain' },
    ...(['get', 'has', 'ownKeys', 'getOwnPropertyDescriptor', 'getPrototypeOf'] as const).map(
      trap => ({ _tag: 'Throws', trap }) as const,
    ),
    { _tag: 'Lies', trap: 'get', then: 1.5 },
    { _tag: 'Lies', trap: 'getOwnPropertyDescriptor', then: 1.5 },
    { _tag: 'Lies', trap: 'getOwnPropertyDescriptor', then: 2 },
  ]

  /** The oracle's verdict: each value read once by its whole check, then the guard and the write over those copies. */
  const oracle = (state: unknown, input: unknown, supplied: unknown): unknown => {
    const i = checkerOf(Input)(input)
    if (Result.isFailure(i)) return 'refused'
    const s = checkerOf(Supplied)(supplied)
    if (Result.isFailure(s)) return 'refused'
    const st = checkerOf(State)(state)
    if (Result.isFailure(st)) return 'refused'
    const [m, k, from] = [
      (i.success as { m: number }).m,
      (s.success as { k: number }).k,
      st.success as { m: number; total: number },
    ]
    if (k >= 5) return 'refused'
    // A step whose write changes nothing hands back the state it was given.
    return m + k === 0 ? { state: 'given' } : { state: { m: from.m, total: from.total + m + k } }
  }

  it("every side gives one verdict, the oracle's, refuses only with a Refused, and reads nothing again", () => {
    const found: Array<string> = []
    const counts = { admitted: 0, refused: 0 }
    for (let seed = 1; seed <= 150; seed++) {
      const gen = seeded(seed)
      const pickWrap = () => gen.pick(wraps)
      const values = {
        m: gen.pick([0, 1, -1, 1.5]),
        total: gen.pick([0, 2.5]),
        k: gen.pick([0, 1, 0.5, 7]),
      }
      const how = {
        state: pickWrap(),
        input: pickWrap(),
        supplied: pickWrap(),
        message: gen.pick([{ _tag: 'Plain' } as const, pickWrap()]),
        options: gen.pick([{ _tag: 'Plain' } as const, pickWrap()]),
      }
      // Each caller's object logs its own reads, while a side runs.
      const logs: Array<Array<string>> = []
      const seal = { on: false }
      const logged = <A extends object>(target: A, wrap: Wrap): A => {
        const log: Array<string> = []
        logs.push(log)
        return wrapped(target, wrap, log, seal)
      }
      const make = () => {
        const supplied = logged({ k: values.k }, how.supplied)
        const input = logged({ m: values.m }, how.input)
        return {
          state: logged({ m: 0, total: values.total }, how.state),
          input,
          supplied,
          message: logged({ _tag: 'Add' as const, input }, how.message),
          options: logged({ supplied }, how.options),
        }
      }
      const label = `${seed} ${JSON.stringify({ values, how })}`
      /** A side's verdict on objects of its own; the reads it makes are logged until it returns. */
      const run = (side: (made: ReturnType<typeof make>) => unknown): string => {
        const made = make()
        seal.on = false
        const verdict = verdictOf(() => {
          try {
            return side(made)
          } finally {
            seal.on = true
          }
        }, made.state)
        return canonical(verdict)
      }
      const steps = [
        run(({ state, input, supplied }) => Transition.step(Add, state, input, supplied)),
        run(({ state, input, supplied }) => compiledStep(state, input, supplied)),
      ]
      const machines = [
        run(({ state, message, options }) => Machine.dispatch(machine, state, message, options)),
        run(({ state, message, options }) => compiledMachine(state, message, options)),
      ]
      seal.on = false
      const made = make()
      const expected = canonical(oracle(made.state, made.input, made.supplied))
      seal.on = true
      const verdict = (each: string) => (each.startsWith('{"why":') ? '"refused"' : each)
      for (const each of [...steps, ...machines])
        if (each.startsWith('{"threw":')) found.push(`${label}: ${each}`)
      if (steps[0] !== steps[1]) found.push(`${label}: steps differ ${steps.join(' / ')}`)
      if (machines[0] !== machines[1])
        found.push(`${label}: machines differ ${machines.join(' / ')}`)
      if (verdict(steps[0]!) !== expected)
        found.push(`${label}: step ${steps[0]}, oracle ${expected}`)
      // With a plain message and options, a machine reads the input and supplied values as a step does.
      if (
        how.message._tag === 'Plain' &&
        how.options._tag === 'Plain' &&
        verdict(machines[0]!) !== expected
      )
        found.push(`${label}: machine ${machines[0]}, oracle ${expected}`)
      for (const log of logs) {
        const again = readAgain(log)
        if (again.length > 0) found.push(`${label}: read again ${again.join(', ')}`)
      }
      if (verdict(steps[0]!) === '"refused"') counts.refused++
      else counts.admitted++
    }
    expect(found).toEqual([])
    expect(counts.admitted).toBeGreaterThan(5)
    expect(counts.refused).toBeGreaterThan(50)
  })
})
