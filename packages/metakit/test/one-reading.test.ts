/**
 * One reading of a value decides which alternative takes it, what a term gets,
 * what makes two reads one, and what a write may store of it. Each row here is
 * a way two of those could part.
 */
import { Effect, Equal, Hash, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path, Sets, Transition } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'
import { keptLogically } from '../src/logicalSchema.js'
import { storedOf } from '../src/openedFor.js'
import { isReading } from '../src/placeReading.js'
import { openedWhole } from '../src/termValue.js'
import { readBy, readWhole } from '../src/readBySchema.js'

const { Int, String: Text } = Schema
const refusal = (detail: string) => ({
  reason: 'unsupported',
  detail: expect.stringContaining(detail),
})

describe('a union is chosen from what is read, and nothing is read twice', () => {
  const Loose = Schema.Union([
    Schema.Struct({ a: Schema.optionalKey(Int) }),
    Schema.Struct({ b: Schema.optionalKey(Int) }),
  ])
  const readers = [
    ['whole', (stored: unknown) => readWhole(Loose.ast, stored)],
    ['by parts', (stored: unknown) => openedWhole(readBy(Loose.ast, stored))],
  ] as const

  // A read that changes nothing gives back the caller's own object, and what that says later is the
  // caller's: so what is read is not compared here, only how often it was asked for.
  it.each(readers)('a value it does not change is asked for once, %s', (_, read) => {
    const asked: Array<string> = []
    const stored = new Proxy<Record<string, number>>(
      { a: 1 },
      {
        ownKeys(owner) {
          asked.push('keys')
          return Reflect.ownKeys(owner)
        },
        getOwnPropertyDescriptor(owner, key) {
          if (key === 'a') asked.push('a')
          return Reflect.getOwnPropertyDescriptor(owner, key)
        },
        get(owner, key) {
          if (key === 'a') asked.push('a')
          return Reflect.get(owner, key)
        },
      },
    )
    read(stored)
    const once = [...asked].sort()
    expect(once).toEqual(['a', 'keys'])
  })

  it.each(readers)('no getter runs, %s', (_, read) => {
    let ran = 0
    const stored = {
      get a() {
        ran++
        return 1
      },
    }
    expect(read(stored)).toMatchObject(refusal('accessor'))
    expect(ran).toBe(0)
  })

  /** Its alternatives each leave a key to fill in, so what is read is a record made of it and not the value itself. */
  const Filled = Schema.Union([
    Schema.Struct({ a: Schema.optionalKey(Int), c: Schema.optionalKey(Int) }),
    Schema.Struct({ b: Schema.optionalKey(Int), d: Schema.optionalKey(Int) }),
  ])
  it.each([
    ['whole', (stored: unknown) => readWhole(Filled.ast, stored)],
    ['by parts', (stored: unknown) => openedWhole(readBy(Filled.ast, stored))],
  ] as const)('a value that changes as it is looked at is looked at once, %s', (_, read) => {
    let looked = 0
    // Holds `a` when its keys are first asked for, and `b` ever after.
    const stored = new Proxy<Record<string, number>>(
      {},
      {
        ownKeys: () => [looked++ === 0 ? 'a' : 'b'],
        getOwnPropertyDescriptor: (_, key) =>
          key === 'a' || key === 'b'
            ? { value: 1, enumerable: true, configurable: true, writable: true }
            : undefined,
        get: (_, key) => (key === 'a' || key === 'b' ? 1 : undefined),
      },
    )
    expect(read(stored)).toStrictEqual({ a: 1, c: null })
    expect(looked).toBe(1)
  })
})

describe('a write stores nothing its own place does not declare', () => {
  const P = Schema.Struct({ a: Int })
  const State = Schema.Struct({ p: P, q: P, list: Schema.Array(P) })
  const more = { a: 1, privateNote: 'secret' }

  it('a reading of one place is not what another place of its Schema stores', () => {
    const [reading, other] = [readBy(P.ast, more), readBy(P.ast, { a: 1 })]
    const kept = Option.getOrElse(storedOf(reading, P.ast), () => openedWhole(reading))
    expect(kept).toStrictEqual({ a: 1 })
    // One that holds nothing undeclared is stored as it is.
    expect(Option.isSome(storedOf(other, P.ast))).toBe(true)
  })

  it('nor is one that holds what the reading refuses, hides or was handed beside it', () => {
    const notes = Relation.make('notes', Schema.Struct({ n: Int }))
    const holding = {
      'rows of a relation': Relation.withRows({ a: 1 }, notes, [{ n: 1 }]),
      'a getter': {
        get a() {
          return 1
        },
      },
      'a hidden property': Object.defineProperty({}, 'a', { value: 1, enumerable: false }),
    }
    const kept = Object.entries(holding).filter(([, stored]) =>
      Option.isSome(storedOf(readBy(P.ast, stored), P.ast)),
    )
    expect(kept.map(([name]) => name)).toEqual([])
  })

  it('a record copied by a step, from the state or from its input', () => {
    const step = Transition.make({
      state: State,
      input: Schema.Struct({ given: P }),
      apply: ({ state, input }) => [
        Transition.set(state.p, state.q),
        Transition.set(state.list, Arr.make(Schema.Array(P), [input.given, state.q])),
      ],
    })
    const ran = Transition.step(step, { p: { a: 0 }, q: more, list: [] }, { given: more })
    const { state } = Result.getOrThrow(ran)
    expect(state.p).toStrictEqual({ a: 1 })
    expect(state.list).toStrictEqual([{ a: 1 }, { a: 1 }])
  })
})

describe('what a foreign operation gives is read as its result declares', () => {
  const Given = Schema.Struct({
    a: Schema.Option(Int),
    tags: Sets.of(Text),
    in: Schema.Struct({ c: Schema.optionalKey(Int) }),
  })
  const Give = Operation.define({ id: 'one-reading.give', args: [Int], returns: Given })
  const foreign = Operation.implementations(
    'one-reading',
    Operation.implement(Give, a => ({ a: Option.some(a), tags: new Set(['b', 'a']), in: {} })),
  )
  const State = Schema.Struct({ n: Int, held: Given })
  const $ = Path.forSchema(State)
  const state: typeof State.Type = {
    n: 1,
    held: { a: Option.some(1), tags: new Set(['a', 'b']), in: {} },
  }
  const asked: ReadonlyArray<readonly [string, Expr.Expr<typeof State.Type, unknown>, unknown]> = [
    ['the result', Give($.n), { a: 1, tags: ['a', 'b'], in: { c: null } }],
    ['the result beside a read of the same Schema', Eq.is(Give($.n), $.held), true],
  ]

  it.each(asked)('%s', async (_, term, want) => {
    expect(Result.getOrThrow(Expr.evalResult(term, state, { foreign }))).toStrictEqual(want)
    const prepared = await Effect.runPromise(
      Interpreter.prepare(term).pipe(Effect.provide(Interpreter.withForeign(foreign))),
    )
    expect(prepared.evaluateSync(state)).toStrictEqual(want)
  })
})

describe('an instance is read by the class its place declares', () => {
  class Point extends Schema.Class<Point>('Point')({ x: Int }) {}
  class Other {
    readonly x = 1
  }

  it.each([
    ['whole', () => readWhole(Point.ast, new Other())],
    ['by parts', () => openedWhole(readBy(Point.ast, new Other()))],
    ['in a list', () => readWhole(Schema.Array(Point).ast, [new Other()])],
  ])('an instance of another class is refused by name, %s', (_, read) => {
    expect(read()).toMatchObject(refusal('Other'))
  })

  it.each([[['p', 'u']], [['u', 'p']]])(
    'one value at two places is judged at each by its own Schema, in any order: %s',
    order => {
      const Two = Schema.Struct({
        u: Schema.Union([Schema.Unknown, Schema.Struct({ z: Int })]),
        p: Schema.Union([Point, Schema.Struct({ y: Int })]),
      })
      const point = new Point({ x: 1 })
      const reading = readBy(Two.ast, { u: point, p: point })
      if (!isReading(reading)) throw new Error('no reading')
      const read = new Map(order.map(name => [name, openedWhole(reading.field(name))]))
      expect(read.get('p')).toStrictEqual({ x: 1 })
      // No member says anything of an instance there, so it is given as outside a union.
      expect(read.get('u')).toBe(point)
    },
  )

  it('is given as it is held at any depth of a value no Schema describes', () => {
    const point = new Point({ x: 1 })
    const read: any = readWhole(Schema.Struct({ u: Schema.Unknown }).ast, { u: { deep: [point] } })
    expect(read.u.deep[0]).toBe(point)
  })

  it('and its own is not', () => {
    expect(readWhole(Point.ast, new Point({ x: 1 }))).toStrictEqual({ x: 1 })
  })
})

describe('a key is one name, read whole and read alone', () => {
  const part = (schema: Schema.Top, stored: unknown, name: string): unknown => {
    const reading = readBy(schema.ast, stored)
    if (!isReading(reading)) throw new Error('no reading')
    return openedWhole(reading.field(name))
  }

  it.each([
    ['of a dictionary', Schema.Record(Text, Int)],
    ['a struct declares', Schema.Struct({ '\uD800': Int })],
  ] as const)('a key %s with half a character', (_, schema) => {
    const stored = { '\uD800': 1 }
    expect(readWhole(schema.ast, stored)).toStrictEqual({ '\uFFFD': 1 })
    expect(part(schema, stored, '\uFFFD')).toBe(1)
  })

  it('two keys of one name are refused both ways', () => {
    const stored = { '\uD800': 1, '\uFFFD': 2 }
    const schema = Schema.Record(Text, Int)
    expect(Node.isRefusal(readWhole(schema.ast, stored))).toBe(true)
    expect(Node.isRefusal(part(schema, stored, '\uFFFD'))).toBe(true)
  })
})

describe('a read of a record by its declared fields gives another value than a free one', () => {
  it('so a prover does not take the one for the other', () => {
    expect(keptLogically(Schema.Record(Text, Int).ast)).toBe(true)
    // A key the struct does not declare is left out by its read alone.
    expect(keptLogically(Schema.Struct({ a: Int }).ast)).toBe(false)
    expect(keptLogically(Schema.Struct({ a: Int, c: Schema.optionalKey(Int) }).ast)).toBe(false)
  })
})

describe('two reads of one place by two Schemas are two terms', () => {
  const one = Path.forSchema(Schema.Struct({ p: Schema.Struct({ a: Int }) })).p
  const two = Path.forSchema(Schema.Struct({ p: Schema.Struct({ a: Int, b: Int }) })).p
  const again = Path.forSchema(Schema.Struct({ p: Schema.Struct({ a: Int }) })).p
  const state = { p: { a: 1, b: 2 } }

  it('they answer apart', () => {
    expect(Expr.evaluate(one, state)).toStrictEqual({ a: 1 })
    expect(Expr.evaluate(two, state)).toStrictEqual({ a: 1, b: 2 })
  })

  it('and no comparison of terms calls them one', () => {
    expect(Node.sameTerm(Path.nodeOf(one), Path.nodeOf(two))).toBe(false)
    expect(Node.termKey(Path.nodeOf(one))).not.toBe(Node.termKey(Path.nodeOf(two)))
    expect(Equal.equals(one, two)).toBe(false)
    expect(Hash.hash(one)).not.toBe(Hash.hash(two))
    expect(Node.sameTerm(Path.nodeOf(one), Path.nodeOf(again))).toBe(true)
    expect(Hash.hash(one)).toBe(Hash.hash(again))
  })
})

describe('the work of choosing is of the size of the value', () => {
  interface Chain {
    readonly k: Chain | null
    readonly b?: number
  }
  const Chain: Schema.Codec<Chain> = Schema.suspend(() =>
    Schema.Union([
      Schema.Struct({ k: Schema.NullOr(Chain) }),
      Schema.Struct({ k: Schema.NullOr(Chain), b: Int }),
    ]),
  )
  /** How often a reader looks at a property, over a chain of `depth` records that both alternatives take. */
  const looks = (depth: number, read: (stored: unknown) => unknown): number => {
    let count = 0
    const counted = (record: Chain): Chain =>
      new Proxy(record, {
        getOwnPropertyDescriptor(owner, key) {
          count++
          return Reflect.getOwnPropertyDescriptor(owner, key)
        },
        get(owner, key, self) {
          count++
          return Reflect.get(owner, key, self)
        },
      })
    let chain: Chain | null = null
    for (let at = 0; at < depth; at++) chain = counted({ k: chain, b: at })
    expect(Node.isRefusal(read(chain))).toBe(false)
    return count
  }

  it.each([
    ['whole', (stored: unknown) => readWhole(Chain.ast, stored)],
    ['by parts', (stored: unknown) => openedWhole(readBy(Chain.ast, stored))],
  ] as const)('grows by no more with each level, for the parts and the members, %s', (_, read) => {
    const [members, parts] = [2, 2]
    const counts = [2, 3, 4, 5, 6, 7, 8].map(depth => looks(depth, read))
    const added = counts.slice(1).map((count, at) => count - counts[at]!)
    // Linear: every level costs what the first of them did, however deep it is.
    for (const more of added) expect(more).toBeLessThanOrEqual(added[0]!)
    expect(added[0]).toBeLessThanOrEqual(40 * parts * members)
  })

  it.each([
    ['whole', (stored: unknown) => readWhole(Chain.ast, stored)],
    ['by parts', (stored: unknown) => openedWhole(readBy(Chain.ast, stored))],
  ] as const)('a value that holds itself is refused by name, %s', (_, read) => {
    const stored: { k: unknown; b: number } = { k: null, b: 1 }
    stored.k = stored
    expect(read(stored)).toMatchObject(refusal(''))
  })
})
