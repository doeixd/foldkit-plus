/**
 * A write of a history holds a secret without its content. No reader puts one into a state,
 * and a caller who is handed the write can tell it from a secret that has its content.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import { placesIn } from '../src/historySecretsWritten.js'
import { liveDifference } from '../src/journalSame.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Arr from '../src/ops/arr.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'

const Hidden = Schema.Redacted(Schema.String)
const Rows = Arr.keyed(
  Schema.Struct({ id: Schema.String, token: Schema.NullOr(Hidden) }),
  row => row.id,
)
const State = Schema.Struct({
  n: Schema.Int,
  key: Schema.optionalKey(Hidden),
  nullable: Schema.NullOr(Hidden),
  option: Schema.Option(Hidden),
  list: Schema.Array(Schema.NullOr(Hidden)),
  map: Schema.ReadonlyMap(Schema.String, Schema.Option(Hidden)),
  rows: Rows,
})
type State = typeof State.Type
const Put = Transition.make({
  state: State,
  input: Schema.Struct({
    n: Schema.Int,
    key: State.fields.key,
    nullable: State.fields.nullable,
    option: State.fields.option,
  }),
  apply: ({ state, input }) => [
    Transition.set(state.n, input.n),
    Transition.set(state.key, input.key),
    Transition.set(state.nullable, input.nullable),
    Transition.set(state.option, input.option),
  ],
})
const machine = Machine.make({ state: State, transitions: { Put } })
const limits = { maxBytes: 100_000, maxDepth: 64 }
const live = () => Redacted.make('SENTINEL')
const none: State = {
  n: 0,
  nullable: null,
  option: Option.none(),
  list: [],
  map: new Map(),
  rows: Keyed.make(Rows, []),
}
const given = () => ({
  n: 1,
  key: live(),
  nullable: live(),
  option: Option.some(live()),
})
/** What no step can write a secret into: only a text someone made says that one was. */
const deeper = () => ({
  list: [null, live()],
  map: new Map([['a', Option.some(live())]]),
  rows: Keyed.make(Rows, [{ id: 'a', token: live() }]),
})
/** A recording of a step that wrote secrets, the same read back from its text, and one of a text with more. */
const histories = () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const begun = Result.getOrThrow(History.recording(machine, none))
      const { recording } = Result.getOrThrow(
        History.record(begun, { _tag: 'Put', input: given() }),
      )
      const recorded = yield* History.finish(recording)
      const text = yield* History.encode(machine, recorded)
      const read = yield* History.decode(machine, text, limits)
      const more = JSON.parse(
        yield* History.encode(
          machine,
          History.author(machine, none)
            .send(
              machine.transitions.Put,
              given(),
              History.Expect.exact({
                _tag: 'Admitted',
                writes: Object.entries({ ...given(), ...deeper() }).map(([name, value]) => ({
                  kind: 'path',
                  path: [name],
                  value,
                })),
                emitted: [],
              }),
            )
            .done(),
        ),
      )
      const json = JSON.parse(text)
      json.entries[0].outcome = more.entries[0].expect.outcome
      const made = yield* History.decode(machine, JSON.stringify(json), limits)
      if (read._tag !== 'Recorded' || made._tag !== 'Recorded') throw new Error('not recorded')
      return [recorded, read, made] as const
    }),
  )
const secretsOf = (value: unknown) => placesIn(value, Redacted.isRedacted)
const writesOf = (
  history: Pick<Extract<History.Decoded<typeof machine>, { _tag: 'Recorded' }>, 'entries'>,
) => {
  const [entry] = history.entries
  if (entry?.outcome._tag !== 'Admitted') throw new Error('expected an admitted step')
  return entry.outcome.writes
}

describe('a history whose step wrote secrets, recorded and read back', () => {
  it('is replayed to a state which holds none, and only as it was recorded', async () => {
    const [recorded, read] = await histories()
    for (const replayed of [
      History.replay(machine, recorded),
      History.replaySegment(machine, recorded),
      Result.map(History.cut(machine, recorded, 1), rest => rest.start),
    ]) {
      const state = Result.getOrThrow(replayed)
      expect(secretsOf(state)).toEqual([])
      expect(liveDifference({ ...none, n: 1 }, state)).toEqual(Option.none())
    }
    // @ts-expect-error a history read from a text is verified, and never replayed
    const refused = [History.replay(machine, read), History.replaySegment(machine, read)]
    for (const each of refused) {
      expect(Result.getOrThrow(Result.flip(each))).toMatchObject({ reason: 'unbranded' })
    }
  })

  it('has the same writes, each secret of which says that it has no content', async () => {
    const [recorded, read] = await histories()
    const [first, second] = [writesOf(recorded), writesOf(read)]
    expect(secretsOf(second)).toEqual(secretsOf(first))
    expect(secretsOf(second)).toHaveLength(3)
    const compared = { secrets: { withheld: () => {} }, unread: 'apart' } as const
    expect(liveDifference(first, second, compared)).toEqual(Option.none())
    const at = (name: string) => {
      const write = second.find(({ path }) => path[0] === name)
      if (write === undefined || !('value' in write)) throw new Error(name)
      return write.value
    }
    const withheld = at('nullable')
    expect(History.isWithheld(withheld)).toBe(true)
    if (!Redacted.isRedacted(withheld)) throw new Error('expected a Redacted')
    // Nothing that could pass for the text of a secret.
    expect(typeof Redacted.value(withheld)).toBe('symbol')
    expect(JSON.stringify(withheld)).toBe('"<redacted>"')
    for (const each of [live(), null, History.REDACTED_MARKER]) {
      expect(History.isWithheld(each)).toBe(false)
    }
  })

  it('has writes that Machine.applyObserved refuses at every place that holds one', async () => {
    const [recorded, , made] = await histories()
    const refusal = 'a write holds a secret whose content its history left out'
    for (const [history, count] of [
      [recorded, 3],
      [made, 6],
    ] as const) {
      const writes = writesOf(history)
      const holding = writes.filter(write => secretsOf(write).length > 0)
      expect(holding).toHaveLength(count)
      for (const write of holding) {
        expect(() => Machine.applyObserved(none, [write])).toThrow(refusal)
        expect(() => Machine.applyObserved(none, [write], { schema: State })).toThrow(refusal)
      }
      const rest = writes.filter(write => !holding.includes(write))
      expect(Machine.applyObserved(none, rest, { schema: State })).toEqual({ ...none, n: 1 })
    }
  })

  it('has none that a Schema which declares no secret lets through', async () => {
    const [recorded] = await histories()
    const withheld = writesOf(recorded)
      .flatMap(write => ('value' in write ? [write.value] : []))
      .find(History.isWithheld)
    if (!History.isWithheld(withheld)) throw new Error('expected a withheld secret')
    const Plain = Schema.Struct({ row: Schema.Struct({ id: Schema.String }), any: Schema.Unknown })
    const start = { row: { id: 'a' }, any: null }
    const itself: Record<string, unknown> = { id: 'b' }
    itself['self'] = itself
    // The state may hold more than its Schema says, so any of these would be taken.
    for (const value of [
      { id: 'b', more: withheld },
      { id: 'b', more: [1, [withheld]] },
      { id: 'b', [Symbol('more')]: withheld },
      { id: 'b', more: Option.some(withheld) },
      { id: 'b', more: new Map([['k', { withheld }]]) },
      { id: 'b', more: new Set([withheld]) },
      { ...itself, last: withheld },
    ]) {
      const write = { kind: 'path' as const, path: ['row'], value }
      expect(() => Machine.applyObserved(start, [write], { schema: Plain })).toThrow(
        'a write holds a secret whose content its history left out',
      )
    }
    const row = { id: 'b', more: [1, [Redacted.make('live')]] }
    const write = { kind: 'path' as const, path: ['row'], value: row }
    expect(Machine.applyObserved(start, [write], { schema: Plain }).row).toEqual(row)
  })

  it('is applied by the text of a place, which is read once', () => {
    const start = { list: ['a', 'b'], n: 0 }
    const numbered = JSON.parse('[{ "kind": "path", "path": ["list", 1], "value": "c" }]')
    expect(() => Machine.applyObserved(start, numbered)).toThrow(/segments.*text/)
    let reads = 0
    const path = ['n']
    Object.defineProperty(path, 0, { get: () => (reads++ === 0 ? 'n' : 'list') })
    const applied = Machine.applyObserved(start, [{ kind: 'path', path, value: 1 }])
    expect(applied).toEqual({ ...start, n: 1 })
    // What is there already is no change, and the state is the one that was given.
    expect(Machine.applyObserved(applied, [{ kind: 'path', path: ['n'], value: 1 }])).toBe(applied)
  })

  it('is carried to the next machine without them, and computes with none', async () => {
    // A list whose items may be secrets has no write a step can make of it, and none is carried.
    const { n, key, nullable, option } = State.fields
    const Next = Schema.Struct({ n, key, nullable, option, seen: Schema.Boolean })
    const next = Machine.make({ state: Next, transitions: {} })
    const crossing = (reads: boolean) =>
      Migration.machine({
        from: machine,
        to: next,
        state: Migration.make({
          from: State,
          to: Next,
          transform: ({ from }) =>
            Migration.carry(from, Next, {
              nullable: reads
                ? Expr.when(Ord.gte(from.n, 0), { then: from.nullable, else: null })
                : from.nullable,
              seen: true,
            }),
        }),
        commands: ({ from }) => [Migration.retire(from.Put, 'gone')],
      })
    const [recorded] = await histories()
    const { segment, finalStateV1 } = await Effect.runPromise(
      History.crossSegment(crossing(false), recorded),
    )
    expect(secretsOf([segment.start, finalStateV1])).toEqual([])
    expect(
      await Effect.runPromise(Effect.flip(History.crossSegment(crossing(true), recorded))),
    ).toMatchObject({ _tag: 'CrossSegmentError', reason: 'redacted-read' })
  })
})
