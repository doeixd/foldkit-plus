/**
 * Row 225 B's first optimization, the `Written` stage checking what a step
 * changed (`stepCheckOf`), held to part (a)'s whole check (`checkerOf`) by a
 * generated differential law: for every state a step can begin from that
 * passes, and every value a write leaves, the incremental answer is the whole
 * check's answer. The writes are made as a step makes them (`setAt` copies
 * the spine; a keyed list's own writes), and include writes that break a
 * cross-field filter, a list rule, a keyed row, a key, a union's member and
 * the cases of the design review (`docs/design/metakit/probes/design-review-225b-2026-12-13.md`).
 */
import { Effect, Option, Result, Schema, SchemaAST, SchemaIssue } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyed } from '@doeixd/metakit/lowered'
import { rowsSince } from '../src/keyedList.js'
import { isHeldList, setAt, type HeldList } from '../src/pathStore.js'
import { certified, checkerOf, stepCheckOf } from '../src/wholeCheck.js'

const Int = Schema.Int
const Positive = Int.check(Schema.isGreaterThan(0))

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
  return {
    int: (lo: number, hi: number): number => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <A>(items: ReadonlyArray<A>): A => items[Math.floor(next() * items.length)]!,
  }
}
type Gen = ReturnType<typeof seeded>

/** A Schema, a way to make a state that passes it, and the writes a step could make of one. */
interface Family {
  readonly name: string
  readonly schema: Schema.Top
  readonly start: (gen: Gen) => unknown
  readonly writes: ReadonlyArray<(gen: Gen, state: any) => unknown>
}

const Pair = Schema.Struct({ x: Int, y: Int }).check(
  Schema.makeFilter(({ x, y }) => (x <= y ? undefined : 'x exceeds y')),
)
const Plain = Schema.Struct({
  pair: Pair,
  n: Positive,
  opt: Schema.optionalKey(Positive),
  nested: Schema.Struct({ a: Int, b: Schema.String }),
})

const Seq = Schema.Struct({
  t: Schema.TupleWithRest(Schema.Tuple([Int, Schema.String]), [Positive]),
  xs: Schema.Array(Positive).check(Schema.isMinLength(1)),
  ys: Schema.Array(Int),
})

const Line = Schema.Struct({ id: Schema.String, qty: Positive, tags: Schema.Array(Int) })
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, total: Int })
const Counted = Cart.check(
  Schema.makeFilter(({ lines, total }) =>
    total === lines.toArray().length ? undefined : 'total counts the lines',
  ),
)

const Shape = Schema.Union([
  Schema.TaggedStruct('A', { x: Positive }),
  Schema.TaggedStruct('B', { y: Int }),
])
const Held = Schema.Struct({
  u: Shape,
  o: Schema.Option(Positive),
  r: Schema.Record(Schema.Literal(0), Positive),
})

const lineOf = (gen: Gen, id: string) => ({
  id,
  qty: gen.int(-1, 4),
  tags: Array.from({ length: gen.int(0, 2) }, () => gen.int(0, 3)),
})

const goodLine = (id: string) => ({ id, qty: 1, tags: [1] })

/** A keyed write as a step makes one, or the list unchanged where the list refuses it. */
const keyedWrite = (gen: Gen, list: HeldList): unknown => {
  const size = list.size
  const id = gen.pick([...list.toArray().map(row => (row as { id: string }).id), 'new', 'other'])
  const kept = (made: unknown) => (isHeldList(made) ? made : list)
  switch (gen.int(0, 5)) {
    case 0:
      return kept(list.append(lineOf(gen, id)))
    case 1:
      return list.remove(id)
    case 2:
      return size === 0 ? list : kept(list.setAt(gen.int(0, size - 1), lineOf(gen, id)))
    case 3:
      return list.move(id, gen.int(0, size))
    case 4: {
      const at = size === 0 ? 0 : gen.int(0, size - 1)
      return Option.match(list.at(at), {
        onNone: () => list,
        onSome: row => kept(list.setAt(at, { ...(row as object), qty: gen.int(-1, 3) })),
      })
    }
    default:
      return kept(list.rebuild(list.toArray().filter(() => gen.int(0, 3) > 0)))
  }
}

const keyedStart = (gen: Gen) =>
  Keyed.make(
    Lines,
    Array.from({ length: gen.int(0, 70) }, (_, i) => goodLine(`id${i}`)),
  )

const families: ReadonlyArray<Family> = [
  {
    name: 'a struct with a filtered pair, an optional key and a nested struct',
    schema: Plain,
    start: gen => ({
      pair: { x: gen.int(0, 2), y: 3 },
      n: gen.int(1, 3),
      ...(gen.int(0, 1) === 0 ? {} : { opt: 1 }),
      nested: { a: 0, b: 'b' },
    }),
    writes: [
      (gen, s) => setAt(['pair', 'x'], s, gen.int(-1, 5)),
      (gen, s) => setAt(['pair', 'y'], s, gen.int(-1, 5)),
      (gen, s) => setAt(['n'], s, gen.int(-1, 3)),
      (gen, s) => setAt(['opt'], s, gen.int(-1, 2)),
      (_, s) => {
        const { opt: _opt, ...rest } = s
        return rest
      },
      (gen, s) => setAt(['nested', 'a'], s, gen.pick([0, 1, 'one'])),
      (gen, s) => setAt(['nested', 'b'], s, gen.pick(['c', 2])),
      (gen, s) => setAt(['extra'], s, gen.int(0, 1)),
      (gen, s) => setAt(['pair'], s, { x: gen.int(0, 4), y: gen.int(0, 4) }),
      // A field that becomes an accessor, with the same value.
      (_, s) => Object.defineProperty({ ...s }, 'n', { get: () => s.n, enumerable: true }),
      (_, s) => Object.assign(Object.create(null), s),
      // A key the struct does not declare, as an accessor.
      (_, s) => Object.defineProperty({ ...s }, 'extra', { get: () => 1, enumerable: true }),
    ],
  },
  {
    name: 'a tuple with a rest part, a list with a rule and a plain list',
    schema: Seq,
    start: gen => ({
      t: [0, 's', ...Array.from({ length: gen.int(0, 3) }, () => 1)],
      xs: Array.from({ length: gen.int(1, 4) }, () => gen.int(1, 3)),
      ys: Array.from({ length: gen.int(0, 4) }, () => gen.int(-3, 3)),
    }),
    writes: [
      (gen, s) => setAt(['t', String(gen.int(0, s.t.length))], s, gen.pick([-1, 0, 2, 'x'])),
      (gen, s) => setAt(['xs', String(gen.int(0, s.xs.length))], s, gen.int(-1, 2)),
      (_, s) => setAt(['xs'], s, s.xs.slice(1)),
      (gen, s) => setAt(['ys', String(gen.int(0, s.ys.length))], s, gen.pick([1, 'y'])),
      (_, s) => setAt(['t'], s, s.t.slice(0, -1)),
    ],
  },
  {
    name: 'a keyed list of rows',
    schema: Cart,
    start: gen => ({ lines: keyedStart(gen), total: 0 }),
    writes: [
      (gen, s) => setAt(['lines'], s, keyedWrite(gen, s.lines)),
      (gen, s) =>
        s.lines.size === 0
          ? s
          : setAt(['lines', String(gen.int(0, s.lines.size - 1)), 'qty'], s, gen.int(-1, 3)),
      (gen, s) =>
        s.lines.size === 0
          ? s
          : setAt(
              ['lines', String(gen.int(0, s.lines.size - 1)), 'tags', '0'],
              s,
              gen.pick([1, 'a']),
            ),
    ],
  },
  {
    name: 'a keyed list under a filter that reads across it',
    schema: Counted,
    start: gen => {
      const lines = keyedStart(gen)
      return { lines, total: lines.size }
    },
    writes: [
      (gen, s) => setAt(['lines'], s, keyedWrite(gen, s.lines)),
      (gen, s) => setAt(['total'], s, s.lines.size + gen.int(-1, 1)),
    ],
  },
  {
    name: 'a union, an Option and a record keyed by a number',
    schema: Held,
    start: () => ({ u: { _tag: 'A', x: 1 }, o: Option.some(1), r: { 0: 1 } }),
    writes: [
      (gen, s) =>
        setAt(
          ['u'],
          s,
          gen.pick([
            { _tag: 'B', y: 0 },
            { _tag: 'A', x: 0 },
            { _tag: 'A', x: 2 },
          ]),
        ),
      (gen, s) => setAt(['u', 'x'], s, gen.int(-1, 2)),
      (gen, s) => setAt(['o'], s, gen.pick([Option.some(-1), Option.some(2), Option.none()])),
      (gen, s) => setAt(['r', '0'], s, gen.int(-1, 2)),
    ],
  },
]

/** Every family's steps: each state passes, each step's next value is checked both ways. */
const law = (seed: number) => {
  const gen = seeded(seed)
  let steps = 0
  let certifiedSteps = 0
  const disagreements: Array<string> = []
  for (const family of families) {
    const reference = checkerOf(family.schema)
    const incremental = stepCheckOf(family.schema)
    for (let run = 0; run < 12; run++) {
      let state = family.start(gen)
      expect(Result.isSuccess(reference(state)), `${family.name}: a start passes`).toBe(true)
      for (let step = 0; step < 12; step++) {
        const next = gen.pick(family.writes)(gen, state)
        const whole = reference(next)
        steps++
        if (Result.isSuccess(whole) || !certified(family.schema, state, next)) {
          if (certified(family.schema, state, next)) certifiedSteps++
        } else disagreements.push(`${family.name}: certified a value the whole check refuses`)
        // A caller may step from a copy of the state, whose parts the memo knows but whose root it does not.
        const from =
          gen.int(0, 3) === 0 && typeof state === 'object' && state !== null ? { ...state } : state
        const answer = incremental(from, next)
        if (JSON.stringify(answer) !== JSON.stringify(whole))
          disagreements.push(
            `${family.name}: ${JSON.stringify(answer)} for ${JSON.stringify(whole)}`,
          )
        // A machine keeps the state a step leaves where it passes.
        if (Result.isSuccess(whole)) state = next
      }
    }
  }
  return { steps, certifiedSteps, disagreements }
}

describe('the incremental Written check answers as the whole check (row 225 B)', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('over generated states and writes, seed %i', seed => {
    const { steps, certifiedSteps, disagreements } = law(seed)
    expect(disagreements).toEqual([])
    // It decides most steps itself: the law is not met by always falling back.
    expect(certifiedSteps / steps).toBeGreaterThan(0.3)
  })
})

describe("the design review's cases", () => {
  const answers = (schema: Schema.Top, before: unknown, after: unknown) => ({
    passes: Result.isSuccess(checkerOf(schema)(before)),
    step: stepCheckOf(schema)(before, after),
    whole: checkerOf(schema)(after),
  })

  it('H1: a field named by a number is the field a value holds at its text', () => {
    const Numbered = Schema.Record(Schema.Literal(0), Positive)
    const { passes, step, whole } = answers(Numbered, { 0: 1 }, { 0: -1 })
    expect(passes).toBe(true)
    expect(Result.isFailure(whole)).toBe(true)
    expect(step).toEqual(whole)
    expect(certified(Numbered, { 0: 1 }, { 0: 2 })).toBe(true)
  })

  it('H2: a struct declaring one key twice is checked whole', () => {
    // The stricter declaration first: a map of one key would keep the later.
    const Aliased = Schema.StructWithRest(Schema.Struct({ '0': Positive }), [
      Schema.Record(Schema.Literal(0), Int),
    ])
    const { passes, step, whole } = answers(Aliased, { 0: 1 }, { 0: -1 })
    expect(passes).toBe(true)
    expect(Result.isFailure(whole)).toBe(true)
    expect(certified(Aliased, { 0: 1 }, { 0: -1 })).toBe(false)
    expect(step).toEqual(whole)
  })

  it('H3: a list made from an array whose own iterator gives other rows holds its rows by their keys', () => {
    const rows = [Object.freeze({ id: 'a', qty: 1, tags: [] })]
    Object.defineProperty(rows, Symbol.iterator, {
      value: function* () {
        yield { id: 'b', qty: 1, tags: [] }
      },
    })
    const lines = Keyed.make(Lines, rows)
    expect(Keyed.has(lines, 'a')).toBe(true)
    expect(Keyed.has(lines, 'b')).toBe(false)
  })

  it('H5: a value whose `in` answers otherwise than its own keys is checked whole', () => {
    const Holder = Schema.Struct({ n: Schema.optionalKey(Positive) })
    const lying = new Proxy(Object.freeze({}), {
      has: (_, key) => key === 'n',
      get: (_, key) => (key === 'n' ? -1 : undefined),
    })
    expect(certified(Holder, Object.freeze({}), lying)).toBe(false)
  })

  it('M1: a check of the state before that throws leaves the answer to the whole check', () => {
    const Holder = Schema.Struct({ n: Int })
    const broken = new Proxy(
      { n: 1 },
      {
        ownKeys: () => {
          throw new Error('reading the keys of the state before')
        },
      },
    )
    expect(stepCheckOf(Holder)(broken, { n: 1 })).toEqual(checkerOf(Holder)({ n: 1 }))
  })

  it('a struct with a filter is checked whole, so a write that breaks it is refused', () => {
    expect(certified(Pair, { x: 0, y: 1 }, { x: 2, y: 1 })).toBe(false)
    expect(certified(Pair, { x: 0, y: 1 }, { x: 1, y: 1 })).toBe(true)
  })

  it('a keyed row is checked by itself, and a row taking another key is refused', () => {
    const before = { lines: Keyed.make(Lines, [goodLine('a'), goodLine('b')]), total: 0 }
    const changed = setAt(['lines', '1', 'qty'], before, 2)
    expect(certified(Cart, before, changed)).toBe(true)
    const broken = setAt(['lines', '1', 'qty'], before, 0)
    expect(certified(Cart, before, broken)).toBe(false)
    expect(Result.isFailure(checkerOf(Cart)(broken))).toBe(true)
  })

  it("a page's table read by fromTable is not certified against, nor certified from", () => {
    const made = Keyed.make(Lines, [goodLine('a')])
    const read = Keyed.fromTable(keyed('id', [goodLine('a')]))
    expect(rowsSince(read, made)).toEqual(Option.none())
    expect(rowsSince(made, read)).toEqual(Option.none())
    const written = made.append(goodLine('b'))
    expect(rowsSince(written, made)).toEqual(Option.some([goodLine('b')]))
  })
})

describe('what the certifier starts from', () => {
  it('a state before that fails is not taken as passing, though the step left its failure alone', () => {
    const before = { pair: { x: 0, y: 1 }, n: -1, nested: { a: 0, b: 'b' } }
    const after = setAt(['nested', 'a'], before, 1)
    expect(Result.isFailure(checkerOf(Plain)(after))).toBe(true)
    expect(stepCheckOf(Plain)(before, after)).toEqual(checkerOf(Plain)(after))
  })

  it('a key field whose parse is a declaration is not read as stored', () => {
    // Its representation says Option; its parse makes every key Some(0).
    const Zeroed = Schema.declareConstructor<Option.Option<number>>()(
      [Int],
      () => (input, ast, options) =>
        Option.isOption(input) && Option.isSome(input)
          ? Effect.succeed(Option.some(0))
          : Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options)),
      { ...Schema.Option(Int).ast.annotations },
    )
    const Rows = Arr.keyed(Schema.Struct({ id: Zeroed }), each => each.id)
    const before = Keyed.make(Rows, [{ id: Option.some(1) }])
    const after = before.append({ id: Option.some(2) })
    expect(Result.isSuccess(checkerOf(Rows)(before))).toBe(true)
    expect(Result.isFailure(checkerOf(Rows)(after))).toBe(true)
    expect(certified(Rows, before, after)).toBe(false)
  })
})

describe("the design review's second round", () => {
  const hidden = (key: string, value: unknown) => new Proxy({ [key]: value }, { has: () => false })

  it('H1: a field named as `Object.prototype` names one, made own with the same value, is not certified', () => {
    const Ctor = Schema.Struct({ constructor: Schema.optionalKey(Positive) })
    const before = {}
    const after = { constructor: Object }
    expect(Result.isSuccess(checkerOf(Ctor)(before))).toBe(true)
    expect(Result.isFailure(checkerOf(Ctor)(after))).toBe(true)
    expect(certified(Ctor, before, after)).toBe(false)
  })

  it('H1: a field read as own, which `in` denies, is still certified only by its value', () => {
    const Ctor = Schema.Struct({ constructor: Positive })
    const before = hidden('constructor', 1)
    const after = hidden('constructor', -1)
    expect(Result.isSuccess(checkerOf(Ctor)(before))).toBe(true)
    expect(Result.isFailure(checkerOf(Ctor)(after))).toBe(true)
    expect(certified(Ctor, before, after)).toBe(false)
  })

  it('H1: an own field that is an accessor, which the own keys do not list, is not certified', () => {
    const omit = (value: object) => new Proxy(value, { ownKeys: () => [] })
    const X = Schema.Struct({ x: Positive })
    expect(
      certified(
        X,
        omit({ x: 1 }),
        omit({
          get x() {
            return 1
          },
        }),
      ),
    ).toBe(false)
  })

  it('H2: a list holding a row whose key reads otherwise than it parses is not vouched for', () => {
    // Its key is inherited: the list reads own fields, so it holds the row by null; a parse reads 'a'.
    const inherited = Object.assign(Object.create({ id: 'a' }), { qty: 1, tags: [] })
    const made = Keyed.make(Lines, [inherited])
    const written = made.append(goodLine('b'))
    expect(isHeldList(written) && rowsSince(written, made)).toEqual(Option.none())
  })

  it('H3: a list made from an array whose slice gives other rows holds the rows read by index', () => {
    const rows = Object.freeze(
      Object.defineProperty([goodLine('a')], 'slice', { value: () => [goodLine('b')] }),
    )
    const made = Keyed.make(Lines, rows)
    expect(made.toArray()).toEqual([goodLine('a')])
    expect(Keyed.has(made, 'a')).toBe(true)
  })

  it("H4: a declaration with a keyed list's annotations but its own parser is checked whole", () => {
    const Copied = Schema.declareConstructor<unknown>()(
      [Line],
      () => (input, ast, options) =>
        Keyed.isKeyed(input) && input.size < 2
          ? Effect.succeed(input)
          : Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options)),
      { ...Lines.ast.annotations },
    )
    const before = Keyed.make(Lines, [goodLine('a')])
    const after = before.append(goodLine('b'))
    expect(Result.isSuccess(checkerOf(Copied)(before))).toBe(true)
    expect(certified(Copied, before, after)).toBe(false)
  })

  it('H5: a list is compared by its module, never by a method or rows it carries', () => {
    const before = Keyed.make(Lines, [goodLine('a')])
    const bad = Keyed.make(Lines, [{ id: 'a', qty: -1, tags: [] }])
    const disguised = new Proxy(bad, {
      get: (target, key) => (key === 'toArray' ? () => before.toArray() : Reflect.get(target, key)),
    })
    expect(certified(Cart, { lines: before, total: 0 }, { lines: disguised, total: 0 })).toBe(false)
    expect(() => Object.assign(bad, { toArray: () => [] })).toThrow()
  })

  it('M1: what the place held before the step is read only for a shortcut', () => {
    const State = Schema.Struct({ v: Schema.Unknown })
    const Child = Schema.Struct({ n: Int })
    const base = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    })
    const owned = Transition.assemble({ ...base, carried: [{ at: ['v', 'child'], schema: Child }] })
    const old = {
      v: Object.freeze({
        get child(): unknown {
          throw new Error('reading the child before the step')
        },
      }),
    }
    expect(Result.isSuccess(Transition.step(owned, old, { v: { child: { n: 1 } } }))).toBe(true)
    expect(Result.isFailure(Transition.step(owned, old, { v: { child: { n: 'one' } } }))).toBe(true)
  })
})

describe('the stage takes the state a step began from', () => {
  it('a keyed write that breaks a row is refused at the row, from a state it checked before', () => {
    const SetQty = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String, qty: Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    })
    const state = { lines: Keyed.make(Lines, [goodLine('a'), goodLine('b')]), total: 0 }
    const first = Transition.step(SetQty, state, { id: 'b', qty: 2 })
    expect(Result.isSuccess(first)).toBe(true)
    if (Result.isFailure(first)) return
    const refused = Transition.step(SetQty, first.success.state, { id: 'a', qty: 0 })
    expect(Result.isFailure(refused) && refused.failure.reason).toBe(
      'the next state is not a value of its Schema at lines.*.qty',
    )
  })
})

describe("the design review's third round (reviewed by the builder: Codex's run was stopped, its probes kept)", () => {
  it('a keyed list ignores a write at an index it holds no row at', () => {
    const one = Keyed.make(Lines, [goodLine('a')])
    for (const at of [1, -1, 0.5, Number.NaN, Infinity])
      expect(one.setAt(at, goodLine('b'))).toBe(one)
    const none = Keyed.make(Lines, [])
    expect(none.setAt(0, goodLine('b'))).toBe(none)
  })

  it('a keyed list moved to no index stays as it is, and to a fraction moves to its whole part', () => {
    const two = Keyed.make(Lines, [goodLine('a'), goodLine('b')])
    expect(two.move('b', Number.NaN)).toBe(two)
    expect(Keyed.keys(two.move('b', 0.5))).toEqual(['b', 'a'])
    expect(Keyed.keys(two.move('b', 0.5).remove('a'))).toEqual(['b'])
  })

  it('a structured key a caller built by hand is checked whole', () => {
    const Row = Schema.Struct({ id: Int, n: Int })
    const selector = Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const)
    // Its `rowKey` reads a field it does not name.
    const aliased: typeof selector = {
      'Key.by': ast => {
        const made = selector['Key.by'](ast)
        return {
          ...made,
          rowKey: row =>
            made.rowKey(
              typeof row === 'object' && row !== null && 'alias' in row ? { id: row.alias } : row,
            ),
        }
      },
    }
    const Rows = Arr.keyed(Row, aliased)
    const first = { id: 1, n: 2, alias: 2 }
    const second = { id: 1, n: 3, alias: 3 }
    const before = Keyed.make(Rows, [first])
    const after = before.append(second)
    expect(Result.isFailure(checkerOf(Rows)(after))).toBe(true)
    expect(certified(Rows, before, after)).toBe(false)
  })

  it('a row whose reads throw is held as before, and its list is not vouched for', () => {
    const Row = Schema.Struct({ id: Schema.String, qty: Positive, tags: Schema.Array(Int) })
    const Rows = Arr.keyed(Row, each => each.id)
    const throwing = new Proxy(goodLine('a'), {
      has: (target, key) => {
        if (key === 'id') throw new Error('reading the key')
        return Reflect.has(target, key)
      },
    })
    const made = Keyed.make(Rows, [throwing])
    expect(made.size).toBe(1)
    const written = made.append(goodLine('b'))
    expect(isHeldList(written) && rowsSince(written, made)).toEqual(Option.none())
  })

  it("a Schema whose arrays iterate otherwise is read by index, as Effect's parser reads it", () => {
    const fields = Object.freeze(
      Object.assign([new SchemaAST.PropertySignature('x', Positive.ast)], {
        *[Symbol.iterator]() {},
      }),
    )
    const Odd = Schema.make(new SchemaAST.Objects(fields, []))
    expect(certified(Odd, { x: 1 }, { x: -1 })).toBe(false)
    const rest = Object.freeze(
      Object.assign([Positive.ast], {
        *[Symbol.iterator]() {
          yield Int.ast
        },
      }),
    )
    const Items = Schema.make(new SchemaAST.Arrays(false, [], rest))
    expect(certified(Items, [1], [-1])).toBe(false)
  })

  it('a step from a copy of a state checks the copy by the parts the memo knows', () => {
    const SetQty = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String, qty: Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    })
    const lines = Keyed.make(Lines, [goodLine('a'), goodLine('b')])
    expect(
      Result.isSuccess(Transition.step(SetQty, { lines, total: 0 }, { id: 'a', qty: 2 })),
    ).toBe(true)
    expect(
      Result.isFailure(Transition.step(SetQty, { lines, total: 0 }, { id: 'a', qty: 0 })),
    ).toBe(true)
    // A copy whose own field fails is not taken as passing.
    const bad = { lines, total: 0.5 }
    expect(Result.isFailure(Transition.step(SetQty, bad, { id: 'a', qty: 2 }))).toBe(true)
  })
})
