/**
 * Rows 233, 239 and 240: a state is data, read once. A check reads a copy it
 * made of the caller's value, each part once (`stateCopy.ts`), and the copy
 * is the state: an accessor anywhere in it is refused at its place, never
 * run, by the oracle, the step and the lowered check alike, and what code
 * that runs during the read (a proxy's trap) does to the caller's value
 * afterwards reaches no state. Each case is a probe of a soundness review of
 * the `Written` check.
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
const lowered = (schema: Schema.Top, before: unknown, after: unknown) => {
  const checked = written(
    [[Option.getOrThrow(portableCheck(checkOf(schema))), []]],
    before,
    after,
    [],
  )
  return checked.ok ? undefined : checked.why
}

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

  it('a table a page made, whose first row holds a function, with a getter in a later row', () => {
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
    // A function is no value a copy rebuilds: refused at its place, named, before a later row is read.
    expect(lowered(State, undefined, { rows: table })).toEqual({
      _tag: 'Unreadable',
      stage: 'Written',
      at: [
        { _tag: 'Field', name: 'rows' },
        { _tag: 'Key', key: 'a' },
        { _tag: 'Field', name: 'meta' },
      ],
      kind: 'a function',
    })
    expect(probe.runs).toBe(runs)
    expect(Object.isFrozen(r1)).toBe(false)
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

/** A frozen struct `{ x: 1 }` whose own `x`, read by its descriptor, runs `effect` first: a proxy's trap. */
const reading = (effect: () => void) =>
  new Proxy(Object.freeze({ x: 1 }), {
    getOwnPropertyDescriptor: (target, key) => {
      if (key === 'x') effect()
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })

describe('a set a proxy changes after it was read is the copy it was (rows 233 H3, 240)', () => {
  const State = Schema.Struct({ tags: Sets.of(Schema.Int), p: Schema.Struct({ x: Schema.Int }) })
  /** A state whose struct's read of `x` adds an element the Schema refuses to its set, once. */
  const trapped = () => {
    const tags = new Set([1])
    return { tags, p: reading(() => tags.add(1.5)) }
  }

  it("the lowered check, the oracle and the step's check admit the copy they read, which the trap never reaches", () => {
    const copies: Array<unknown> = []
    const lowerChecked = written(
      [[Option.getOrThrow(portableCheck(checkOf(State))), []]],
      undefined,
      trapped(),
      [],
    )
    if (lowerChecked.ok) copies.push(lowerChecked.state)
    for (const checked of [checkerOf(State)(trapped()), stepCheckOf(State)(undefined, trapped())]) {
      if (Result.isSuccess(checked)) copies.push(checked.success)
    }
    expect(copies).toHaveLength(3)
    for (const copy of copies) {
      expect(copy).toEqual({ tags: new Set([1]), p: { x: 1 } })
      expect(Result.isSuccess(checkerOf(State)(copy))).toBe(true)
    }
  })

  it('a set a proxy empties of a failing element before it is read, and fills again after, is the copy read between', () => {
    const Three = Schema.Union([
      Schema.Struct({
        p: Schema.Struct({ x: Schema.Int }),
        tags: Sets.of(Schema.Int),
        q: Schema.Struct({ x: Schema.Int }),
      }),
      Schema.Null,
    ])
    const tags = new Set([1, 1.5])
    const state = {
      p: reading(() => tags.delete(1.5)),
      tags,
      q: reading(() => tags.add(1.5)),
    }
    const check = Option.getOrThrow(portableCheck(checkOf(Three)))
    const checked = written([[check, []]], undefined, state, [])
    expect(checked.ok && checked.state).toEqual({ p: { x: 1 }, tags: new Set([1]), q: { x: 1 } })
    expect(tags).toEqual(new Set([1, 1.5]))
  })

  it('a set read as it is holds what it held', () => {
    expect(lowered(State, undefined, { tags: new Set([1]), p: { x: 1 } })).toBeUndefined()
  })
})

/** The place of a refusal by the oracle, the step's check and the lowered one (where the Schema has a plain form), in that order. */
const places = (schema: Schema.Top, state: unknown) => {
  const at = (outcome: Result.Result<unknown, { readonly _tag: string }>) =>
    Result.isFailure(outcome) && 'at' in outcome.failure ? outcome.failure.at : 'admitted'
  return [
    at(checkerOf(schema)(state)),
    at(stepCheckOf(schema)(undefined, state)),
    ...Option.toArray(
      Option.map(portableCheck(checkOf(schema)), check => {
        const checked = written([[check, []]], undefined, state, [])
        return !checked.ok && 'at' in checked.why ? checked.why.at : 'admitted'
      }),
    ),
  ]
}

const Anything = Schema.Struct({ u: Schema.Unknown, n: Schema.Int })

describe('a check reads a copy it made, which nothing else reaches (rows 239, 240)', () => {
  it("the oracle neither freezes nor changes the caller's value: it gives a copy, a class instance and an Option rebuilt", () => {
    class Box extends Schema.Class<Box>('Box239')({ n: Positive }) {}
    const State = Schema.Struct({
      o: Schema.Option(Positive),
      c: Box,
      p: Schema.Struct({ x: Schema.Int }),
    })
    const state = { o: Option.some(1), c: new Box({ n: 1 }), p: { x: 1 } }
    const checked = checkerOf(State)(state)
    if (Result.isFailure(checked)) throw new Error('the oracle refused')
    expect([state, state.o, state.c, state.p].some(each => Object.isFrozen(each))).toBe(false)
    const copy = checked.success as typeof state
    expect([copy === state, copy.o === state.o, copy.c === state.c, copy.p === state.p]).toEqual([
      false,
      false,
      false,
      false,
    ])
    expect(copy.c).toBeInstanceOf(Box)
    expect(Option.getOrThrow(copy.o)).toBe(1)
  })

  /** A state whose struct's read of `x` runs `effect` after `held` was read, as a proxy's trap may. */
  const holding = <A>(held: A, effect: () => void) => ({ held, p: reading(effect) })
  const after = <S extends Schema.Top>(held: S) =>
    Schema.Struct({ held, p: Schema.Struct({ x: Schema.Int }) })

  it('a Date changed by code that runs during the check: the copy holds the time read once', () => {
    const State = after(Schema.Date.check(Schema.isGreaterThanDate(new Date(0))))
    const d = new Date(1000)
    for (const check of [checkerOf(State), (v: unknown) => stepCheckOf(State)(undefined, v)]) {
      d.setTime(1000)
      const checked = check(holding(d, () => d.setTime(-1000)))
      if (Result.isFailure(checked)) throw new Error('the check refused')
      const copy = checked.success as { readonly held: Date }
      expect([copy.held.getTime(), d.getTime()]).toEqual([1000, -1000])
    }
  })

  it("a typed array's bytes changed by code that runs during the check: the copy holds the bytes read once", () => {
    const State = after(
      Schema.Uint8Array.check(Schema.makeFilter(bytes => (bytes[0] === 1 ? undefined : 'not one'))),
    )
    const bytes = new Uint8Array([1])
    const checked = checkerOf(State)(holding(bytes, () => (bytes[0] = 0)))
    if (Result.isFailure(checked)) throw new Error('the oracle refused')
    expect((checked.success as { readonly held: Uint8Array }).held[0]).toBe(1)
    expect(Result.isFailure(checkerOf(State)(holding(bytes, () => {})))).toBe(true)
  })

  it('an Effect HashMap is refused at its place, named, and never frozen, so it still hashes', () => {
    const State = Schema.Struct({ h: Schema.HashMap(Schema.String, Positive) })
    const h = HashMap.make(['a', 1], ['b', 2])
    const at = [Path.Segment.Field({ name: 'h' })]
    expect(places(State, { h })).toEqual([at, at])
    expect(Object.isFrozen(h)).toBe(false)
    expect(typeof Hash.hash(h)).toBe('number')
  })
})

describe('a keyed list read whole: its rows are copied before a later part is read (rows 239, 240)', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Positive })
  const Lines = Arr.keyed(Line, each => each.id)
  // Under a union a struct is read whole, its list's rows with it, before its proxy is read.
  const State = Schema.Union([
    Schema.Struct({ lines: Lines, p: Schema.Struct({ x: Schema.Int }) }),
    Schema.Null,
  ])
  const spoiling = (row: { qty: number }) => reading(() => Reflect.set(row, 'qty', -1))

  it("by the step's check and the oracle", () => {
    for (const check of [
      checkerOf(State),
      (state: unknown) => stepCheckOf(State)(undefined, state),
    ]) {
      const row = { id: 'a', qty: 1 }
      const checked = check({ lines: Keyed.make(Lines, [row]), p: spoiling(row) })
      if (Result.isFailure(checked)) throw new Error('the check refused')
      const copy = checked.success as { readonly lines: Keyed.Keyed<{ readonly qty: number }> }
      expect([Option.getOrThrow(copy.lines.get('a')).qty, row.qty]).toEqual([1, -1])
    }
  })

  it('by the lowered check', () => {
    const row = { id: 'a', qty: 1 }
    expect(
      lowered(State, undefined, { lines: keyed('id', [row]), p: spoiling(row) }),
    ).toBeUndefined()
    expect(row.qty).toBe(-1)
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
    // A subclass's instance at its base class's place is refused there, before any field is read (row 243).
    const at = [Path.Segment.Field({ name: 'c' })]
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
  it("a later trap that changes the caller's Option never reaches the state", () => {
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
      // The trap changed the caller's Option; the state holds the copy the first step made.
      expect(Option.getOrThrow(first.success.state.v)).toBe(1)
    }
  })
})
