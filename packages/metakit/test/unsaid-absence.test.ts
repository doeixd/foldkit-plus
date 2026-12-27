/**
 * A `null` a term read, written where an `Option` of a value that may itself be
 * absent is held, does not say which absence is meant: every reader refuses it
 * by name and stores none. A value held, and passed on whole, keeps which it was.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import { appendOp } from '../src/ops/arr.js'
import { toNode, wrap } from '../src/ops/core.js'
import * as Node from '../src/node.js'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'

const { Int, NullOr, Struct } = Schema
const some = Option.some
const none = Option.none()

const UNSAID =
  /is an Option of a value that may be absent, and a null does not say which of the two is meant/

/** The Options whose none reads as another value they hold does. */
const places = {
  'of a nullable value': Schema.Option(NullOr(Int)),
  'of a value that may be undefined': Schema.Option(Schema.UndefinedOr(Int)),
  'of an Option': Schema.Option(Schema.Option(Int)),
  'of a nullable value, or null': NullOr(Schema.Option(NullOr(Int))),
}

/** Where such a place stands, and the term that writes `n` there. */
const holders: Record<
  string,
  {
    readonly of: (place: Schema.Top) => Schema.Top
    readonly made: (To: any, n: any) => any
    readonly stored: (n: unknown) => unknown
  }
> = {
  'a field': {
    of: place => Struct({ n: place }),
    made: (To, n) => Rec.make(To, { n } as never),
    stored: n => ({ n }),
  },
  'a field of a record': {
    of: place => Struct({ r: Struct({ n: place }) }),
    made: (To, n) => Rec.make(To, { r: Rec.make(To.fields.r, { n } as never) } as never),
    stored: n => ({ r: { n } }),
  },
  'an element of a list': {
    of: place => Schema.Array(place),
    made: (To, n) => Arr.make(To, [n] as never),
    stored: n => [n],
  },
}

/** What each reader stores of `made`, given `z`: the value, or the words of its refusal. */
const answers = (To: Schema.Top, made: (To: any, n: any) => any, z: number | null) => {
  const State: any = Struct({ z: NullOr(Int), to: Schema.NullOr(To) })
  const step: any = Transition.make({
    state: State,
    input: Struct({}),
    apply: ({ state }: any) => [Transition.set(state.to, made(To, state.z))],
  } as any)
  const migration: any = Migration.make({
    from: Struct({ z: NullOr(Int) }),
    to: To,
    transform: ({ from }: any) => made(To, from.z),
  } as any)
  const gives: any = Fn.make({ z: NullOr(Int) }, ({ z }: any) => made(To, z)).returns(To as any)
  const said = (result: any, read: (value: any) => unknown): unknown =>
    Result.match(result, {
      onSuccess: read,
      onFailure: (refused: any) =>
        refused.why === undefined ? refused.detail : (refused.why.refusal?.detail ?? refused.why),
    })
  const paged = (outcome: any, read: (value: any) => unknown): unknown =>
    outcome.ok ? read(outcome) : (outcome.why.refusal?.detail ?? outcome.why)
  return {
    step: said(Transition.step(step, { z, to: null } as any, {} as any), ({ state }) => state.to),
    'compiled step': paged(
      (Compile.transition(step) as any)({ z, to: null }, {}),
      ({ state }) => state.to,
    ),
    returns: said(Fn.runChecked(gives, { z }), value => value),
    migration: said(Migration.run(migration, { z } as never), value => value),
    'compiled migration': paged((Compile.migration(migration) as any)({ z }), ({ value }) => value),
  }
}

describe.each(Object.entries(holders))('a null read by a term, written at %s', (_, holder) => {
  it.each(Object.entries(places))('that is an Option %s, is refused by name', (_, place) => {
    for (const [reader, said] of Object.entries(answers(holder.of(place), holder.made, null)))
      expect(said, reader).toMatch(UNSAID)
  })

  it('that is an Option of a value never absent, is a none', () => {
    const { step, ...others } = answers(holder.of(Schema.Option(Int)), holder.made, null)
    expect(step).toEqual(holder.stored(none))
    for (const [reader, said] of Object.entries(others)) expect(said, reader).toEqual(step)
  })

  it('that is an Option of a nullable value, is stored where it was a value', () => {
    const { step, ...others } = answers(holder.of(places['of a nullable value']), holder.made, 3)
    expect(step).toEqual(holder.stored(some(3)))
    for (const [reader, said] of Object.entries(others)) expect(said, reader).toEqual(step)
  })
})

it('names the place the write goes to', () => {
  const To = Struct({ n: places['of a nullable value'] })
  const { step, 'compiled step': page } = answers(To, holders['a field']!.made, null)
  expect(step).toMatch(/^"to": the place written is an Option/)
  expect(page).toBe(step)
})

it('is refused by name over a none that stood there, which it does not say it meant', () => {
  const To = Struct({ n: places['of a nullable value'] })
  const step: any = Transition.make({
    state: Struct({ z: NullOr(Int), to: To }),
    input: Struct({}),
    apply: ({ state }: any) => [Transition.set(state.to, Rec.make(To, { n: state.z } as never))],
  } as any)
  for (const stood of [none, some(null), some(3)]) {
    const from = { z: null, to: { n: stood } }
    expect(String(Result.getFailure(Transition.step(step, from as any, {} as any)))).toMatch(UNSAID)
    expect((Compile.transition(step) as any)(from, {}).why.refusal.detail).toMatch(UNSAID)
  }
})

it('is written by an input declared as the place is, which says which it meant', () => {
  const Row = Struct({ n: Schema.Option(NullOr(Int)), k: Int })
  const put = Transition.make({
    state: Struct({ row: Row }),
    input: Struct({ row: Row }),
    apply: ({ state, input }) => [Transition.set(state.row, input.row)],
  })
  const from = { row: { n: Option.some(3), k: 1 } }
  for (const n of [Option.none(), Option.some(null)]) {
    const input = { row: { n, k: 1 } }
    expect(Result.getOrThrow(Transition.step(put, from, input)).state).toEqual(input)
    expect(Compile.transition(put)(from, input)).toMatchObject({ ok: true, state: input })
  }
})

describe('a value held, passed on inside what a term makes, keeps which absence it was', () => {
  const Held = Struct({ n: places['of a nullable value'], k: Schema.Number, s: Sets.of(Int) })
  const Plain = Struct({ n: places['of a nullable value'], k: Schema.Number })
  const State = Struct({
    f: Schema.Boolean,
    maybe: NullOr(Held),
    held: Held,
    plain: Plain,
    rows: Schema.Array(Plain),
    outs: Schema.Array(Held),
    plains: Schema.Array(Plain),
    in: Struct({ v: Held }),
  })
  const set = new Set([2, 1])
  const state = (n: Option.Option<number | null>) => ({
    f: true,
    maybe: null,
    held: { n, k: -0, s: set },
    plain: { n, k: 0 },
    rows: [{ n, k: 0 }],
    outs: [],
    plains: [],
    in: { v: { n: some(3), k: 1, s: new Set<number>() } },
  })

  it.each([some(null), none])('%s', n => {
    const from = state(n)
    const run = (apply: (s: any) => any) => {
      const step: any = Transition.make({
        state: State,
        input: Struct({}),
        apply: ({ state: s }: any) => [apply(s)],
      } as any)
      return [
        step,
        Result.getOrThrow(Transition.step(step, from as never, {} as never)).state as any,
      ] as const
    }
    const kept = { n, k: 0, s: set }
    expect(
      run(s => Transition.set(s.outs, Arr.make(Schema.Array(Held), [s.held, s.held])))[1].outs,
    ).toEqual([kept, kept])
    expect(
      run(s =>
        Transition.set(
          s.in,
          Rec.make(Struct({ v: Held }), {
            v: Expr.when(s.f, { then: s.held, else: s.held }),
          } as never),
        ),
      )[1].in,
    ).toEqual({ v: kept })
    const chosen = run(s =>
      Transition.set(
        s.in,
        Rec.make(Struct({ v: Held }), { v: Opt.getOrElse(s.maybe, s.held) } as never),
      ),
    )
    expect(chosen[1].in).toEqual({ v: kept })
    const [, after] = run(s =>
      Transition.set(s.plains, Arr.make(Schema.Array(Plain), [s.plain, s.rows[0]] as never)),
    )
    expect(after.plains).toEqual([from.plain, from.rows[0]])
    const Small = Struct({ plain: Plain, rows: Schema.Array(Plain), plains: Schema.Array(Plain) })
    const small: any = Transition.make({
      state: Small,
      input: Struct({}),
      apply: ({ state: s }: any) => [
        Transition.set(s.plains, Arr.make(Schema.Array(Plain), [s.plain, s.rows[0]] as never)),
      ],
    } as any)
    const { plain, rows } = from
    expect(
      (Compile.transition(small) as any)({ plain, rows, plains: [] }, {}).state.plains,
    ).toEqual([plain, rows[0]])
  })

  it('is refused where it is built, at a position of a tuple that reads it otherwise', () => {
    const Other = Struct({
      n: places['of a nullable value'],
      k: Schema.Number,
      more: Schema.optionalKey(Int),
    })
    // Only the first position takes such a part.
    const To = Schema.TupleWithRest(Schema.Tuple([Other]), [Int])
    expect(() =>
      Transition.make({
        state: Struct({ rows: Schema.Array(Schema.Union([Plain, Int])), to: To }),
        input: Struct({}),
        apply: ({ state: s }: any) => [Transition.set(s.to, s.rows)],
      } as any),
    ).toThrow(/stored by another Schema than it was read by/)
  })
})

it.each(['a record it read', 'a number'])(
  'appends %s to a list a term made by one copy of the list',
  kind => {
    const Row = Struct({ k: Int })
    const env = Path.from(Struct({ row: Row }))
    const item = kind === 'a number' ? toNode(env.row.k) : toNode(env.row)
    const many = Node.Lit({ value: Array.from({ length: 60_000 }, (_, k) => k) })
    const appended = wrap(Node.Call({ op: appendOp, args: [many, item] }))
    const began = performance.now()
    const list: any = Expr.eval(appended, { row: { k: 7 } })
    // A copy of the list for each of its items takes seconds.
    expect(performance.now() - began).toBeLessThan(400)
    expect(list).toHaveLength(60_001)
    expect(list.at(-1)).toEqual(kind === 'a number' ? 7 : { k: 7 })
  },
)
