/**
 * A term put in place of a read is read as its value would be: what each door
 * composes answers as its parts do when they are run one after the other, for
 * every kind of value and every way the second part may read it.
 */
import { Arr, Eq, Expr, Node, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import { Option, Result, Schema } from 'effect'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { replaceReads } from '../src/replaceReads.js'
import { answer, type Kind, kinds, reads, typed } from './support/readKinds.js'

const { Unknown } = Schema

describe('a computed record substituted for a read with no Schema', () => {
  const substitute = (held: Node.Node, segments: string[], terminal: 'logical' | 'declared') => {
    const read = Node.Path({
      segments,
      ast: Option.none(),
      forms: { positions: [...segments.map(() => 'storage' as const), 'exact'], terminal },
    })
    return replaceReads(read, () =>
      Option.some({
        at: 1,
        held,
        computed: {
          refuse: why => {
            throw new Error(why)
          },
        },
      }),
    )
  }

  it('a logical read converts the supplied fields of a built record', () => {
    const Box = Schema.Struct({ x: Unknown })
    const built = Rec.make(Box, { x: Path.from(Box).x })
    const env = { x: { v: Option.some(4) } }
    expect(Expr.evaluate(built, env)).toEqual(env)
    const converted = substitute(Path.nodeOf(built), ['b'], 'logical')
    expect(Expr.evaluate(Expr.fromNode(converted), env)).toEqual({ x: { v: 4 } })
  })

  it('a computed part needs a Schema for conversion or an exact read', () => {
    const computed = Expr.opaque({}, () => ({ x: Option.some(4) }))
    expect(() => substitute(Path.nodeOf(computed), ['b', 'x'], 'logical')).toThrow(
      /converts a part/,
    )
    expect(() => substitute(Path.nodeOf(computed), ['b', 'x'], 'declared')).toThrow(/takes a part/)
  })
})
type Term = Expr.Expr<any, any>

/** A door that puts the read of `a` where `second` reads `b`, run over a value of `a`. */
type Door = (kind: Kind, first: Term, second: Term) => (a: unknown) => unknown
const over = (term: Term) => Fn.make({ b: Unknown }, () => term)
const doors: Readonly<Record<string, Door>> = {
  'Fn.compose': ({ field }, first, second) => {
    const fn = Fn.compose(
      Fn.make({ a: field }, () => first),
      over(second),
    )
    return a => Fn.run(fn, { a: Schema.encodeUnknownSync(field)(a) })
  },
  'Fn.contramap': ({ field }, first, second) => {
    const fn = Fn.contramap(over(second), { a: field }, () => ({ b: first }))
    return a => Fn.run(fn, { a: Schema.encodeUnknownSync(field)(a) })
  },
  'f.bare': (_, first, second) => {
    const term: Term = over(second).bare({ b: first })
    return a => Expr.eval(term, { a })
  },
  'Policy.substituteNext': (_, first, second) => {
    const term = Policy.substituteNext(within(second, 'next'), { b: within(first, 'row') } as any)
    return a => Expr.eval(term as Term, { row: { a } })
  },
}

/** `term` over one slice of an environment. */
const within = (term: Term, slice: string): Term =>
  Expr.fromNode(Node.inSlice(Path.nodeOf(term), [slice]))
const migrated = (migration: any, value: unknown) =>
  Result.getOrThrow(Migration.run(migration, value) as Result.Result<any, unknown>)
const moving = (from: Schema.Top, to: Schema.Top, transform: Term): any =>
  Migration.make({ from, to, transform: () => within(transform, 'from') } as any)

const partsOf = (first: Term, second: Term) => (a: unknown) =>
  Expr.eval(second, { b: Expr.eval(first, { a }) })

const sources = reads.slice(0, 2)
const asked = { whole: (read: any) => read, isNone: (read: any) => Opt.isNone(read) }

/**
 * A write does not say how its place stores what is written, so a read that gives
 * what is held, or takes it as it is, is refused by name. One that converts all it
 * reaches, as every read written through `Path` does, is answered.
 */
const refusesWritten = (door: string, read: string): boolean =>
  door === 'Policy.substituteNext' && /^(value|exact), |, declared$/.test(read)

describe.each(Object.entries(doors))('%s answers as its parts', (doorName, door) => {
  it.each(Object.entries(kinds))('%s', (_, kind) => {
    const wrong: Array<string> = []
    let answered = 0
    for (const source of sources)
      for (const read of reads)
        for (const inside of [[], ...(kind.inside ?? [])])
          for (const [name, ask] of Object.entries(asked)) {
            const first = source.at(kind.field, [], 'a')
            const second = ask(read.at(kind.field, inside))
            const parts = partsOf(first, second)
            if (refusesWritten(doorName, read.name)) {
              expect(() => door(kind, first, second)).toThrow(/takes a written value as it is held/)
              continue
            }
            const composed = door(kind, first, second)
            for (const a of kind.values) {
              const expected = answer(() => parts(a))
              if (expected !== 'refused') answered++
              const given = answer(() => composed(a))
              if (given !== expected)
                wrong.push(
                  `${source.name} then ${read.name}, ${name} of ${inside.join('.')} of ${inspect(a)}: ${given}, not ${expected}`,
                )
            }
          }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(kind.values.length)
  })
})

/** As `answer`, and of a refusal why. */
const shownOr = (ask: () => unknown): string => {
  const ran = Result.try(ask)
  const shown = answer(ask)
  return shown === 'refused' &&
    Result.isFailure(ran) &&
    CANNOT_TELL.test(inspect(ran.failure, { depth: 9 }))
    ? inspect(ran.failure, { depth: 9 })
    : shown
}

const { Int, NullOr, Struct } = Schema
const MaybeInt = Schema.Option(Int)
const { some } = Option
const none = Option.none()

/** Places a first part reads a value of any kind by, passed on as it is held, or by its Schema. */
const undescribed: Readonly<Record<string, Schema.Top>> = {
  'any value': Unknown,
  'null or any value': NullOr(Unknown),
  'an Option of any value': Schema.Option(Unknown),
  'a record of any value': Struct({ v: Unknown }),
  'a list of any value': Schema.Array(Unknown),
  'an Option': MaybeInt,
  'a record of an Option': Struct({ v: MaybeInt }),
}
const held: Readonly<Record<string, Schema.Top>> = {
  'an Option': MaybeInt,
  'an Option of a null': Schema.Option(NullOr(Int)),
  'an Option of an Option': Schema.Option(MaybeInt),
  'an Option of an Option of an Option': Schema.Option(Schema.Option(MaybeInt)),
  'an Option of any value': Schema.Option(Unknown),
  'null or an Option': NullOr(MaybeInt),
  'a number': Int,
  'any value': Unknown,
}
/** Each way a second part declares what it reads, beside the values it is asked of. */
const declaring: Readonly<
  Record<string, readonly [(of: Schema.Top) => Schema.Top, (of: unknown) => unknown]>
> = {
  'by itself': [of => of, of => of],
  'in a record': [of => Struct({ v: of }), v => ({ v })],
  'in a record that may lack it': [of => Struct({ v: Schema.optionalKey(of) }), v => ({ v })],
  'in a list': [of => Schema.Array(of), of => [of]],
  'in a list of records': [of => Schema.Array(Struct({ v: of })), v => [{ v }]],
  'in an Option of a record': [of => Schema.Option(Struct({ v: of })), v => some({ v })],
  'in a union': [of => Schema.Union([Struct({ v: of }), Struct({ w: Int })]), v => ({ v })],
}
const parts = [
  none,
  some(1),
  some(null),
  some(undefined),
  some(none),
  some(some(1)),
  some(some(none)),
  some(some(some(1))),
  null,
  1,
]
const missing = [{}, [], { w: 1 }]
const isTwiceNested = (value: unknown): boolean =>
  Option.isOption(value) &&
  Option.exists(value, inner => Option.isOption(inner) && Option.exists(inner, Option.isOption))

/**
 * What a composition is refused for where its parts answer: the term cannot say which of two values
 * the first part gave. Run in turn, each part knows its own.
 */
const CANNOT_TELL = /it may be the Option or what the Option held/

describe('a part no Schema describes is read by the next as it would be in turn', () => {
  it.each(Object.entries(undescribed))('%s', (_, from) => {
    const wrong: Array<string> = []
    let answered = 0
    for (const [target, inner] of Object.entries(held))
      for (const [where, [to, valued]] of Object.entries(declaring)) {
        // A path to an Option of what may be null itself is refused where it is written.
        const read = Result.try(() => typed.at(to(inner), []))
        if (Result.isFailure(read)) continue
        const second = read.success
        const first = typed.at(from, [], 'a')
        const kind = { field: from, values: [] } as unknown as Kind
        const values = [...parts.map(valued), ...missing].filter(value => Schema.is(from)(value))
        for (const [asks, ask] of Object.entries(asked))
          for (const [door, of] of Object.entries(doors)) {
            const composed = of(kind, first, ask(second))
            for (const a of values) {
              // The second part is asked of what its Schema admits, as a call of it would be.
              const between = Result.try((): unknown => Expr.eval(first, { a }))
              if (Result.isFailure(between) || !Schema.is(to(inner))(between.success)) continue
              const expected = answer(() => partsOf(first, ask(second))(a))
              const given = shownOr(() => composed(a))
              // The one composed reads no middle, so it meets no refusal of an Option that read does not declare.
              if (expected === 'refused' && target === 'any value') continue
              // An Option of any value that holds one: read once it is the Option inside, which only a second read opens.
              if (
                from === undescribed['an Option of any value'] &&
                Option.isOption(between.success)
              )
                continue
              if (expected !== 'refused') answered++
              if (given !== expected && !CANNOT_TELL.test(given))
                wrong.push(
                  `${door}, ${asks} of ${target} ${where}, ${inspect(a, { depth: 9 })}: ${given}, not ${expected}`,
                )
            }
          }
      }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(0)
  })

  it.each(Object.entries(undescribed))('stored by a migration: %s', (_, from) => {
    const wrong: Array<string> = []
    let answered = 0
    for (const [target, inner] of Object.entries(held))
      for (const [where, [to, valued]] of Object.entries(declaring)) {
        const [A, B, C]: ReadonlyArray<any> = [
          Struct({ a: from }),
          Struct({ b: to(inner) }),
          Struct({ c: to(inner) }),
        ]
        const built = Result.try(() => {
          const one = moving(A, B, Rec.make(B, { b: typed.at(from, [], 'a') } as any) as Term)
          const two = moving(B, C, Rec.make(C, { c: typed.at(to(inner), []) } as any) as Term)
          const both = Migration.compose(one, two)
          return {
            one,
            two,
            both,
            page: Result.getOrUndefined(Result.try(() => Compile.migration(both as any))) as any,
          }
        })
        if (Result.isFailure(built)) continue
        const { one, two, both, page } = built.success
        for (const a of [...parts.map(valued), ...missing].filter(value =>
          Schema.is(from)(value),
        )) {
          // Each write of such a value leaves out one level (#991), so in turn two go, and composed one.
          if (
            from === undescribed['an Option of any value'] &&
            target === 'an Option of any value' &&
            isTwiceNested(a)
          )
            continue
          const middle = Migration.run(one, { a } as never)
          // The one composed makes no state in the middle, so it checks none.
          if (Result.isFailure(middle)) continue
          const last = Migration.run(two, middle.success as never)
          // Nor does it read one, so it meets no refusal of that read (an Option where nothing declares it).
          if (Result.isFailure(last) && last.failure.why._tag === 'Evaluation') continue
          const expected = answer(() => Result.getOrThrow(last))
          const given = shownOr(() => migrated(both, { a }))
          if (expected !== 'refused') answered++
          const at = `${target} ${where}, ${inspect(a, { depth: 9 })}`
          if (given !== expected && !CANNOT_TELL.test(given))
            wrong.push(`${at}: ${given}, not ${expected}`)
          if (page === undefined) continue
          const shown = page({ a })
          const compiled = shown.ok ? answer(() => shown.value) : 'refused'
          if (compiled !== expected && compiled !== 'refused')
            wrong.push(`${at}: page ${compiled}, not ${expected}`)
        }
      }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(0)
  })
})

/** The kinds a record stores in an `Option`: a read that takes one as it is held is refused by name. */
const storedInOption = new Set([
  'an Option',
  'null or an Option',
  'an Option of a record',
  'an Option of a record that holds one',
])

/**
 * What else a read with no Schema is refused, by what the middle version stores otherwise than it was
 * written: an `Option` or a set inside, which only a conversion takes back, and a key left out for null.
 */
const HELD = ['option, declared', 'storage, declared']
const storedApart: Readonly<Record<string, ReadonlyArray<string>>> = {
  'a list of Options': HELD,
  'a list of records': HELD,
  'a keyed list': HELD,
  'a set of numbers': HELD,
  'a set of text': HELD,
  'a record': HELD,
  'a record in a record': HELD,
  'a tuple': HELD,
  'an Option of a record that holds one': HELD,
  'a record with a field that may be left out': [
    'with no Schema',
    'option, declared',
    'option, logical',
    'storage, declared',
    'storage, logical',
  ],
}

describe('Migration.compose answers as its migrations run one after the other', () => {
  it.each(Object.entries(kinds))('%s', (name, kind) => {
    const wrong: Array<string> = []
    const refused = new Set<string>()
    let answered = 0
    const Middle = Schema.Struct({ b: kind.field })
    const one = moving(
      Schema.Struct({ a: kind.field }),
      Middle,
      Rec.make(Middle, { b: reads[0]!.at(kind.field, [], 'a') } as any) as Term,
    )
    const To = Schema.Struct({ c: Unknown })
    for (const read of reads)
      for (const inside of [[], ...(kind.inside ?? [])])
        for (const [asks, ask] of Object.entries(asked)) {
          const two = moving(
            Middle,
            To,
            Rec.make(To, { c: ask(read.at(kind.field, inside)) } as any) as Term,
          )
          const composed = Result.try(() => Migration.compose(one, two))
          if (Result.isFailure(composed)) {
            expect(String(composed.failure)).toMatch(/the read of "from\.b[^"]*" (takes|converts)/)
            refused.add(read.name)
            continue
          }
          const both = composed.success
          for (const a of kind.values) {
            const expected = answer(() => migrated(two, migrated(one, { a })))
            if (expected !== 'refused') answered++
            const given = answer(() => migrated(both, { a }))
            if (given !== expected)
              wrong.push(
                `${read.name}, ${asks} of ${inside.join('.')} of ${inspect(a)}: ${given}, not ${expected}`,
              )
          }
        }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(0)
    const apart = storedApart[name] ?? []
    expect([...refused].filter(each => !/^(value|exact), /.test(each))).toEqual(apart)
    expect(refused.size > 0).toBe(storedInOption.has(name) || apart.length > 0)
  })
})

describe.each(['composed first', 'read first', 'the other Schema first'])('%s', order => {
  it('a function of a Schema no term met before answers as one of a Schema met already', () => {
    // Made anew for each order: what is kept of a Schema is kept by its node.
    const Rows = Schema.Array(Schema.Record(Schema.String, Unknown))
    const Beside = Schema.Struct({ rows: Rows })
    const held = [{ o: Option.none<number>() }]
    const free = Path.of<{ readonly v: typeof Rows.Type; readonly w: typeof Beside.Type }>()
    const env = { v: held, w: { rows: held } }
    const rows = () =>
      expect(Expr.evaluate(Fn.make({ b: Rows }, ({ b }) => b).bare({ b: free.v }), env)).toEqual([
        { o: null },
      ])
    const beside = () =>
      expect(Expr.evaluate(Fn.make({ b: Beside }, ({ b }) => b).bare({ b: free.w }), env)).toEqual({
        rows: [{ o: null }],
      })
    if (order === 'read first') {
      Expr.evaluate(Path.forSchema(Schema.Struct({ v: Rows })).v, { v: held })
      Expr.evaluate(Path.forSchema(Schema.Struct({ w: Beside })).w, { w: { rows: held } })
    }
    const asked = order === 'the other Schema first' ? [beside, rows] : [rows, beside]
    for (const ask of [...asked, ...asked]) ask()
  })
})

it.each<readonly [string, Option.Option<unknown>, number]>([
  ['some', some(1), 1],
  ['none', none, 5],
])(
  'a migration that opens %s inside what its first part passed on answers as the two in turn',
  (_, v, c) => {
    const [A, B, C] = [
      Struct({ a: Unknown }),
      Struct({ b: Struct({ v: MaybeInt }) }),
      Struct({ c: Int }),
    ]
    const one = moving(A, B, Rec.make(B, { b: typed.at(Unknown, [], 'a') } as any) as Term)
    const read = Opt.getOrElse(typed.at(Struct({ v: MaybeInt }), ['v']) as any, 5)
    const both = Migration.compose(one, moving(B, C, Rec.make(C, { c: read } as any) as Term))
    const two = moving(B, C, Rec.make(C, { c: read } as any) as Term)
    const a = { v }
    expect(migrated(two, migrated(one, { a }))).toEqual({ c })
    expect(migrated(both, { a })).toEqual({ c })
    expect(Compile.migration(both as any)({ a } as never)).toMatchObject({ ok: true, value: { c } })
  },
)

/** How a term comes to the record `held` of a state, which other records stand beside. */
const met: Readonly<Record<string, (state: any) => any>> = {
  'by its path': state => state.one,
  'found in a list': state =>
    Opt.getOrElse(
      Arr.find(state.rows, (row: any) => Eq.is(row.id, 1)),
      state.other,
    ),
  'where nothing is found': state =>
    Opt.getOrElse(
      Arr.find(state.rows, (row: any) => Eq.is(row.id, 7)),
      state.one,
    ),
  'first of a list': state => Opt.getOrElse(Arr.at(state.first, 0), state.other),
  'at an index': state => Opt.getOrElse(Arr.at(state.rows, 1), state.other),
  'by a match': state => Expr.matchOrElse(state.kind, { one: state.one }, state.other),
  'by a branch': state => Expr.when(Eq.is(state.one.id, 1), { then: state.one, else: state.other }),
}
const optional = Schema.optionalKey(Int)
/** The place a parameter declares, by what its Option holds. */
const declared: Readonly<Record<string, (n: Schema.Top) => Schema.Top>> = {
  'every field': n => Struct({ id: Int, n, s: Sets.of(Int), z: optional }),
  'fewer fields': n => Struct({ id: Int, n }),
  'a field more': n => Struct({ id: Int, n, y: optional }),
  'a union': n => Schema.Union([Struct({ id: Int, n }), Struct({ q: Int })]),
  'a union, of a member with a key left out': n =>
    Schema.Union([Struct({ id: Int, n, z: optional }), Struct({ q: Int })]),
  'a union, of a member with a set': n =>
    Schema.Union([Struct({ id: Int, n, s: Sets.of(Int) }), Struct({ q: Int })]),
}
const someNone = some(none)
const nothings = [none, some(null), some(undefined), some(2)]

describe('a value given to a parameter is stored as it was held, less what the parameter does not declare', () => {
  it.each([
    ['any value', Unknown],
    ['null or a number', NullOr(Int)],
  ])('an Option of %s', (_, inner) => {
    const n = Schema.Option(inner)
    const Held = Struct({ id: Int, n, s: Sets.of(Int), z: optional, x: Int })
    const wrong: Array<string> = []
    let stored = 0
    const compiled = new Set<string>()
    for (const [target, to] of Object.entries(declared)) {
      const To: any = to(n)
      const keys =
        target === 'every field' || target.endsWith('a set') ? ['id', 'n', 's'] : ['id', 'n']
      const State: any = Struct({
        one: Held,
        other: Held,
        kind: Schema.Literals(['one', 'other']),
        rows: Schema.Array(Held),
        first: Schema.Array(Held),
        out: NullOr(To),
      })
      const same: any = Fn.make({ v: To } as any, ({ v }: any) => v)
      for (const [how, meet] of Object.entries(met)) {
        const step: any = Transition.make({
          state: State,
          input: Struct({}),
          apply: ({ state }: any) => [Transition.set(state.out, same.bare({ v: meet(state) }))],
        } as any)
        const page = Result.getOrUndefined(Result.try((): any => Compile.transition(step)))
        for (const held of nothings.filter(value => Schema.is(n)(value))) {
          const one = { id: 1, n: held, s: new Set([2, 1]), x: 9 }
          const other = { ...one, id: 0, n: some(5) }
          const state = { kind: 'one', one, other, rows: [other, one], first: [one], out: null }
          const want = inspect(
            Object.fromEntries(Object.entries(one).filter(([key]) => keys.includes(key))),
            {
              depth: 9,
            },
          )
          const at = `${target}, met ${how}, of ${inspect(held)}`
          const ran: any = Transition.step(step, state as never, {} as never)
          const given = Result.isSuccess(ran)
            ? inspect((ran.success as any).state.out, { depth: 9 })
            : inspect(ran.failure, { depth: 9 })
          stored++
          if (given !== want) wrong.push(`${at}: ${given}, not ${want}`)
          const shown = page?.(state, {})
          if (shown === undefined) continue
          compiled.add(`${target}, ${how}`)
          const answered = shown.ok ? inspect(shown.state.out, { depth: 9 }) : 'refused'
          if (answered !== want) wrong.push(`${at}: page ${answered}, not ${want}`)
        }
      }
    }
    expect(wrong).toEqual([])
    expect(stored).toBeGreaterThan(100)
    // Four of the places, met in the five ways a page has: it writes no declared set, and lowers no `arr.at`.
    expect(compiled.size).toBe(20)
  })

  /** What a record holds beside `n` where it is read, as another place declares it, and held. */
  const beside: Readonly<Record<string, readonly [object, object, object]>> = {
    'an Option, declared null or a number': [{ m: MaybeInt }, { m: NullOr(Int) }, { m: none }],
    'an Option, declared null or an Option': [
      { m: MaybeInt },
      { m: NullOr(MaybeInt) },
      { m: none },
    ],
    'null or a number, declared an Option': [{ m: NullOr(Int) }, { m: MaybeInt }, { m: null }],
    'nothing, declared null or a number': [{}, { m: NullOr(Int) }, {}],
    'nothing, declared an Option': [{}, { m: MaybeInt }, {}],
  }

  it.each(Object.entries(beside))('or refused, beside %s', (_, [had, declares, held]) => {
    const n = Schema.Option(Unknown)
    const To: any = Struct({ n, ...declares })
    const State: any = Struct({ one: Struct({ n, x: Int, ...had }), out: NullOr(To) })
    const same: any = Fn.make({ v: To } as any, ({ v }: any) => v)
    const step: any = Transition.make({
      state: State,
      input: Struct({}),
      apply: ({ state }: any) => [Transition.set(state.out, same.bare({ v: state.one }))],
    } as any)
    const page: any = Compile.transition(step)
    for (const nothing of [some(null), some(undefined), someNone]) {
      const state = { one: { n: nothing, x: 9, ...held }, out: null }
      const ran: any = Transition.step(step, state as never, {} as never)
      const shown = page(state, {})
      // The value is kept whole or not stored at all: never a none for it.
      const stored = [
        ...(Result.isSuccess(ran) ? [(ran.success as any).state.out.n] : []),
        ...(shown.ok ? [shown.state.out.n] : []),
      ]
      for (const each of stored) expect(inspect(each)).toBe(inspect(nothing))
      // Of an Option in an Option evaluation cannot tell which was opened, and says so; a page can.
      const why = Result.isFailure(ran) ? inspect(ran.failure, { depth: 9 }) : ''
      // A lost Some can fail later at state validation instead of at the read.
      if (Result.isFailure(ran) && !shown.ok)
        expect(ran.failure).toMatchObject({ why: { _tag: shown.why._tag } })
      if (!CANNOT_TELL.test(why)) expect(shown.ok).toBe(Result.isSuccess(ran))
      else expect(nothing).toBe(someNone)
    }
  })

  /** `out` written the value `give` makes of the state `{ one: value }`, evaluated and compiled. */
  const written = (One: Schema.Top, Out: Schema.Top, give: (one: any) => any, value: unknown) => {
    const step: any = Transition.make({
      state: Struct({ one: One, out: NullOr(Out) }),
      input: Struct({}),
      apply: ({ state }: any) => [Transition.set(state.out, give(state.one))],
    } as any)
    const state = { one: value, out: null }
    const ran: any = Transition.step(step, state as never, {} as never)
    const page = Result.getOrUndefined(Result.try((): any => Compile.transition(step)))?.(state, {})
    return [
      Result.isSuccess(ran) ? inspect((ran.success as any).state.out, { depth: 9 }) : 'refused',
      page === undefined ? 'no page' : page.ok ? inspect(page.state.out, { depth: 9 }) : 'refused',
    ]
  }
  const call = (To: Schema.Top) => (v: any) =>
    (Fn.make({ v: To } as any, ({ v }: any) => v) as any).bare({ v })

  it.each([
    ['an Option of any value', Schema.Option(Unknown)],
    ['any value', Unknown],
  ])('through two parameters, the second declaring less of %s', (_, n) => {
    const First = Struct({ n, k: Int })
    for (const Second of [
      Struct({ n }),
      Struct({ n, z: optional }),
      Schema.Union([Struct({ n }), Struct({ q: Int })]),
    ])
      for (const held of nothings) {
        const want = inspect({ n: held }, { depth: 9 })
        const give = (one: any) => call(Second)(call(First)(one))
        expect(
          written(Struct({ n, k: Int, x: Int }), Second, give, { n: held, k: 1, x: 2 }),
        ).toEqual([want, want])
      }
  })

  it('and so is a field of a row found', () => {
    const inside = Struct({ n: Schema.Option(Unknown), k: Int })
    const More = Struct({ ...inside.fields, z: optional })
    const To = Struct({ i: More, id: Int })
    const Row = Struct({ i: inside, id: Int })
    const give = (one: any) =>
      Rec.get(
        call(NullOr(To))(Arr.find(one, (row: any) => Eq.is(row.id, 2))),
        ((record: any) => record.i) as never,
      )
    for (const held of nothings) {
      const want = inspect({ n: held, k: 1 }, { depth: 9 })
      const rows = [some(3), held].map((n, at) => ({ i: { n, k: 1 }, id: at + 1 }))
      expect(written(Schema.Array(Row), More, give, rows)).toEqual([want, 'no page'])
    }
  })

  it('and so is a field a function gives of it', () => {
    const inside = Struct({ n: Schema.Option(Unknown), k: Int })
    const To = Struct({ i: inside, z: optional })
    const give = (one: any) =>
      (Fn.make({ v: To } as any, ({ v }: any) => v.i) as any).bare({ v: one })
    for (const held of nothings) {
      const want = inspect({ n: held, k: 1 }, { depth: 9 })
      expect(written(Struct({ i: inside }), inside, give, { i: { n: held, k: 1 } })).toEqual([
        want,
        want,
      ])
    }
  })

  const n = Schema.Option(Unknown)
  const Either = Struct({
    kind: Schema.Literals(['a', 'b']),
    a: NullOr(Struct({ n, x: Int })),
    b: Struct({ n, y: Int }),
  })
  it.each<[string, (one: any) => any]>([
    ['if', one => Expr.when(Eq.is(one.kind, 'a'), { then: one.a, else: one.b })],
    ['match', one => Expr.matchOrElse(one.kind, { a: one.a }, one.b)],
    ['else', one => Opt.getOrElse(one.a, one.b)],
  ])('whichever of two records an %s takes, which declare other fields', (name, choose) => {
    const To = Struct({ n })
    for (const held of nothings) {
      const want = inspect({ n: held }, { depth: 9 })
      const other = some(7)
      for (const [kind, a, b] of [
        ['a', held, other],
        ['b', other, held],
      ] as const)
        expect(
          written(Either, To, one => call(To)(choose(one)), {
            kind,
            a: name === 'else' && kind === 'b' ? null : { n: a, x: 1 },
            b: { n: b, y: 1 },
          }),
        ).toEqual([want, want])
    }
  })

  it.each([
    ['any value', Unknown],
    ['null or a number', NullOr(Int)],
  ])('through a parameter that says nothing of an Option of %s', (_, inner) => {
    const n = Schema.Option(inner)
    const From = Struct({ n, k: Int })
    const Between = Struct({ n: Unknown })
    for (const To of [Struct({ n }), Struct({ n, z: optional })])
      for (const held of nothings.filter(value => Schema.is(n)(value))) {
        const want = inspect({ n: held }, { depth: 9 })
        const give = (one: any) => call(To)(call(Between)(one))
        expect(written(From, To, give, { n: held, k: 1 })).toEqual([want, want])
      }
    // Nor is it opened where the place it is stored at says nothing of it.
    for (const held of nothings.filter(value => Schema.is(n)(value))) {
      const want = inspect({ n: held }, { depth: 9 })
      expect(written(From, Between, call(Between), { n: held, k: 1 })).toEqual([want, want])
    }
  })

  it.each([
    ['says nothing of it', Unknown],
    ['declares it', Schema.Option(Unknown)],
  ])('and so are the rows kept of a list, and one of them, where the place %s', (_, stored) => {
    const n = Schema.Option(Unknown)
    const Rows = Schema.Array(Struct({ n, k: Int, x: Int }))
    const Between = Schema.Array(Struct({ n: Unknown, k: Int }))
    const Out = Struct({ n: stored, k: Int })
    const kept = (v: any) => Arr.keep(v, (row: any) => Eq.is(row.k, 1)) as any
    for (const held of nothings) {
      const rows = [
        { n: some(null), k: 2, x: 1 },
        { n: held, k: 1, x: 1 },
      ]
      const want = { n: held, k: 1 }
      const all = written(Rows, Schema.Array(Out), one => kept(call(Between)(one)), rows)
      expect(all[0]).toEqual(inspect([want], { depth: 9 }))
      expect([all[0], 'no page', 'refused']).toContain(all[1])
      const one = written(Rows, NullOr(Out), v => Arr.at(call(Between)(v), 1), rows)
      expect(one[0]).toEqual(inspect(want, { depth: 9 }))
      expect([one[0], 'no page', 'refused']).toContain(one[1])
    }
  })
})
