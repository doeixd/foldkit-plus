/**
 * One transition's own Schemas: the member of a machine's Messages for one
 * arm (`Machine.messages(machine).cases`), and the Schema of the records a
 * transition emits (`Machine.records`).
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Transition } from '../src/index.js'
import { valuesForSchema } from '../src/conformanceValues.js'
import * as Machine from '../src/machine.js'
import { Bump } from './corpus/rules.js'
import { CartMachine } from './support/messagesCart.js'
import { Reserve, Stock } from './support/stockRecords.js'

describe('Machine.messages(machine).cases', () => {
  const messages = Machine.messages(CartMachine)

  it('decodes the body of one arm and refuses the body of another by its own error', () => {
    const decodeAdd = Schema.decodeUnknownSync(messages.cases.Add)
    expect(decodeAdd({ _tag: 'Add', input: { id: 'a' } })).toEqual({
      _tag: 'Add',
      input: { id: 'a' },
    })
    expect(() => decodeAdd({ _tag: 'Pay', input: { orderId: 'o' } })).toThrow(/Add/)
    expect(() => decodeAdd({ _tag: 'Add', input: {} })).toThrow()
  })

  it('holds the members the union is built from, one construction, once per machine', () => {
    expect(Machine.messages(CartMachine)).toBe(messages)
    for (const [tag, member] of Object.entries(messages.cases)) {
      expect(messages.members, tag).toContain(member)
    }
    expect(messages.members).toHaveLength(Object.keys(CartMachine.transitions).length)
  })

  it('refuses a supplied value on the wire even on a single arm case', () => {
    const Stamp = Transition.make({
      state: Schema.Struct({ at: Schema.Int }),
      input: Schema.Struct({}),
      supplied: { now: Schema.Int },
      apply: ({ state, supplied }) => [Transition.set(state.at, supplied.now)],
    })
    const stamped = Machine.messages(
      Machine.make({ state: Schema.Struct({ at: Schema.Int }), transitions: { Stamp } }),
    )
    expect(Schema.decodeUnknownSync(stamped.cases.Stamp)({ _tag: 'Stamp', input: {} })).toEqual({
      _tag: 'Stamp',
      input: {},
    })
    expect(() =>
      Schema.decodeUnknownSync(stamped.cases.Stamp)({
        _tag: 'Stamp',
        input: {},
        supplied: { now: 3 },
      }),
    ).toThrow(/supplied/)
  })
})

describe('Machine.records', () => {
  it('decodes each record a step emitted, over generated steps', () => {
    const records = Machine.records(Reserve)
    const decode = Schema.decodeUnknownSync(records)
    const decodeReserved = Schema.decodeUnknownSync(records.cases.Reserved)
    let seen = 0
    for (const state of valuesForSchema(Stock, { seed: 3, count: 30 }).values) {
      for (const input of valuesForSchema(Schema.Struct({ qty: Schema.Int }), {
        seed: 5,
        count: 6,
      }).values) {
        const stepped = Transition.step(Reserve, state, input)
        if (Result.isFailure(stepped)) continue
        for (const record of stepped.success.emitted) {
          seen++
          expect(decode(record)).toEqual(record)
          if (record._tag === 'Reserved') expect(decodeReserved(record)).toEqual(record)
        }
      }
    }
    expect(seen).toBeGreaterThan(0)
  })

  it('decodes a computed field of a nullable operand as null', () => {
    const Next = Transition.make({
      state: Schema.Struct({ n: Schema.NullOr(Schema.Int) }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
      emits: ({ state }) => [Transition.emit('Next', { n: Num.add(state.n, 1) })],
    })
    const stepped = Result.getOrThrow(Transition.step(Next, { n: null }, {}))
    expect(stepped.emitted).toEqual([{ _tag: 'Next', n: null }])
    expect(Schema.decodeUnknownSync(Machine.records(Next))(stepped.emitted[0])).toEqual(
      stepped.emitted[0],
    )
  })

  it('refuses a record of another shape and one of another tag', () => {
    const records = Machine.records(Reserve)
    expect(() => Schema.decodeUnknownSync(records)({ _tag: 'Reserved', sku: 'a' })).toThrow()
    expect(() => Schema.decodeUnknownSync(records)({ _tag: 'Other' })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(records.cases.LowStock)({
        _tag: 'Reserved',
        sku: 'a',
        qty: 1,
        left: 1,
      }),
    ).toThrow()
  })

  it('types a computed field as its operation returns it', () => {
    const decode = Schema.decodeUnknownSync(Machine.records(Bump))
    expect(decode({ _tag: 'Bumped', to: 3 })).toEqual({ _tag: 'Bumped', to: 3 })
    expect(() => decode({ _tag: 'Bumped', to: 'x' })).toThrow()
  })

  it('is built once per transition and decodes nothing for one that emits nothing', () => {
    expect(Machine.records(Reserve)).toBe(Machine.records(Reserve))
    const Quiet = Transition.make({
      state: Stock,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.sku, 'x')],
    })
    expect(Schema.decodeUnknownOption(Machine.records(Quiet))({ _tag: 'Any' })).toEqual(
      Option.none(),
    )
    expect(Machine.records(Quiet).cases).toEqual({})
  })

  it('refuses, naming the record and the field, an expression with no result Schema', () => {
    const Odd = Transition.make({
      state: Stock,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.sku, 'x')],
      emits: () => [Transition.emit('Odd', { n: Expr.opaque({}, () => 3) })],
    })
    expect(() => Machine.records(Odd)).toThrow(/field "n" of the record "Odd"/)
  })
})
