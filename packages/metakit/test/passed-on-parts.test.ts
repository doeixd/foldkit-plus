/**
 * A record only passed on is stored as it was, part by part: only its numbers
 * and texts are in the form a term reads, and undeclared keys are left out.
 * Every kind of part a term reads otherwise than it is held stands here beside,
 * and above, every absence reading cannot tell from another, to three depths,
 * through a list, a record, an Option and a member of a union. What is expected
 * is written from that sentence, never taken from a run.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { moved } from '../src/loweredPlaced.js'
import { placeGuideOf, portableGuide } from '../src/placeGuideData.js'
import { isReading } from '../src/placeReading.js'
import { readBy } from '../src/readBySchema.js'

const { Int, NullOr, Struct } = Schema
const some = Option.some
const none = Option.none()

class Held extends Schema.Class<Held>('Held')({
  n: Schema.Option(NullOr(Int)),
  k: Schema.Number,
}) {}

/** `value` as text, with every difference of form in it: which absence, which zero, which class, which keys. */
const form = (value: unknown): string => {
  if (value === undefined) return 'undefined'
  if (Object.is(value, -0)) return '-0'
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  if (Option.isOption(value))
    return Option.match(value, { onNone: () => 'None', onSome: held => `Some(${form(held)})` })
  if (Array.isArray(value)) return `[${value.map(form).join()}]`
  // A set has no order of its own.
  if (value instanceof Set) return `Set(${[...value].map(form).sort().join()})`
  const fields = Reflect.ownKeys(value).map(
    key => `${String(key)}:${form(Reflect.get(value, key))}`,
  )
  return `${value instanceof Held ? 'Held' : ''}{${fields.sort().join()}}`
}

/** What reading cannot tell from None. */
const absences = {
  'Some(null)': { schema: Schema.Option(NullOr(Int)), held: some(null) },
  'Some(undefined)': { schema: Schema.Option(Schema.UndefinedOr(Int)), held: some(undefined) },
  'Some(None)': { schema: Schema.Option(Schema.Option(Int)), held: some(none) },
  None: { schema: Schema.Option(NullOr(Int)), held: none },
}

const INSTANCE = 'an instance of a class'
const instance = new Held({ n: some(null), k: -0 })

/** What makes a term read a value otherwise than it is held: the fields that do, and those stored. */
const others: Record<
  string,
  { readonly fields: Schema.Struct.Fields; readonly held: object; readonly stored: object }
> = {
  'a zero below none': { fields: { k: Schema.Number }, held: { k: -0 }, stored: { k: 0 } },
  'a lone surrogate': {
    fields: { k: Schema.String },
    held: { k: '\ud800' },
    stored: { k: '\ufffd' },
  },
  'a key that is one': {
    fields: { k: Schema.Record(Schema.String, Int) },
    held: { k: { '\ud800': 1 } },
    stored: { k: { '\ufffd': 1 } },
  },
  'a set out of order': {
    fields: { k: Sets.of(Int) },
    held: { k: new Set([2, 1]) },
    stored: { k: new Set([2, 1]) },
  },
  'an undeclared key': { fields: { k: Int }, held: { k: 1, x: 2 }, stored: { k: 1 } },
  'an undeclared key and a zero': {
    fields: { k: Schema.Number },
    held: { k: -0, x: 2 },
    stored: { k: 0 },
  },
  // The instance is one part, so it stays the object it was, its own zero included.
  [INSTANCE]: { fields: { k: Held }, held: { k: instance }, stored: { k: instance } },
  'an undefined': {
    fields: { k: Schema.optional(Int) },
    held: { k: undefined },
    stored: { k: undefined },
  },
  'a key left out': { fields: { k: Schema.optional(Int) }, held: {}, stored: {} },
  'an Option in an Option': {
    fields: { k: Schema.Option(Schema.Option(Schema.Number)) },
    held: { k: some(some(-0)) },
    stored: { k: some(some(0)) },
  },
}

/** What a value stands in. */
const holders: Record<
  string,
  { readonly of: (inner: Schema.Top) => Schema.Top; readonly put: (value: unknown) => unknown }
> = {
  list: { of: inner => Schema.Array(inner), put: value => [value, value] },
  record: { of: inner => Struct({ r: inner }), put: value => ({ r: value }) },
  Option: { of: inner => Schema.Option(inner), put: value => some(value) },
  member: {
    of: inner =>
      Schema.Union([
        Schema.TaggedStruct('A', { r: inner }),
        Schema.TaggedStruct('B', { r: Schema.String }),
      ]),
    put: value => ({ _tag: 'A', r: value }),
  },
}

/** Each way down of up to two holders. */
const ways = [
  [],
  ...Object.keys(holders).map(one => [one]),
  ...Object.keys(holders).flatMap(one =>
    Object.keys(holders).map(two =>
      // No path reaches an Option of an Option, so a record stands around it.
      one === 'Option' && two === 'Option' ? ['record', one, two] : [one, two],
    ),
  ),
]
const below = (way: ReadonlyArray<string>, inner: Schema.Top): Schema.Top =>
  way.reduceRight<Schema.Top>((schema, name) => holders[name]!.of(schema), inner)
const putBelow = (way: ReadonlyArray<string>, inner: unknown): unknown =>
  way.reduceRight<unknown>((value, name) => holders[name]!.put(value), inner)

interface Case {
  readonly name: string
  readonly schema: Schema.Top
  readonly held: unknown
  readonly stored: unknown
  /** What the place holds before the write, so that nothing expected is there already. */
  readonly before: unknown
}

const casesOf = (other: (typeof others)[string]): ReadonlyArray<Case> =>
  Object.entries(absences).flatMap(([absence, { schema, held }]) =>
    ways.flatMap((way): ReadonlyArray<Case> => {
      const another = Option.isNone(held) ? some(null) : none
      const at = `${absence} in ${way.join(' of ') || 'the record itself'}`
      return [
        {
          name: `${at}, beside`,
          schema: below(way, Struct({ n: schema, ...other.fields })),
          held: putBelow(way, { n: held, ...other.held }),
          stored: putBelow(way, { n: held, ...other.stored }),
          before: putBelow(way, { n: another, ...other.stored }),
        },
        {
          name: `${at}, above`,
          schema: Struct({ v: below(way, Struct({ n: schema })), ...other.fields }),
          held: { v: putBelow(way, { n: held }), ...other.held },
          stored: { v: putBelow(way, { n: held }), ...other.stored },
          before: { v: putBelow(way, { n: another }), ...other.stored },
        },
      ]
    }),
  )

/** What each reader that stores a value passed on stores of `held`; none where no page is made of the Schema. */
const readers = (
  schema: any,
  before: unknown,
): Record<string, ((held: unknown) => unknown) | undefined> => {
  const State: any = Struct({ a: schema, b: schema })
  const From: any = Struct({ a: schema })
  const To: any = Struct({ b: schema })
  const apply: any = ({ state }: any) => [Transition.set(state.b, state.a)]
  const step: any = Transition.make({ state: State, input: Struct({}), apply })
  const make: any = Rec.make
  const migration: any = Migration.make({
    from: From,
    to: To,
    transform: ({ from }: any) => make(To, { b: from.a }),
  })
  const page = (made: () => any) => {
    try {
      return made()
    } catch (error) {
      if (!(error instanceof LowerUnsupportedError)) throw error
      return undefined
    }
  }
  const steps = page(() => Compile.transition(step))
  const migrates = page(() => Compile.migration(migration))
  const right = (answer: any) => (Result.isSuccess(answer) ? answer.success : answer.failure)
  return {
    step: held => {
      const answer = right(Transition.step(step, { a: held, b: before }, {}))
      return answer.state?.b ?? answer.why?._tag
    },
    'observed step': held => {
      const answer = right(Machine.stepObserved(step, { a: held, b: before }, {}))
      return answer.state?.b ?? answer.why?._tag
    },
    migration: held => {
      const answer = right(Migration.run(migration, { a: held } as never))
      return answer.b ?? answer.why?._tag
    },
    'compiled step':
      steps &&
      (held => {
        const answer = steps({ a: held, b: before }, {})
        return answer.ok ? answer.state.b : answer.why._tag
      }),
    'compiled migration':
      migrates &&
      (held => {
        const answer = migrates({ a: held })
        return answer.ok ? answer.value.b : answer.why._tag
      }),
  }
}

/** The kinds whose Schema no page checks. */
const UNPAGED = new Set(['a set out of order', INSTANCE, 'a key that is one'])

describe('a value passed on', () => {
  it('keeps both members of a set carried under Unknown without ordering them', () => {
    const side = Symbol('side')
    const held = {
      payload: new Set([
        { id: 1, [side]: 1 },
        { id: 1, [side]: 2 },
      ]),
    }
    const stores = readers(Struct({ payload: Schema.Unknown }), { payload: 0 })
    // Reading the set as a list would merge the rows and lose their distinct symbol fields.
    for (const name of ['step', 'compiled step', 'migration', 'compiled migration'])
      expect(stores[name]?.(held), name).toStrictEqual(held)
  })

  it.each(Object.entries(others))('keeps each part by itself beside %s', (kind, other) => {
    const apart: Array<string> = []
    let paged = 0
    for (const { name, schema, held, stored, before } of casesOf(other)) {
      for (const [reader, store] of Object.entries(readers(schema, before))) {
        if (store === undefined) continue
        if (reader.startsWith('compiled')) paged++
        const got = form(store(held))
        // An observed step holds plain data alone, and says so of an instance.
        const expected = reader === 'observed step' && kind === INSTANCE ? 'Unobservable' : stored
        if (got !== form(expected)) apart.push(`${name}, ${reader}: ${got}, not ${form(expected)}`)
      }
    }
    expect(apart).toEqual([])
    expect(paged > 0).toBe(!UNPAGED.has(kind))
  })

  it('is read as its Schema reads it where an instance holds a zero below none', () => {
    const read = Transition.make({
      state: Struct({ a: Held, b: Schema.Number }),
      input: Struct({}),
      apply: ({ state }) => [Transition.set(state.b, state.a.k)],
    })
    const stepped = Result.getOrThrow(Transition.step(read, { a: instance, b: 1 }, {}))
    expect(form(stepped.state.b)).toBe('0')
    expect(form(stepped.state.a)).toBe(form(instance))
  })

  it.each(ways)(
    'is stored by the member it was read by, with an undeclared key: %s %s',
    (...way) => {
      const Member = Schema.Union([
        Struct({ n: Schema.Option(NullOr(Int)), k: Schema.Number }),
        // Both members name k and n, but neither declares x.
        Schema.Record(Schema.String.check(Schema.isPattern(/^[kn]$/)), Schema.Option(NullOr(Int))),
      ])
      const stores = readers(below(way, Member), putBelow(way, { n: none, k: 1 }))
      const held = putBelow(way, { n: some(null), k: -0, x: 1 })
      const stored = form(putBelow(way, { n: some(null), k: 0 }))
      for (const name of ['step', 'observed step', 'migration'])
        expect(form(stores[name]?.(held)), name).toBe(stored)
    },
  )

  it('projects shared input at each source place before a destination can drop keys', () => {
    const base = Struct({ n: Schema.Option(NullOr(Int)) })
    const row = Schema.Union([base, Struct({ x: Schema.Option(Int), y: Int })])
    const { ast } = Struct({ base: Schema.Option(base), row })
    const held = { n: some(null), x: some(-0), extra: 1 }
    const value = { base: some(held), row: held }
    const expected = {
      base: some({ n: some(null) }),
      row: { n: some(null), x: some(0) },
    }
    const native = readBy(ast, value)
    if (!isReading(native)) throw Error('expected a record reading')
    expect(Option.getOrThrow(native.forPlace(ast, 'place'))).toStrictEqual(expected)
    const page = Result.getOrThrow(portableGuide(placeGuideOf(ast)))
    expect(moved(value, page, undefined, undefined, 'alike')).toStrictEqual(expected)
  })

  it.each(['named', 'indexed'])('keeps x in its declared form when %s', kind => {
    const slot = Schema.Option(NullOr(Int))
    const Member = Schema.Union([
      Struct({ n: slot, k: Schema.Number }),
      kind === 'named' ? Struct({ x: slot, y: Int }) : Schema.Record(Schema.String, slot),
    ])
    const stores = readers(Member, { n: none, k: 1 })
    const row = { n: some(null), k: -0 }
    for (const [name, store] of Object.entries(stores)) {
      // This index has no portable member check. The observation plan
      // cannot revive an Option at b.x through the index either.
      if (kind === 'indexed' && name.startsWith('compiled')) {
        expect(store, name).toBeUndefined()
        continue
      }
      const expected =
        kind === 'indexed' && name === 'observed step'
          ? 'Unobservable'
          : { n: some(null), k: 0, x: some(2) }
      expect(form(store?.({ ...row, x: some(2) })), name).toBe(form(expected))
      expect(store?.({ ...row, x: 2 }), name).toBe('Evaluation')
    }
  })

  it('drops an undeclared key but refuses a null where another member requires an Option', () => {
    const Member = Schema.Union([Struct({ n: Schema.Option(Int) }), Struct({})])
    for (const [name, store] of Object.entries(readers(Member, { n: some(1) }))) {
      expect(form(store?.({ x: null })), name).toBe('{}')
      expect(store?.({ n: null }), name).toBe('Evaluation')
    }
  })

  it('is refused where what is left without its undeclared keys is read apart by two members', () => {
    const Entries = Schema.Record(
      Schema.String.check(Schema.isPattern(/^y$/)),
      NullOr(Schema.Number),
    )
    const Member = Schema.Union([Entries, Struct({ y: Schema.optional(Schema.Number) })])
    // Neither declares x. Of the remaining {}, one reads no key, the other a null.
    const stores = readers(Member, { y: 1 })
    for (const name of ['step', 'observed step', 'migration']) {
      expect(form(stores[name]?.({ x: 'a' })), name).toBe('"Evaluation"')
      // Both take { y: 2 } too, and read it alike.
      expect(form(stores[name]?.({ x: 'a', y: 2 })), name).toBe('{y:2}')
    }
  })
})
