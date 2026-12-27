/**
 * Kinds of place, the ways a step moves a value from one to another, and the
 * terms that read one: what each reader answers of every case, as text, so
 * that two readers can be held together. A value goes to a place of another
 * type here, as one passed through a term may, so the terms carry no types.
 */
import { Arr, Bool, Eq, Expr, Num, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { inspect } from 'node:util'

const { Int, NullOr, optionalKey, String: Text, Struct, TaggedStruct, Union, Unknown } = Schema
const some = Option.some
const none = Option.none()
const MaybeInt = Schema.Option(Int)
const NoTag = Union([Struct({ v: Int }), Struct({ v: Int, w: Int })])

interface Place {
  readonly schema: Schema.Top
  readonly values: ReadonlyArray<unknown>
}

/** Values a place that says nothing of them may hold. */
const anything: ReadonlyArray<unknown> = [
  1,
  { v: 1 },
  { v: 1, w: 2, z: { q: 1 } },
  [1, 2],
  some(1),
  { v: some(1) },
  { v: none },
  [some(1), none],
  new Set([2, 1]),
  { v: new Set([2, 1]) },
  new Map([[1, 2]]),
  new Date(0),
  5n,
  { v: 5n },
  { v: -0 },
  { v: NaN },
  { v: undefined },
  { v: '\uD800' },
  { ['\uD800']: 1 },
  { _tag: 'Some', value: 1 },
  Object.assign(Object.create(null), { v: 1 }),
]

export const places: Readonly<Record<string, Place>> = {
  'a number': { schema: Int, values: [1] },
  'a number or null': { schema: NullOr(Int), values: [null, 1] },
  'an Option': { schema: MaybeInt, values: [none, some(1)] },
  'an Option of any value': {
    schema: Schema.Option(Unknown),
    values: [none, some(some(1)), some({ v: some(1) })],
  },
  'an Option of a record': {
    schema: Schema.Option(Struct({ v: Int })),
    values: [none, some({ v: 1 })],
  },
  'a record': { schema: Struct({ v: Int }), values: [{ v: 1 }] },
  'a record of a null': { schema: Struct({ v: NullOr(Int) }), values: [{ v: null }, { v: 1 }] },
  'a record of an Option': {
    schema: Struct({ v: MaybeInt }),
    values: [{ v: none }, { v: some(1) }],
  },
  'a record of a key left out': { schema: Struct({ v: optionalKey(Int) }), values: [{}, { v: 1 }] },
  'a record beside a key left out': {
    schema: Struct({ v: Int, w: optionalKey(Int) }),
    values: [{ v: 1 }, { v: 1, w: 2 }],
  },
  'a record beside a null': {
    schema: Struct({ v: Int, w: NullOr(Int) }),
    values: [{ v: 1, w: null }],
  },
  'a record in a record': {
    schema: Struct({ v: Struct({ v: MaybeInt }) }),
    values: [{ v: { v: some(1) } }],
  },
  'a record of any value': {
    schema: Struct({ v: Unknown }),
    values: [{ v: some(1) }, { v: new Set([2, 1]) }, { v: undefined }],
  },
  'a record of any value left out': {
    schema: Struct({ v: optionalKey(Unknown) }),
    values: [{}, { v: some(1) }, { v: undefined }],
  },
  'records with no tag': { schema: NoTag, values: [{ v: 1 }, { v: 1, w: 2 }] },
  'an Option in a record with no tag': {
    schema: Union([Struct({ v: MaybeInt }), Struct({ w: Int })]),
    values: [{ v: some(1) }, { v: none }, { w: 1 }],
  },
  'tagged records': {
    schema: Union([TaggedStruct('A', { v: MaybeInt }), TaggedStruct('B', { v: Int })]),
    values: [
      { _tag: 'A', v: some(1) },
      { _tag: 'B', v: 1 },
    ],
  },
  'a keyed record': { schema: Schema.Record(Text, Int), values: [{ v: 1 }, { v: 1, w: 2 }] },
  'a keyed record of Options': {
    schema: Schema.Record(Text, MaybeInt),
    values: [{ v: some(1) }],
  },
  'a keyed record of any value': {
    schema: Schema.Record(Text, Unknown),
    values: [{ a: some(1) }, { a: { v: none } }, { a: -0, b: undefined }],
  },
  'a list': { schema: Schema.Array(Int), values: [[], [2, 1]] },
  'a list of nulls': { schema: Schema.Array(NullOr(Int)), values: [[1, null]] },
  'a list of Options': { schema: Schema.Array(MaybeInt), values: [[some(1), none]] },
  'a list of records': { schema: Schema.Array(Struct({ v: Int })), values: [[{ v: 1 }]] },
  'a list of records of Options': {
    schema: Schema.Array(Struct({ v: MaybeInt })),
    values: [[{ v: some(1) }, { v: none }]],
  },
  'a list of records with no tag': {
    schema: Schema.Array(NoTag),
    values: [[{ v: 1 }, { v: 1, w: 2 }]],
  },
  'a list of any value': {
    schema: Schema.Array(Unknown),
    values: [[some(1), new Set([2, 1])]],
  },
  'a tuple': { schema: Schema.Tuple([Int, MaybeInt]), values: [[1, some(2)]] },
  'a set': { schema: Sets.of(Int), values: [new Set([2, 1])] },
  'a set or a list': {
    schema: Union([Sets.of(Int), Schema.Array(Int)]),
    values: [new Set([2, 1]), [2, 1], [1, 2]],
  },
  'any value': { schema: Unknown, values: anything },
  'null or any value': { schema: Union([Schema.Null, Unknown]), values: anything },
  'a record or any value': {
    schema: Union([Struct({ v: Int }), Unknown]),
    values: anything,
  },
  'a record of an Option or any value': {
    schema: Union([Struct({ v: MaybeInt }), Unknown]),
    values: [{ v: some(1) }, { v: none }, { v: 1 }, some(1)],
  },
}

/** What two readers answer of one case; none of a case whose term is refused as it is built. */
export interface Answers {
  readonly of: string
  readonly evaluated: string
  /** None where no page takes the term. */
  readonly compiled: Option.Option<string>
}

const text = (value: unknown): string =>
  inspect(value, { depth: 12, breakLength: Infinity, compact: 99 })
const ran = (answer: () => string): string =>
  Result.getOrElse(Result.try(answer), error => `threw ${String(error).slice(0, 80)}`)

interface Move {
  /** What the target holds before, and its Schema, which holds a value of `to` somewhere. */
  readonly target: (from: Schema.Top, to: Schema.Top) => readonly [Schema.Top, unknown]
  readonly write: (state: any, from: Schema.Top, to: Schema.Top) => unknown
}

const steps: any = Transition
const make: any = Rec.make
const pairOf = (from: Schema.Top, to: Schema.Top) => Struct({ first: from, then: to })
const inside = (to: Schema.Top) => Struct({ y: to })
const all: any = () => true

export const moves: Readonly<Record<string, Move>> = {
  'set whole': {
    target: (_, to) => [NullOr(to), null],
    write: state => steps.set(state.to, state.from),
  },
  'in a record, beside itself': {
    target: (from, to) => [NullOr(pairOf(from, to)), null],
    write: (state, from, to) =>
      steps.set(state.to, make(pairOf(from, to), { first: state.from, then: state.from })),
  },
  'in a record in an Option': {
    target: (_, to) => [Schema.Option(inside(to)), none],
    write: (state, _, to) => steps.set(state.to, make(inside(to), { y: state.from })),
  },
  'added to a list': {
    target: (_, to) => [Schema.Array(to), []],
    write: state => steps.append(state.to, state.from),
  },
  'if it holds something': {
    target: (_, to) => [NullOr(to), null],
    write: state =>
      steps.set(
        state.to,
        (Expr.when as any)(Opt.isNone(state.from), { then: null, else: state.from }),
      ),
  },
  'the rows kept of it': {
    target: (_, to) => [NullOr(to), null],
    write: state => steps.set(state.to, Arr.keep(state.from, all)),
  },
}

/** What `move` stores of each value of `from` at a place of `to`, as `show` writes it, by the step and by the compiled step. */
export const moved = (
  move: Move,
  from: Place,
  to: Schema.Top,
  show: (value: unknown) => string = text,
): ReadonlyArray<Answers> => {
  const [target, before] = move.target(from.schema, to)
  const built = Result.try((): Transition.Transition<any, any, any, any> =>
    Transition.make({
      state: Struct({ from: from.schema, to: target }) as any,
      input: Struct({}),
      apply: ({ state }: any) => [move.write(state, from.schema, to) as never],
    }),
  )
  if (Result.isFailure(built)) return []
  const step = built.success
  const page = Result.try(() => Compile.transition(step))
  return from.values.map(value => {
    const state = { from: value, to: before }
    return {
      of: text(value),
      evaluated: ran(() =>
        Result.match(Transition.step(step, state, {}, {}), {
          onFailure: ({ why }) => `refused: ${why._tag}`,
          onSuccess: next => show(next.state.to),
        }),
      ),
      compiled: Option.map(Result.getSuccess(page), run =>
        ran(() => {
          const answer = run(state, {}, {})
          return answer.ok ? show((answer.state as any).to) : `refused: ${answer.why._tag}`
        }),
      ),
    }
  })
}

const one: any = (each: any) => Eq.is(each.v, 1)

export const terms: Readonly<Record<string, (place: any) => any>> = {
  whole: place => place,
  'is none': place => Opt.isNone(place),
  'or 7': place => Opt.getOrElse(place, 7 as never),
  'is itself': place => Eq.is(place, place),
  'its v': place => place.v,
  'its v is none': place => Opt.isNone(place.v),
  'its v is 1': one,
  'its w': place => place.w,
  'its v.v': place => place.v.v,
  'how many': place => Arr.count(place, all),
  'how many none': place => Arr.count(place, ((each: any) => Opt.isNone(each)) as any),
  'rows kept': place => Arr.keep(place, all),
  'a row found': place => Arr.find(place, all),
  'the v of a row found': place => (Arr.find as any)(place, all, (each: any) => each.v),
  'a row of v 1': place => Arr.any(place, one),
  'its first row': place => Arr.at(place, 0),
  'has 1': place => Sets.has(place, 1 as never),
  'in a record': place => make(Struct({ q: Unknown }), { q: place }),
  'v picked': place => (Rec.pick as any)(place, ['v']),
  'v set': place => (Rec.with as any)(place, { v: 3 }),
  'if it holds something': place => (Expr.when as any)(Opt.isNone(place), { then: 0, else: place }),
  'over 0': place => Num.gt(place, 0),
  'itself and held': place => Bool.and(Eq.is(place, place), Bool.not(Opt.isNone(place))),
  'by its tag': place => (Expr.match as any)(place._tag, { A: place.v, B: 9 }),
}

/** What `term` gives of each value of `place`, by evaluation and compiled. */
export const read = (term: (place: any) => any, place: Place): ReadonlyArray<Answers> => {
  const built = Result.try((): Expr.Expr<never, unknown> => {
    const env: any = Path.from(Struct({ at: place.schema }) as any)
    const given = term(env.at)
    if (!Expr.isExpr(given)) throw new Error('no term')
    return given
  })
  if (Result.isFailure(built)) return []
  const page = Result.try(() => Compile.expr(built.success as Expr.Expr<any, any>))
  return place.values.map(value => {
    const env = { at: value }
    return {
      of: text(value),
      evaluated: ran(() =>
        Result.match(Expr.evalResult(built.success as Expr.Expr<any, any>, env), {
          onFailure: ({ reason }) => `refused: ${reason}`,
          onSuccess: text,
        }),
      ),
      compiled: Option.map(Result.getSuccess(page), run =>
        ran(() => {
          const answer = run(env)
          return answer.ok ? text(answer.value) : `refused: ${answer.refusal.reason}`
        }),
      ),
    }
  })
}
