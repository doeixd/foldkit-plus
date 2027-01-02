/**
 * A machine whose history cannot be written (`History.schema` refuses it) can
 * still be tested: `History.author` and `History.verify` take it. The answer
 * says why there is nothing to store, by the reason the others give, and no
 * path shows a secret the machine holds live (#886).
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Eq from '../src/ops/eq.js'
import { foreignLayer } from '../src/historyRunner.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'

const SECRET = 'SENTINEL-live-secret'
const budget = { steps: 10, evaluations: 50 }
const secret = () => Redacted.make(SECRET)

/** A machine that counts beside a `held` part of this Schema; `by` is what a step adds. */
const holding = <A>(held: Schema.Codec<A, unknown>, by = 1) => {
  const state = Schema.Struct({ n: Schema.Int, held })
  return Machine.make({
    state,
    transitions: {
      Next: Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state: at }) => [Transition.set(at.n, Num.add(at.n, by))],
      }),
    },
  })
}

class Coded extends Schema.Class<Coded>('Coded')({ x: Schema.Int }) {}
const mark = Symbol.for('test/mark')

/** A machine holding `value` under this Schema, asked by each path; a history of it is one step expected to leave `n`. */
const testing = <A>(held: Schema.Codec<A, unknown>, value: A) => {
  const machine = holding(held)
  const authored = (n: number) =>
    History.author(machine, { n: 0, held: value })
      .send(
        machine.transitions.Next,
        {},
        History.Expect.admitted(({ next }) => Eq.is(next.n, n)),
      )
      .done()
  const stale: History.Runner = {
    ...History.runner,
    prepare: (_machine, arms, mode) =>
      // cast: a stale runner is one whose machine is not the one it is asked about
      History.runner.prepare(holding(held, 2) as never, arms, mode) as never,
  }
  return {
    schema: () => History.schema(machine),
    encode: () => Effect.runPromise(Effect.flip(History.encode(machine, authored(1)))),
    verify: async (
      n: number,
      runner: History.Runner = History.runner,
    ): Promise<History.Verification<History.AnyMachine>> =>
      Effect.runPromise(History.verify(machine, authored(n), runner, { budget })),
    stale,
  }
}

const kinds = {
  'unwrapped-redacted': testing(Schema.Redacted(Schema.String), secret()),
  'redacted-key': testing(
    Schema.ReadonlyMap(Schema.Redacted(Schema.String), Schema.Int),
    new Map([[secret(), 1]]),
  ),
  'unguarded-dynamic': testing(Schema.Unknown, SECRET),
  'custom-codec': testing(
    Coded.annotate({
      toCodecJson: () =>
        Schema.link<Coded>()(Schema.String, {
          decode: () => new Coded({ x: 1 }),
          encode: () => SECRET,
        } as never),
    }) as unknown as Schema.Codec<Coded, unknown>,
    new Coded({ x: 1 }),
  ),
  'unsupported-declaration': testing(
    Schema.declare((held): held is string => typeof held === 'string'),
    SECRET,
  ),
  'symbol-key': testing(Schema.Struct({ [mark]: Schema.String }), { [mark]: SECRET }),
} as const

describe.each(Object.entries(kinds))('a machine refused for %s', (reason, machine) => {
  it('can be tested, and the answer says why nothing is stored', async () => {
    expect(machine.schema).toThrow(reason)
    expect(await machine.encode()).toMatchObject({ _tag: 'HistorySchemaError', reason })

    const passed = await machine.verify(1)
    expect(History.passed(passed)).toBe(true)
    expect(passed.verified).toMatchObject(
      Result.fail({ _tag: 'Unstorable', refusal: { _tag: 'HistorySchemaError', reason } }),
    )
    expect(History.pretty(passed)).toContain(`Not one to store: [metakit/history] ${reason}`)
  })

  it('shows no value it holds, whichever way the run ends', async () => {
    const differs = await machine.verify(7)
    expect(differs.run._tag).toBe('Differs')
    const others = await machine.verify(1, machine.stale)
    // One whose Schema has no hash cannot be told by its definition; its answer still is.
    expect(['OtherDefinitions', 'Differs']).toContain(others.run._tag)
    for (const failed of [differs, others]) {
      expect(failed.verified).toEqual(Result.fail({ _tag: 'NotPassed' }))
    }
    const error = await machine.encode()
    for (const said of [await machine.verify(1), differs, others]) {
      expect(JSON.stringify(said)).not.toContain(SECRET)
      expect(History.pretty(said)).not.toContain(SECRET)
    }
    expect(`${error.message}${JSON.stringify(error)}${String(error)}`).not.toContain(SECRET)
  })
})

describe('a machine whose step writes what a secret gives into a plain field', () => {
  const state = Schema.Struct({
    n: Schema.NullOr(Schema.Int),
    held: Schema.Option(Schema.Redacted(Schema.String)),
  })
  const lengthOf = Operation.define({
    id: 'test.unstorable.length',
    version: 1,
    args: [Schema.Option(Schema.Redacted(Schema.String))],
    returns: Schema.Int,
  })
  const machine = Machine.make({
    state,
    transitions: {
      Next: Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state: at }) => [Transition.set(at.n, lengthOf(at.held))],
      }),
    },
  })
  const layer = foreignLayer(
    Operation.implementations(
      'test.unstorable',
      Operation.implement(lengthOf, held =>
        Option.match(held, { onNone: () => 0, onSome: inner => Redacted.value(inner).length }),
      ),
    ),
    { 'test.unstorable.length@1': Option.some('first') },
  )
  const authored = History.author(machine, { n: 0, held: Option.some(secret()) })
    .send(
      machine.transitions.Next,
      {},
      History.Expect.admitted(({ next }) => Eq.is(next.n, SECRET.length)),
    )
    .done()

  it('can be tested, is not stored, and is shown without it', async () => {
    const reason = 'secret-flow'
    expect(() => History.schema(machine)).toThrow(reason)
    const error = await Effect.runPromise(Effect.flip(History.encode(machine, authored)))
    expect(error).toMatchObject({ _tag: 'HistorySchemaError', reason })
    const passed = await Effect.runPromise(
      History.verify(machine, authored, History.runner, { budget }).pipe(Effect.provide(layer)),
    )
    expect(History.passed(passed)).toBe(true)
    expect(passed.verified).toMatchObject(Result.fail({ _tag: 'Unstorable', refusal: { reason } }))
    expect(`${JSON.stringify(passed)}${History.pretty(passed)}${error.message}`).not.toContain(
      SECRET,
    )
  })
})
