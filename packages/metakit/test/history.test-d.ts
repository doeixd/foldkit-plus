import { Effect, Option, Schema } from 'effect'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as History from '../src/history.js'

const AccountState = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const TransferInput = Schema.Struct({ amount: Schema.Int })

const Transfer = Transition.make({
  state: AccountState,
  input: TransferInput,
  when: ({ state, input }) => Bool.and(Ord.gt(input.amount, 0), Ord.gte(state.a, input.amount)),
  apply: ({ state, input }) => [
    Transition.set(state.a, Num.sub(state.a, input.amount)),
    Transition.set(state.b, Num.add(state.b, input.amount)),
  ],
})

const TimedTransfer = Transition.make({
  state: AccountState,
  input: TransferInput,
  supplied: { now: Schema.Int },
  when: ({ state, input }) => Ord.gte(state.a, input.amount),
  apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
})

const Bank = Machine.make({
  state: AccountState,
  transitions: { Transfer, TimedTransfer },
})

const OtherState = Schema.Struct({ count: Schema.Int })
const Inc = Transition.make({
  state: OtherState,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const Counter = Machine.make({ state: OtherState, transitions: { Inc } })

// Positive: inference with zero casts
export const authored: History.Authored<typeof Bank> = History.author(Bank, { a: 10, b: 0 })
  .invariant(s => Ord.gte(s.a, 0))
  .send(
    Bank.transitions.Transfer,
    { amount: 5 },
    History.Expect.admitted(({ next }) => Eq.is(next.a, 5)),
  )
  .send(
    Bank.transitions.TimedTransfer,
    { amount: 2 },
    History.Expect.admitted(({ next, supplied }) =>
      Bool.and(Eq.is(next.a, 3), Ord.gte(supplied.now, 0)),
    ),
    { supplied: { now: 100 } },
  )
  .send(
    Bank.transitions.Transfer,
    { amount: 20 },
    History.Expect.refused(History.WhyWire.cases.Guard),
  )
  .done()

declare const recorded: History.Recorded<typeof Bank>
declare const generated: History.Generated<typeof Bank>
declare const witnessH: History.Witness<typeof Bank>
declare const decoded: History.Decoded<typeof Bank>
declare const verified: History.Verified<typeof Bank>
declare const askAuthored: (h: History.Authored<typeof Bank>) => void

// Positive: valid calls
askAuthored(authored)
History.replay(Bank, recorded)
History.replay(Bank, generated)
History.cut(Bank, recorded, 0)
History.cut(Bank, generated, 0)
History.adopt(recorded)
History.adopt(generated)
History.adopt(witnessH)
History.verify(Bank, decoded, History.runner, { budget: { steps: 10, evaluations: 10 } })

// Negative: Recorded, Generated, and Witness are rejected where Authored is asked
// @ts-expect-error Recorded is not Authored
askAuthored(recorded)
// @ts-expect-error Generated is not Authored
askAuthored(generated)
// @ts-expect-error Witness is not Authored
askAuthored(witnessH)

// Negative: Decoded is rejected at replay, cut, and adopt
// @ts-expect-error Decoded cannot be replayed
History.replay(Bank, decoded)
// @ts-expect-error Decoded cannot be cut
History.cut(Bank, decoded, 0)
// @ts-expect-error Decoded cannot be adopted
History.adopt(decoded)

// Negative: caller's own Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M))) is Decoded
const callerDecoded = Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(Bank)))({})
// @ts-expect-error caller-decoded history cannot be replayed
History.replay(Bank, callerDecoded)
// @ts-expect-error caller-decoded history cannot be cut
History.cut(Bank, callerDecoded, 0)
// @ts-expect-error caller-decoded history cannot be adopted
History.adopt(callerDecoded)

// Negative: plain object literal of Recorded shape lacks the private brand
declare const schemaDigest: import('../src/hash.js').Digest<'schema'>
const literalRecorded: History.RecordedData<typeof Bank> = {
  _tag: 'Recorded',
  format: 'metakit-history@1',
  mode: 'host',
  pins: { stateSchema: schemaDigest, arms: {}, foreign: {} },
  previous: Option.none(),
  start: { a: 10, b: 0 },
  entries: [],
}
// @ts-expect-error unbranded literal cannot be replayed
History.replay(Bank, literalRecorded)
// @ts-expect-error unbranded literal cannot be cut
History.cut(Bank, literalRecorded, 0)
// @ts-expect-error unbranded literal cannot be adopted
History.adopt(literalRecorded)

// Negative: Verified is rejected at replay, cut, and adopt
// @ts-expect-error Verified cannot be replayed
History.replay(Bank, verified)
// @ts-expect-error Verified cannot be cut
History.cut(Bank, verified, 0)
// @ts-expect-error Verified cannot be adopted
History.adopt(verified)

// Negative: Authored and Witness are rejected at replay and cut
// @ts-expect-error Authored cannot be replayed
History.replay(Bank, authored)
// @ts-expect-error Authored cannot be cut
History.cut(Bank, authored, 0)
// @ts-expect-error Witness cannot be replayed
History.replay(Bank, witnessH)
// @ts-expect-error Witness cannot be cut
History.cut(Bank, witnessH, 0)

// Negative: wrong machine's arm or wrong input shape in author.send
History.author(Bank, { a: 10, b: 0 }).send(
  // @ts-expect-error arm from Counter is not an arm of Bank
  Counter.transitions.Inc,
  { by: 1 },
  History.Expect.admitted(),
)

History.author(Bank, { a: 10, b: 0 }).send(
  Bank.transitions.Transfer,
  // @ts-expect-error amount must be number, not string
  { amount: 'five' },
  History.Expect.admitted(),
)

// Negative: missing required supplied argument
// @ts-expect-error TimedTransfer requires { supplied: { now: number } }
History.author(Bank, { a: 10, b: 0 }).send(
  Bank.transitions.TimedTransfer,
  { amount: 1 },
  History.Expect.admitted(),
)

// Negative: Recorded is rejected at History.hash
// @ts-expect-error stage 1 publishes no hash of a Recorded history
History.hash(Bank, recorded)

void Effect.void
