/**
 * A throw while a step reads what its caller handed it refuses the step, and
 * never leaves it, at whichever read the throw comes. Every trap of a proxy
 * throws at its nth use, for each n until the step ends without reaching it,
 * at the parts of the state, the input and the supplied values listed below
 * and at the message;
 * and a proxy may be revoked.
 *
 * The rule, which no case here may loosen: a step is `Unreadable` exactly
 * where a trap threw. The `State` stage takes any throw of its copy for the
 * caller's, so a defect of MetaKit's own inside that copy would read as
 * `Unreadable` too, and vanish. Here it shows, as a refusal with no trap run.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { checkOf } from '../src/checkOf.js'
import { copied, written } from '../src/loweredWritten.js'
import { portableCheck } from '../src/valueCheck.js'
import { writtenStage } from '../src/writtenStage.js'

const Int = Schema.Int
const N = Schema.Struct({ n: Int })

const traps = ['get', 'has', 'getPrototypeOf', 'getOwnPropertyDescriptor', 'ownKeys'] as const
type Fault = (typeof traps)[number] | 'revoked'
const faults: ReadonlyArray<Fault> = [...traps, 'revoked']

/** Puts a part of what a step is handed behind a proxy. */
type Behind = <A extends object>(part: A) => A

/** A proxy maker whose `fault` throws from its `nth` use on, and whether one has. */
const throwing = (
  fault: Fault,
  nth: number,
): { readonly behind: Behind; readonly ran: () => boolean } => {
  let left = nth
  let ran = fault === 'revoked'
  return {
    ran: () => ran,
    behind: part => {
      if (fault === 'revoked') {
        const { proxy, revoke } = Proxy.revocable(part, {})
        revoke()
        return proxy
      }
      return new Proxy(part, {
        [fault]: (...args: ReadonlyArray<unknown>) => {
          if (left-- > 0) return Reflect.apply(Reflect[fault], Reflect, args)
          ran = true
          throw new Error(`the ${fault} trap`)
        },
      })
    },
  }
}

type Side = (behind: Behind) => unknown

/** A side's answer as plain data: `given` where it is the value it was handed. */
const verdictOf = (run: () => unknown): unknown => {
  try {
    // cast: a reference step's `Result`, or a compiled or lowered step's own record
    const result = run() as
      | Result.Result<{ readonly state: unknown }, { readonly why: unknown }>
      | { readonly ok: boolean; readonly why?: unknown }
    const why =
      'ok' in result
        ? result.ok
          ? undefined
          : result.why
        : Result.isFailure(result)
          ? result.failure.why
          : undefined
    return why === undefined ? 'admitted' : JSON.parse(JSON.stringify(why))
  } catch (error) {
    return { threw: String(error) }
  }
}

/**
 * Each distinct answer `side` gives while `fault` throws at its nth use, for
 * n from the first until the fault is not reached: those given where it threw,
 * and those where it did not.
 */
const answers = (side: Side, fault: Fault) => {
  const threw = new Set<string>()
  const quiet = new Set<string>()
  for (let nth = 0; ; nth++) {
    if (nth > 200) throw new Error('the step never ended')
    const { behind, ran } = throwing(fault, nth)
    const verdict = JSON.stringify(verdictOf(() => side(behind)))
    ;(ran() ? threw : quiet).add(verdict)
    if (!ran() || fault === 'revoked') break
  }
  return {
    threw: [...threw].map(each => JSON.parse(each)),
    quiet: [...quiet].map(each => JSON.parse(each)),
  }
}

/**
 * What a side must answer for every fault. A list whose reading throws cannot
 * be asked whether it is one, so once revoked the place in it is a field's.
 */
const expectRefused = (side: Side, stage: string, at: ReadonlyArray<unknown>) => {
  let reached = 0
  for (const fault of faults) {
    const { threw, quiet } = answers(side, fault)
    expect({ fault, quiet }).toEqual({ fault, quiet: fault === 'revoked' ? [] : ['admitted'] })
    for (const verdict of threw) {
      reached++
      expect({ fault, verdict }).toEqual({
        fault,
        verdict: {
          _tag: 'Unreadable',
          stage,
          at: fault === 'revoked' ? unasked(at) : at,
          kind: 'a value whose reading throws',
        },
      })
    }
  }
  expect(reached).toBeGreaterThan(1)
}

const unasked = (at: ReadonlyArray<unknown>) =>
  at === ROW_OF_PROXY ? [field('xs'), field('0')] : at

const field = (name: string) => ({ _tag: 'Field', name })
const index = (at: number) => ({ _tag: 'Index', index: at })
/** The first row of a list that is itself the proxy. */
const ROW_OF_PROXY = [field('xs'), index(0)]

const Set2 = Transition.make({
  state: N,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, 2)],
})
const Same = Transition.make({
  state: N,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, state.n)],
})
/** Reads its state and writes nothing. */
const Idle = Transition.make({ state: N, input: Schema.Struct({}), apply: () => [] })
type Held = { readonly n: number }
type Maybe = Option.Option<Held>

describe('a state no Schema binds at the root', () => {
  const AtC = Transition.lift(Path.of<{ readonly c: Held }>().c, Set2)
  const IdleC = Transition.lift(Path.of<{ readonly c: Held }>().c, Idle)
  const SameC = Transition.lift(Path.of<{ readonly c: Held }>().c, Same)
  const Deep = Transition.lift(Path.of<{ readonly a: { readonly b: Held } }>().a.b, Set2)
  const Row = Transition.lift(Path.of<{ readonly xs: readonly [Held] }>().xs[0], Set2)
  // cast: the place's type is the child's state; that it may hold an `Option` is what is tested
  const some = (option: Maybe) => option as unknown as Held

  it.each<readonly [string, ReadonlyArray<unknown>, Side]>([
    ['the root', [field('c')], x => Transition.step(AtC, x({ c: { n: 1 } }), {})],
    ['the place', [field('c')], x => Transition.step(AtC, { c: x({ n: 1 }) }, {})],
    ['a place left as it is', [field('c')], x => Transition.step(SameC, { c: x({ n: 1 }) }, {})],
    [
      'a value on the way',
      [field('a'), field('b')],
      x => Transition.step(Deep, { a: x({ b: { n: 1 } }) }, {}),
    ],
    [
      'a place two down',
      [field('a'), field('b')],
      x => Transition.step(Deep, { a: { b: x({ n: 1 }) } }, {}),
    ],
    ['a list', ROW_OF_PROXY, x => Transition.step(Row, { xs: x<readonly [Held]>([{ n: 1 }]) }, {})],
    ['a row', [field('xs'), index(0)], x => Transition.step(Row, { xs: [x({ n: 1 })] }, {})],
    [
      'what an Option at the place holds',
      [field('c')],
      x => Transition.step(IdleC, { c: some(Option.some(x({ n: 1 }))) }, {}),
    ],
  ])('%s: a throw at any read of it is Unreadable at State', (_, at, side) => {
    expectRefused(side, 'State', at)
  })

  it.each<readonly [string, Side]>([
    ['a Some', x => Transition.step(SameC, { c: some(x(Option.some({ n: 1 }))) }, {})],
    ['a None', x => Transition.step(SameC, { c: some(x(Option.none())) }, {})],
    [
      'a Some of nothing',
      x => Transition.step(SameC, { c: some(x(Option.some(null as never))) }, {}),
    ],
  ])('%s at the place is copied too, so no stage after State reads it', (_, side) => {
    for (const fault of faults) {
      const { threw, quiet } = answers(side, fault)
      for (const verdict of threw) {
        expect({ fault, verdict }).toMatchObject({
          verdict: { _tag: 'Unreadable', stage: 'State' },
        })
      }
      for (const verdict of quiet) expect({ fault, verdict }).not.toHaveProperty('verdict.threw')
    }
  })

  it('a proxy that says another prototype at each read keeps nothing of the caller', () => {
    let reads = 0
    const liar = new Proxy(
      { b: { n: 1 }, value: { n: 1 } },
      {
        getPrototypeOf: () =>
          reads++ === 0 ? Object.prototype : Object.getPrototypeOf(Option.some(0)),
      },
    )
    const stepped = Transition.step(Deep, { a: liar }, {})
    expect(Result.isSuccess(stepped) && stepped.success.state.a).toStrictEqual({
      b: { n: 2 },
      value: { n: 1 },
    })
  })

  it('a place under an Option at the root is checked, as evaluation reads it', () => {
    const Under = Transition.lift(Path.of<{ readonly c: Held }>().c, Idle)
    // cast: the root's type is the struct; that it may stand in an `Option` is what is tested
    const root = (n: number) => Option.some({ c: { n } }) as unknown as { readonly c: Held }
    expect(verdictOf(() => Transition.step(Under, root(1), {}))).toBe('admitted')
    expect(verdictOf(() => Transition.step(Under, root(1.5), {}))).toMatchObject({ _tag: 'State' })
  })

  it('checking for an Option on the way never runs an inherited tag getter', () => {
    class Root {
      readonly c = { n: 1 }
      get _tag(): never {
        throw new Error('inherited tag')
      }
    }
    expect(Result.getOrThrow(Transition.step(AtC, new Root(), {})).state.c).toEqual({ n: 2 })
  })

  it('what evaluation opens as an Option on the way is opened here too, or neither opens it', () => {
    const Under = Transition.lift(Path.of<{ readonly a: { readonly b: Held } }>().a.b, Same)
    // Data that spells the key Effect's `Option.isOption` asks for.
    const spelled = (n: number) => ({
      // cast: the way's type is the struct; what stands there is what is tested
      a: { '~effect/Option': {}, _tag: 'Some', value: { b: { n } } } as unknown as { b: Held },
    })
    const read = verdictOf(() => Transition.step(Under, spelled(1.5), {}))
    expect(read).not.toBe('admitted')
    expect(JSON.stringify(read)).toMatch(/"State"|"Guard"/)
  })

  it('naming a place in a keyed list runs no getter of its row', () => {
    const Rows = Arr.keyed(Schema.Struct({ id: Int, child: N }), each => each.id)
    const { proxy, revoke } = Proxy.revocable({ n: 1 }, {})
    // The child is read before the key, so its throw is the one refused.
    const row = { child: proxy, id: 1 }
    const rows = Keyed.make(Rows, [row])
    revoke()
    Object.defineProperty(row, 'id', {
      enumerable: true,
      get: () => {
        throw new Error('the id')
      },
    })
    type Root = { readonly rows: readonly [{ readonly child: Held }] }
    const InRow = Transition.lift(Path.of<Root>().rows[0].child, Set2)
    // cast: the list is held keyed, which the lift's path, of no Schema, does not say
    const state = { rows } as unknown as Root
    expect(verdictOf(() => Transition.step(InRow, state, {}))).toMatchObject({
      _tag: 'Unreadable',
      stage: 'State',
    })
  })

  it('an Option inside an Option is opened at every level, and stays as it was', () => {
    const start = (n: number) => ({ c: some(Option.some(Option.some({ n })) as never) })
    expect(verdictOf(() => Transition.step(IdleC, start(1), {}))).toBe('admitted')
    expect(verdictOf(() => Transition.step(IdleC, start(1.5), {}))).toMatchObject({ _tag: 'State' })
    const kept = writtenStage([
      { at: ['c'], copy: held => ({ ...Object(held) }), check: (_, held) => Result.succeed(held) },
    ]).copy(start(1))
    expect(Result.isSuccess(kept) && kept.success).toEqual(start(1))
  })

  const lowered =
    (at: ReadonlyArray<string>, make: (x: Behind) => object): Side =>
    x => {
      const owners = [[Option.getOrThrow(portableCheck(checkOf(N))), at]] as const
      const given = make(x)
      const read = copied(owners, given)
      return read.ok
        ? written(owners, read.state, { ...Object(read.state) }, [at], given, read.copies)
        : read
    }

  it.each<readonly [string, ReadonlyArray<unknown>, Side]>([
    ['the root', [field('c')], lowered(['c'], x => x({ c: { n: 1 } }))],
    ['the place', [field('c')], lowered(['c'], x => ({ c: x({ n: 1 }) }))],
    [
      'a value on the way',
      [field('a'), field('b')],
      lowered(['a', 'b'], x => ({ a: x({ b: { n: 1 } }) })),
    ],
    [
      'a place two down',
      [field('a'), field('b')],
      lowered(['a', 'b'], x => ({ a: { b: x({ n: 1 }) } })),
    ],
    ['a list', ROW_OF_PROXY, lowered(['xs', '0'], x => ({ xs: x([{ n: 1 }]) }))],
    ['a row', [field('xs'), index(0)], lowered(['xs', '0'], x => ({ xs: [x({ n: 1 })] }))],
  ])('the lowered stages answer the same of %s', (_, at, side) => {
    expectRefused(side, 'State', at)
  })
})

describe('a state a Schema binds at the root, on every side', () => {
  const State = Schema.Struct({ c: N, m: Int })
  const Input = Schema.Struct({ m: Int, xs: Schema.Array(Int), o: Schema.Option(Int) })
  const SetM = Transition.make({
    state: State,
    input: Input,
    supplied: { s: Int },
    apply: ({ state, input, supplied }) => [
      Transition.set(state.m, supplied.s),
      Transition.set(state.c.n, input.m),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { SetM } })
  const compiled = Compile.transition(SetM)
  const compiledMachine = Compile.machine(machine)
  const start = () => ({ c: { n: 1 }, m: 0 })
  const input = () => ({ m: 1, xs: [1], o: Option.some(1) })

  type Parts = {
    readonly state: typeof State.Type
    readonly input: typeof Input.Type
    readonly supplied: { readonly s: number }
  }
  const parts = (over: Partial<Parts>): Parts => ({
    state: start(),
    input: input(),
    supplied: { s: 3 },
    ...over,
  })
  const sides: ReadonlyArray<readonly [string, (made: Parts) => unknown]> = [
    ['Transition.step', p => Transition.step(SetM, p.state, p.input, p.supplied)],
    [
      'Machine.dispatch',
      p =>
        Machine.dispatch(
          machine,
          p.state,
          { _tag: 'SetM', input: p.input },
          { supplied: p.supplied },
        ),
    ],
    ['the compiled step', p => compiled(p.state, p.input, p.supplied)],
    [
      'the compiled machine',
      p => compiledMachine(p.state, { _tag: 'SetM', input: p.input }, { supplied: p.supplied }),
    ],
  ]
  const places: ReadonlyArray<
    readonly [string, string, ReadonlyArray<unknown>, (x: Behind) => Partial<Parts>]
  > = [
    ['the state', 'State', [], x => ({ state: x(start()) })],
    ['a part of the state', 'State', [field('c')], x => ({ state: { c: x({ n: 1 }), m: 0 } })],
    ['the input', 'Input', [], x => ({ input: x(input()) })],
    ['a list in the input', 'Input', [field('xs')], x => ({ input: { ...input(), xs: x([1]) } })],
    [
      'an Option in the input',
      'Input',
      [field('o')],
      x => ({ input: { ...input(), o: x(Option.some(1)) } }),
    ],
    ['the supplied values', 'Supplied', [], x => ({ supplied: x({ s: 3 }) })],
  ]
  it.each(
    sides.flatMap(([side, run]) =>
      places.map(([place, stage, at, make]) => [side, place, stage, at, make, run] as const),
    ),
  )(
    '%s: a throw at any read of %s is refused at its stage',
    (_side, _place, stage, at, make, run) => {
      expectRefused(x => run(parts(make(x))), stage, at)
    },
  )

  const kind = 'a value whose reading throws'
  const suppliedUnread = { _tag: 'Unreadable', stage: 'Supplied', at: [], kind }
  /** Why each fault of the message is refused, by what is read of it: `supplied`, then its tag, then its input. */
  const ofMessage: Readonly<Record<Fault, ReadonlyArray<unknown>>> = {
    get: [],
    has: [suppliedUnread],
    getPrototypeOf: [],
    getOwnPropertyDescriptor: [
      { _tag: 'UnknownMessage', tag: '' },
      { _tag: 'Unreadable', stage: 'Input', at: [], kind },
    ],
    ownKeys: [],
    revoked: [suppliedUnread],
  }
  it.each<readonly [string, Side]>([
    [
      'Machine.dispatch',
      x =>
        Machine.dispatch(machine, start(), x({ _tag: 'SetM', input: input() } as const), {
          supplied: { s: 3 },
        }),
    ],
    [
      'the compiled machine',
      x =>
        compiledMachine(start(), x({ _tag: 'SetM', input: input() } as const), {
          supplied: { s: 3 },
        }),
    ],
  ])('%s: a throw at any read of the message is refused by what was read', (_side, side) => {
    for (const fault of faults) {
      expect({ fault, ...answers(side, fault) }).toEqual({
        fault,
        threw: ofMessage[fault],
        quiet: fault === 'revoked' ? [] : ['admitted'],
      })
    }
  })
})

describe("a fault that is not the caller's value's is thrown on", () => {
  const broken = () => {
    throw new Error('a fault of the check')
  }
  it('from the check State makes of its copy, and from the check of the next state', () => {
    const stage = writtenStage([{ at: ['c'], copy: held => held, check: broken }])
    expect(() => stage.copy({ c: { n: 1 } })).toThrow('a fault of the check')
    expect(() => stage.check({ c: { n: 1 } }, { c: { n: 2 } }, [])).toThrow('a fault of the check')
  })
})
