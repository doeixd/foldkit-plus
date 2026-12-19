/**
 * A machine's Messages as one Schema: a posted body of unknown shape is
 * decoded into a Message of the cart and stepped, and a body with a wrong
 * tag, a missing field or an extra key is refused by the Schema.
 * `pnpm mutate packages/metakit/test/machine-messages.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Transition, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { CartMachine, idle } from './support/messagesCart.js'

const Messages = Machine.messages(CartMachine)
const strict = { onExcessProperty: 'error' } as const
const decode = (body: string) =>
  Schema.decodeUnknownResult(Messages)(JSON.parse(body) as unknown, strict)
const refusal = (body: string) =>
  Result.match(decode(body), {
    onSuccess: message => `decoded ${JSON.stringify(message)}`,
    onFailure: error => error.message,
  })

describe('Machine.messages', () => {
  it("decodes the checkout's posted Pay and the same step answers it", () => {
    const message = Result.getOrThrow(decode('{"_tag":"Pay","input":{"orderId":"o-1"}}'))
    const stepped = Result.getOrThrow(Machine.dispatch(CartMachine, idle, message))
    expect(stepped.state.checkout).toEqual({ step: { _tag: 'Paying', orderId: 'o-1' } })
  })

  it("decodes a row's Add with the row's key and steps that row only", () => {
    const message = Result.getOrThrow(decode('{"_tag":"Add","input":{"id":"a"}}'))
    const stepped = Result.getOrThrow(Machine.dispatch(CartMachine, idle, message))
    expect(Keyed.toArray(stepped.state.lines).map(line => line.qty)).toEqual([2, 2])
  })

  it.each([
    [
      'a tag no arm has',
      '{"_tag":"Refund","input":{"orderId":"o-1"}}',
      'Expected { readonly "_tag": "Add", ... } | { readonly "_tag": "Pay", ... } | { readonly "_tag": "Settled", ... } | { readonly "_tag": "Remove", ... }',
    ],
    [
      'a missing input field',
      '{"_tag":"Pay","input":{}}',
      'Missing key\n  at ["input"]["orderId"]',
    ],
    [
      "a row's Add without the row's key",
      '{"_tag":"Add","input":{}}',
      'Missing key\n  at ["input"]["id"]',
    ],
    [
      'an input field of the wrong type',
      '{"_tag":"Pay","input":{"orderId":1}}',
      'Expected string\n  at ["input"]["orderId"]',
    ],
    [
      'an extra key in the input',
      '{"_tag":"Pay","input":{"orderId":"o-1","admin":true}}',
      'Expected no excess property\n  at ["input"]["admin"]',
    ],
    [
      'an extra key beside the input',
      '{"_tag":"Pay","input":{"orderId":"o-1"},"as":"root"}',
      'Expected no excess property\n  at ["as"]',
    ],
  ])('refuses %s with the Schema error', (_, body, error) => {
    expect(refusal(body)).toBe(error)
  })

  it('keeps an extra key only where the decode call does not refuse it', () => {
    const body = { _tag: 'Pay', input: { orderId: 'o-1', admin: true } }
    expect(Schema.decodeUnknownSync(Messages)(body)).toEqual({
      _tag: 'Pay',
      input: { orderId: 'o-1' },
    })
  })

  it('encodes a Message to JSON and decodes it back, as a journal holds one', () => {
    const message = { _tag: 'Settled', input: { orderId: 'o-1', receipt: 'r-1' } } as const
    const sent = JSON.stringify(Schema.encodeSync(Messages)(message))
    expect(Result.getOrThrow(decode(sent))).toEqual(message)
  })

  it('is built once per machine', () => {
    expect(Machine.messages(CartMachine)).toBe(Messages)
  })

  const Total = Schema.Struct({ total: Schema.Int })
  const Stamp = Transition.make({
    state: Total,
    input: Schema.Struct({ by: Schema.Int }),
    supplied: { now: Schema.Int },
    apply: ({ state, input }) => [Transition.add(state.total, input.by)],
  })
  const Stamped = Machine.make({ state: Total, transitions: { Stamp } })

  it('refuses supplied values on the wire and lets the host pass them separately to dispatch', () => {
    const decodeStamped = Schema.decodeUnknownResult(Machine.messages(Stamped))
    const forged = decodeStamped({ _tag: 'Stamp', input: { by: 2 }, supplied: { now: 7 } })
    expect(Result.isFailure(forged) && forged.failure.message).toContain('supplied')
    const message = Result.getOrThrow(decodeStamped({ _tag: 'Stamp', input: { by: 2 } }, strict))
    expect(Machine.dispatch(Stamped, { total: 1 }, message, { supplied: { now: 7 } })).toEqual(
      Result.succeed({ state: { total: 3 }, emitted: [] }),
    )
  })

  const loadedMachine = async () => {
    const written = await Effect.runPromise(
      Artifact.encodeLoadable(Stamp, { profile: Language.safeIntK3 }),
    )
    const loaded = Result.getOrThrow(Interpreter.load(written, [Num.addOp]))
    return Machine.make({ state: Total, transitions: { Stamp: loaded } })
  }

  it('throws, naming the arm, for a machine with an arm loaded from a bundle', async () => {
    const machine = await loadedMachine()
    expect(() => Machine.messages(machine)).toThrow(
      'Machine.messages: transition "Stamp" has no input Schema',
    )
  })

  it("an intent of a loaded arm answers can, and its message throws for want of the arm's Schema", async () => {
    const stamp = Machine.intent((await loadedMachine()).transitions.Stamp)
    expect(Verdict.isTrue(stamp.can({ state: { total: 1 } }))).toBe(true)
    expect(() => stamp.message({ by: 1 })).toThrow(
      'Machine.intent: transition "Stamp" has no input Schema',
    )
  })
})

describe('Machine.intent', () => {
  it("checks the input by the arm's own Schema", () => {
    const pay = Machine.intent(CartMachine.transitions.Pay)
    expect(pay.message({ orderId: 'o-1' })).toEqual({ _tag: 'Pay', input: { orderId: 'o-1' } })
    const add = Machine.intent(CartMachine.transitions.Add)
    // @ts-expect-error a row's Add needs the row's key
    expect(() => add.message({})).toThrow('Schema validation failed')
  })
})
