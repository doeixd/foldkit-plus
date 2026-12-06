/**
 * Wire and authorization security (design review finding H3, probes P5a, P5b, P6):
 * 1. Forged effect answers: `Machine.messages` excludes arms declared through
 *    `state.<Name>.answers(...)`, and `Machine.answers` decodes only those arms.
 * 2. Forged `supplied` values: neither `Machine.messages` nor `Machine.answers`
 *    accepts a `supplied` field on the wire, and `Machine.dispatch` / `update`
 *    take host-provided supplied values separately.
 * 3. Internal state disclosure: `Transition.refusal` projects only failing input
 *    fields (with fixed reasons) and author-declared public labels (`Transition.label`),
 *    never any state place, state value, supplied value, or raw expression term.
 *
 * `pnpm mutate packages/metakit/test/wire-security.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'

// --- Probe P5a: Forged effect answers ----------------------------------------------------

const Checkout = Machine.make({
  states: Machine.states({
    Idle: {},
    Paying: { orderId: Schema.String },
    Paid: { receipt: Schema.String },
    Declined: { reason: Schema.String },
  }),
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle)
      .to(state.Paying, ({ input }) => input),
    Settled: on(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
      .from(state.Paying)
      .when(({ state: s, input }) => Eq.is(s.orderId, input.orderId))
      .to(state.Paid, ({ input }) => ({ receipt: input.receipt })),
    Refused: on(Schema.Struct({ orderId: Schema.String, reason: Schema.String }))
      .from(state.Paying)
      .when(({ state: s, input }) => Eq.is(s.orderId, input.orderId))
      .to(state.Declined, ({ input }) => ({ reason: input.reason })),
  }),
  answers: ({ state, transitions }) => [
    state.Paying.answers(transitions.Settled, transitions.Refused),
  ],
})

const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, stock: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const LineMachine = Machine.make({
  state: Line,
  transitions: {
    Add: Transition.make({
      state: Line,
      input: Schema.Struct({}),
      when: ({ state }) => Transition.label(Ord.lt(state.qty, state.stock), 'Out of stock'),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
  },
})

const Cart = Machine.make({
  states: Machine.states({
    Empty: {},
    Open: {
      lines: Machine.each(Lines, LineMachine),
      checkout: Checkout,
      category: Schema.String,
    },
  }),
  start: ({ state }) => state.Empty(),
  transitions: ({ state, on }) => ({
    OpenCart: on(Schema.Struct({ category: Schema.String }))
      .from(state.Empty)
      .to(state.Open, ({ input }) => ({ category: input.category })),
  }),
})

describe('H3 / P5a: Machine.messages excludes state answers; Machine.answers decodes them', () => {
  it('refuses a forged Settled on Machine.messages and still accepts it on Machine.answers', () => {
    const clientMessages = Machine.messages(Checkout)
    const runnerAnswers = Machine.answers(Checkout)

    const forgedBody = { _tag: 'Settled', input: { orderId: 'o-1', receipt: 'FAKE-RECEIPT' } }
    expect(Result.isFailure(Schema.decodeUnknownResult(clientMessages)(forgedBody))).toBe(true)
    expect(Object.keys(clientMessages.cases)).toEqual(['Pay'])

    // Client arm still decodes and transitions Idle -> Paying.
    const payMsg = Schema.decodeUnknownSync(clientMessages)({
      _tag: 'Pay',
      input: { orderId: 'o-1' },
    })
    const paying = Result.getOrThrow(Machine.dispatch(Checkout, Checkout.states.Idle(), payMsg))
    expect(paying.state).toEqual({ _tag: 'Paying', orderId: 'o-1' })

    // Runner decodes Settled through Machine.answers and completes the payment.
    const settledMsg = Schema.decodeUnknownSync(runnerAnswers)(forgedBody)
    const paid = Result.getOrThrow(Machine.dispatch(Checkout, paying.state, settledMsg))
    expect(paid.state).toEqual({ _tag: 'Paid', receipt: 'FAKE-RECEIPT' })

    // Machine.answers refuses client arms.
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(runnerAnswers)({ _tag: 'Pay', input: { orderId: 'o-1' } }),
      ),
    ).toBe(true)
    expect(Object.keys(runnerAnswers.cases).sort()).toEqual(['Refused', 'Settled'])
    expect(Machine.answers(Checkout)).toBe(runnerAnswers)
  })

  it('propagates answer status through nested Machine.states, Machine.lift, Machine.each, compose and attach', () => {
    // Nested inside Cart via Machine.states
    const cartClient = Machine.messages(Cart)
    const cartAnswers = Machine.answers(Cart)
    expect(Object.keys(cartClient.cases).sort()).toEqual(['Add', 'OpenCart', 'Pay'])
    expect(Object.keys(cartAnswers.cases).sort()).toEqual(['Refused', 'Settled'])
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(cartClient)({
          _tag: 'Settled',
          input: { orderId: 'o-1', receipt: 'FAKE' },
        }),
      ),
    ).toBe(true)
    expect(
      Result.isSuccess(
        Schema.decodeUnknownResult(cartAnswers)({
          _tag: 'Settled',
          input: { orderId: 'o-1', receipt: 'r-1' },
        }),
      ),
    ).toBe(true)

    // Lifted via Machine.lift + Machine.compose
    const Wrapper = Schema.Struct({ checkout: Checkout.stateSchema })
    const wrapper = Path.from(Wrapper)
    const composed = Machine.compose({
      state: Wrapper,
      transitions: {},
      children: { Pay: Machine.lift(wrapper.checkout, Checkout) },
    })
    expect(Object.keys(Machine.messages(composed).cases)).toEqual(['PayPay'])
    expect(Object.keys(Machine.answers(composed).cases).sort()).toEqual([
      'PayRefused',
      'PaySettled',
    ])

    // Attached via Machine.attach
    const base = Machine.make({ state: Wrapper, transitions: {} })
    const attached = Machine.attach(base, 'C', Machine.lift(wrapper.checkout, Checkout))
    expect(Object.keys(Machine.messages(attached).cases)).toEqual(['CPay'])
    expect(Object.keys(Machine.answers(attached).cases).sort()).toEqual(['CRefused', 'CSettled'])

    // Lifted over a keyed list via Machine.each
    const Row = Schema.Struct({ id: Schema.String, checkout: Checkout.stateSchema })
    const row = Path.from(Row)
    const RowCheckout = Machine.make({
      state: Row,
      transitions: Machine.lift(row.checkout, Checkout).transitions,
    })
    const RowList = Arr.keyed(Row, each => each.id)
    const Multi = Schema.Struct({ orders: RowList })
    const multi = Path.from(Multi)
    const multiMachine = Machine.make({
      state: Multi,
      transitions: Machine.each(multi.orders, RowCheckout).transitions,
    })
    expect(Object.keys(Machine.messages(multiMachine).cases)).toEqual(['Pay'])
    expect(Object.keys(Machine.answers(multiMachine).cases).sort()).toEqual(['Refused', 'Settled'])
  })

  it('decodes nothing on Machine.answers when no answers are declared, and nothing on Machine.messages when every arm is an answer', () => {
    const noAnswers = Machine.answers(LineMachine)
    expect(noAnswers.members).toHaveLength(0)
    expect(noAnswers.cases).toEqual({})
    expect(
      Result.isFailure(Schema.decodeUnknownResult(noAnswers)({ _tag: 'Add', input: {} })),
    ).toBe(true)

    const OnlyAnswer = Machine.make({
      states: Machine.states({ Waiting: {}, Done: {} }),
      start: ({ state }) => state.Waiting(),
      transitions: ({ state, from }) => ({
        Finished: from(state.Waiting).to(state.Done),
      }),
      answers: ({ state, transitions }) => [state.Waiting.answers(transitions.Finished)],
    })
    expect(Machine.messages(OnlyAnswer).members).toHaveLength(0)
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(Machine.messages(OnlyAnswer))({ _tag: 'Finished', input: {} }),
      ),
    ).toBe(true)
    expect(
      Result.isSuccess(
        Schema.decodeUnknownResult(Machine.answers(OnlyAnswer))({ _tag: 'Finished', input: {} }),
      ),
    ).toBe(true)
  })

  it('refuses invalid answer declarations at definition time', () => {
    const states = Machine.states({ Idle: {}, Paying: {}, Paid: {} })
    // Transition does not leave Idle
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Settled: from(state.Paying).to(state.Paid),
        }),
        answers: ({ state, transitions }) => [state.Idle.answers(transitions.Settled)],
      }),
    ).toThrow(/cannot answer state Idle because it does not leave Idle/)

    // Transition from another machine
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Settled: from(state.Paying).to(state.Paid),
        }),
        answers: ({ state }) => [
          // @ts-expect-error transition belongs to another machine
          state.Paying.answers(Checkout.transitions.Settled),
        ],
      }),
    ).toThrow(/not one of this machine's own transitions/)

    // State from another machine
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Settled: from(state.Paying).to(state.Paid),
        }),
        answers: ({ transitions }) => [
          // @ts-expect-error state outside answers env exposes no .answers()
          Checkout.states.Paying.answers(transitions.Settled),
        ],
      }),
    ).toThrow(/state\.<Name>\.answers/)

    // Empty answers list
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Settled: from(state.Paying).to(state.Paid),
        }),
        answers: ({ state }) => [
          // @ts-expect-error requires at least one transition
          state.Paying.answers(),
        ],
      }),
    ).toThrow(/requires at least one transition/)
  })

  it('throws naming the arm when an answer arm has no input Schema', async () => {
    const State = Schema.Struct({ _tag: Schema.Literal('W'), n: Schema.Int })
    const Raw = Transition.make({
      state: State,
      input: Schema.Struct({ by: Schema.Int }),
      apply: ({ state, input }) => [Transition.add(state.n, input.by)],
    })
    const encoded = await Effect.runPromise(
      Artifact.encodeLoadable(Raw, { profile: Language.safeIntK3 }),
    )
    const loaded = Result.getOrThrow(Interpreter.load(encoded, [Num.addOp]))
    const machine = Machine.make({
      states: Machine.states({ W: { n: Schema.Int } }),
      transitions: () => ({ Done: loaded }),
      answers: ({ state, transitions }) => [state.W.answers(transitions.Done)],
    })
    expect(() => Machine.answers(machine)).toThrow(
      'Machine.answers: transition "Done" has no input Schema',
    )
  })
})

// --- Probe P5b: Forged `supplied` values -------------------------------------------------

const OwnerState = Schema.Struct({ owner: Schema.String, secret: Schema.String })
const SuppliedMachine = Machine.make({
  state: OwnerState,
  transitions: {
    Update: Transition.make({
      state: OwnerState,
      input: Schema.Struct({ secret: Schema.String }),
      supplied: { principal: Schema.String },
      when: ({ state, supplied }) => Eq.is(state.owner, supplied.principal),
      apply: ({ state, input }) => [Transition.set(state.secret, input.secret)],
    }),
    Touch: Transition.make({
      state: OwnerState,
      input: Schema.Struct({}),
      apply: () => [],
    }),
  },
})

describe('H3 / P5b: supplied values are refused on the wire and come only from the host', () => {
  it('refuses a posted body carrying supplied even without onExcessProperty: error', () => {
    const schema = Machine.messages(SuppliedMachine)
    const forged = {
      _tag: 'Update',
      input: { secret: 'pwned' },
      supplied: { principal: 'victim-id' },
    }
    const decoded = Schema.decodeUnknownResult(schema)(forged)
    expect(Result.isFailure(decoded)).toBe(true)
    if (Result.isFailure(decoded)) {
      expect(decoded.failure.message).toContain('supplied')
    }

    // Also refused with supplied: undefined and on arms that declare no supplied fields.
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(schema)({
          _tag: 'Update',
          input: { secret: 'pwned' },
          supplied: undefined,
        }),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(schema)({
          _tag: 'Touch',
          input: {},
          supplied: { principal: 'victim-id' },
        }),
      ),
    ).toBe(true)
  })

  it('refuses supplied on Machine.answers as well', () => {
    const DoneVariant = Schema.TaggedStruct('Done', { at: Schema.Int })
    const WithSuppliedAnswer = Machine.make({
      states: Machine.states({ Waiting: {}, Done: { at: Schema.Int } }),
      start: ({ state }) => state.Waiting(),
      transitions: ({ state, from }) => ({
        Ping: from(state.Waiting).to(state.Waiting),
        Complete: Transition.make({
          state: Schema.Union([Schema.TaggedStruct('Waiting', {}), DoneVariant]),
          input: Schema.Struct({}),
          supplied: { now: Schema.Int },
          apply: ({ state: s, supplied }) => [
            Transition.replace(s, DoneVariant, { at: supplied.now }),
          ],
        }),
      }),
      answers: ({ state, transitions }) => [state.Waiting.answers(transitions.Complete)],
    })
    const answersSchema = Machine.answers(WithSuppliedAnswer)
    const forged = Schema.decodeUnknownResult(answersSchema)({
      _tag: 'Complete',
      input: {},
      supplied: { now: 999 },
    })
    expect(Result.isFailure(forged) && forged.failure.message).toContain('supplied')
    const valid = Schema.decodeUnknownSync(answersSchema)({ _tag: 'Complete', input: {} })
    const done = Result.getOrThrow(
      Machine.dispatch(WithSuppliedAnswer, WithSuppliedAnswer.states.Waiting(), valid, {
        supplied: { now: 42 },
      }),
    )
    expect(done.state).toEqual({ _tag: 'Done', at: 42 })
  })

  it('decides the guard solely from the host-supplied principal in dispatch and update', () => {
    const schema = Machine.messages(SuppliedMachine)
    const msg = Schema.decodeUnknownSync(schema)({
      _tag: 'Update',
      input: { secret: 'updated' },
    })
    const initial = { owner: 'victim-id', secret: 'orig' }

    // Attacker principal from host is refused.
    const refused = Machine.dispatch(SuppliedMachine, initial, msg, {
      supplied: { principal: 'attacker-id' },
    })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
    expect(
      Machine.update(SuppliedMachine, initial, msg, { supplied: { principal: 'attacker-id' } })[0],
    ).toBe(initial)

    // Matching principal from host succeeds.
    const allowed = Result.getOrThrow(
      Machine.dispatch(SuppliedMachine, initial, msg, { supplied: { principal: 'victim-id' } }),
    )
    expect(allowed.state).toEqual({ owner: 'victim-id', secret: 'updated' })
    expect(
      Machine.update(SuppliedMachine, initial, msg, { supplied: { principal: 'victim-id' } })[0],
    ).toEqual({ owner: 'victim-id', secret: 'updated' })

    // Even if an unvalidated object carries a forged `supplied`, host `{ supplied }` always wins.
    const unvalidated = {
      _tag: 'Update' as const,
      input: { secret: 'pwned' },
      supplied: { principal: 'victim-id' },
    }
    const overridden = Machine.dispatch(SuppliedMachine, initial, unvalidated, {
      supplied: { principal: 'attacker-id' },
    })
    expect(Result.isFailure(overridden) && overridden.failure.why._tag).toBe('Guard')
  })

  it('dispatches a decoded union whose arms declare distinct supplied fields', () => {
    const State = Schema.Struct({ total: Schema.Int, label: Schema.String })
    const Add = Transition.make({
      state: State,
      input: Schema.Struct({ amount: Schema.Int }),
      supplied: { limit: Schema.Int },
      when: ({ input, supplied }) => Ord.lte(input.amount, supplied.limit),
      apply: ({ state, input }) => [Transition.add(state.total, input.amount)],
    })
    const Rename = Transition.make({
      state: State,
      input: Schema.Struct({ label: Schema.String }),
      supplied: { actor: Schema.String },
      when: ({ supplied }) => Eq.is(supplied.actor, 'admin'),
      apply: ({ state, input }) => [Transition.set(state.label, input.label)],
    })
    const M = Machine.make({ state: State, transitions: { Add, Rename } })
    const decode = Schema.decodeUnknownSync(Machine.messages(M))
    const msg = decode({ _tag: 'Add', input: { amount: 3 } })
    const next = Result.getOrThrow(
      Machine.dispatch(M, { total: 1, label: 'a' }, msg, {
        supplied: { limit: 5, actor: 'admin' },
      }),
    )
    expect(next.state).toEqual({ total: 4, label: 'a' })
  })
})

// --- Probe P6: Transition.refusal leaks no state place or value --------------------------

describe('H3 / P6: Transition.refusal is wire-safe; Transition.explain stays for devtools', () => {
  const StockState = Schema.Struct({ stock: Schema.Int })
  const Buy = Transition.make({
    state: StockState,
    input: Schema.Struct({ qty: Schema.Int }),
    when: ({ state, input }) => Ord.lte(input.qty, state.stock),
    apply: () => [],
  })

  it('keeps Transition.explain full for devtools while Transition.refusal strips all state places and values', () => {
    const dev = Transition.explain(Buy, { state: { stock: 2 }, input: { qty: 5 } })
    expect(dev.parts[0]!.reads).toContainEqual({
      place: ['state', 'stock'],
      value: Option.some(2),
    })

    const pub = Transition.refusal(Buy, { state: { stock: 2 }, input: { qty: 5 } })
    expect(pub).toEqual({
      outcome: 'refused',
      fields: [{ field: ['qty'], reason: 'guard', label: Option.none() }],
      labels: [],
    })
    const wire = JSON.stringify(pub)
    expect(wire).not.toContain('stock')
    expect(wire).not.toContain('2')
    expect(wire).not.toContain('5')
  })

  it('leaks nothing when a failing guard reads only state and supplied', () => {
    const pub = Transition.refusal(SuppliedMachine.transitions.Update, {
      state: { owner: 'victim-id', secret: 'top-secret' },
      input: { secret: 'pwned' },
      supplied: { principal: 'attacker-id' },
    })
    expect(pub).toEqual({ outcome: 'refused', fields: [], labels: [] })
    const wire = JSON.stringify(pub)
    expect(wire).not.toContain('owner')
    expect(wire).not.toContain('victim-id')
    expect(wire).not.toContain('top-secret')
    expect(wire).not.toContain('principal')
    expect(wire).not.toContain('attacker-id')
  })

  it('carries author-declared public labels from Transition.label without exposing state', () => {
    const LabeledBuy = Transition.make({
      state: StockState,
      input: Schema.Struct({ qty: Schema.Int }),
      when: ({ state, input }) =>
        Bool.and(
          Transition.label(Ord.gt(input.qty, 0), 'Quantity must be positive'),
          Transition.label(Ord.lte(input.qty, state.stock), 'Not enough in stock'),
        ),
      apply: () => [],
    })

    const tooMany = Transition.refusal(LabeledBuy, { state: { stock: 2 }, input: { qty: 5 } })
    expect(tooMany).toEqual({
      outcome: 'refused',
      fields: [{ field: ['qty'], reason: 'guard', label: Option.some('Not enough in stock') }],
      labels: ['Not enough in stock'],
    })
    expect(JSON.stringify(tooMany)).not.toContain('2')

    const nonPositive = Transition.refusal(LabeledBuy, { state: { stock: 2 }, input: { qty: 0 } })
    expect(nonPositive).toEqual({
      outcome: 'refused',
      fields: [
        { field: ['qty'], reason: 'guard', label: Option.some('Quantity must be positive') },
      ],
      labels: ['Quantity must be positive'],
    })

    // Enclosing label is inherited by unlabelled conjuncts and overridden by inner labels.
    const Grouped = Transition.make({
      state: StockState,
      input: Schema.Struct({ qty: Schema.Int }),
      when: ({ state, input }) =>
        Transition.label(
          Bool.and(Ord.gt(input.qty, 0), Ord.lte(input.qty, state.stock)),
          'Order cannot be placed',
        ),
      apply: () => [],
    })
    expect(Transition.refusal(Grouped, { state: { stock: 2 }, input: { qty: 5 } })).toEqual({
      outcome: 'refused',
      fields: [{ field: ['qty'], reason: 'guard', label: Option.some('Order cannot be placed') }],
      labels: ['Order cannot be placed'],
    })

    // Label preserved through Machine.each and Machine.lift, with no state row value leaked.
    const openCart = {
      _tag: 'Open' as const,
      lines: Keyed.make(Lines, [{ id: 'b', qty: 2, stock: 2 }]),
      checkout: Checkout.states.Idle(),
      category: 'tea',
    }
    const rowRefused = Transition.refusal(Cart.transitions.Add, {
      state: openCart,
      input: { id: 'b' },
    })
    expect(rowRefused).toEqual({
      outcome: 'refused',
      fields: [],
      labels: ['Out of stock'],
    })
    expect(JSON.stringify(rowRefused)).not.toContain('qty')
    expect(JSON.stringify(rowRefused)).not.toContain('2')

    // Label preserved through Machine.lift
    const LiftedBox = Schema.Struct({ box: StockState })
    const liftedBuy = Transition.lift(Path.from(LiftedBox).box, LabeledBuy)
    expect(
      Transition.refusal(liftedBuy, { state: { box: { stock: 1 } }, input: { qty: 4 } }),
    ).toEqual({
      outcome: 'refused',
      fields: [{ field: ['qty'], reason: 'guard', label: Option.some('Not enough in stock') }],
      labels: ['Not enough in stock'],
    })

    // Empty label refused at definition time.
    expect(() => Transition.label(Ord.gt(Path.from(StockState).stock, 0), '   ')).toThrow(
      /label must be non-empty/,
    )
  })

  it('reports invalid input fields (including nested and Redacted) without quoting values, and hides invalid supplied', () => {
    const Auth = Transition.make({
      state: StockState,
      input: Schema.Struct({
        qty: Schema.Int.check(Schema.isGreaterThan(0)),
        nested: Schema.Struct({ zip: Schema.String.check(Schema.isMinLength(5)) }),
        token: Schema.Redacted(Schema.String),
      }),
      supplied: { principal: Schema.String },
      apply: () => [],
    })

    const badInput = Transition.refusal(Auth, {
      state: { stock: 2 },
      // @ts-expect-error deliberately invalid runtime input shape to exercise input admission checks
      input: { qty: -3, nested: { zip: '12' }, token: 'super-secret-token' },
      supplied: { principal: 'alice' },
    })
    expect(badInput).toEqual({
      outcome: 'refused',
      fields: [
        { field: ['qty'], reason: 'invalid', label: Option.none() },
        { field: ['nested', 'zip'], reason: 'invalid', label: Option.none() },
        { field: ['token'], reason: 'invalid', label: Option.none() },
      ],
      labels: [],
    })
    expect(JSON.stringify(badInput)).not.toContain('super-secret-token')
    expect(JSON.stringify(badInput)).not.toContain('-3')

    const badSupplied = Transition.refusal(Auth, {
      state: { stock: 2 },
      // @ts-expect-error deliberately invalid supplied type
      supplied: { principal: 123 },
    })
    expect(badSupplied).toEqual({ outcome: 'refused', fields: [], labels: [] })
  })

  it('reports evaluation refusal on input with reason "refused" and no detail, plus allowed and unknown outcomes', () => {
    const CheckCode = Transition.make({
      state: Schema.Struct({ expected: Schema.String }),
      input: Schema.Struct({ code: Schema.String }),
      when: ({ state, input }) =>
        Transition.label(Eq.is(input.code, state.expected), 'Invalid code'),
      apply: () => [],
    })
    const nulRefusal = Transition.refusal(CheckCode, {
      state: { expected: 'secret-code' },
      input: { code: 'bad\u0000input' },
    })
    expect(nulRefusal).toEqual({
      outcome: 'refused',
      fields: [{ field: ['code'], reason: 'refused', label: Option.some('Invalid code') }],
      labels: ['Invalid code'],
    })
    expect(JSON.stringify(nulRefusal)).not.toContain('secret-code')
    expect(JSON.stringify(nulRefusal)).not.toContain('expected')

    expect(Transition.refusal(Buy, { state: { stock: 5 }, input: { qty: 2 } })).toEqual({
      outcome: 'allowed',
      fields: [],
      labels: [],
    })
    expect(Transition.refusal(Buy, { state: { stock: 5 } })).toEqual({
      outcome: 'unknown',
      fields: [],
      labels: [],
    })
  })
})
