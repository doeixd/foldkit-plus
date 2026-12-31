/**
 * An observed write carries only what `Machine.applyObserved` gives back
 * exactly (row 225 A): JSON values anywhere, and keyed lists, declared sets
 * and `Option`s where the state Schema holds one. `Machine.stepObserved`
 * refuses any other written value as `Unobservable`, at its stored place,
 * and reports no write; `Transition.step` still takes it.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Sets, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'

const field = (name: string) => Path.Segment.Field({ name })
const key = (value: unknown) => Path.Segment.Key({ key: value })

const Blob = Schema.Struct({ blob: Schema.Unknown, n: Schema.Number })
const SetBlob = Transition.make({
  state: Blob,
  input: Schema.Struct({ blob: Schema.Unknown }),
  apply: ({ state, input }) => [Transition.set(state.blob, input.blob)],
})

const unobservableAt = (stepped: ReturnType<typeof Machine.stepObserved>) =>
  Result.isFailure(stepped) && stepped.failure.why._tag === 'Unobservable'
    ? stepped.failure.why.at
    : 'taken'

describe('an observed step refuses what the wire cannot carry', () => {
  const start = { blob: null, n: 1 }

  it.each([
    ['a Date under Unknown', new Date(0), []],
    ['a bigint under Unknown', 1n, []],
    [
      'a Map nested in plain data',
      { a: [1, new Map()] },
      [key('a'), Path.Segment.Index({ index: 1 })],
    ],
  ] as const)('%s, at its place, with no write reported', (_name, blob, inner) => {
    const stepped = Machine.stepObserved(SetBlob, start, { blob })
    expect(unobservableAt(stepped)).toEqual([field('blob'), ...inner])
    expect(Result.isSuccess(Transition.step(SetBlob, start, { blob }))).toBe(true)
  })

  // A step stores a Set as its array where no held form is declared.
  it('takes a Set written under Unknown, as the plain value the step stores', () => {
    const stepped = Result.getOrThrow(
      Machine.stepObserved(SetBlob, start, { blob: new Set([1, 2]) }),
    )
    expect(stepped.state.blob).toEqual([1, 2])
  })

  // The declared form decides: an Effect Option where the Schema declares none is refused where it is read.
  it('refuses an Option written under Unknown, by name', () => {
    const stepped = Machine.stepObserved(SetBlob, start, { blob: Option.some(1) })
    expect(Result.isFailure(stepped) ? String(stepped.failure) : 'stepped').toContain(
      'an Effect Option where its Schema declares none',
    )
  })

  it('refuses a symbol field at the containing record, even inside an array', () => {
    const slot = Symbol('private')
    const Rows = Schema.Struct({ rows: Schema.Array(Schema.Struct({ [slot]: Schema.Int })) })
    const Replace = Transition.make({
      state: Rows,
      input: Rows,
      apply: ({ state, input }) => [Transition.set(state.rows, input.rows)],
    })
    const before = { rows: [{ [slot]: 1 }] }
    const after = { rows: [{ [slot]: 2 }] }
    expect(Result.getOrThrow(Transition.step(Replace, before, after)).state).toEqual(after)
    expect(unobservableAt(Machine.stepObserved(Replace, before, after))).toEqual([
      field('rows'),
      Path.Segment.Index({ index: 0 }),
    ])
  })

  it('takes JSON values under Unknown', () => {
    const blob = { a: [1, 'x', null, true, { b: -0 }], c: Number.NaN }
    const stepped = Result.getOrThrow(Machine.stepObserved(SetBlob, start, { blob }))
    expect(stepped.writes).toHaveLength(1)
  })

  it('takes a set, a keyed list and an Option where the Schema holds one', () => {
    const Line = Schema.Struct({ id: Schema.String, meta: Schema.Unknown })
    const Lines = Arr.keyed(Line, row => row.id)
    const Held = Schema.Struct({
      tags: Sets.of(Schema.String),
      lines: Lines,
      pick: Schema.Option(Schema.Number),
    })
    const Replace = Transition.make({
      state: Held,
      input: Held,
      apply: ({ state, input }) => [
        Transition.set(state.tags, input.tags),
        Transition.set(state.lines, input.lines),
        Transition.set(state.pick, input.pick),
      ],
    })
    const before = { tags: new Set<string>(), lines: Keyed.make(Lines, []), pick: Option.none() }
    const after = {
      tags: new Set(['a']),
      lines: Keyed.make(Lines, [{ id: 'r', meta: { ok: 1 } }]),
      pick: Option.some(2),
    }
    expect(Result.isSuccess(Machine.stepObserved(Replace, before, after))).toBe(true)
    const odd = { ...after, lines: Keyed.make(Lines, [{ id: 'r', meta: new Set([1]) }]) }
    expect(unobservableAt(Machine.stepObserved(Replace, before, odd))).toEqual([
      field('lines'),
      key('r'),
      key('meta'),
    ])
  })

  it('names no runtime key in its reason', () => {
    const stepped = Machine.stepObserved(SetBlob, start, { blob: { secret: new Map() } })
    expect(Result.isFailure(stepped) && stepped.failure.reason).toMatch(/at blob\.\* cannot/)
  })
})
