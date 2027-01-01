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
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { holdsText } from './support/text.js'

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

    // Even if an unvalidated object carries a forged `supplied`, dispatch and update refuse it
    // both with and without host `{ supplied }` options (second design review H5 / Probe P3).
    const unvalidated = {
      ...msg,
      supplied: { principal: 'victim-id' },
    }
    // @ts-expect-error message carrying supplied is refused at compile time and runtime
    const withoutOptions = Machine.dispatch(SuppliedMachine, initial, unvalidated)
    expect(Result.isFailure(withoutOptions) && withoutOptions.failure.why._tag).toBe('Supplied')
    // @ts-expect-error message carrying supplied is refused even when host passes { supplied }
    const withOptions = Machine.dispatch(SuppliedMachine, initial, unvalidated, {
      supplied: { principal: 'victim-id' },
    })
    expect(Result.isFailure(withOptions) && withOptions.failure.why._tag).toBe('Supplied')
    // @ts-expect-error update refuses message.supplied too
    expect(Machine.update(SuppliedMachine, initial, unvalidated)[0]).toBe(initial)

    // Also refused with supplied: undefined and on arms declaring no supplied fields.
    const undefSupplied = {
      ...msg,
      supplied: undefined,
    }
    // @ts-expect-error supplied: undefined on message is refused
    const refusedUndef = Machine.dispatch(SuppliedMachine, initial, undefSupplied, {
      supplied: { principal: 'victim-id' },
    })
    expect(Result.isFailure(refusedUndef) && refusedUndef.failure.why._tag).toBe('Supplied')

    const touch = Schema.decodeUnknownSync(schema.cases.Touch)({ _tag: 'Touch', input: {} })
    const touchForged = { ...touch, supplied: { principal: 'victim-id' } }
    // @ts-expect-error supplied on message is refused even on arms declaring no supplied fields
    const refusedTouch = Machine.dispatch(SuppliedMachine, initial, touchForged)
    expect(Result.isFailure(refusedTouch) && refusedTouch.failure.why._tag).toBe('Supplied')
  })

  it('H5 / P3: Machine.dispatchClient steps only client arms, takes supplied only from host options, and refuses answer arms', () => {
    // Client arm steps through dispatchClient.
    const payMsg = Schema.decodeUnknownSync(Machine.messages(Checkout))({
      _tag: 'Pay',
      input: { orderId: 'o-1' },
    })
    const paying = Result.getOrThrow(
      Machine.dispatchClient(Checkout, Checkout.states.Idle(), payMsg),
    )
    expect(paying.state).toEqual({ _tag: 'Paying', orderId: 'o-1' })

    // Answer arm decoded via Machine.answers is refused by dispatchClient at runtime
    // (while plain Machine.dispatch still accepts it for the effect runner).
    const settledMsg = Schema.decodeUnknownSync(Machine.answers(Checkout))({
      _tag: 'Settled',
      input: { orderId: 'o-1', receipt: 'FAKE-RECEIPT' },
    })
    // @ts-expect-error Settled is an answer arm, excluded from dispatchClient
    const refusedAnswer = Machine.dispatchClient(Checkout, paying.state, settledMsg)
    expect(Result.isFailure(refusedAnswer) && refusedAnswer.failure.why).toEqual(
      Transition.Why.UnknownMessage({ tag: 'Settled' }),
    )
    const runnerPaid = Result.getOrThrow(Machine.dispatch(Checkout, paying.state, settledMsg))
    expect(runnerPaid.state).toEqual({ _tag: 'Paid', receipt: 'FAKE-RECEIPT' })

    // Nested answer arm in Cart is also refused by dispatchClient.
    const openCart = Cart.states.Open({
      lines: Keyed.make(Lines, []),
      checkout: paying.state,
      category: 'tea',
    })
    const cartSettled = Schema.decodeUnknownSync(Machine.answers(Cart))({
      _tag: 'Settled',
      input: { orderId: 'o-1', receipt: 'FAKE' },
    })
    // @ts-expect-error nested answer arm is refused by dispatchClient
    const refusedNested = Machine.dispatchClient(Cart, openCart, cartSettled)
    expect(Result.isFailure(refusedNested) && refusedNested.failure.why).toEqual(
      Transition.Why.UnknownMessage({ tag: 'Settled' }),
    )

    // dispatchClient uses host { supplied } and refuses forged message.supplied.
    const initial = { owner: 'victim-id', secret: 'orig' }
    const updateMsg = Schema.decodeUnknownSync(Machine.messages(SuppliedMachine))({
      _tag: 'Update',
      input: { secret: 'ok' },
    })
    const ok = Result.getOrThrow(
      Machine.dispatchClient(SuppliedMachine, initial, updateMsg, {
        supplied: { principal: 'victim-id' },
      }),
    )
    expect(ok.state).toEqual({ owner: 'victim-id', secret: 'ok' })

    const forgedClient = {
      ...updateMsg,
      supplied: { principal: 'victim-id' },
    }
    // @ts-expect-error forged message.supplied is refused by dispatchClient
    const refusedForged = Machine.dispatchClient(SuppliedMachine, initial, forgedClient)
    expect(Result.isFailure(refusedForged) && refusedForged.failure.why._tag).toBe('Supplied')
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
    // Unlabeled mixed input+state conjunct emits no input field issue (prevents state oracle).
    expect(pub).toEqual({
      outcome: 'refused',
      fields: [],
      labels: [],
    })
    const wire = JSON.stringify(pub)
    expect(wire).not.toContain('stock')
    expect(wire).not.toContain('qty')
    expect(wire).not.toContain('2')
    expect(wire).not.toContain('5')
  })

  it('H5 / P2: Transition.refusal is never a state oracle on unlabeled mixed conjuncts, while input-only conjuncts still emit', () => {
    const SecretGuard = Transition.make({
      state: Schema.Struct({
        adminEmail: Schema.String,
        fraudThreshold: Schema.Int,
        vip: Schema.Boolean,
      }),
      input: Schema.Struct({
        email: Schema.String,
        amount: Schema.Int,
        actor: Schema.String,
      }),
      supplied: { role: Schema.String },
      when: ({ state, input, supplied }) =>
        Expr.all(
          Eq.is(input.email, state.adminEmail),
          Eq.is(supplied.role, 'admin'),
          Eq.is(input.actor, supplied.role),
          Ord.gt(input.amount, 0),
        ),
      apply: () => [],
    })

    // Probe P2: mixed input+state and input+supplied conjuncts are unlabeled -> emit nothing;
    // amount > 0 holds here so no fields at all are emitted.
    const p2 = Transition.refusal(SecretGuard, {
      state: { adminEmail: 'ceo@corp.internal', fraudThreshold: 500, vip: true },
      input: { email: 'user@example.com', amount: 10, actor: 'user' },
      supplied: { role: 'user' },
    })
    expect(p2).toEqual({ outcome: 'refused', fields: [], labels: [] })

    // When the pure input-only conjunct (amount > 0) also fails, ONLY `amount` is emitted.
    const withInputOnly = Transition.refusal(SecretGuard, {
      state: { adminEmail: 'ceo@corp.internal', fraudThreshold: 500, vip: true },
      input: { email: 'user@example.com', amount: -5, actor: 'other' },
      supplied: { role: 'user' },
    })
    expect(withInputOnly).toEqual({
      outcome: 'refused',
      fields: [{ field: ['amount'], reason: 'guard', label: Option.none() }],
      labels: [],
    })

    // An If branch whose condition reads state must not leak that branch via an unlabeled input check.
    const BranchingGuard = Transition.make({
      state: Schema.Struct({ strictMode: Schema.Boolean }),
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Expr.when(state.strictMode, {
          then: Ord.gt(input.amount, 100),
          else: Ord.gt(input.amount, 0),
        }),
      apply: () => [],
    })
    expect(
      Transition.refusal(BranchingGuard, {
        state: { strictMode: true },
        input: { amount: 50 },
      }),
    ).toEqual({ outcome: 'refused', fields: [], labels: [] })

    // An Opaque term reading state paired with input must not emit an unlabeled input issue.
    const OpaqueGuard = Transition.make({
      state: Schema.Struct({ secret: Schema.String }),
      input: Schema.Struct({ guess: Schema.String }),
      when: ({ state, input }) =>
        Eq.is(
          input.guess,
          Expr.opaque({ name: 'hidden', reads: [state.secret] }, env => env.state.secret),
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(OpaqueGuard, {
        state: { secret: 'secret-val' },
        input: { guess: 'wrong' },
        supplied: {},
      }),
    ).toEqual({ outcome: 'refused', fields: [], labels: [] })

    // A failing Bool.or mixing state and input must not leak state via the input disjunct
    // (e.g., when another conjunct already refuses the transition).
    const OrOracleGuard = Transition.make({
      state: Schema.Struct({ isVip: Schema.Boolean, locked: Schema.Boolean }),
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Bool.and(
          Bool.or(Eq.is(state.isVip, true), Ord.gt(input.amount, 100)),
          Eq.is(state.locked, false),
        ),
      apply: () => [],
    })
    expect(
      Transition.refusal(OrOracleGuard, {
        state: { isVip: false, locked: true },
        input: { amount: 50 },
      }),
    ).toEqual({ outcome: 'refused', fields: [], labels: [] })

    // Negated Bool.and mixing state and input must not leak state via the input conjunct.
    const NotAndOracleGuard = Transition.make({
      state: Schema.Struct({ isAdmin: Schema.Boolean }),
      input: Schema.Struct({ code: Schema.String }),
      when: ({ state, input }) =>
        Bool.not(Bool.and(Eq.is(state.isAdmin, true), Eq.is(input.code, 'secret'))),
      apply: () => [],
    })
    expect(
      Transition.refusal(NotAndOracleGuard, {
        state: { isAdmin: true },
        input: { code: 'secret' },
      }),
    ).toEqual({ outcome: 'refused', fields: [], labels: [] })

    // Pure input-only Bool.or still emits its failing input fields.
    const InputOnlyOr = Transition.make({
      state: Schema.Struct({ ok: Schema.Boolean }),
      input: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
      when: ({ input }) => Bool.or(Ord.gt(input.a, 0), Ord.gt(input.b, 0)),
      apply: () => [],
    })
    expect(
      Transition.refusal(InputOnlyOr, {
        state: { ok: true },
        input: { a: -1, b: -2 },
      }),
    ).toEqual({
      outcome: 'refused',
      fields: [
        { field: ['a'], reason: 'guard', label: Option.none() },
        { field: ['b'], reason: 'guard', label: Option.none() },
      ],
      labels: [],
    })
  })

  it('H5 / P1: Transition.explain and Expr.explain scrub Schema.Redacted paths and Redacted values', () => {
    const SecretState = Schema.Struct({
      apiKey: Schema.Redacted(Schema.String),
      maybeKey: Schema.NullOr(Schema.Redacted(Schema.String)),
      optKey: Schema.Option(Schema.Redacted(Schema.String)),
      creds: Schema.Struct({
        user: Schema.String,
        pass: Schema.Redacted(Schema.String),
      }),
      tries: Schema.Int,
    })
    const UseSecret = Transition.make({
      state: SecretState,
      input: Schema.Struct({ token: Schema.Redacted(Schema.String) }),
      when: ({ state, input }) =>
        Bool.and(Eq.is(state.apiKey, input.token), Ord.lt(state.tries, 0)),
      apply: () => [],
    })

    const exp = Transition.explain(UseSecret, {
      state: {
        apiKey: Redacted.make('sk_live_SUPER_SECRET_999'),
        maybeKey: null,
        optKey: Option.none(),
        creds: { user: 'alice', pass: Redacted.make('nested_pw_123') },
        tries: 1,
      },
      input: { token: Redacted.make('wrong_token_111') },
    })

    const allReads = exp.parts.flatMap(p => p.reads)
    expect(allReads).toContainEqual({
      place: ['state', 'apiKey'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(allReads).toContainEqual({
      place: ['input', 'token'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(allReads).toContainEqual({
      place: ['state', 'tries'],
      value: Option.some(1),
    })

    // Neither live Redacted objects nor secret text may appear anywhere in the returned explanation.
    for (const part of exp.parts) {
      if (Option.isSome(part.value)) expect(Redacted.isRedacted(part.value.value)).toBe(false)
      for (const read of part.reads) {
        if (Option.isSome(read.value)) expect(Redacted.isRedacted(read.value.value)).toBe(false)
      }
    }
    const serialized = JSON.stringify(exp)
    expect(serialized).not.toContain('sk_live_SUPER_SECRET_999')
    expect(serialized).not.toContain('wrong_token_111')

    // A raw string sitting at a Schema.Redacted path is also scrubbed to { _tag: 'Redacted' }.
    const rawExp = Transition.explain(UseSecret, {
      state: {
        // @ts-expect-error raw string at a Schema.Redacted path
        apiKey: 'raw_secret_777',
        maybeKey: null,
        optKey: Option.none(),
        creds: { user: 'alice', pass: Redacted.make('nested_pw_123') },
        tries: 1,
      },
      // @ts-expect-error raw string at a Schema.Redacted path
      input: { token: 'raw_input_888' },
    })
    const rawReads = rawExp.parts.flatMap(p => p.reads)
    expect(rawReads).toContainEqual({
      place: ['state', 'apiKey'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(rawReads).toContainEqual({
      place: ['input', 'token'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    const rawSerialized = JSON.stringify(rawExp)
    expect(rawSerialized).not.toContain('raw_secret_777')
    expect(rawSerialized).not.toContain('raw_input_888')

    // NullOr(Redacted) and Option(Redacted) preserve null when absent and scrub present values;
    // nested structs holding Redacted fields scrub only the redacted field.
    const Creds = Schema.Struct({
      user: Schema.String,
      pass: Schema.Redacted(Schema.String),
    })
    const CheckNested = Transition.make({
      state: SecretState,
      input: Schema.Struct({ expectedCreds: Creds }),
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(state.maybeKey, null),
          Eq.is(state.optKey, null),
          Eq.is(state.creds, input.expectedCreds),
        ),
      apply: () => [],
    })
    const nestedExp = Transition.explain(CheckNested, {
      state: {
        apiKey: Redacted.make('sk_top'),
        // @ts-expect-error raw string at NullOr(Redacted)
        maybeKey: 'raw_maybe_secret',
        optKey: Option.some(Redacted.make('opt_secret_456')),
        creds: { user: 'alice', pass: Redacted.make('nested_pw_123') },
        tries: 0,
      },
      input: { expectedCreds: { user: 'other', pass: Redacted.make('expected_pw_999') } },
    })
    const nestedReads = nestedExp.parts.flatMap(p => p.reads)
    expect(nestedReads).toContainEqual({
      place: ['state', 'maybeKey'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(nestedReads).toContainEqual({
      place: ['state', 'optKey'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(nestedReads).toContainEqual({
      place: ['state', 'creds'],
      value: Option.some({ user: 'alice', pass: { _tag: 'Redacted' } }),
    })
    expect(nestedReads).toContainEqual({
      place: ['input', 'expectedCreds'],
      value: Option.some({ user: 'other', pass: { _tag: 'Redacted' } }),
    })
    const nestedJson = JSON.stringify(nestedExp)
    expect(nestedJson).not.toContain('raw_maybe_secret')
    expect(nestedJson).not.toContain('opt_secret_456')
    expect(nestedJson).not.toContain('nested_pw_123')
    expect(nestedJson).not.toContain('expected_pw_999')

    // Absent NullOr(Redacted) stays null (not replaced with Redacted marker).
    const absentExp = Transition.explain(CheckNested, {
      state: {
        apiKey: Redacted.make('sk_top'),
        maybeKey: null,
        optKey: Option.none(),
        creds: { user: 'alice', pass: Redacted.make('nested_pw_123') },
        tries: 0,
      },
      input: { expectedCreds: { user: 'other', pass: Redacted.make('expected_pw_999') } },
    })
    expect(absentExp.parts.flatMap(p => p.reads).find(r => r.place[1] === 'creds')?.value).toEqual(
      Option.some({ user: 'alice', pass: { _tag: 'Redacted' } }),
    )

    // Opaque reads (which have no path.ast) still scrub using transition.stateSchema.
    const OpaqueRedacted = Transition.make({
      state: SecretState,
      input: Schema.Struct({}),
      when: ({ state }) => Expr.opaque({ name: 'checkKey', reads: [state.apiKey] }, () => false),
      apply: () => [],
    })
    const opaqueExp = Transition.explain(OpaqueRedacted, {
      state: {
        // @ts-expect-error raw string at Schema.Redacted path read through Opaque
        apiKey: 'opaque_raw_secret',
        maybeKey: null,
        optKey: Option.none(),
        creds: { user: 'alice', pass: Redacted.make('p') },
        tries: 0,
      },
      input: {},
    })
    expect(opaqueExp.parts[0]!.reads).toEqual([
      { place: ['state', 'apiKey'], value: Option.some({ _tag: 'Redacted' }) },
    ])
    expect(JSON.stringify(opaqueExp)).not.toContain('opaque_raw_secret')

    // Expr.explain scrubs Redacted values directly too, including at a non-Redacted (Schema.Unknown) path.
    const sPath = Path.from(SecretState)
    const directExp = Expr.explain(Eq.is(sPath.apiKey, sPath.maybeKey), {
      apiKey: Redacted.make('expr_direct_secret'),
      maybeKey: null,
      optKey: Option.none(),
      creds: { user: 'alice', pass: Redacted.make('p') },
      tries: 0,
    })
    expect(directExp.parts[0]!.reads).toContainEqual({
      place: ['apiKey'],
      value: Option.some({ _tag: 'Redacted' }),
    })
    expect(directExp.parts[0]!.reads).toContainEqual({
      place: ['maybeKey'],
      value: Option.some(null),
    })
    expect(JSON.stringify(directExp)).not.toContain('expr_direct_secret')

    const UnknownBox = Schema.Struct({ payload: Schema.Unknown })
    const unknownPath = Path.from(UnknownBox)
    const unknownExp = Expr.explain(Eq.is(unknownPath.payload, 'public'), {
      payload: Redacted.make('untyped_redacted_secret'),
    })
    expect(unknownExp.parts[0]!.reads).toEqual([
      { place: ['payload'], value: Option.some({ _tag: 'Redacted' }) },
    ])
    expect(Redacted.isRedacted(Option.getOrThrow(unknownExp.parts[0]!.reads[0]!.value))).toBe(false)
    expect(JSON.stringify(unknownExp)).not.toContain('untyped_redacted_secret')

    // A place is explained as a term reads it: an Option is its value or null, and a secret in one is withheld.
    const VaultState = Schema.Struct({
      box: Schema.Struct({
        label: Schema.String,
        optSecret: Schema.Option(Schema.Redacted(Schema.String)),
      }),
    })
    const CheckVault = Transition.make({
      state: VaultState,
      input: VaultState,
      when: ({ state, input }) => Eq.is(state.box, input.box),
      apply: () => [],
    })
    const vaultExp = Transition.explain(CheckVault, {
      state: {
        box: { label: 'a', optSecret: Option.none() },
      },
      input: {
        // @ts-expect-error raw string inside Option.some at Option(Redacted(String))
        box: { label: 'b', optSecret: Option.some('raw_opt_secret_666') },
      },
    })
    const vaultReads = vaultExp.parts.flatMap(p => p.reads)
    expect(vaultReads).toContainEqual({
      place: ['state', 'box'],
      value: Option.some({ label: 'a', optSecret: null }),
    })
    expect(vaultReads).toContainEqual({
      place: ['input', 'box'],
      value: Option.some({ label: 'b', optSecret: { _tag: 'Redacted' } }),
    })
    expect(JSON.stringify(vaultExp)).not.toContain('raw_opt_secret_666')
  })

  it('policy soundness H1: Transition.explain withholds text derived from a Schema.Redacted place, in a part and in the verdict', () => {
    const State = Schema.Struct({
      api: Schema.Redacted(Schema.String),
      maybe: Schema.NullOr(Schema.Redacted(Schema.String)),
    })
    const lit = (value: unknown) => Node.Lit({ value })
    const cases = [['a', lit(true)]] as const
    const guarded = (
      build: (terms: {
        readonly api: Node.Node
        readonly maybeOr: (fallback: string) => Node.Node
        readonly guessIsG: Node.Node
      }) => Node.Node,
    ) =>
      Transition.make({
        state: State,
        input: Schema.Struct({ guess: Schema.String }),
        when: ({ state, input }) => {
          const coalesce = Path.nodeOf(Opt.getOrElse(state.maybe, null))
          return Expr.fromNode<unknown, boolean>(
            build({
              api: Path.nodeOf(state.api),
              maybeOr: fallback =>
                Node.$is('Call')(coalesce)
                  ? Node.Call({ op: coalesce.op, args: [Path.nodeOf(state.maybe), lit(fallback)] })
                  : coalesce,
              guessIsG: Path.nodeOf(Eq.equals(input.guess, 'g')),
            }),
          )
        },
        apply: () => [],
      })
    const explainRaw = (transition: ReturnType<typeof guarded>) =>
      Transition.explain(transition, {
        // @ts-expect-error raw text at a Schema.Redacted path: a state the caller has not decoded
        state: { api: 'S3CRET_A', maybe: 'S3CRET_M' },
        input: { guess: 'x' },
      })
    const redacted = Option.some({ _tag: 'Redacted' })

    // A match on text coalesced from a secret, with a fallback: the chosen text is the part.
    const withFallback = explainRaw(
      guarded(({ maybeOr }) =>
        Node.Match({ on: maybeOr('none'), cases, otherwise: Option.some(lit(false)) }),
      ),
    )
    expect(withFallback.parts.map(part => part.value)).toEqual([redacted])
    expect(holdsText(withFallback, 'S3CRET')).toBe(false)

    // Without the fallback the verdict is refused as unmatched; its detail must not quote the text.
    const unmatched = explainRaw(
      guarded(({ maybeOr }) =>
        Node.Match({ on: maybeOr('none'), cases, otherwise: Option.none() }),
      ),
    )
    expect(unmatched.parts.map(part => part.value)).toEqual([redacted])
    const witness = Verdict.match(unmatched.verdict, {
      True: () => Option.none<Node.Refusal>(),
      False: ({ witness }) => witness,
      Unknown: () => Option.none<Node.Refusal>(),
    })
    expect(Option.map(witness, ({ reason, at }) => ({ reason, at }))).toEqual(
      Option.some({ reason: 'unmatched', at: 'match' }),
    )
    expect(holdsText(unmatched, 'S3CRET')).toBe(false)

    // A match directly on the Redacted path: the part was scrubbed, the verdict's witness was not.
    const onPath = explainRaw(
      guarded(({ api }) => Node.Match({ on: api, cases, otherwise: Option.none() })),
    )
    expect(holdsText(onPath, 'S3CRET')).toBe(false)

    // A condition that is coalesced text, not a boolean: the condition is the part.
    const condition = explainRaw(
      guarded(({ maybeOr, guessIsG }) =>
        Node.If({ cond: maybeOr('x'), then: lit(true), otherwise: guessIsG }),
      ),
    )
    expect(condition.parts.map(part => part.value)).toEqual([redacted])
    expect(holdsText(condition, 'S3CRET')).toBe(false)
  })

  it('keeps an independent input issue when a private sibling refuses evaluation', () => {
    const Check = Transition.make({
      state: Schema.Struct({ counter: Schema.Int }),
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Bool.and(Ord.gt(input.amount, 0), Ord.gt(Num.add(state.counter, 1), 0)),
      apply: () => [],
    })
    for (const counter of [0, Number.MAX_SAFE_INTEGER]) {
      expect(Transition.refusal(Check, { state: { counter }, input: { amount: -1 } })).toEqual({
        outcome: 'refused',
        fields: [{ field: ['amount'], reason: 'guard', label: Option.none() }],
        labels: [],
      })
    }
  })

  it('does not infer public fields from an opaque callback with access to the whole environment', () => {
    const Check = Transition.make({
      state: Schema.Struct({ blocked: Schema.Boolean }),
      input: Schema.Struct({ name: Schema.String }),
      when: ({ state, input }) =>
        Bool.and(
          Expr.opaque({ reads: [input.name] }, env => !env.state.blocked),
          Eq.is(state.blocked, true),
        ),
      apply: () => [],
    })
    for (const blocked of [false, true]) {
      expect(Transition.refusal(Check, { state: { blocked }, input: { name: 'same' } })).toEqual({
        outcome: 'refused',
        fields: [],
        labels: [],
      })
    }
  })

  it('scrubs raw entries in nullable Maps and Options read through a struct', () => {
    const Secret = Schema.Redacted(Schema.String)
    const Check = Transition.make({
      state: Schema.Struct({
        vault: Schema.Struct({
          map: Schema.NullOr(Schema.ReadonlyMap(Schema.String, Secret)),
          opt: Schema.NullOr(Schema.Option(Secret)),
        }),
      }),
      input: Schema.Struct({}),
      when: ({ state }) => Expr.opaque({ reads: [state.vault] }, () => false),
      apply: () => [],
    })
    const explanation = Transition.explain(Check, {
      state: {
        vault: {
          map: new Map([['label', 'raw-map-secret']]),
          // @ts-expect-error raw value inside a nullable Option of a Redacted
          opt: Option.some('raw-optional-secret'),
        },
      },
      input: {},
    })
    const marker = { _tag: 'Redacted' }
    expect(explanation.parts.flatMap(part => part.reads)).toEqual([
      {
        place: ['state', 'vault'],
        value: Option.some({
          map: new Map([['label', marker]]),
          opt: marker,
        }),
      },
    ])
    expect(JSON.stringify(explanation)).not.toContain('raw-optional-secret')
  })

  it('scrubs raw map entries and redacted fields in overlapping union variants', () => {
    const Check = Transition.make({
      state: Schema.Struct({
        secrets: Schema.ReadonlyMap(Schema.String, Schema.Redacted(Schema.String)),
        credential: Schema.Union([
          Schema.TaggedStruct('Token', { kind: Schema.Literal('public'), value: Schema.String }),
          Schema.TaggedStruct('Token', {
            kind: Schema.Literal('private'),
            value: Schema.Redacted(Schema.String),
          }),
        ]),
      }),
      input: Schema.Struct({}),
      when: ({ state }) => Expr.opaque({ reads: [state.secrets, state.credential] }, () => false),
      apply: () => [],
    })
    const secrets = new Map([['first', 'raw-map-member']])
    const marker = { _tag: 'Redacted' }
    const reads = <Env>(explanation: Expr.Explanation<Env>) => {
      expect(JSON.stringify(explanation)).not.toContain('raw-')
      return explanation.parts.flatMap(part => part.reads)
    }
    const hidden = Redacted.make('raw-union-member')
    expect(
      reads(
        Transition.explain(Check, {
          state: { secrets, credential: { _tag: 'Token', kind: 'private', value: hidden } },
          input: {},
        }),
      ),
    ).toEqual([
      { place: ['state', 'secrets'], value: Option.some(new Map([['first', marker]])) },
      {
        place: ['state', 'credential'],
        value: Option.some({ _tag: 'Token', kind: 'private', value: marker }),
      },
    ])
    // A raw value there is of neither variant, so a term reads none of it: it is withheld all the same.
    expect(
      reads(
        Transition.explain(Check, {
          state: {
            secrets,
            credential: {
              _tag: 'Token',
              kind: 'private',
              // @ts-expect-error a raw value where the private variant declares a Redacted
              value: 'raw-union-member',
            },
          },
          input: {},
        }),
      )[1],
    ).toEqual({
      place: ['state', 'credential'],
      value: Option.some({ _tag: 'Token', kind: 'private', value: marker }),
    })
  })

  it('scrubs nested values in whole opaque readings and runtime Maps', () => {
    const Check = Transition.make({
      state: Schema.Struct({
        credentials: Schema.Struct({ user: Schema.String, secret: Schema.Redacted(Schema.String) }),
        cache: Schema.Unknown,
      }),
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.opaque({ name: 'credentials', reads: [state.credentials, state.cache] }, () => false),
      apply: () => [],
    })
    const marker = { _tag: 'Redacted' }
    const exp = Transition.explain(Check, {
      state: {
        // @ts-expect-error raw string at Schema.Redacted inside a whole struct
        credentials: { user: 'alice', secret: 'raw-credential' },
        cache: new Map([[Redacted.make('secret-map-key'), Redacted.make('secret-map-value')]]),
      },
      input: {},
    })
    expect(exp.parts.flatMap(part => part.reads)).toEqual([
      { place: ['state', 'credentials'], value: Option.some({ user: 'alice', secret: marker }) },
      { place: ['state', 'cache'], value: Option.some(new Map([[marker, marker]])) },
    ])
    expect(JSON.stringify(exp)).not.toContain('raw-credential')
  })

  it('scrubs a redacted key embedded in the place of a pinned row reading', () => {
    const Key = Schema.Redacted(Schema.String)
    const Check = Transition.make({
      state: Schema.Struct({ rows: Schema.Array(Schema.Struct({ id: Key, count: Schema.Int })) }),
      input: Schema.Struct({ id: Key }),
      when: ({ state, input }) =>
        Arr.any(state.rows, row => Bool.and(Eq.is(row.id, input.id), Ord.gt(row.count, 0))),
      apply: () => [],
    })
    const explanation = Transition.explain(Check, {
      // @ts-expect-error the diagnostic may receive the encoded row
      state: { rows: [{ id: 'raw-row-key', count: 0 }] },
      // @ts-expect-error the diagnostic may receive the encoded key
      input: { id: 'raw-row-key' },
    })
    expect(explanation.parts.flatMap(part => part.reads)).toMatchObject([
      {
        place: ['state', 'rows', { _tag: 'Key', value: { value: { _tag: 'Redacted' } } }, 'count'],
        value: Option.some(0),
      },
    ])
    expect(JSON.stringify(explanation)).not.toContain('raw-row-key')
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
    const openCart = Cart.states.Open({
      lines: Keyed.make(Lines, [{ id: 'b', qty: 2, stock: 2 }]),
      checkout: Checkout.states.Idle(),
      category: 'tea',
    })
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
      // Fields by name, as `checkOf` lists them, whatever order they were declared in.
      fields: [
        { field: ['nested', 'zip'], reason: 'invalid', label: Option.none() },
        { field: ['qty'], reason: 'invalid', label: Option.none() },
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
