/**
 * A record that leaves a secret's content out still says where one was written. An answer
 * agrees with it only where it has its secrets at those places and at no other.
 */
import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import { liveDifference } from '../src/journalSame.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const Hidden = Schema.Redacted(Schema.String)
const State = Schema.Struct({
  n: Schema.Int,
  key: Schema.optionalKey(Hidden),
  one: Schema.NullOr(Hidden),
  two: Schema.NullOr(Hidden),
  list: Schema.Array(Schema.NullOr(Hidden)),
  option: Schema.Option(Hidden),
  deep: Schema.Struct({ rows: Schema.Array(Schema.Struct({ option: Schema.Option(Hidden) })) }),
})
type State = typeof State.Type
const machine = Machine.make({
  state: State,
  transitions: {
    Count: Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    }),
  },
})
const live = () => Redacted.make('SENTINEL')
const start: State = {
  n: 0,
  one: null,
  two: null,
  list: [null, null],
  option: Option.none(),
  deep: { rows: [{ option: Option.none() }, { option: Option.none() }] },
}
const rows = (first: boolean, second: boolean) => ({
  rows: [first, second].map(has => ({ option: has ? Option.some(live()) : Option.none() })),
})
const budget = { steps: 10, evaluations: 10 }
const limits = { maxBytes: 100_000, maxDepth: 64 }

/** The reference runner, but the state it gives holds `more` too. */
const giving = (more: Partial<State>): History.Runner => ({
  ...History.runner,
  prepare: (machine_, arms, mode) =>
    Effect.map(History.runner.prepare(machine_, arms, mode), prepared => ({
      ...prepared,
      step: (state, command) =>
        Effect.map(prepared.step(state, command), given =>
          given._tag === 'Admitted'
            ? // cast: the state is one of the test's machine
              ({ ...given, next: { ...(given.next as State), ...more } } as never)
            : given,
        ),
    })),
})

/** The writes that make `more` of the start, beside the step's own. */
const writesOf = (more: Partial<State>) => [
  { kind: 'path' as const, path: ['n'], value: 1 },
  ...Object.entries(more).map(([name, value]) => ({ kind: 'path' as const, path: [name], value })),
]

const authored = (more: Partial<State>) =>
  History.author(machine, start)
    .send(
      machine.transitions.Count,
      {},
      History.Expect.exact({ _tag: 'Admitted', writes: writesOf(more), emitted: [] }),
    )
    .done()

/** What `History.verify` says of a history of the writes `said`, read back from its text. */
const history = (said: Partial<State>, runner: History.Runner) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const text = yield* History.encode(machine, authored(said))
      expect(text).not.toContain('SENTINEL')
      const read = yield* History.decode(machine, text, limits)
      const again = yield* History.encode(machine, read)
      expect(again).toBe(text)
      const twice = yield* History.decode(machine, again, limits)
      const compared = { secrets: { withheld: () => {} }, unread: 'apart' } as const
      expect(liveDifference(read, twice, compared)).toEqual(Option.none())
      return (yield* History.verify(machine, read, runner, { budget })).run
    }),
  )

/** What `Journal.verify` says of a log whose one entry holds the writes `said`. */
const journal = (said: Partial<State>, runner: History.Runner) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const s = Journal.stream('places')
      const store = yield* Journal.JournalStore
      yield* Journal.open(s, machine, start)
      yield* Journal.append(s, machine, { _tag: 'Count', input: {} })
      const log = JSON.parse(Journal.encode(yield* store.read(s)))
      const history = JSON.parse(yield* History.encode(machine, authored(said)))
      log.segments[0].entries[0].outcome.writes = history.entries[0].expect.outcome.writes
      const report = yield* Journal.verifyDecoded(JSON.stringify(log), machine, {
        budget,
        runner,
        ...limits,
      })
      return report.segments[0]?.verification.run
    }).pipe(Effect.provide(Journal.memoryStore)),
  )

type Case = readonly [string, Partial<State>, Partial<State>, ReadonlyArray<string>]
const PARTED: ReadonlyArray<Case> = [
  ['moved', { one: live() }, { two: live() }, ['one']],
  ['one more', { one: live() }, { one: live(), two: live() }, ['two']],
  ['one fewer of two', { one: live(), two: live() }, { one: live() }, ['two']],
  ['none of one', { option: Option.some(live()) }, {}, ['option']],
  ['one where none is said', {}, { key: live() }, ['key']],
  ['none under a key', { key: live() }, {}, ['key']],
  ['moved inside a list', { list: [live(), null] }, { list: [null, live()] }, ['list', '0']],
  [
    'moved behind an Option',
    { deep: rows(true, false) },
    { deep: rows(false, true) },
    ['deep', 'rows', '0', 'option'],
  ],
]
const SAME: ReadonlyArray<readonly [string, Partial<State>]> = [
  ['one', { one: live() }],
  ['two', { one: live(), two: live() }],
  ['one under a key', { key: live() }],
  ['one inside a list', { list: [null, live()] }],
  ['one behind an Option', { option: Option.some(live()) }],
  ['one behind an Option of a row', { deep: rows(false, true) }],
]
const VERIFIERS = [
  ['History.verify', history],
  ['Journal.verify', journal],
] as const

describe.each(VERIFIERS)('%s of a record without its secrets', (_, verify) => {
  it.each(PARTED)('says where an answer has %s', async (_name, said, given, place) => {
    const run = await verify(said, giving(given))
    expect(run).toMatchObject({ _tag: 'Differs' })
    const [field] = run?._tag === 'Differs' ? run.fields : []
    if (field?._tag !== 'State') throw new Error('expected a difference of the state')
    // A history names the field of the state, a journal the whole place.
    expect(place.slice(0, field.place.length)).toEqual(field.place)
    expect(field.place).not.toEqual([])
  })

  it.each(SAME)('passes over the content of %s, and says so', async (_name, said) => {
    expect(await verify(said, giving(said))).toMatchObject({
      _tag: 'Partial',
      passedOver: [{ entry: 0, because: 'withheld' }],
    })
  })
})

it('reads a history back as one that says the same of what it expects', async () => {
  const wrong = authored({ one: live() })
  const text = await Effect.runPromise(History.encode(machine, wrong))
  const read = await Effect.runPromise(History.decode(machine, text, limits))
  for (const each of [wrong, read]) {
    const { run } = await Effect.runPromise(
      History.verify(machine, each, History.runner, { budget }),
    )
    expect(run).toMatchObject({ _tag: 'Differs', fields: [{ _tag: 'State', place: ['one'] }] })
  }
})
