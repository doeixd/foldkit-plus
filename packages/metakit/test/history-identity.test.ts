/**
 * Whether a history was recorded by the definitions the running machine has: a
 * hash nobody can make is never read as one that has not changed (#944).
 *
 * `pnpm mutate packages/metakit/test/history-identity.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import type { Digest } from '../src/hash.js'
import * as History from '../src/history.js'
import { checkIdentity } from '../src/historyIdentity.js'
import { computePins } from '../src/historyRecord.js'
import type { AnyMachine } from '../src/historyTypes.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const budget = { steps: 10, evaluations: 100 }

const State = Schema.Struct({ n: Schema.Int })
const Double = Operation.define({
  id: 'identity.double',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
})
const operation = 'identity.double@1'

const machine = Machine.make({
  state: State,
  transitions: {
    Put: Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    }),
    PutDouble: Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.n, Double(input.n))],
    }),
    Own: Transition.opaque({
      name: 'Own',
      state: State,
      input: State,
      reads: () => [],
      writes: ({ state }) => [state.n],
      run: (state, input) => ({ ...state, n: input.n }),
    }),
  },
})

/** A machine with no arm, whose state holds `n` under `check`. */
const holding = (n: Schema.Codec<number, number>) =>
  Machine.make({ state: Schema.Struct({ n }), transitions: {} })
const small = Schema.makeFilter((n: number) => n < 1000, { expected: 'SENTINEL of the author' })

const named = (name: string) => Option.some(name)
// cast: no digest, so it is that of no definition
const otherHash = Option.some('sha256:other' as Digest<'transition'>)

describe('what a history pins and the machine that runs, hash by hash', () => {
  it.each([
    ['the same name', named('v1'), named('v1'), 'Pinned'],
    ['another name', named('v1'), named('v2'), 'Drifted'],
    ['a name that is gone', named('v1'), Option.none(), 'Drifted'],
    ['a name that came', Option.none(), named('v1'), 'Drifted'],
    ['no name on either side', Option.none(), Option.none(), 'Unknown'],
  ] as const)('a foreign operation: %s', async (_, was, is, answer) => {
    const pins = await run(computePins(machine, ['PutDouble'], { [operation]: was }))
    const found = await run(checkIdentity(machine, pins, ['PutDouble'], { [operation]: is }))
    expect(found).toEqual({
      _tag: 'Identity',
      identity: {
        Pinned: { _tag: 'Pinned' },
        Unknown: { _tag: 'Unknown', arms: [], foreign: [operation] },
        Drifted: {
          _tag: 'Drifted',
          state: Option.none(),
          arms: [],
          foreign: [{ id: operation, pinned: was, running: is }],
        },
      }[answer],
    })
  })

  it('a foreign operation the history does not mention, with no identities given', async () => {
    const pins = { ...(await run(computePins(machine, ['PutDouble']))), foreign: {} }
    expect(await run(checkIdentity(machine, pins, ['PutDouble'], {}))).toEqual({
      _tag: 'Identity',
      identity: { _tag: 'Unknown', arms: [], foreign: [operation] },
    })
  })

  it.each([
    ['the same hash', 'Put', undefined, 'Pinned'],
    ['another hash', 'Put', otherHash, 'Drifted'],
    ['a hash that is gone', 'Own', otherHash, 'Drifted'],
    ['a hash that came', 'Put', Option.none<Digest<'transition'>>(), 'Drifted'],
    ['no hash on either side', 'Own', undefined, 'Unknown'],
  ] as const)('an arm: %s', async (_, arm, was, answer) => {
    const now = await run(computePins(machine, [arm]))
    const pins = was === undefined ? now : { ...now, arms: { [arm]: was } }
    const found = await run(checkIdentity(machine, pins, [arm], {}))
    expect(found).toEqual({
      _tag: 'Identity',
      identity: {
        Pinned: { _tag: 'Pinned' },
        Unknown: { _tag: 'Unknown', arms: [arm], foreign: [] },
        Drifted: {
          _tag: 'Drifted',
          state: Option.none(),
          arms: [{ tag: arm, pinned: pins.arms[arm], running: now.arms[arm] }],
          foreign: [],
        },
      }[answer],
    })
  })

  it('a machine that calls no foreign operation is pinned, whatever identities are given', async () => {
    const pins = await run(computePins(machine, ['Put']))
    for (const identities of [{}, { [operation]: named('v1') }, { [operation]: Option.none() }]) {
      expect(await run(checkIdentity(machine, pins, ['Put'], identities))).toEqual({
        _tag: 'Identity',
        identity: { _tag: 'Pinned' },
      })
    }
  })
})

const verified = async (recordedBy: AnyMachine, runBy: AnyMachine) => {
  const history = await run(
    History.finish(Result.getOrThrow(History.recording(recordedBy, { n: 0 }))),
  )
  return run(History.verify(runBy, history, History.runner, { budget }))
}

describe('a history with no step, whose state Schema is all there is to tell it by', () => {
  it('is pinned under the same Schema', async () => {
    const said = await verified(holding(Schema.Int), holding(Schema.Int))
    expect(said.identity).toEqual({ _tag: 'Pinned' })
    expect(History.passed(said)).toBe(true)
  })

  it('says the Schema changed under another that has a hash', async () => {
    const said = await verified(holding(Schema.Int), holding(Schema.Finite))
    expect(said.identity).toMatchObject({
      _tag: 'Drifted',
      state: Option.some({ running: { _tag: 'Some' }, unidentified: Option.none() }),
    })
    expect(History.passed(said)).toBe(false)
    expect(History.pretty(said)).toContain('the state Schema changed')
  })

  it('says a Schema has no hash and where, and not that it changed, with no word of its author', async () => {
    const said = await verified(holding(Schema.Int), holding(Schema.Int.check(small)))
    expect(said.identity).toMatchObject({
      _tag: 'Drifted',
      state: Option.some({
        running: Option.none(),
        unidentified: Option.some('a check with no representation identity at n'),
      }),
      arms: [],
      foreign: [],
    })
    expect(History.passed(said)).toBe(false)
    expect(Result.isFailure(said.verified)).toBe(true)
    const text = History.pretty(said)
    expect(text).toContain(
      'the running state Schema has no hash, so nothing says whether it changed: it has a check with no representation identity at n',
    )
    expect(text).not.toContain('Schema changed')
    expect(text + JSON.stringify(said)).not.toContain('SENTINEL')
  })
})

const doubled = () => {
  const twice = Operation.implementations(
    'identity',
    Operation.implement(Double, n => n * 2),
  )
  const { recording } = Result.getOrThrow(
    History.record(
      Result.getOrThrow(History.recording(machine, { n: 0 })),
      { _tag: 'PutDouble', input: { n: 3 } },
      { foreign: twice },
    ),
  )
  return { twice, recording }
}

it('issues a certificate for the identities and implementations it checked', async () => {
  const { twice, recording } = doubled()
  const foreignIdentities = { [operation]: named('first') }
  const history = await run(History.finish(recording, { foreignIdentities }))
  let reads = 0
  let tables = 0
  const other = Operation.implementations(
    'other',
    Operation.implement(Double, n => n + 1),
  )
  const service = new Proxy(
    {
      implementations: twice,
      identities: {
        get [operation]() {
          return named(++reads === 1 ? 'first' : 'second')
        },
      },
    },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'implementations') {
          return { configurable: true, enumerable: true, value: ++tables === 1 ? twice : other }
        }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const said = await run(
    Effect.provideService(
      History.verify(machine, history, History.runner, { budget }),
      History.Foreign,
      service,
    ),
  )
  expect(Result.getOrThrow(said.verified).foreignIdentities).toEqual({ [operation]: 'first' })
  expect({ reads, tables }).toEqual({ reads: 1, tables: 1 })
})

it('a runner cannot rewrite the identities the certificate will name', async () => {
  const { twice, recording } = doubled()
  const foreignIdentities = { [operation]: named('first') }
  const history = await run(History.finish(recording, { foreignIdentities }))
  const attempts: Array<boolean> = []
  const runner: History.Runner = {
    ...History.runner,
    prepare: (machine, arms, mode) =>
      Effect.tap(History.runner.prepare(machine, arms, mode), () =>
        Effect.map(Effect.serviceOption(History.Foreign), service => {
          const { identities } = Option.getOrThrow(service)
          attempts.push(Reflect.set(identities[operation]!, 'value', 'second'))
          attempts.push(Reflect.set(identities, operation, named('third')))
        }),
      ),
  }
  const said = await run(
    Effect.provideService(History.verify(machine, history, runner, { budget }), History.Foreign, {
      implementations: twice,
      identities: foreignIdentities,
    }),
  )
  expect(attempts).toEqual([false, false])
  expect(Result.getOrThrow(said.verified).foreignIdentities).toEqual({ [operation]: 'first' })
})

it('captures identities when constructing the foreign layer', async () => {
  const { twice, recording } = doubled()
  const foreignIdentities = { [operation]: named('first') }
  const history = await run(History.finish(recording, { foreignIdentities }))
  const layer = History.foreignLayer(twice, foreignIdentities)
  foreignIdentities[operation] = named('second')
  const said = await run(
    Effect.provide(History.verify(machine, history, History.runner, { budget }), layer),
  )
  expect(Result.getOrThrow(said.verified).foreignIdentities).toEqual({ [operation]: 'first' })
})

it('an operation named on neither side does not pass, and is named', async () => {
  const { twice, recording } = doubled()
  const said = await run(
    Effect.provide(
      History.verify(machine, await run(History.finish(recording)), History.runner, { budget }),
      History.foreignLayer(twice, {}),
    ),
  )
  expect(said.run._tag).toBe('Agreed')
  expect(said.identity).toEqual({ _tag: 'Unknown', arms: [], foreign: [operation] })
  expect(History.passed(said)).toBe(false)
  expect(History.pretty(said)).toContain(`the foreign operation ${operation} was given no identity`)
})
