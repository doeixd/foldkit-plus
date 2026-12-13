/**
 * Row 233: a state is data, read once. An accessor anywhere in a state is
 * refused at its place before any part of it is read, by the oracle, the
 * step and the lowered check alike; a `Set` a check read must hold the same
 * once the check is done. Each case is a probe of the fourth soundness
 * review of the lowered `Written` check.
 */
import { Hash, HashMap, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyed } from '@doeixd/metakit/lowered'
import { checkOf } from '../src/checkOf.js'
import type { KeyedTable } from '../src/keyedTable.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Positive = Schema.Int.check(Schema.isGreaterThan(0))

/** The lowered check of `schema` on `after`, from `before`: its refusal, or undefined. */
const lowered = (schema: Schema.Top, before: unknown, after: unknown) =>
  written([[Option.getOrThrow(portableCheck(checkOf(schema))), []]], before, after, [])

/** `owner` with `key` a getter that counts its runs and runs `effect` once it is armed. */
const getter = (
  owner: object,
  key: string,
  value: unknown,
  effect: () => void,
): { armed: boolean; runs: number } => {
  const probe = { armed: false, runs: 0 }
  Object.defineProperty(owner, key, {
    configurable: true,
    enumerable: true,
    get() {
      probe.runs++
      if (probe.armed) effect()
      return value
    },
  })
  return probe
}

describe('a row read by a getter cannot change a row the check read (row 233, H2)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const Cart = Schema.Struct({ lines: Arr.keyed(Line, each => each.id), total: Schema.Int })

  it('a table built by hand around a row holding a getter', () => {
    const made = keyed('id', [{ id: 'a', qty: 1 }])
    const b = { id: 'b', qty: 1 }
    const c = { id: 'c', qty: 1 }
    const probe = getter(c, 'id', 'c', () => {
      b.qty = -1
    })
    probe.armed = true
    const tree = {
      leaf: true,
      ords: [0, 1, 2],
      keys: ['a', 'b', 'c'],
      rows: [{ id: 'a', qty: 1 }, b, c],
      size: 3,
    }
    const forged: KeyedTable = Reflect.construct(made.constructor, ['id', made.index, tree])
    const why = lowered(Cart, { lines: made, total: 0 }, { lines: forged, total: 0 })
    expect(why).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Selection', place: [] },
      at: [
        { _tag: 'Field', name: 'lines' },
        { _tag: 'Key', key: undefined },
        { _tag: 'Field', name: 'id' },
      ],
    })
    expect(probe.runs).toBe(0)
    expect(b.qty).toBe(1)
    expect(Result.isFailure(checkerOf(Cart)({ lines: Keyed.fromTable(forged), total: 0 }))).toBe(
      true,
    )
    expect(probe.runs).toBe(0)
  })

  it('a table a page made, whose first row does not seal, with a getter in a later row', () => {
    const Row = Schema.Struct({ id: Schema.String, qty: Positive, meta: Schema.Unknown })
    const State = Schema.Struct({ rows: Arr.keyed(Row, each => each.id) })
    const r1 = { id: 'b', qty: 1, meta: 0 }
    const r2 = { id: 'c', qty: 1, meta: 0 }
    const probe = getter(r2, 'id', 'c', () => {
      r1.qty = -1
    })
    const table = keyed('id', [{ id: 'a', qty: 1, meta: () => 0 }, r1, r2])
    probe.armed = true
    const runs = probe.runs
    expect(lowered(State, undefined, { rows: table })?._tag).toBe('Invalid')
    expect(probe.runs).toBe(runs)
    // Every row was sealed before any was read: the row the getter would change is frozen.
    expect(Object.isFrozen(r1)).toBe(true)
    expect(r1.qty).toBe(1)
  })
})

describe('a keyed list read whole is looked through row by row (row 233)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const State = Schema.Struct({
    lines: Arr.keyed(Line, each => each.id).check(Schema.isMinLength(1)),
    n: Schema.Int,
  })
  /** A row whose quantity reads 1 once, then holds -1 as data. */
  const turning = () => {
    const row = { id: 'a', qty: 1 }
    Object.defineProperty(row, 'qty', {
      configurable: true,
      enumerable: true,
      get() {
        Object.defineProperty(row, 'qty', { value: -1, writable: true, enumerable: true })
        return 1
      },
    })
    return row
  }

  it("by the step's check, whose list is held whole under a rule", () => {
    const lines = Keyed.make(State.fields.lines, [{ id: 'b', qty: 1 }, turning()])
    expect(Result.isFailure(stepCheckOf(State)(undefined, { lines, n: 0 }))).toBe(true)
  })

  it('by the lowered check', () => {
    const page = keyed('id', [{ id: 'b', qty: 1 }, turning()])
    expect(lowered(State, undefined, { lines: page, n: 0 })?._tag).toBe('Invalid')
  })
})

describe('an accessor is refused alike by the oracle, the step and the lowered check (row 233)', () => {
  const State = Schema.Struct({ u: Schema.Unknown, n: Schema.Int })
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })

  it('a getter inside a field read as anything, never run', () => {
    const inner = {}
    const probe = getter(inner, 'x', 1, () => {})
    const state = { u: { deep: [inner] }, n: 0 }
    const at = [
      { _tag: 'Field', name: 'u' },
      { _tag: 'Key', key: 'deep' },
      { _tag: 'Index', index: 0 },
      { _tag: 'Key', key: 'x' },
    ]
    const oracle = checkerOf(State)(state)
    expect(
      Result.isFailure(oracle) && oracle.failure._tag === 'Invalid' && oracle.failure.at,
    ).toEqual(at)
    const stepped = Transition.step(SetN, state, { n: 1 })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
    expect(lowered(State, undefined, state)).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Selection', place: [] },
      at,
    })
    expect(probe.runs).toBe(0)
  })
})

describe('a set read before a proxy changed it refuses the state (row 233, H3)', () => {
  const State = Schema.Struct({ tags: Sets.of(Schema.Int), p: Schema.Struct({ x: Schema.Int }) })
  /** A state whose struct's read of `x` adds an element the Schema refuses to its set, once. */
  const trapped = () => {
    const tags = new Set([1])
    let armed = true
    const p = new Proxy(Object.freeze({ x: 1 }), {
      get: (target, key, receiver) => {
        if (armed && key === 'x') {
          armed = false
          tags.add(1.5)
        }
        return Reflect.get(target, key, receiver)
      },
    })
    return { tags, p }
  }

  it("by the lowered check, the oracle and the step's check", () => {
    expect(lowered(State, undefined, trapped())?._tag).toBe('Invalid')
    expect(Result.isFailure(checkerOf(State)(trapped()))).toBe(true)
    expect(Result.isFailure(stepCheckOf(State)(undefined, trapped()))).toBe(true)
  })

  it('a set a proxy empties of a failing element before it is read, and fills again after, is read as the check first saw it', () => {
    // Under a union the struct is read whole, so the set is looked at before either proxy is read.
    const Three = Schema.Union([
      Schema.Struct({
        p: Schema.Struct({ x: Schema.Int }),
        tags: Sets.of(Schema.Int),
        q: Schema.Struct({ x: Schema.Int }),
      }),
      Schema.Null,
    ])
    const tags = new Set([1, 1.5])
    const reading = (effect: () => void) =>
      new Proxy(Object.freeze({ x: 1 }), {
        get: (target, key, receiver) => {
          if (key === 'x') effect()
          return Reflect.get(target, key, receiver)
        },
      })
    const state = {
      p: reading(() => tags.delete(1.5)),
      tags,
      q: reading(() => tags.add(1.5)),
    }
    expect(lowered(Three, undefined, state)?._tag).toBe('Invalid')
  })

  it('a set that holds the same once the check is done is read as it was', () => {
    expect(lowered(State, undefined, { tags: new Set([1]), p: { x: 1 } })).toBeUndefined()
  })
})

/** The place of a refusal by the oracle, the step's check and the lowered one (where the Schema has a plain form), in that order. */
const places = (schema: Schema.Top, state: unknown) => {
  const at = (outcome: Result.Result<void, { readonly _tag: string }>) =>
    Result.isFailure(outcome) && 'at' in outcome.failure ? outcome.failure.at : 'admitted'
  return [
    at(checkerOf(schema)(state)),
    at(stepCheckOf(schema)(undefined, state)),
    ...Option.toArray(
      Option.map(portableCheck(checkOf(schema)), check => {
        const why = written([[check, []]], undefined, state, [])
        return why !== undefined && 'at' in why ? why.at : 'admitted'
      }),
    ),
  ]
}

const Anything = Schema.Struct({ u: Schema.Unknown, n: Schema.Int })

describe('a check reads a state that cannot change while it is read (row 239)', () => {
  it('the oracle freezes what it reads, an instance of a class and an Option included', () => {
    class Box extends Schema.Class<Box>('Box239')({ n: Positive }) {}
    const State = Schema.Struct({
      o: Schema.Option(Positive),
      c: Box,
      p: Schema.Struct({ x: Schema.Int }),
    })
    const state = { o: Option.some(1), c: new Box({ n: 1 }), p: { x: 1 } }
    expect(Result.isSuccess(checkerOf(State)(state))).toBe(true)
    expect([state, state.o, state.c, state.p].every(each => Object.isFrozen(each))).toBe(true)
  })

  /** A state whose struct's read of `x` runs `effect`, as a proxy's trap may. */
  const reading = <A>(held: A, effect: () => void) => ({
    held,
    p: new Proxy(Object.freeze({ x: 1 }), {
      get: (target, key, receiver) => {
        if (key === 'x') effect()
        return Reflect.get(target, key, receiver)
      },
    }),
  })
  const after = <S extends Schema.Top>(held: S) =>
    Schema.Struct({ held, p: Schema.Struct({ x: Schema.Int }) })

  it('a Date changed by code that runs during the check refuses the state', () => {
    const State = after(Schema.Date.check(Schema.isGreaterThanDate(new Date(0))))
    const d = new Date(1000)
    expect(Result.isFailure(checkerOf(State)(reading(d, () => d.setTime(-1000))))).toBe(true)
    d.setTime(1000)
    expect(
      Result.isFailure(
        stepCheckOf(State)(
          undefined,
          reading(d, () => d.setTime(-1000)),
        ),
      ),
    ).toBe(true)
  })

  it("a typed array's bytes changed by code that runs during the check refuse the state", () => {
    const State = after(
      Schema.Uint8Array.check(Schema.makeFilter(bytes => (bytes[0] === 1 ? undefined : 'not one'))),
    )
    const bytes = new Uint8Array([1])
    expect(Result.isFailure(checkerOf(State)(reading(bytes, () => (bytes[0] = 0))))).toBe(true)
    bytes[0] = 1
    expect(Result.isSuccess(checkerOf(State)(reading(bytes, () => {})))).toBe(true)
  })

  it('an Effect HashMap is read through its entries and never frozen, so it still hashes', () => {
    const State = Schema.Struct({ h: Schema.HashMap(Schema.String, Positive) })
    const h = HashMap.make(['a', 1], ['b', 2])
    expect(Result.isSuccess(stepCheckOf(State)(undefined, { h }))).toBe(true)
    expect(Result.isSuccess(checkerOf(State)({ h }))).toBe(true)
    expect(Object.isFrozen(h)).toBe(false)
    expect(typeof Hash.hash(h)).toBe('number')
    const at = [Path.Segment.Field({ name: 'h' })]
    expect(places(State, { h: HashMap.make(['a', -1]) })).toEqual([at, at])
  })
})

describe('a keyed list read whole has its rows frozen before any is read (row 239)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const Lines = Arr.keyed(Line, each => each.id)
  // Under a union a struct is read whole, its list's rows with it, before its proxy is read.
  const State = Schema.Union([
    Schema.Struct({ lines: Lines, p: Schema.Struct({ x: Schema.Int }) }),
    Schema.Null,
  ])
  const spoiling = (row: { qty: number }) =>
    new Proxy(Object.freeze({ x: 1 }), {
      get: (target, key, receiver) => {
        if (key === 'x') Reflect.set(row, 'qty', -1)
        return Reflect.get(target, key, receiver)
      },
    })

  it("by the step's check and the oracle", () => {
    for (const check of [
      checkerOf(State),
      (state: unknown) => stepCheckOf(State)(undefined, state),
    ]) {
      const row = { id: 'a', qty: 1 }
      expect(Result.isSuccess(check({ lines: Keyed.make(Lines, [row]), p: spoiling(row) }))).toBe(
        true,
      )
      expect(row.qty).toBe(1)
    }
  })

  it('by the lowered check', () => {
    const row = { id: 'a', qty: 1 }
    expect(
      lowered(State, undefined, { lines: keyed('id', [row]), p: spoiling(row) }),
    ).toBeUndefined()
    expect(row.qty).toBe(1)
  })
})

describe('a declared field held only by inheritance is refused as an accessor, never run (row 239, H-1b)', () => {
  const Item = Schema.Struct({ qty: Positive })

  it("a Schema.Class instance whose field is its prototype's getter", () => {
    class Line extends Schema.Class<Line>('Line239')({ qty: Positive }) {}
    let runs = 0
    class Turning extends Line {
      override get qty(): number {
        runs++
        return 1
      }
    }
    const State = Schema.Struct({ c: Line, n: Schema.Int })
    const state = { c: Object.create(Turning.prototype) as Line, n: 0 }
    const at = [Path.Segment.Field({ name: 'c' }), Path.Segment.Field({ name: 'qty' })]
    expect(places(State, state)).toEqual([at, at])
    const SetN = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    expect(Result.isFailure(Transition.step(SetN, state, { n: 1 }))).toBe(true)
    expect(runs).toBe(0)
  })

  it('a struct read from an object that inherits its field, a data property or a getter', () => {
    const State = Schema.Struct({ i: Item })
    const at = [
      { _tag: 'Field', name: 'i' },
      { _tag: 'Field', name: 'qty' },
    ]
    let runs = 0
    const getter = Object.defineProperty({}, 'qty', { get: () => (runs++, 1) })
    for (const proto of [{ qty: 1 }, getter]) {
      const shown = places(State, { i: Object.create(proto) })
      expect(JSON.parse(JSON.stringify(shown))).toEqual([at, at, at])
    }
    expect(runs).toBe(0)
  })

  it('a keyed row that inherits its field, by the step and the lowered check', () => {
    const Line = Schema.Struct({ id: Schema.String, qty: Positive })
    const State = Schema.Struct({ lines: Arr.keyed(Line, each => each.id) })
    let runs = 0
    const row = () =>
      Object.assign(Object.create(Object.defineProperty({}, 'qty', { get: () => (runs++, 1) })), {
        id: 'a',
      })
    const step = stepCheckOf(State)(undefined, { lines: Keyed.make(State.fields.lines, [row()]) })
    expect(Result.isFailure(step)).toBe(true)
    expect(lowered(State, undefined, { lines: keyed('id', [row()]) })?._tag).toBe('Invalid')
    expect(runs).toBe(0)
  })

  it('a field named as an `Object.prototype` member is not read through the prototype, so it is absent', () => {
    const State = Schema.Struct({
      i: Schema.Struct({ toString: Schema.optionalKey(Schema.Unknown) }),
    })
    expect(places(State, { i: {} })).toEqual(['admitted', 'admitted', 'admitted'])
  })
})

describe('a Set or a Map holds its members only (row 239, the Low)', () => {
  it.each([
    ['a Set', () => new Set([1])],
    ['a Map', () => new Map([[1, 1]])],
  ] as const)('an own property of %s, a getter or data, is refused at its key', (_, make) => {
    for (const descriptor of [
      { get: () => 1, enumerable: true },
      { value: 1, enumerable: true },
    ]) {
      const held = Object.defineProperty(make(), 'g', descriptor)
      const shown = JSON.parse(JSON.stringify(places(Anything, { u: held, n: 0 })))
      const at = [
        { _tag: 'Field', name: 'u' },
        { _tag: 'Key', key: 'g' },
      ]
      expect(shown).toEqual([at, at, at])
    }
  })
})

describe('the lowered check refuses a Redacted, whose value it cannot read (row 239, H-2)', () => {
  it('a getter a Redacted hides is refused by all three, never run', () => {
    let runs = 0
    const inner = Object.defineProperty({}, 'g', { enumerable: true, get: () => (runs++, 1) })
    const shown = JSON.parse(JSON.stringify(places(Anything, { u: Redacted.make(inner), n: 1 })))
    const deep = [
      { _tag: 'Field', name: 'u' },
      { _tag: 'Key', key: 'g' },
    ]
    expect(shown).toEqual([deep, deep, [{ _tag: 'Field', name: 'u' }]])
    expect(runs).toBe(0)
  })

  it('a Redacted of data is refused at its place on the lowered side, which a page never holds', () => {
    expect(places(Anything, { u: Redacted.make({ q: 1 }), n: 1 })).toEqual([
      'admitted',
      'admitted',
      [{ _tag: 'Field', name: 'u' }],
    ])
  })
})

describe('a step from the state a step left reads it as it was (row 239, probe b)', () => {
  it('a later trap that changes an Option the step read is refused', () => {
    const State = Schema.Struct({
      v: Schema.Option(Positive),
      p: Schema.Struct({ x: Schema.Int }),
      n: Schema.Int,
    })
    const SetN = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    for (let k = 1; k <= 40; k++) {
      const v = Option.some(1)
      const first = Transition.step(SetN, { v, p: { x: 1 }, n: 0 }, { n: 1 })
      if (Result.isFailure(first)) throw new Error('the first step was refused')
      let hits = 0
      const p = new Proxy(Object.freeze({ x: 1 }), {
        get: (target, key, receiver) => {
          if (++hits === k) Reflect.set(v, 'value', -1)
          return Reflect.get(target, key, receiver)
        },
      })
      const next = Transition.step(SetN, { ...first.success.state, p }, { n: 2 })
      if (Result.isSuccess(next))
        expect(Result.isSuccess(checkerOf(State)(next.success.state))).toBe(true)
      expect(Option.getOrThrow(v)).toBe(1)
    }
  })
})
