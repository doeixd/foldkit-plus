/**
 * A step that writes a secret runs once, as any other does: what is recorded, shown or
 * put in a log is what that one run gave (#933).
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import { foreignLayer } from '../src/historyRunner.js'
import * as Journal from '../src/journal.js'
import * as Visible from '../src/journalVisible.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'

const attempts = Operation.define({
  id: 'test.secret.attempts',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
let calls = 0
const foreign = Operation.implementations(
  'counted',
  Operation.implement(attempts, () => {
    calls += 1
    return calls
  }),
)
beforeEach(() => {
  calls = 0
})

const Token = Schema.Option(Schema.Redacted(Schema.String))
const State = Schema.Struct({ n: Schema.Int, secret: Token })
const machine = Machine.make({
  state: State,
  transitions: {
    // Its first answer lets the step through and a second would not.
    Go: Transition.make({
      state: State,
      input: Schema.Struct({ token: Token }),
      when: ({ state }) => Ord.lte(attempts(state.n), 1),
      apply: ({ state, input }) => [
        Transition.set(state.secret, input.token),
        Transition.add(state.n, 1),
      ],
    }),
  },
})
const start = { n: 0, secret: Option.none() }
const token = Option.some(Redacted.make('S3NTINEL'))

describe.each([
  ['a secret', token],
  ['none', Option.none()],
])('a step whose input holds %s calls its operation once', (_, given) => {
  it('as History.record records it', () => {
    const begun = Result.getOrThrow(History.recording(machine, start))
    const { result, recording } = Result.getOrThrow(
      History.record(begun, { _tag: 'Go', input: { token: given } }, { foreign }),
    )
    expect(calls).toBe(1)
    expect(Result.isSuccess(result)).toBe(true)
    expect(recording.state).toEqual({ n: 1, secret: given })
  })

  it('as History.generated runs it', async () => {
    const generated = await Effect.runPromise(
      History.generated(
        machine,
        start,
        [{ _tag: 'Sent', arm: 'Go', input: { token: given }, supplied: {} }],
        { seed: 1, bounds: {}, assumptions: {} },
      ).pipe(Effect.provide(foreignLayer(foreign))),
    )
    expect(calls).toBe(1)
    expect(generated.entries).toMatchObject([{ outcome: { _tag: 'Admitted' } }])
  })

  it('as Journal.append writes it', async () => {
    const stream = Journal.stream('once')
    const appended = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Journal.makeMemoryStore
        return yield* Effect.gen(function* () {
          yield* Journal.open(stream, machine, start)
          return yield* Journal.append(
            stream,
            machine,
            { _tag: 'Go', input: { token: given } },
            { foreign },
          )
        }).pipe(Effect.provideService(Journal.JournalStore, store))
      }),
    )
    expect(calls).toBe(1)
    expect(Result.isSuccess(appended.result)).toBe(true)
  })

  it('as Visible.enqueue shows it, and what is derived follows', () => {
    const begun = Visible.make(machine, start, {
      derived: { next: { expr: Num.add(Path.from(State).n, 1) } },
    })
    const shown = Result.getOrThrow(
      Visible.enqueue(
        begun,
        {
          id: 'one',
          command: { _tag: 'Sent', arm: 'Go', input: { token: given }, supplied: {} },
        },
        { foreign },
      ),
    )
    expect(calls).toBe(1)
    expect(shown.state).toEqual({ n: 1, secret: given })
    expect(shown.derived.next).toBe(2)
  })
})
