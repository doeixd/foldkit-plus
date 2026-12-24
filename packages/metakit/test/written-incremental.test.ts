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
import { Effect, Option, Predicate, Redacted, Result, Schema, SchemaAST, SchemaIssue } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Path, Sets, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { keyed } from '@doeixd/metakit/lowered'
import { Keyed as KeyedList, keyedOfParts, rowsSince } from '../src/keyedList.js'
import { entryAt, insertedAtOrd, partsOf, replacedAt, type Tree } from '../src/keyedTable.js'
import { Refusal } from '../src/nodeOps.js'
import { isHeldList, setAt, type HeldList } from '../src/pathStore.js'
import { copying } from '../src/stateCopy.js'
import { certified, stepCheckOf, stepCopyOf } from '../src/stepCheck.js'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf, WholeFailure } from '../src/wholeCheck.js'
import { Segment } from '../src/storedPath.js'
import { Why } from '../src/transitionStep.js'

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
  /** A copy of a passing state that fails, as a caller may begin from one. */
  readonly spoil: (state: any) => unknown
  /** A change in place of a part a caller holds, by `Reflect.set`: refused where the part is frozen. */
  readonly mutate: (state: any) => void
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

/** `row` with `field` a getter that gives `first` once and leaves `then` there as data. */
const turning = (
  row: Record<string, unknown>,
  field: string,
  first: unknown,
  then: unknown,
): Record<string, unknown> =>
  Object.defineProperty(row, field, {
    configurable: true,
    enumerable: true,
    get() {
      Object.defineProperty(row, field, {
        value: then,
        writable: true,
        enumerable: true,
        configurable: true,
      })
      return first
    },
  })

/** A struct read through a proxy whose read of `x` adds an element the Schema refuses to `tags`. */
const addingTo = (tags: Set<unknown>): object =>
  new Proxy(Object.freeze({ x: 1 }), {
    get: (target, key, receiver) => {
      if (key === 'x') tags.add('bad')
      return Reflect.get(target, key, receiver)
    },
  })

const Tagged = Schema.Struct({ tags: Sets.of(Int), p: Schema.Struct({ x: Int }), n: Int })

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

/** The first leaf of a table's tree and the first bucket of its index, as plain data a caller can reach. */
const firstLeaf = (tree: Tree): { readonly rows: ReadonlyArray<unknown> } =>
  tree.leaf ? tree : firstLeaf(tree.kids[0]!)
const firstBucket = (slot: unknown): unknown =>
  typeof slot === 'object' && slot !== null && 'kids' in slot && Array.isArray(slot.kids)
    ? firstBucket(slot.kids[0])
    : slot

/**
 * A list holding other rows than its module made, as a caller can build one
 * (row 231): a tree built by hand around rows with a key twice or a failing
 * row, parts the module made from keys its rows do not hold, and a write
 * whose precondition its caller broke (a key held twice, a row stored under a
 * key it does not hold).
 */
const forgedWrite = (gen: Gen, list: KeyedList<{ readonly id: string }, 'id'>): unknown => {
  const rows = list.toArray()
  const plainTree = (held: ReadonlyArray<{ readonly id: string }>) => ({
    leaf: true as const,
    ords: held.map((_, i) => i),
    keys: held.map(row => row.id),
    rows: [...held],
    size: held.length,
  })
  const ids = rows.map(row => row.id)
  const id = gen.pick([...ids, 'new'])
  switch (gen.int(0, 4)) {
    case 0:
      return keyedOfParts(list, [list.index, plainTree([...rows, lineOf(gen, id)])])
    case 1:
      return keyedOfParts(list, [list.index, plainTree(rows.map(row => ({ ...row })))])
    case 2:
      return keyedOfParts(list, partsOf([...ids].reverse(), rows))
    case 3: {
      const last = rows.length === 0 ? 0 : entryAt(list, rows.length - 1)[0] + 1
      return keyedOfParts(list, insertedAtOrd(list, last, id, lineOf(gen, id)))
    }
    default: {
      if (rows.length === 0) return list
      const [ord, key] = entryAt(list, gen.int(0, rows.length - 1))
      return keyedOfParts(list, replacedAt(list, ord, key, key, lineOf(gen, id)))
    }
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
    spoil: s => setAt(['n'], s, -1),
    mutate: s => {
      Reflect.set(s.nested, 'b', 2)
      Reflect.set(s.pair, 'x', 9)
    },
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
    spoil: s => setAt(['xs', '0'], s, -1),
    mutate: s => {
      Reflect.set(s.xs, 0, -1)
      Reflect.set(s.t, 1, 3)
    },
  },
  {
    name: 'a keyed list of rows',
    schema: Cart,
    start: gen => ({ lines: keyedStart(gen), total: 0 }),
    writes: [
      (gen, s) => setAt(['lines'], s, keyedWrite(gen, s.lines)),
      (gen, s) => setAt(['lines'], s, forgedWrite(gen, s.lines)),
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
      // A row whose quantity is a getter that reads valid once, then leaves a failing value (row 233).
      (gen, s) => {
        if (s.lines.size === 0) return s
        const at = gen.int(0, s.lines.size - 1)
        const { id } = s.lines.toArray()[at] as { readonly id: string }
        return setAt(['lines', String(at)], s, turning({ id, tags: [1] }, 'qty', 1, -1))
      },
    ],
    spoil: s =>
      s.lines.size === 0 ? setAt(['total'], s, 0.5) : setAt(['lines', '0', 'qty'], s, -1),
    mutate: s => {
      Option.map(s.lines.at(0), (row: object) => {
        Reflect.set(row, 'qty', -1)
      })
      // The list's own tree and index, which a caller reaches through its fields (row 231).
      if (s.lines.size > 0) {
        Reflect.set(firstLeaf(s.lines.tree).rows, 0, { id: 'zz', qty: -1, tags: [] })
        const bucket = firstBucket(s.lines.index)
        if (typeof bucket === 'object' && bucket !== null) Reflect.set(bucket, 'hash', 0)
      }
    },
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
    spoil: s => setAt(['total'], s, s.lines.size + 1),
    mutate: s => {
      Reflect.set(s, 'total', -5)
    },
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
    spoil: s => setAt(['r', '0'], s, -1),
    mutate: s => {
      // An Option cannot be frozen in depth: it is checked wherever it occurs.
      Reflect.set(s.o, 'value', -1)
      Reflect.set(s.u, 'x', -1)
    },
  },
  {
    name: 'a set beside a struct whose reads change it (row 233)',
    schema: Tagged,
    start: () => ({ tags: new Set([1]), p: { x: 1 }, n: 0 }),
    writes: [
      (gen, s) => setAt(['n'], s, gen.int(0, 2)),
      (gen, s) => setAt(['tags'], s, new Set([gen.pick([1, 2, 'bad'])])),
      (_, s) => setAt(['p'], s, addingTo(s.tags)),
      (_, s) => setAt(['p'], s, turning({}, 'x', 1, 'one')),
    ],
    spoil: s => setAt(['tags'], s, new Set(['bad'])),
    mutate: s => {
      s.tags.add('bad')
    },
  },
]

/**
 * `state` read through a proxy whose reads of a field alternate between
 * `state`'s and `spoiled`'s, so two reads of one place may differ.
 */
const flickering = (state: object, spoiled: unknown): object => {
  let reads = 0
  // Over a copy no step has frozen, and refusing to be frozen: a frozen target's proxy reads as its target.
  return new Proxy(
    { ...state },
    {
      get: (target, key, receiver) =>
        reads++ % 2 === 0 || typeof spoiled !== 'object' || spoiled === null
          ? Reflect.get(target, key, receiver)
          : Reflect.get(spoiled, key),
      preventExtensions: () => false,
    },
  )
}

/**
 * What `make` gives, or `fallback` where a keyed list refuses the write: a list
 * whose index disagrees with its rows (`forgedWrite`) may refuse a key its rows
 * hold, as a step refuses it.
 */
const orAsIs = <A>(make: () => A, fallback: A): A => {
  try {
    return make()
  } catch (error) {
    if (error instanceof Refusal) return fallback
    throw error
  }
}

/** Every family's steps: each state passes, each step's next value is checked both ways. */
const law = (seed: number) => {
  const gen = seeded(seed)
  let steps = 0
  let certifiedSteps = 0
  const disagreements: Array<string> = []
  for (const family of families) {
    const reference = checkerOf(family.schema)
    const incremental = stepCheckOf(family.schema)
    const portable = portableCheck(checkOf(family.schema))
    for (let run = 0; run < 12; run++) {
      let state = family.start(gen)
      // Whether `state` is one a step gave, not one the caller built.
      let stepped = false
      expect(Result.isSuccess(reference(state)), `${family.name}: a start passes`).toBe(true)
      // A caller may begin from a state that fails.
      if (gen.int(0, 3) === 0) state = family.spoil(state)
      for (let step = 0; step < 12; step++) {
        // A caller may change in place a part of the state it holds between steps,
        // or hand the step a state whose reads differ, so a write reads a mix of it and a failing one.
        if (gen.int(0, 3) === 0) family.mutate(state)
        const proxied =
          gen.int(0, 5) === 0 && typeof state === 'object' && state !== null
            ? flickering(
                state,
                orAsIs(() => family.spoil(state), state),
              )
            : undefined
        const write = gen.pick(family.writes)
        const next = orAsIs(() => write(gen, proxied ?? state), proxied ?? state)
        // Two whole checks of a value whose reads differ need not agree: only what a write made is compared.
        if (next === proxied) continue
        const whole = reference(next)
        // Only the step reads a proxy, whose reads differ from one to the next.
        if (proxied === undefined) {
          if (Result.isSuccess(whole)) steps++
          const shown = certified(family.schema, state, next)
          if (shown && Result.isFailure(whole))
            disagreements.push(`${family.name}: certified a value the whole check refuses`)
          if (shown && Result.isSuccess(whole)) certifiedSteps++
        }
        // A caller may step from a copy of the state, whose parts the memo knows but whose root it does not.
        const from =
          proxied ??
          (gen.int(0, 3) === 0 && typeof state === 'object' && state !== null
            ? { ...state }
            : state)
        const answer = incremental(from, next)
        if (JSON.stringify(answer) !== JSON.stringify(whole))
          disagreements.push(
            `${family.name}: ${JSON.stringify(answer)} for ${JSON.stringify(whole)}`,
          )
        // The lowered step's check, where the Schema has a plain form, answers alike.
        Option.map(portable, check => {
          const checked = written([[check, []]], from, next, [])
          // A step no write changed makes no state (row 241): it hands back the one it was given. One a
          // step gave is checked again first, as a part no freeze holds may have changed in place (row 242).
          if (next === from) {
            const handedBack = !(stepped && from === state) || Result.isSuccess(whole)
            if (checked.ok !== handedBack || (checked.ok && checked.state !== from))
              disagreements.push(`${family.name}: lowered changed a state no write changed`)
            return
          }
          const refused = !checked.ok
          if (refused !== Result.isFailure(whole))
            disagreements.push(
              `${family.name}: lowered ${refused ? 'refuses' : 'admits'} ${JSON.stringify(whole)}`,
            )
        })
        // A machine keeps the state a step gives where it passes: the copy the check made (row 240).
        // cast: the copy of a value of the family's state, which its check admitted
        if (Result.isSuccess(answer)) {
          state = answer.success as typeof state
          stepped = true
        }
      }
    }
  }
  return { steps, certifiedSteps, disagreements }
}

describe('the incremental Written check answers as the whole check (row 225 B)', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('over generated states and writes, seed %i', seed => {
    const { steps, certifiedSteps, disagreements } = law(seed)
    expect(disagreements).toEqual([])
    // It decides most steps the whole check admits by itself: the law is not met by always falling back.
    expect(certifiedSteps / steps).toBeGreaterThan(0.6)
  })
})

/**
 * A frozen proxy that counts every trap run on it, and at the `k`th runs
 * `act` once: code that runs while a check reads the state, as a getter does.
 */
const trapAt = (k: number, act: () => void): { readonly x: number } => {
  let hits = 0
  const tick = () => {
    hits++
    if (hits === k) act()
  }
  return new Proxy(Object.freeze({ x: 1 }), {
    get: (target, key, receiver) => (tick(), Reflect.get(target, key, receiver)),
    getOwnPropertyDescriptor: (target, key) => (
      tick(),
      Reflect.getOwnPropertyDescriptor(target, key)
    ),
    ownKeys: target => (tick(), Reflect.ownKeys(target)),
    has: (target, key) => (tick(), Reflect.has(target, key)),
    getPrototypeOf: target => (tick(), Reflect.getPrototypeOf(target)),
    isExtensible: target => (tick(), Reflect.isExtensible(target)),
  })
}

class Item extends Schema.Class<Item>('Item239')({ qty: Positive }) {}

class Counter extends Schema.Class<Counter>('Counter240')({ x: Int }) {
  #bumps = 0
  bump(): void {
    this.#bumps++
  }
  fresh(): boolean {
    return this.#bumps === 0
  }
}

/** A part a check reads, and a change of it in place that its Schema refuses, by `Reflect.set` or a built-in method. */
interface Victim<S extends Schema.Top> {
  readonly name: string
  readonly schema: S
  readonly make: () => S['Type']
  /** The change; false where the part would not take it (frozen). */
  readonly spoil: (victim: S['Type']) => boolean
  /** Ends a lie the change told (a prototype it swapped in), so the oracle reads what the part holds. */
  readonly unmask?: (victim: object) => void
}

/** A victim as its name, whether its change applies to a fresh part, and the laws over it. */
const victim = <S extends Schema.Top>(each: Victim<S>) => ({
  name: each.name,
  spoils: () => each.spoil(each.make()),
  law: () =>
    trappedLaw(each.schema, () => {
      const held = each.make()
      return [held, () => each.spoil(held)] as const
    }),
  returned: () => returnedLaw(each.schema, each.make, each.spoil, each.unmask),
  opaque: () => opaqueLaw(each.schema, each.make, each.spoil, each.unmask),
})

/** A Date whose prototype answers `getTime` as 1000, whatever it holds. */
const lyingDate = Object.create(Date.prototype, { getTime: { value: () => 1000 } })

const victims = [
  victim({
    name: 'an Option instance',
    schema: Schema.Option(Positive),
    make: () => Option.some(1),
    spoil: held => Reflect.set(held, 'value', -1),
  }),
  victim({
    name: 'a Date',
    schema: Schema.Date.check(Schema.isGreaterThanDate(new Date(0))),
    make: () => new Date(1000),
    spoil: held => (Date.prototype.setTime.call(held, -1000), true),
  }),
  victim({
    name: 'a Schema.Class instance',
    schema: Item,
    make: () => new Item({ qty: 1 }),
    spoil: held => Reflect.set(held, 'qty', -1),
  }),
  victim({
    name: 'a plain object',
    schema: Schema.Struct({ q: Positive }),
    make: () => ({ q: 1 }),
    spoil: held => Reflect.set(held, 'q', -1),
  }),
  victim({
    name: 'a class instance a Map holds',
    schema: Schema.ReadonlyMap(Schema.String, Item),
    make: () => new Map([['a', new Item({ qty: 1 })]]),
    spoil: held => Reflect.set(Map.prototype.get.call(held, 'a'), 'qty', -1),
  }),
  victim({
    name: 'what a Redacted hides',
    schema: Schema.Redacted(Schema.Struct({ q: Positive })),
    make: () => Redacted.make({ q: 1 }),
    spoil: held => Reflect.set(Redacted.value(held), 'q', -1),
  }),
  victim({
    name: 'a set',
    schema: Sets.of(Positive),
    make: () => new Set([1]),
    spoil: held => (Set.prototype.add.call(held, -1), true),
  }),
  // Row 240: state no freeze can hold, kept in internal slots or `#private` fields.
  victim({
    name: 'a typed array',
    schema: Schema.Uint8Array.check(
      Schema.makeFilter(bytes => (bytes[0] === 1 ? undefined : 'not one')),
    ),
    make: () => new Uint8Array([1]),
    spoil: held => Reflect.set(held, 0, 0),
  }),
  victim({
    name: 'a URL',
    schema: Schema.URL.check(
      Schema.makeFilter(url => (url.protocol === 'https:' ? undefined : 'not https')),
    ),
    make: () => new URL('https://a.example/'),
    spoil: held => Reflect.set(held, 'href', 'http://a.example/'),
  }),
  victim({
    name: 'search parameters',
    schema: Schema.URLSearchParams.check(
      Schema.makeFilter(params => (params.has('q') ? undefined : 'no q')),
    ),
    make: () => new URLSearchParams('q=1'),
    spoil: held => (URLSearchParams.prototype.delete.call(held, 'q'), true),
  }),
  victim({
    name: 'a class instance whose #private field a filter reads',
    schema: Counter.check(
      Schema.makeFilter(counter => (counter.fresh() ? undefined : 'not fresh')),
    ),
    make: () => new Counter({ x: 1 }),
    spoil: held => (held.bump(), true),
  }),
  // Row 241: a built-in a step gave, changed and its prototype swapped for one that lies.
  victim({
    name: 'a Date whose prototype the caller swaps',
    schema: Schema.Date.check(Schema.isGreaterThanDate(new Date(0))),
    make: () => new Date(1000),
    spoil: held => (
      Date.prototype.setTime.call(held, -1000),
      Reflect.setPrototypeOf(held, lyingDate)
    ),
    unmask: held => Reflect.setPrototypeOf(held, Date.prototype),
  }),
]

/**
 * Every check, given back a state it gave whose part under `schema` the
 * caller then changed in place (as a caller holding a state can): the
 * state each that admits gives must be one the oracle admits, once the
 * change's lie (`unmask`) ends. `Transition.step` and the step check start
 * from the state they gave; the lowered check from its own.
 */
function returnedLaw<T>(
  schema: Schema.Top,
  make: () => T,
  spoil: (part: T) => boolean,
  unmask: (part: object) => void = () => {},
): ReadonlyArray<string> {
  const State = Schema.Struct({ v: schema, n: Int })
  const oracle = checkerOf(State)
  const step = stepCheckOf(State)
  const portable = portableCheck(checkOf(State))
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  // Each check moves `n`, so no step is one that changes nothing, which hands its state back unchecked.
  const moved = (state: unknown) => ({
    ...Object(state),
    n: Number(Reflect.get(Object(state), 'n')) + 1,
  })
  const sides: Record<string, (before: unknown, next: unknown) => Option.Option<unknown>> = {
    'step check': (before, next) => Result.getSuccess(step(before, moved(next))),
    'Transition.step': (_, next) =>
      // cast: the state a step gave, read back as the start of the next
      Option.map(
        Result.getSuccess(Transition.step(SetN, next as typeof State.Type, { n: moved(next).n })),
        each => each.state,
      ),
  }
  Option.map(portable, check => {
    sides['lowered'] = (before, next) => {
      const checked = written([[check, []]], before, moved(next), [])
      return checked.ok ? Option.some(checked.state) : Option.none()
    }
  })
  const found: Array<string> = []
  for (const [name, check] of Object.entries(sides)) {
    const first = check(undefined, { v: make(), n: 0 })
    // A page holds a plain Option, never Effect's: the lowered check refuses that start alone.
    if (Option.isNone(first) && name === 'lowered') continue
    if (Option.isNone(first)) throw new Error(`${name} refused the start`)
    const part: unknown = Reflect.get(Object(first.value), 'v')
    // cast: the part a check gave at `v` is a copy of the victim it was handed
    if (!spoil(part as T)) continue
    const again = check(first.value, first.value)
    if (Predicate.isObject(part)) unmask(part)
    if (Option.isSome(again) && Result.isFailure(oracle(again.value))) found.push(name)
  }
  return found
}

/**
 * Every way a step runs a `Transition.opaque` whose `run` changes the part
 * under `schema` in place and returns the state it was handed, from a state
 * a step gave: `Transition.step`, `Machine.dispatch`, the step lifted into an
 * outer state, and the lowered check handed that state as both before and
 * after. The state each gives must be one the oracle admits, once the
 * change's lie (`unmask`) ends: a step that seems to change nothing still
 * reads again what no freeze holds (row 242).
 */
function opaqueLaw<T>(
  schema: Schema.Top,
  make: () => T,
  spoil: (part: T) => boolean,
  unmask: (part: object) => void = () => {},
): ReadonlyArray<string> {
  const State = Schema.Struct({ v: schema, n: Int })
  const Outer = Schema.Struct({ inner: State, m: Int })
  const oracle = checkerOf(State)
  const portable = portableCheck(checkOf(State))
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const SetM = Transition.make({
    state: Outer,
    input: Schema.Struct({ m: Int }),
    apply: ({ state, input }) => [Transition.set(state.m, input.m)],
  })
  // The part the run changed, once it took the change.
  let spoiled: Option.Option<unknown> = Option.none()
  const change = (part: unknown) => {
    // cast: the part a step gave at `v` is a copy of the victim
    if (spoil(part as T)) spoiled = Option.some(part)
  }
  const InPlace = Transition.opaque({
    name: 'InPlace',
    state: State,
    input: Schema.Struct({}),
    reads: () => [],
    writes: ({ state }) => [state.v],
    run: state => {
      change(state.v)
      return state
    },
  })
  const machine = Machine.make({ state: State, transitions: { InPlace } })
  const Lifted = Transition.lift(Path.from(Outer).inner, InPlace)
  const start = (): typeof State.Type => {
    const first = Transition.step(SetN, { v: make(), n: 0 }, { n: 1 })
    if (Result.isFailure(first)) throw new Error('the start was refused')
    return first.success.state
  }
  const given = (outcome: Option.Option<{ readonly state: unknown }>) =>
    Option.map(outcome, each => each.state)
  const sides: Record<string, (state: typeof State.Type) => Option.Option<unknown>> = {
    'Transition.step': state => given(Result.getSuccess(Transition.step(InPlace, state, {}))),
    'Machine.dispatch': state =>
      given(Result.getSuccess(Machine.dispatch(machine, state, { _tag: 'InPlace', input: {} }))),
    // Lifted into an outer state a step gave, as a machine holds one.
    lifted: state => {
      const outer = Transition.step(SetM, { inner: state, m: 0 }, { m: 1 })
      if (Result.isFailure(outer)) throw new Error('the outer start was refused')
      return Option.map(
        given(Result.getSuccess(Transition.step(Lifted, outer.success.state, {}))),
        each => Reflect.get(Object(each), 'inner'),
      )
    },
  }
  Option.map(portable, check => {
    sides['lowered'] = state => {
      // The page's own opaque step changed its state in place and handed it back.
      change(state.v)
      const checked = written([[check, []]], state, state, [['v']])
      return checked.ok ? Option.some(checked.state) : Option.none()
    }
  })
  const found: Array<string> = []
  for (const [name, side] of Object.entries(sides)) {
    spoiled = Option.none()
    const after = side(start())
    if (Option.isNone(spoiled)) continue
    unmask(Object(spoiled.value))
    if (Option.isSome(after) && Result.isFailure(oracle(after.value))) found.push(name)
  }
  return found
}

/**
 * Every check, given a state in which a proxy's trap changes another part at
 * its `k`th run: the step's check, `Transition.step`, the oracle at an entry
 * and the lowered check. The state each that admits gives (the copy it
 * checked, row 240) must be one the oracle admits, run again once the check
 * is done, whatever the trap did to the caller's value. `fresh` makes the
 * part under `schema` and its change.
 */
function trappedLaw(
  schema: Schema.Top,
  fresh: () => readonly [unknown, () => boolean],
): ReadonlyArray<string> {
  const State = Schema.Struct({ v: schema, p: Schema.Struct({ x: Int }), n: Int })
  const oracle = checkerOf(State)
  const step = stepCheckOf(State)
  const portable = portableCheck(checkOf(State))
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const trapped = (k: number) => {
    const [v, spoil] = fresh()
    let fired = false
    return { fired: () => fired, state: { v, p: trapAt(k, () => (fired = spoil())), n: 0 } }
  }
  const found: Array<string> = []
  const admits = (name: string, k: number, admitted: boolean, after: unknown, fired: boolean) => {
    if (fired && admitted && Result.isFailure(oracle(after))) found.push(`${name} k=${k}`)
  }
  for (let k = 1; k <= 40; k++) {
    {
      const { fired, state } = trapped(k)
      const checked = step(undefined, state)
      admits('step check', k, Result.isSuccess(checked), Result.getOrUndefined(checked), fired())
    }
    {
      const { fired, state } = trapped(k)
      const r = Transition.step(SetN, state, { n: 1 })
      admits(
        'Transition.step',
        k,
        Result.isSuccess(r),
        Result.isSuccess(r) && r.success.state,
        fired(),
      )
    }
    {
      const { fired, state } = trapped(k)
      const checked = oracle(state)
      admits('oracle', k, Result.isSuccess(checked), Result.getOrUndefined(checked), fired())
    }
    Option.map(portable, check => {
      const { fired, state } = trapped(k)
      const checked = written([[check, []]], undefined, state, [])
      admits('lowered', k, checked.ok, checked.ok && checked.state, fired())
    })
  }
  return found
}

describe('the law holds while code that runs during a check changes the state (row 239)', () => {
  it.each(victims.map(each => [each.name, each] as const))('%s', (_, each) => {
    expect(each.spoils()).toBe(true)
    expect(each.law()).toEqual([])
  })
})

describe('the law holds where the caller changes a state a step gave (row 241)', () => {
  it.each(victims.map(each => [each.name, each] as const))('%s', (_, each) => {
    expect(each.returned()).toEqual([])
  })
})

describe('the law holds where an opaque step changes a part in place and hands its state back (row 242)', () => {
  it.each(victims.map(each => [each.name, each] as const))('%s', (_, each) => {
    expect(each.opaque()).toEqual([])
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
    // The `Written` stage handed that state as `before` reads it only for a shortcut: no getter runs.
    const stage = Option.getOrThrow(owned.keeps.written)
    expect(Result.isSuccess(stage.check(old, { v: { child: { n: 1 } } }, owned.writes))).toBe(true)
    expect(Result.isFailure(stage.check(old, { v: { child: { n: 'one' } } }, owned.writes))).toBe(
      true,
    )
    // A step is handed it as its state: read once by the `State` stage, the accessor is no value.
    const stepped = Transition.step(owned, old, { v: { child: { n: 1 } } })
    expect(Result.isFailure(stepped) && stepped.failure.why).toEqual(
      Why.State({
        at: [Segment.Field({ name: 'v' }), Segment.Key({ key: 'child' })],
      }),
    )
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
    // The copy a check gave, which a later step trusts.
    const before = Result.getOrThrow(checkerOf(Rows)(Keyed.make(Rows, [first])))
    if (!(before instanceof KeyedList)) throw new Error('the check gave no keyed list')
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

describe('a state is the copy a step checked (row 240)', () => {
  const B = Schema.Struct({ b: Int })
  const reason = (outcome: Result.Result<unknown, { readonly reason: string }>) =>
    Result.isSuccess(outcome) ? 'admitted' : outcome.failure.reason

  it('a tuple too short for the elements after its rest is checked whole', () => {
    const T = Schema.TupleWithRest(Schema.Tuple([Int]), [Schema.String, Int])
    const State = Schema.Struct({ t: T, b: Int })
    const before = { t: [2], b: 0 }
    const after = { ...before, b: 5 }
    expect(Result.isFailure(checkerOf(State)(after))).toBe(true)
    expect(stepCheckOf(State)(before, after)).toEqual(checkerOf(State)(after))
    expect(stepCheckOf(T)([3], [3])).toEqual(checkerOf(T)([3]))
    const SetB = Transition.make({
      state: State,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    // A start a caller read off the wire, which no type stands for: refused as the start (row 291).
    expect(reason(Transition.step(SetB, JSON.parse('{ "t": [1], "b": 0 }'), { b: 1 }))).toBe(
      'the state is not a value of its Schema at t.1',
    )
  })

  it('the state a step returns cannot be changed in place, and the next step checks it', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const SetB = Transition.make({
      state: State,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const first = Transition.step(SetB, { a: { n: 1 }, b: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const held = first.success.state
    expect(Object.isFrozen(held) && Object.isFrozen(held.a)).toBe(true)
    expect(Reflect.set(held.a, 'n', -5)).toBe(false)
    const second = Transition.step(SetB, held, { b: 2 })
    expect(
      Result.isSuccess(second) && Result.isSuccess(checkerOf(State)(second.success.state)),
    ).toBe(true)
  })

  it("the caller's own start parts and input are neither frozen nor changed: the state holds copies", () => {
    const State = Schema.Struct({
      xs: Schema.Array(Positive),
      v: Schema.Struct({ n: Positive }),
      b: Int,
    })
    const SetV = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Struct({ n: Positive }) }),
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    })
    const xs = [1, 2]
    const start = { xs, v: { n: 1 }, b: 0 }
    const v = { n: 2 }
    const first = Transition.step(SetV, start, { v })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    expect(Object.isFrozen(xs) || Object.isFrozen(v) || Object.isFrozen(start)).toBe(false)
    expect(first.success.state.xs).not.toBe(xs)
    expect(first.success.state.v).not.toBe(v)
    xs.push(-7)
    v.n = -1
    expect(first.success.state).toEqual({ xs: [1, 2], v: { n: 2 }, b: 0 })
    expect(reason(Transition.step(SetV, first.success.state, { v: { n: 3 } }))).toBe('admitted')
  })

  it('a step that changes nothing gives the state a step gave as it is', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const Keep = Transition.make({
      state: State,
      input: B,
      when: ({ input }) => Eq.is(input.b, input.b),
      apply: () => [],
    })
    const first = Transition.step(Keep, { a: { n: 1 }, b: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const second = Transition.step(Keep, first.success.state, { b: 1 })
    expect(Result.isSuccess(second) && second.success.state).toBe(first.success.state)
  })

  it('a step that changes nothing makes no state: it hands back the one the caller built, once admitted', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const SetB = Transition.make({
      state: State,
      input: B,
      when: ({ input }) => Eq.is(input.b, input.b),
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const built = { a: { n: 1 }, b: 0 }
    const same = Transition.step(SetB, built, { b: 0 })
    expect(Result.isSuccess(same) && same.success.state).toBe(built)
    const machine = Machine.make({ state: State, transitions: { SetB } })
    expect(Machine.update(machine, built, { _tag: 'SetB', input: { b: 0.5 } })[0]).toBe(built)
    // The first step that changes something copies the state whole and checks it.
    const changed = Transition.step(SetB, built, { b: 2 })
    if (Result.isFailure(changed)) throw new Error('the changing step was refused')
    expect([changed.success.state === built, changed.success.state.a === built.a]).toEqual([
      false,
      false,
    ])
    expect(Object.isFrozen(changed.success.state)).toBe(true)
    // And refuses one it cannot admit, a no-op too, as the start's fault (row 291).
    const bad = { a: { n: -1 }, b: 0 }
    const refusedStart = (stepped: Result.Result<unknown, Transition.Refused>) =>
      Result.isFailure(stepped) && stepped.failure.why._tag
    expect(refusedStart(Transition.step(SetB, bad, { b: 0 }))).toBe('State')
    expect(refusedStart(Transition.step(SetB, bad, { b: 1 }))).toBe('State')
  })

  it('the lowered check hands back a state no write changed, and checks one a write did', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const owners = [[Option.getOrThrow(portableCheck(checkOf(State))), []]] as const
    const built = { a: { n: -1 }, b: 0 }
    const same = written(owners, built, built, [])
    expect(same.ok && same.state).toBe(built)
    expect(written(owners, built, { ...built, b: 1 }, []).ok).toBe(false)
  })

  it('a keyed row the caller holds is copied: a change to it never reaches the state', () => {
    const row = goodLine('a')
    const SetTotal = Transition.make({
      state: Cart,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.total, input.b)],
    })
    const first = Transition.step(SetTotal, { lines: Keyed.make(Lines, [row]), total: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    row.qty = -1
    expect(Option.map(first.success.state.lines.get('a'), each => each.qty)).toEqual(Option.some(1))
    expect(reason(Transition.step(SetTotal, first.success.state, { b: 2 }))).toBe('admitted')
  })

  it('a Set, a Map, an Option and a class instance are copied, and a copy changed in place is checked again', () => {
    class Box extends Schema.Class<Box>('Box')({ n: Positive }) {}
    const State = Schema.Struct({
      s: Sets.of(Positive),
      m: Schema.ReadonlyMap(Schema.String, Positive),
      o: Schema.Option(Schema.Array(Positive)),
      c: Box,
      b: Int,
    })
    const step = Transition.make({
      state: State,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const s = new Set([1])
    const m = new Map([['a', 1]])
    const list = [1]
    const box = new Box({ n: 1 })
    const first = Transition.step(step, { s, m, o: Option.some(list), c: box, b: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const held = first.success.state
    expect([held.s === s, held.m === m, held.c === box]).toEqual([false, false, false])
    expect(held.c).toBeInstanceOf(Box)
    // The caller's parts change as they please; the state does not.
    s.add(-1)
    m.set('b', -1)
    list.push(-1)
    Reflect.set(box, 'n', -1)
    expect(reason(Transition.step(step, held, { b: 2 }))).toBe('admitted')
    // A Set or a Map a state holds is the step's copy, which its own methods change: it is read again.
    Set.prototype.add.call(held.s, -1)
    expect(Result.isFailure(Transition.step(step, held, { b: 2 }))).toBe(true)
  })

  it('a state whose reads differ is checked as the copy read once', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const good = { n: 1 }
    const bad = { n: -1 }
    let reads = 0
    const state = new Proxy(
      { a: good, b: 0 },
      {
        get: (target, key, receiver) =>
          key !== 'a' ? Reflect.get(target, key, receiver) : ++reads === 2 ? good : bad,
      },
    )
    const SetB = Transition.make({
      state: State,
      input: B,
      apply: ({ state: s, input }) => [Transition.set(s.b, input.b)],
    })
    // The state is read once, by its own data, into the copy every stage reads: its `get` is never asked.
    const stepped = Transition.step(SetB, state, { b: 1 })
    expect(Result.isSuccess(stepped) && stepped.success.state).toEqual({ a: { n: 1 }, b: 1 })
    expect(reads).toBe(0)
  })

  it('a function in a state is refused at its place, named', () => {
    const Counter = Schema.declare((u): u is () => number => typeof u === 'function')
    const State = Schema.Struct({ f: Counter, b: Int })
    const SetB = Transition.make({
      state: State,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const stepped = Transition.step(SetB, { f: () => 0, b: 0 }, { b: 1 })
    expect(Result.isFailure(stepped) && stepped.failure.why).toEqual(
      Why.Unreadable({ stage: 'State', at: [Segment.Field({ name: 'f' })], kind: 'a function' }),
    )
  })

  it('a value that refuses to freeze is copied, and the caller changing it reaches no state', () => {
    const State = Schema.Struct({ a: Schema.Struct({ n: Positive }), b: Int })
    const child = new Proxy({ n: 1 }, { preventExtensions: () => false })
    const checked = stepCheckOf(State)(undefined, { a: child, b: 0 })
    if (Result.isFailure(checked)) throw new Error('the check refused')
    expect(Reflect.set(child, 'n', -1)).toBe(true)
    expect(Result.isSuccess(stepCheckOf(State)(checked.success, checked.success))).toBe(true)
  })

  it('a state before the step that refuses to freeze is not read for its scalars', () => {
    const State = Schema.Struct({ n: Positive, b: Int })
    let reads = 0
    // Its field reads as passing for the whole check, then as the failing value the step wrote.
    const before = new Proxy(
      { n: 1, b: 0 },
      {
        preventExtensions: () => false,
        get: (target, key, receiver) =>
          key === 'n' && ++reads > 1 ? -1 : Reflect.get(target, key, receiver),
      },
    )
    const after = { n: -1, b: 0 }
    expect(stepCheckOf(State)(before, after)).toEqual(checkerOf(State)(after))
  })

  it('a scalar is taken as before only at the position the same length chose', () => {
    // [Int, ...String[], Int]: the last position is an Int, every other after the first a String.
    const T = Schema.TupleWithRest(Schema.Tuple([Int]), [Schema.String, Int])
    // The copy a check gave, which a later step trusts.
    const before = Result.getOrThrow(checkerOf(T)([1, 'a', 2]))
    const after = [1, 'a', 2, 3]
    expect(Result.isFailure(checkerOf(T)(after))).toBe(true)
    expect(stepCheckOf(T)(before, after)).toEqual(checkerOf(T)(after))
  })

  it('a scalar is not taken as before from a list that fails', () => {
    const Xs = Schema.Struct({ xs: Schema.Array(Positive) })
    // A copy MetaKit made, whose parts are read; one the caller built never is.
    const before = stepCopyOf(Xs)({ xs: [-1, 1] }, copying())
    const after = { xs: [-1, 2] }
    expect(Result.isFailure(stepCheckOf(Xs)(before, after))).toBe(true)
  })

  it('a field the state before did not hold is read, whatever value it now has', () => {
    const State = Schema.Struct({ o: Schema.optionalKey(Positive), b: Int })
    const after = { o: undefined, b: 0 }
    expect(Result.isFailure(checkerOf(State)(after))).toBe(true)
    const before = Result.getOrThrow(checkerOf(State)({ b: 0 }))
    expect(stepCheckOf(State)(before, after)).toEqual(checkerOf(State)(after))
  })

  it('a required field named as `Object.prototype` names one is not read through the prototype', () => {
    const Ctor = Schema.Struct({ constructor: Schema.Unknown })
    expect(Result.isFailure(checkerOf(Ctor)({}))).toBe(true)
    expect(stepCheckOf(Ctor)({ constructor: 1 }, {})).toEqual(checkerOf(Ctor)({}))
  })

  it("a keyed row holding a Set: the caller's Set is copied, and the state's own changed in place is read again", () => {
    const Row = Schema.Struct({ id: Schema.String, s: Sets.of(Positive) })
    const Rows = Arr.keyed(Row, each => each.id)
    const State = Schema.Struct({ rows: Rows, b: Int })
    const SetS = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, s: Sets.of(Positive) }),
      apply: ({ state, input }) => [Transition.patch(state.rows, input.id, () => ({ s: input.s }))],
    })
    const kept = new Set([1])
    const first = Transition.step(
      SetS,
      {
        rows: Keyed.make(Rows, [
          { id: 'a', s: kept },
          { id: 'b', s: new Set([1]) },
        ]),
        b: 0,
      },
      { id: 'b', s: new Set([2]) },
    )
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const again = () => Transition.step(SetS, first.success.state, { id: 'b', s: new Set([3]) })
    kept.add(-1)
    expect(Result.isSuccess(again())).toBe(true)
    const held = Option.getOrThrow(first.success.state.rows.get('a')).s
    Set.prototype.add.call(held, -1)
    expect(Result.isFailure(again())).toBe(true)
  })

  it('a new keyed row holding a Set leaves its list checked again', () => {
    const Row = Schema.Struct({ id: Schema.String, s: Schema.NullOr(Sets.of(Positive)) })
    const Rows = Arr.keyed(Row, each => each.id)
    const State = Schema.Struct({ rows: Rows, b: Int })
    const SetS = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, s: Sets.of(Positive) }),
      apply: ({ state, input }) => [Transition.patch(state.rows, input.id, () => ({ s: input.s }))],
    })
    const SetB = Transition.make({
      state: State,
      input: B,
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const start = { rows: Keyed.make(Rows, [{ id: 'a', s: null }]), b: 0 }
    expect(Result.isSuccess(Transition.step(SetB, start, { b: 1 }))).toBe(true)
    const first = Transition.step(SetS, start, { id: 'a', s: new Set([1]) })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const held = Option.flatMap(first.success.state.rows.get('a'), row =>
      Option.fromNullishOr(row.s),
    )
    if (Option.isNone(held)) throw new Error('the row holds no set')
    // A step that leaves the list as it is reads it, and does not take it as one that cannot change.
    expect(Result.isSuccess(Transition.step(SetB, first.success.state, { b: 2 }))).toBe(true)
    Reflect.apply(Set.prototype.add, held.value, [-1])
    expect(Result.isFailure(Transition.step(SetB, first.success.state, { b: 3 }))).toBe(true)
  })

  it('a value whose reading throws is refused at its place, named', () => {
    const Holder = Schema.Struct({ n: Positive })
    const once = new Proxy(
      { n: 1 },
      {
        getPrototypeOf: () => {
          throw new Error('reading the prototype')
        },
      },
    )
    expect(stepCheckOf(Holder)({ n: 2 }, once)).toEqual(
      Result.fail(WholeFailure.Unreadable({ at: [], kind: 'a value whose reading throws' })),
    )
  })
})

describe("the lowered step's check reads a copy too (row 240)", () => {
  /** Whether the lowered check of `schema` refuses `after`, from `before`. */
  const refuses = (schema: Schema.Top) => {
    const check = Option.getOrThrow(portableCheck(checkOf(schema)))
    return (before: unknown, after: unknown) => !written([[check, []]], before, after, []).ok
  }

  it("a page's Set changed in place is read again: only a copy a check made is trusted", () => {
    const State = Schema.Struct({ s: Sets.of(Positive), b: Int })
    const s = new Set([1])
    const state = { s, b: 0 }
    expect(refuses(State)(undefined, state)).toBe(false)
    s.add(-1)
    expect(refuses(State)(state, { ...state, b: 1 })).toBe(true)
  })

  it("gives the copy it checked, which no change to the page's value reaches", () => {
    const State = Schema.Struct({ xs: Schema.Array(Positive), b: Int })
    const check = Option.getOrThrow(portableCheck(checkOf(State)))
    const xs = [1]
    const checked = written([[check, []]], undefined, { xs, b: 0 }, [])
    if (!checked.ok) throw new Error('the check refused')
    xs.push(-1)
    expect(checked.state).toEqual({ xs: [1], b: 0 })
    expect(Object.isFrozen(xs)).toBe(false)
  })

  it('a key the struct does not declare, held as an accessor, is refused', () => {
    const State = Schema.Struct({ n: Positive })
    const after = Object.defineProperty({ n: 1 }, 'extra', { get: () => 1, enumerable: true })
    expect(refuses(State)({ n: 1 }, after)).toBe(true)
  })

  it('a scalar is not taken as before from a state that fails', () => {
    const State = Schema.Struct({ n: Positive, b: Int })
    expect(refuses(State)({ n: -1, b: 0 }, { n: -1, b: 1 })).toBe(true)
  })

  it('a scalar is taken as before only at the place the same length chose', () => {
    const T = Schema.TupleWithRest(Schema.Tuple([Int]), [Schema.String, Int])
    const before = Result.getOrThrow(checkerOf(T)([1, 'a', 2]))
    expect(refuses(T)(before, [1, 'a', 2, 3])).toBe(true)
  })
})
