/**
 * Row 245: a check is refused where a built-in it calls was replaced while
 * it ran (`platformWatch.ts`). Which built-ins those are is measured, not
 * listed by hand: every method and getter of the platform's intrinsics, and
 * every global constructor and namespace, is wrapped to count its calls, a
 * check of every kind runs (the interpreter's step, `stepCheckOf`, the
 * oracle, the lowered check; values that pass and values that fail; a rule
 * over many operators), and each built-in it called must be one a frame
 * watches, named as the refusal names it.
 */
import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Sets, Str, Time, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { trustMarks, watchEnd, watchStart } from '../src/platformWatch.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

/** A property of an intrinsic: its owner's name, the owner, the key, and whether it is an accessor. */
interface Place {
  readonly owner: string
  readonly holder: object
  readonly key: PropertyKey
  readonly accessor: boolean
}

const nameOf = ({ owner, key }: Place): string =>
  typeof key === 'symbol' ? `${owner}[${key.description}]` : `${owner}.${key}`

/** The platform's intrinsics, each named as the frame names it. */
const intrinsics = (): ReadonlyArray<readonly [string, object]> => {
  const found: Array<readonly [string, object]> = []
  const seen = new Set<object>()
  const take = (name: string, value: unknown) => {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return
    if (seen.has(value)) return
    seen.add(value)
    found.push([name, value])
  }
  for (const key of Reflect.ownKeys(globalThis)) {
    if (typeof key !== 'string' || !/^[A-Z]/.test(key)) continue
    const value: unknown = Object.getOwnPropertyDescriptor(globalThis, key)?.value
    if (typeof value === 'function') {
      take(key, value)
      take(`${key}.prototype`, (value as { prototype?: unknown }).prototype)
    } else if (['Math', 'JSON', 'Reflect'].includes(key)) take(key, value)
  }
  take('globalThis', globalThis)
  const proto = (value: unknown) => Object.getPrototypeOf(value)
  take('%ArrayIteratorPrototype%', proto([][Symbol.iterator]()))
  take('%IteratorPrototype%', proto(proto([][Symbol.iterator]())))
  take('%SetIteratorPrototype%', proto(new Set().values()))
  take('%MapIteratorPrototype%', proto(new Map().entries()))
  take('%StringIteratorPrototype%', proto(''[Symbol.iterator]()))
  take('%RegExpStringIteratorPrototype%', proto('a'.matchAll(/a/g)))
  take('%GeneratorPrototype%', proto(proto((function* () {})())))
  take('%TypedArray%', proto(Uint8Array))
  take('%TypedArray%.prototype', proto(Uint8Array.prototype))
  return found
}

/** The places `run` calls or reads: every method and getter of an intrinsic, and every global it reads by name. */
const measured = (run: () => void): ReadonlyArray<Place> => {
  const apply = Reflect.apply
  const define = Object.defineProperty
  const places: Array<Place> = []
  const counts: Array<number> = []
  const undo: Array<() => void> = []
  let counting = false
  const count = (at: number) => {
    if (counting) counts[at]!++
  }
  for (const [owner, holder] of intrinsics()) {
    for (const key of Reflect.ownKeys(holder)) {
      const found = Object.getOwnPropertyDescriptor(holder, key)
      if (found === undefined || found.configurable !== true) continue
      const at = places.length
      if ('value' in found && holder === globalThis) {
        if (typeof key !== 'string' || !/^[A-Za-z]/.test(key)) continue
        const held: unknown = found.value
        places.push({ owner: 'globalThis', holder, key, accessor: false })
        define(holder, key, {
          configurable: true,
          get: () => (count(at), held),
          set: (value: unknown) => define(holder, key, { ...found, value }),
        })
      } else if ('value' in found && typeof found.value === 'function') {
        const method: Function = found.value
        // A constructor is called with `new`, which a wrapper would not forward; its statics are wrapped on it.
        if (Object.hasOwn(method, 'prototype')) continue
        places.push({ owner, holder, key, accessor: false })
        define(holder, key, {
          ...found,
          value: function (this: unknown, ...args: Array<unknown>) {
            count(at)
            return apply(method, this, args)
          },
        })
      } else if (typeof found.get === 'function') {
        const getter = found.get
        places.push({ owner, holder, key, accessor: true })
        define(holder, key, {
          ...found,
          get: function (this: unknown) {
            count(at)
            return apply(getter, this, [])
          },
        })
      } else continue
      counts[at] = 0
      undo.push(() => define(holder, key, found))
    }
  }
  try {
    counting = true
    run()
  } finally {
    counting = false
    for (const each of undo) each()
  }
  return places.filter((_, at) => counts[at]! > 0)
}

const Int = Schema.Int

/** Every check over a state of every kind, values that pass and values that fail. */
const everyCheck = (): (() => void) => {
  class Point extends Schema.Class<Point>('Point')({ x: Int, y: Int }) {}
  class Oops extends Schema.TaggedError<Oops>()('Oops', { why: Schema.String }) {}
  const Row = Schema.Struct({ a: Int, b: Int, n: Int, t: Text.schema })
  const ByPair = Arr.keyed(
    Row,
    Key.by(row => [row.a, row.b]),
  )
  const ByStruct = Arr.keyed(
    Row,
    Key.by(row => ({ a: row.a, b: row.b })),
  )
  const Plain = Arr.keyed(Schema.Struct({ id: Int, name: Text.wellFormed }), row => row.id)
  const Named = Schema.Struct({ name: Schema.String }).pipe(
    Expr.refine(s => Str.startsWith(s.name, 'a')),
  )
  const Union = Schema.Union([
    Schema.Struct({ k: Schema.Literal('a'), v: Int }),
    Schema.Struct({ k: Schema.Literal('b'), v: Schema.String }),
  ])
  const Pattern = Schema.String.check(Schema.isMinLength(1), Schema.isPattern(/^[a-z]+$/))
  const State = Schema.Struct({
    n: Int,
    s: Pattern,
    t: Text.schema,
    w: Text.wellFormed,
    lit: Schema.Literals(['x', 'y']),
    u: Union,
    arr: Schema.Array(Int).check(Schema.isMinLength(1)),
    tup: Schema.Tuple([Int, Schema.String]),
    opt: Schema.Option(Int),
    set: Sets.of(Int),
    rec: Schema.Record(Schema.String, Int),
    map: Schema.ReadonlyMap(Schema.String, Int),
    pt: Point,
    err: Oops,
    red: Schema.Redacted(Schema.String),
    named: Named,
    pair: ByPair,
    st: ByStruct,
    plain: Plain,
    d: Schema.Date,
    big: Schema.BigInt,
    maybe: Schema.optional(Int),
    nul: Schema.NullOr(Int),
  })
  const value = () => ({
    n: 1,
    s: 'abc',
    t: 'ok',
    w: 'ok',
    lit: 'x' as const,
    u: { k: 'a' as const, v: 1 },
    arr: [1, 2],
    tup: [1, 'x'] as const,
    opt: Option.some(1),
    set: new Set([1, 2]),
    rec: { a: 1 },
    map: new Map([['a', 1]]),
    pt: new Point({ x: 1, y: 2 }),
    err: new Oops({ why: 'w' }),
    red: Redacted.make('secret'),
    named: { name: 'abc' },
    pair: Keyed.make(ByPair, [
      { a: 1, b: 1, n: 0, t: 'x' },
      { a: 1, b: 2, n: 0, t: 'y' },
    ]),
    st: Keyed.make(ByStruct, [{ a: 1, b: 1, n: 0, t: 'x' }]),
    plain: Keyed.make(Plain, [
      { id: 1, name: 'x' },
      { id: 2, name: 'y' },
    ]),
    d: new Date(0),
    big: 1n,
    nul: null,
  })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int, t: Text.schema }),
    apply: ({ state, input }) => [
      Transition.set(state.n, input.n),
      Transition.set(state.t, input.t),
    ],
  })
  const Rename = Transition.make({
    state: State,
    input: Schema.Struct({ id: Int, name: Text.wellFormed }),
    apply: ({ state, input }) => [
      Transition.patch(state.plain, input.id, () => ({ name: input.name })),
    ],
  })
  // A rule over many operators, so the evaluator's built-ins are measured too.
  const Many = Schema.Struct({
    s: Schema.String,
    a: Int,
    b: Int,
    xs: Schema.Array(Int),
    set: Sets.of(Int),
    d: Int,
    o: Schema.Option(Int),
  })
  const Wide = Many.pipe(
    Expr.refine(r => Bool.and(Str.startsWith(r.s, 'a'), Str.endsWith(r.s, 'z'))),
    Expr.refine(r => Bool.and(Str.contains(r.s, 'b'), Bool.not(Str.isEmpty(r.s)))),
    Expr.refine(r => Eq.is(Str.lowerAscii(r.s), Str.lowerAscii(Str.upperAscii(r.s)))),
    Expr.refine(r => Ord.gte(Str.len(Str.concat(Str.trim(r.s), 'x')), 1)),
    Expr.refine(r => Str.lt(r.s, 'zzzz')),
    Expr.refine(r =>
      Ord.lte(
        Num.abs(Num.neg(r.a)),
        Num.max(r.b, Num.min(r.a, Num.add(r.b, Num.mul(r.a, Num.sub(r.b, 1))))),
      ),
    ),
    Expr.refine(r => Ord.between(Num.clamp(r.a, 0, 9), 0, 9)),
    Expr.refine(r => Bool.and(Eq.in(r.a, [1, 2, 3]), Eq.among(r.b, [1, 2, 3]))),
    Expr.refine(r =>
      Bool.and(
        Arr.any(r.xs, x => Ord.gt(x, 0)),
        Arr.every(r.xs, x => Ord.gt(x, 0)),
      ),
    ),
    Expr.refine(r =>
      Ord.gte(
        Arr.count(r.xs, x => Ord.gt(x, 0)),
        1,
      ),
    ),
    Expr.refine(r => Bool.and(Arr.has(r.xs, 1), Bool.not(Arr.isEmpty(r.xs)))),
    Expr.refine(r =>
      Bool.and(
        Sets.has(r.set, 1),
        Sets.subset(Sets.intersect(r.set, r.set), Sets.union(r.set, r.set)),
      ),
    ),
    Expr.refine(r => Opt.isSome(r.o)),
    Expr.refine(r =>
      Bool.and(
        Ord.gte(Time.daysBetween(r.d, Time.addDays(r.d, 3)), 0),
        Ord.gte(Time.startOfMonth(r.d), 0),
      ),
    ),
  )
  const WideState = Schema.Struct({ w: Wide, n: Int })
  const wide = () => ({
    w: { s: 'abz', a: 1, b: 2, xs: [1, 2], set: new Set([1]), d: 19000, o: Option.some(1) },
    n: 0,
  })
  const SetS = Transition.make({
    state: WideState,
    input: Schema.Struct({ s: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.w.s, input.s)],
  })
  const Flat = Schema.Struct({
    n: Int,
    s: Pattern,
    t: Text.schema,
    lit: Schema.Literals(['x', 'y']),
    arr: Schema.Array(Int),
    opt: Schema.Option(Int),
    set: Sets.of(Int),
    plain: Plain,
    pair: ByPair,
    u: Union,
  })
  const portable = Option.getOrThrow(portableCheck(checkOf(Flat)))
  const flat = () => ({
    n: 1,
    s: 'abc',
    t: 'ok',
    lit: 'x',
    arr: [1],
    opt: { _tag: 'Some', value: 1 },
    set: new Set([1]),
    plain: Keyed.make(Plain, [{ id: 1, name: 'x' }]),
    pair: Keyed.make(ByPair, [
      { a: 1, b: 1, n: 0, t: 'x' },
      { a: 1, b: 2, n: 0, t: 'y' },
    ]),
    u: { k: 'b', v: 's' },
  })
  // Each check reads a value no check read before, so each copies and checks it whole.
  const given = [value(), value(), value()] as const
  const wides = [wide(), wide(), wide()] as const
  const flatValue = flat()
  const bad = { ...value(), t: 'a\u0000b', named: { name: 'zzz' }, s: 'ABC', arr: [] }
  const first = Result.getOrThrow(Transition.step(T, value(), { n: 2, t: 'ok' })).state
  const lowered = written([[portable, []]], undefined, flat(), [['n']])
  if (!lowered.ok) throw new Error('the lowered check refused a valid state')
  return () => {
    Transition.step(T, given[0], { n: 2, t: 'ok2' })
    Transition.step(T, first, { n: 3, t: 'a\u0000' })
    Transition.step(Rename, first, { id: 1, name: 'z' })
    Transition.step(Rename, first, { id: 1, name: '\ud800' })
    stepCheckOf(State)(undefined, given[1])
    stepCheckOf(State)(first, { ...first, n: 9 })
    stepCheckOf(State)(first, bad)
    checkerOf(State)(given[2])
    checkerOf(State)(bad)
    checkerOf(WideState)(wides[0])
    Transition.step(SetS, wides[1], { s: 'abbz' })
    Transition.step(SetS, wides[2], { s: 'q' })
    written([[portable, []]], undefined, flatValue, [['n']])
    written([[portable, []]], lowered.state, { ...(lowered.state as object), n: 2 }, [['n']])
    written([[portable, []]], lowered.state, { ...(lowered.state as object), t: 'a\u0000' }, [
      ['t'],
    ])
  }
}

// Captured: while a global is replaced, only these run.
const define = Object.defineProperty
const apply = Reflect.apply

/** `place` and a replacement for it that calls it: what a polyfill or a trap would install. */
const swap = (place: Place) => {
  const found = Object.getOwnPropertyDescriptor(place.holder, place.key)!
  const held: unknown = found.value
  const replacement: PropertyDescriptor = place.accessor
    ? { ...found, get: () => apply(found.get!, place.holder, []) }
    : {
        ...found,
        value:
          typeof held === 'function'
            ? (...args: Array<unknown>) => apply(held, undefined, args)
            : Object.create(held as object),
      }
  return { found, replacement }
}

describe('a check is refused where a built-in it calls is replaced while it runs', () => {
  const called = measured(everyCheck())

  it('the checks call some built-ins live, Effect’s parse and the evaluator among them', () => {
    expect(called.map(nameOf)).toEqual(
      expect.arrayContaining([
        'Array.prototype.map',
        'String.prototype.startsWith',
        'Array.isArray',
        'globalThis.Array',
      ]),
    )
  })

  it.each(called.map(place => [nameOf(place), place] as const))(
    '%s is watched, and named when it is replaced',
    (name, place) => {
      const { found, replacement } = swap(place)
      const frame = watchStart()
      let changed: string | undefined
      try {
        define(place.holder, place.key, replacement)
      } finally {
        changed = watchEnd(frame)
        define(place.holder, place.key, found)
      }
      expect(changed).toBe(name)
    },
  )

  it('a value is kept as trusted only on the platform MetaKit loaded on', () => {
    const place = called.find(each => nameOf(each) === 'Array.prototype.map')!
    const { found, replacement } = swap(place)
    const trust = trustMarks()
    const [loaded, changedOutside, inChanged, inBegunChanged, inner] = [{}, {}, {}, {}, {}]
    trust.add(loaded)
    define(place.holder, place.key, replacement)
    try {
      trust.add(changedOutside)
      const begunChanged = watchStart()
      trust.add(inBegunChanged)
      // A frame begun on the changed platform, inside which another begins on the loaded one.
      define(place.holder, place.key, found)
      const nested = watchStart()
      trust.add(inner)
      expect(watchEnd(nested)).toBeUndefined()
      expect(trust.has(inner)).toBe(true)
      expect(watchEnd(begunChanged)).toBe('Array.prototype.map')
      const changing = watchStart()
      trust.add(inChanged)
      define(place.holder, place.key, replacement)
      expect(watchEnd(changing)).toBe('Array.prototype.map')
    } finally {
      define(place.holder, place.key, found)
    }
    expect([loaded, changedOutside, inChanged, inBegunChanged, inner].map(trust.has)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ])
  })

  it('a built-in replaced and put back within the frame is not named: the frame compares where it ends', () => {
    const { found, replacement } = swap(called[0]!)
    const frame = watchStart()
    try {
      define(called[0]!.holder, called[0]!.key, replacement)
    } finally {
      define(called[0]!.holder, called[0]!.key, found)
    }
    expect(watchEnd(frame)).toBeUndefined()
  })
})
