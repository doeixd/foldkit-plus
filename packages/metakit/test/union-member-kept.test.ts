/**
 * Which member of a union a value was read as is part of its reading. A writer that has only the
 * value, and asks the union again, may choose another member, silently where that one takes it too.
 * So a value a term only carries is stored as the member it was, whatever the way it goes: moved,
 * into an Option, a list row, a patch, a record, through a choice; in the step, the compiled step,
 * a dispatch, a replayed history and one read back from its text.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'

/** A value as stored, an Option, a Set and an instance told from what they hold. */
const show = (value: any): string => {
  if (Option.isOption(value)) return Option.isSome(value) ? `some(${show(value.value)})` : 'none'
  if (value instanceof Set) return `Set{${[...value].map(show)}}`
  if (Array.isArray(value)) return `[${value.map(show)}]`
  if (typeof value !== 'object' || value === null) return String(JSON.stringify(value))
  const name = Object.getPrototypeOf(value) === Object.prototype ? '' : value.constructor.name
  return `${name}{${Object.entries(value).map(([key, each]) => `${key}:${show(each)}`)}}`
}

const S: any = Schema,
  A: any = Arr,
  R: any = Rec,
  O: any = Opt,
  T: any = Transition,
  H: any = History,
  M: any = Machine,
  C: any = Compile
const some = Option.some,
  N = Option.none()

/** Each union (some a level below the value moved), values of its members, and another value that stands where they go. */
class Ca extends (S.Class('Ca')({ a: S.Int }) as new (held: object) => any) {}
const unions: Record<string, [any, any[], any]> = {
  twin: [
    S.Union([S.Struct({ a: S.Option(S.Int) }), S.Struct({ a: S.Int })]),
    [{ a: some(1) }, { a: 1 }, { a: N }],
    { a: 5 },
  ],
  key: [
    S.Union([S.Struct({ a: S.Option(S.Int) }), S.Struct({ b: S.Int, a: S.optionalKey(S.Null) })]),
    [{ a: some(1) }, { a: N }, { b: 1 }, { b: 1, a: null }],
    { b: 5 },
  ],
  absent: [
    S.Union([
      S.Struct({ k: S.Int, a: S.Option(S.Int) }),
      S.Struct({ k: S.String, a: S.NullOr(S.Int) }),
      S.Struct({ k: S.Boolean, a: S.optionalKey(S.Int) }),
    ]),
    [
      { k: 1, a: N },
      { k: 'x', a: null },
      { k: true },
      { k: 1, a: some(2) },
      { k: 'x', a: 2 },
      { k: true, a: 2 },
    ],
    { k: 'y', a: null },
  ],
  tagged: [
    S.Union([
      S.TaggedStruct('A', { r: S.Option(S.Int) }),
      S.TaggedStruct('B', { r: S.NullOr(S.Int) }),
      S.TaggedStruct('C', { r: S.optionalKey(S.Int) }),
    ]),
    [
      { _tag: 'A', r: N },
      { _tag: 'A', r: some(1) },
      { _tag: 'B', r: null },
      { _tag: 'C' },
      { _tag: 'C', r: 1 },
    ],
    { _tag: 'B', r: 5 },
  ],
  inner: [
    S.Struct({ i: S.Union([S.Struct({ a: S.Option(S.Int) }), S.Struct({ a: S.Int })]) }),
    [{ i: { a: some(1) } }, { i: { a: 1 } }],
    { i: { a: 5 } },
  ],
  setlistBare: [S.Union([Sets.of(S.Int), S.Array(S.Int)]), [new Set([1, 2]), [1, 2]], [5]],
  setlist: [
    S.Struct({ s: S.Union([Sets.of(S.Int), S.Array(S.Int)]) }),
    [{ s: new Set([1, 2]) }, { s: [1, 2] }],
    { s: [5] },
  ],
  scalar: [
    S.Struct({ s: S.Union([S.Option(S.Int), S.Int]) }),
    [{ s: some(1) }, { s: 1 }, { s: N }],
    { s: 5 },
  ],
  instance: [
    S.Union([Ca, S.Struct({ a: S.Int, b: S.optionalKey(S.Int) })]),
    [new Ca({ a: 1 }), { a: 1 }],
    { a: 5 },
  ],
}
const stateOf = (U: any) =>
  S.Struct({
    u: U,
    v: U,
    o: S.Option(U),
    n: S.NullOr(U),
    l: S.Array(U),
    rows: S.Array(S.Struct({ id: S.Int, f: U })),
    box: S.Struct({ f: U, z: S.Int }),
    z: S.Int,
  })
const ways = (U: any): Record<string, [(s: any) => any, (s: any) => any]> => ({
  moved: [s => [T.set(s.v, s.u)], s => s.v],
  itself: [s => [T.set(s.u, s.u)], s => s.u],
  option: [s => [T.set(s.o, s.u)], s => s.o.value],
  nullor: [s => [T.set(s.n, s.u)], s => s.n],
  append: [s => [T.append(s.l, s.u)], s => s.l[1]],
  setAt: [s => [T.setAt(s.l, 0, s.u)], s => s.l[0]],
  carriedBeside: [s => [T.append(s.l, s.v)], s => s.l[0]],
  keep: [
    s => [
      T.set(
        s.l,
        A.keep(s.l, () => true),
      ),
    ],
    s => s.l[0],
  ],
  at: [s => [T.set(s.v, O.getOrElse(A.at(s.l, 0), s.v))], s => s.v],
  find: [
    s => [
      T.set(
        s.v,
        O.getOrElse(
          R.get(
            A.find(s.rows, (r: any) => Eq.is(r.id, 1)),
            (r: any) => r.f,
          ),
          s.v,
        ),
      ),
    ],
    s => s.v,
  ],
  patch: [
    s => [
      T.patchWhere(
        s.rows,
        () => true,
        () => ({ f: s.u }),
      ),
    ],
    s => s.rows[0].f,
  ],
  patchOther: [
    s => [
      T.patchWhere(
        s.rows,
        () => true,
        () => ({ id: 7 }),
      ),
    ],
    s => s.rows[0].f,
  ],
  patchSelf: [
    s => [
      T.patchWhere(
        s.rows,
        () => true,
        (r: any) => ({ f: r.f }),
      ),
    ],
    s => s.rows[0].f,
  ],
  with: [s => [T.set(s.box, R.with(s.box, { f: s.u }))], s => s.box.f],
  withOther: [s => [T.set(s.box, R.with(s.box, { z: 9 }))], s => s.box.f],
  make: [s => [T.set(s.box, R.make(S.Struct({ f: U, z: S.Int }), { f: s.u, z: 2 }))], s => s.box.f],
  when: [s => [T.set(s.v, (Expr as any).when(Eq.is(s.z, 0), { then: s.u, else: s.v }))], s => s.v],
  coalesce: [s => [T.set(s.v, O.getOrElse(s.n, s.u))], s => s.v],
})

/** The ways that write another field of what holds the value, or read it there: the others move `u` over another value. */
const stays = new Set(['find', 'patchOther', 'patchSelf', 'withOther'])
/** The ways whose value comes from elsewhere than `u`. */
const elsewhere = new Set([...stays, 'itself', 'carriedBeside', 'keep', 'at'])

const Go = { _tag: 'Go', input: {} }
/** A history of a state holding an instance has no hash, so `finish` refuses it. */
const unrecorded = new Set(['instance'])
/** A set and a list have one text, and a recorded write holds no more than the text does: a history loses which it was. Before F as after it. */
const lostByHistory = new Set<string>([])
/** The ways `Compile` declines a write by name; every other cell must compile. */
const declined = (error: unknown) =>
  /has no lowering|declared set|no plain form|ambiguous union/.test(String(error))

for (const [name, [U, values, other]] of Object.entries(unions))
  it(`${name}: a carried value is stored as the member it was`, () => {
    const State = stateOf(U),
      lost: string[] = []
    let cells = 0
    for (const [way, [apply, at]] of Object.entries(ways(U))) {
      const step = T.make({
        state: State,
        input: S.Struct({}),
        apply: ({ state }: any) => apply(state),
      })
      const machine = M.make({ state: State, transitions: { Go: step } })
      let compiled: any
      try {
        compiled = C.transition(step)
      } catch (error) {
        if (!declined(error)) throw error
      }
      for (const value of values) {
        const start = (): any => ({
          u: value,
          v: other,
          o: N,
          n: null,
          l: [value],
          rows: [{ id: 1, f: stays.has(way) ? value : other }],
          box: { f: stays.has(way) ? value : other, z: 1 },
          z: 0,
        })
        const want = show(value)
        /** What a term only passes on is stored as the object it was. */
        const moved = (reader: string, after: any) => {
          if (!elsewhere.has(way) && at(after) !== after.u)
            lost.push(`${way}, ${reader}: ${want} is another object`)
          return after
        }
        const holds = (reader: string, run: () => any) => {
          cells++
          let got: string
          try {
            got = show(at(run()))
          } catch (error) {
            got = `refused (${String(error).slice(0, 80)})`
          }
          if (got !== want) lost.push(`${way}, ${reader}: ${want} became ${got}`)
        }
        holds('step', () => moved('step', T.step(step, start(), {}).success.state))
        if (compiled !== undefined)
          holds('compiled', () => moved('compiled', compiled(start(), {}).state))
        holds('dispatch', () => M.dispatch(machine, start(), Go).success.state)
        if (unrecorded.has(name)) continue
        const recorded = () =>
          Effect.runSync(
            H.finish(
              (
                Result.getOrThrow(
                  H.record(Result.getOrThrow(H.recording(machine, start())), Go) as any,
                ) as any
              ).recording,
            ),
          ) as any
        holds('replay', () => Result.getOrThrow(H.replay(machine, recorded())))
        holds('text', () => {
          const text = Effect.runSync(H.encode(machine, recorded()))
          const back: any = Effect.runSync(
            H.decode(machine, text, { maxBytes: 1_000_000, maxDepth: 64 }),
          )
          // A decoded history replays through its check alone, which runs each step again and compares.
          if (
            !H.passed(
              Effect.runSync(
                H.verify(machine, back, H.runner, { budget: { steps: 100, evaluations: 10_000 } }),
              ),
            )
          )
            throw new Error('verify')
          return T.step(step, back.start, {}).success.state
        })
      }
    }
    const byHistory = lost.filter(each => /, (replay|text): /.test(each))
    expect(lost.filter(each => !byHistory.includes(each))).toEqual([])
    if (lostByHistory.has(name)) expect(byHistory).not.toEqual([])
    else expect(byHistory).toEqual([])
    expect(cells).toBeGreaterThanOrEqual(
      values.length * Object.keys(ways(U)).length * (unrecorded.has(name) ? 2 : 4),
    )
  })
