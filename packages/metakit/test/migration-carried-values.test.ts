/**
 * What a migration stores of a value it carries is what a step stores of the
 * same value, moved from the same place to the same place; and the page made
 * of the migration stores that too. A migration alone keeps which absence its
 * source held, so a null, an undefined and a key left out count as one here
 * (`migration-carried-forms.test.ts` holds those apart).
 */
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { isTable, tableRows } from '../src/loweredTable.js'
import { isHeldList } from '../src/pathStore.js'
import { moved, moves, places as shared } from './support/placeAnswers.js'
import { rows, Rows } from './support/readKinds.js'

const { Int, NullOr, Struct } = Schema
const some = Option.some
const none = Option.none()

/** The places of `placeAnswers.ts`, and those whose value a term reads as another kind. */
const places: typeof shared = {
  ...shared,
  'a date': { schema: Schema.Date, values: [new Date(5)] },
  'a date or null': { schema: NullOr(Schema.Date), values: [null, new Date(5)] },
  'an Option of a date': { schema: Schema.Option(Schema.Date), values: [none, some(new Date(5))] },
  'a time': { schema: Schema.DateTimeUtc, values: [DateTime.makeUnsafe(5)] },
  'a decimal': { schema: Schema.BigDecimal, values: [BigDecimal.make(15n, 1)] },
  'an Option of a set': {
    schema: Schema.Option(Sets.of(Int)),
    values: [none, some(new Set([2, 1]))],
  },
  'a record of a set': { schema: Struct({ v: Sets.of(Int) }), values: [{ v: new Set([2, 1]) }] },
  'a record of a date': { schema: Struct({ v: Schema.Date }), values: [{ v: new Date(5) }] },
  'a keyed list': { schema: Rows, values: [rows] },
}

/** `value` with each keyed list as its rows, and each field that holds nothing left out. */
const seen = (value: unknown): unknown => {
  if (value === undefined) return null
  if (isTable(value)) return tableRows(value)!.map(seen)
  if (isHeldList(value)) return value.toArray().map(seen)
  if (Option.isOption(value)) return Option.map(value, seen)
  if (Array.isArray(value)) return value.map(seen)
  if (typeof value !== 'object' || value === null) return value
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, held]) => (held == null ? [] : [[name, seen(held)]])),
  )
}
const text = (value: unknown): string =>
  inspect(seen(value), { depth: 12, breakLength: Infinity, compact: 99 })

/** As `placeAnswers.ts` says a page may take it: a plain record a page cannot tell from an Option. */
const PLAIN_OPTION = text({ _tag: 'Some', value: 1 })

/** The kinds whose Schema no page checks, so none is made of a migration from one. */
const UNPAGED = new Set(
  Object.keys(places).filter(name => /date|time|decimal|keyed record/.test(name)),
)

const make: any = Rec.make
const step = moves['in a record in an Option']!

describe('a value a migration carries', () => {
  it.each(Object.entries(places))(
    'is stored as a step and as the page store it: %s',
    (kind, from) => {
      const apart: Array<string> = []
      let [stored, paged] = [0, 0]
      for (const [name, { schema: to }] of Object.entries(places)) {
        const From: any = Struct({ v: from.schema })
        const To: any = Struct({ y: to })
        const steps = moved(step, from, to, text)
        const built = Result.try(() =>
          Migration.make({
            from: From,
            to: To,
            transform: ({ from: state }: any) => make(To, { y: state.v }),
          }),
        )
        expect(Result.isSuccess(built), name).toBe(steps.length > 0)
        if (Result.isFailure(built)) continue
        const page: any = Result.getOrUndefined(Result.try(() => Compile.migration(built.success)))
        from.values.forEach((value, at) => {
          const ran = Migration.run(built.success, { v: value } as never)
          // A check of the whole looks inside a place that declares nothing, and a step's write does not.
          if (Result.isFailure(ran) && ran.failure.why._tag === 'Unreadable') return
          const mine = Result.match(ran, {
            onFailure: () => 'refused',
            onSuccess: s => text(some(s)),
          })
          const theirs = steps[at]!.evaluated.replace(/^refused.*/, 'refused')
          if (mine !== 'refused') stored++
          if (mine !== theirs)
            apart.push(`${text(value)} to ${name}: ${mine}, and a step ${theirs}`)
          if (page === undefined || text(value) === PLAIN_OPTION) return
          const answer = page({ v: value })
          const compiled = answer.ok ? text(some(answer.value)) : 'refused'
          paged++
          if (compiled !== mine)
            apart.push(`${text(value)} to ${name}: ${mine}, and compiled ${compiled}`)
        })
      }
      expect(apart).toEqual([])
      expect(stored).toBeGreaterThan(0)
      expect(paged > 0).toBe(!UNPAGED.has(kind))
    },
  )

  it.each(Object.entries(places))(
    'is stored by two migrations as by the one composed of them: %s',
    (_, from) => {
      const apart: Array<string> = []
      let compared = 0
      for (const [name, { schema: to }] of Object.entries(places)) {
        const [A, B, C]: ReadonlyArray<any> = [
          Struct({ v: from.schema }),
          Struct({ y: to }),
          Struct({ z: to }),
        ]
        const built = Result.try(() => {
          const first = Migration.make({
            from: A,
            to: B,
            transform: ({ from: state }: any) => make(B, { y: state.v }),
          })
          const second = Migration.make({
            from: B,
            to: C,
            transform: ({ from: state }: any) => make(C, { z: state.y }),
          })
          return { first, second, both: (Migration.compose as any)(first, second) }
        })
        if (Result.isFailure(built)) continue
        const { first, second, both } = built.success
        for (const value of from.values) {
          const middle = Migration.run(first, { v: value } as never)
          // The one composed makes no state in the middle, so it checks none.
          if (Result.isFailure(middle)) continue
          const shown = (ran: Result.Result<unknown, unknown>) =>
            Result.match(ran, { onFailure: () => 'refused', onSuccess: state => text(some(state)) })
          const last = Migration.run(second, middle.success as never)
          // Nor does it read one, so it meets no refusal of that read (an Option where nothing declares it).
          if (Result.isFailure(last) && last.failure.why._tag === 'Evaluation') continue
          const inTurn = shown(last)
          const composed = shown(Migration.run(both, { v: value } as never))
          compared++
          if (composed !== inTurn)
            apart.push(`${text(value)} to ${name}: ${inTurn}, composed ${composed}`)
        }
      }
      expect(apart).toEqual([])
      expect(compared).toBeGreaterThan(0)
    },
  )

  it.each([
    { Held: Schema.Union([Struct({ v: Int }), Schema.Unknown]), held: { v: new Set([2, 1]) } },
    { Held: Struct({ v: Schema.Option(NullOr(Int)) }), held: { v: some(null) } },
  ])('is stored so by an upcast of a command carrying $held', ({ Held, held }) => {
    const State = Struct({ n: Int })
    const [In, Out]: [any, any] = [Struct({ v: Held }), Struct({ y: Held })]
    const Old = Machine.make({
      state: State,
      transitions: { Put: Transition.make({ state: State, input: In, apply: () => [] }) },
    })
    const New = Machine.make({
      state: State,
      transitions: { Put: Transition.make({ state: State, input: Out, apply: () => [] }) },
    })
    const migration = Migration.machine({
      from: Old,
      to: New,
      state: Migration.make({ from: State, to: State, transform: ({ from }) => from }),
      commands: ({ from, to }: any) => [
        Migration.upcast(from.Put, to.Put, {
          input: ({ input }: any) => make(Out, { y: input.v }),
        }),
      ],
    })
    const sent = History.upcastCommand(migration, { n: 1 }, {
      _tag: 'Sent',
      arm: 'Put',
      input: { v: held },
      supplied: {},
    } as never)
    expect((Result.getOrThrow(sent) as any).input).toEqual({ y: held })
  })
})
