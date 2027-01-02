/**
 * W12 item 82 (a): the finite oracle for "can a consumer predict the next step
 * from what it holds" (`#925`, row 300), over enumerated states.
 */
import { Option, Result, Schema } from 'effect'
import { Arr, Eq, Expr, Num, Opt, Path, Transition } from '@doeixd/metakit'
import { describe, expect, it } from 'vitest'
import { Account, AccountMachine } from './support/accountMachine.js'
import * as M from './support/closureMachines.js'
import {
  captured,
  change,
  closed,
  coarsest,
  sampled,
  type Request,
} from './support/closureOracle.js'

type AccountState = typeof Account.Type
const { Withdraw, Freeze } = AccountMachine.transitions

const account = (
  available: number,
  reserved: number,
  status: AccountState['status'],
): AccountState => ({
  id: 'a1',
  balance: available + reserved,
  reserved,
  status,
  featureFlag: false,
  discount: null,
})

const accounts: ReadonlyArray<AccountState> = [0, 1, 2].flatMap(available =>
  [0, 1].flatMap(reserved =>
    (['open', 'frozen'] as const).map(status => account(available, reserved, status)),
  ),
)

const withdraw = (amount: number): Request<AccountState> => ({
  name: `Withdraw(${amount})`,
  step: state => Transition.step(Withdraw, state, { amount }),
})
const freeze: Request<AccountState> = {
  name: 'Freeze',
  step: state => Transition.step(Freeze, state, {}),
}
const requests = [withdraw(1), withdraw(2), freeze]

/** What a consumer holding the state `S` keeps: a record of expressions over it. */
const retain =
  <S>(record: Readonly<Record<string, Expr.Expr<S, unknown>>>) =>
  (state: S) =>
    Object.fromEntries(Object.entries(record).map(([key, expr]) => [key, Expr.eval(expr, state)]))

const $ = Path.from(Account)
const available = Num.sub($.balance, $.reserved)
const shown = retain<AccountState>({ availableBalance: available })
const predicting = retain<AccountState>({ availableBalance: available, status: $.status })
const nothing = () => ({})

describe('closure oracle: the account', () => {
  it('steps all 36 state and request pairs and refines availableBalance from 3 groups to 6', () => {
    const result = coarsest(accounts, requests, shown)
    expect(accounts).toHaveLength(12)
    expect(result.steps).toBe(36)
    expect(result.counts).toEqual([3, 6])
  })

  it('refines to 5 groups where no one can Freeze', () => {
    expect(coarsest(accounts, [withdraw(1), withdraw(2)], shown).counts).toEqual([3, 5])
  })

  it('fails by name where an accepted successor is outside the states', () => {
    const missing = accounts.filter(
      each => !(each.balance === 0 && each.reserved === 0 && each.status === 'open'),
    )
    expect(() => coarsest(missing, requests, shown)).toThrow(
      /^Withdraw\(1\) from .* leaves the set/,
    )
  })

  it('finds (availableBalance, status) closed and no larger than needed', () => {
    expect(closed(accounts, requests, { shows: shown, retained: predicting })).toMatchObject({
      answer: 'closed',
      groups: 6,
      needed: Option.some(6),
      larger: false,
    })
  })

  it('finds that adding reserved stays closed and is larger than needed', () => {
    const retained = retain<AccountState>({
      availableBalance: available,
      status: $.status,
      reserved: $.reserved,
    })
    expect(closed(accounts, requests, { shows: shown, retained })).toMatchObject({
      answer: 'closed',
      groups: 12,
      needed: Option.some(6),
      larger: true,
    })
  })

  it('refutes availableBalance alone, and one that does not determine what is shown', () => {
    expect(closed(accounts, requests, { shows: shown, retained: shown })).toMatchObject({
      answer: 'refuted',
      because: 'step',
      request: 'Freeze',
    })
    expect(
      closed(accounts, [], { shows: shown, retained: retain<AccountState>({ status: $.status }) }),
    ).toMatchObject({ answer: 'refuted', because: 'shows' })
  })

  it('keeps the displayed value across Freeze and changes the decision', () => {
    const before = account(1, 1, 'open')
    const after = Result.getOrThrow(Transition.step(Freeze, before, {})).state
    expect(shown(after)).toEqual(shown(before))
    expect(Result.isSuccess(withdraw(1).step(before))).toBe(true)
    expect(Result.isFailure(withdraw(1).step(after))).toBe(true)
  })

  it('refutes the widget that predicts once Withdraw needs verification, not the one that draws', () => {
    const Verified = Schema.Struct({ ...Account.fields, verified: Schema.Boolean })
    type State = typeof Verified.Type
    const states: ReadonlyArray<State> = accounts.flatMap(each => [
      { ...each, verified: false },
      { ...each, verified: true },
    ])
    const withdrawal = (needsVerification: boolean): Request<State> => {
      const transition = Transition.make({
        state: Verified,
        input: Schema.Struct({ amount: Schema.Int }),
        when: ({ state, input }) =>
          Expr.all(
            Eq.is(state.status, 'open'),
            Num.lte(input.amount, Num.sub(state.balance, state.reserved)),
            needsVerification ? Eq.is(state.verified, true) : Expr.lit(true),
          ),
        apply: ({ state, input }) => [
          Transition.set(state.balance, Num.sub(state.balance, input.amount)),
        ],
      })
      return {
        name: 'Withdraw(1)',
        step: state => Transition.step(transition, state, { amount: 1 }),
      }
    }
    const v = Path.from(Verified)
    const drawn = retain<State>({ availableBalance: Num.sub(v.balance, v.reserved) })
    const kept = retain<State>({
      availableBalance: Num.sub(v.balance, v.reserved),
      status: v.status,
    })
    const predictor = (needs: boolean) =>
      closed(states, [withdrawal(needs)], { shows: drawn, retained: kept })
    expect(predictor(false).answer).toBe('closed')
    expect(predictor(true)).toMatchObject({
      answer: 'refuted',
      left: { verified: false },
      right: { verified: true },
    })
    expect(closed(states, [], { shows: drawn, retained: drawn }).answer).toBe('closed')
  })
})

describe('closure oracle: what tells two states apart', () => {
  it('keeps the requests behind a split that shows only two steps later', () => {
    const advance: Request<typeof M.Phase.Type> = {
      name: 'Advance',
      step: state => Transition.step(M.Advance, state, {}),
    }
    const states = [{ phase: 0 }, { phase: 1 }, { phase: 2 }]
    const result = coarsest(states, [advance], nothing)
    expect(result.counts).toEqual([1, 2, 3])
    const late = result.splits.at(-1)!
    expect(late).toMatchObject({ left: { phase: 0 }, right: { phase: 1 } })
    expect(late.trace).toEqual(['Advance', 'Advance'])
    const run = (start: typeof M.Phase.Type) => {
      let state = start
      return late.trace.map(() => {
        const stepped = advance.step(state)
        if (Result.isSuccess(stepped)) state = stepped.success.state
        return Result.isSuccess(stepped)
      })
    }
    expect(run(late.left)).toEqual([true, true])
    expect(run(late.right)).toEqual([true, false])
  })

  it('refutes on emitted records where the next retained values agree', () => {
    const notify: Request<typeof M.Mail.Type> = {
      name: 'Notify',
      step: state => Transition.step(M.Notify, state, {}),
    }
    expect(
      closed([{ owner: 'ada' }, { owner: 'bo' }], [notify], { shows: nothing, retained: nothing }),
    ).toMatchObject({ answer: 'refuted', request: 'Notify' })
  })

  const fill: Request<typeof M.Meter.Type> = {
    name: 'Fill',
    step: state => Transition.step(M.Fill, state, {}),
  }
  const meters = [0, 1, 2].map(level => ({ level, locked: false }))

  it('refutes acceptance against refusal caused by a write to a hidden field', () => {
    expect(closed(meters, [fill], { shows: nothing, retained: nothing })).toMatchObject({
      answer: 'refuted',
      left: { level: 0 },
      right: { level: 2 },
    })
  })

  it('refutes two refusals for different reasons', () => {
    const guarded = Transition.make({
      state: M.Meter,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.locked, false),
      apply: ({ state }) => [Transition.set(state.level, Num.add(state.level, 1))],
    })
    const states = [
      { level: 2, locked: false },
      { level: 2, locked: true },
    ]
    const request: Request<typeof M.Meter.Type> = {
      name: 'Fill',
      step: state => Transition.step(guarded, state, {}),
    }
    expect(closed(states, [request], { shows: nothing, retained: nothing }).answer).toBe('refuted')
  })

  it('does not evaluate the payload of a disabled emit', () => {
    const report: Request<typeof M.Big.Type> = {
      name: 'Report',
      step: state => Transition.step(M.Report, state, {}),
    }
    const states = [1, Number.MAX_SAFE_INTEGER].map(big => ({ on: false, big }))
    expect(closed(states, [report], { shows: nothing, retained: nothing }).answer).toBe('closed')
  })

  it('tells missing from null nowhere: a read of the record gives null for both', () => {
    const share: Request<typeof M.Profile.Type> = {
      name: 'Share',
      step: state => Transition.step(M.Share, state, {}),
    }
    const states: ReadonlyArray<typeof M.Profile.Type> = [
      { profile: {} },
      { profile: { note: null } },
    ]
    const p = Path.from(M.Profile)
    const read = retain<typeof M.Profile.Type>({ note: p.profile.note })
    const whole = retain<typeof M.Profile.Type>({ profile: p.profile })
    // Closure alone also holds if the emit is flattened to the note.
    for (const state of states) {
      expect(Result.getOrThrow(share.step(state)).emitted).toStrictEqual([
        { _tag: 'Shared', profile: { note: null } },
      ])
    }
    expect(closed(states, [share], { shows: read, retained: read }).answer).toBe('closed')
    expect(closed(states, [share], { shows: read, retained: whole }).answer).toBe('closed')
  })

  it('refutes a representation that loses whether an optional parent is there', () => {
    const rename: Request<typeof M.Owned.Type> = {
      name: 'Rename',
      step: state => Transition.step(M.Rename, state, { name: 'x' }),
    }
    const states: ReadonlyArray<typeof M.Owned.Type> = [
      {},
      { owner: { name: null } },
      { owner: { name: 'x' } },
    ]
    const o = Path.from(M.Owned)
    const name = retain<typeof M.Owned.Type>({ name: o.owner.name })
    const parent = retain<typeof M.Owned.Type>({
      name: o.owner.name,
      owned: Opt.isSome(o.owner),
    })
    expect(closed(states, [rename], { shows: name, retained: name })).toMatchObject({
      answer: 'refuted',
      left: {},
      right: { owner: { name: null } },
    })
    expect(closed(states, [rename], { shows: name, retained: parent }).answer).toBe('closed')
  })

  it('reads a supplied value once and replays it for both states', () => {
    let reads = 0
    let calls = 0
    const stamp = captured('Stamp', M.Stamp, {}, () => {
      calls++
      return new Proxy(
        { now: 0 },
        {
          getOwnPropertyDescriptor: (target, key) =>
            key === 'now'
              ? { ...Reflect.getOwnPropertyDescriptor(target, key), value: ++reads }
              : Reflect.getOwnPropertyDescriptor(target, key),
        },
      )
    })
    const result = closed([{ on: false }, { on: true }], [stamp], {
      shows: nothing,
      retained: nothing,
    })
    expect(result.answer).toBe('closed')
    expect(calls).toBe(1)
    expect(reads).toBe(1)
  })

  it('compares and refines the same steps that checked the successors', () => {
    let steps = 0
    const counted = requests.map(({ name, step }): Request<AccountState> => ({
      name,
      step: state => {
        steps++
        return step(state)
      },
    }))
    expect(closed(accounts, counted, { shows: shown, retained: predicting })).toMatchObject({
      answer: 'closed',
      needed: Option.some(6),
    })
    expect(steps).toBe(36)
  })

  it('is closed over a branch that reads a hidden field to no effect, which the footprint lists', () => {
    const touch: Request<typeof M.Flagged.Type> = {
      name: 'Touch',
      step: state => Transition.step(M.Touch, state, {}),
    }
    expect(
      closed([{ flag: false }, { flag: true }], [touch], { shows: nothing, retained: nothing })
        .answer,
    ).toBe('closed')
    const { reads } = Transition.footprint(M.Touch)
    expect([...reads.must, ...Option.getOrElse(reads.may, () => [])]).toContainEqual([
      'state',
      'flag',
    ])
  })

  it('answers unknown for a sample with no pair, and refuted for one with a pair', () => {
    const question = { shows: shown, retained: shown }
    expect(
      sampled([account(1, 0, 'open'), account(1, 1, 'open')], requests, question),
    ).toMatchObject({ answer: 'unknown', because: 'sampled' })
    expect(
      sampled([account(1, 0, 'open'), account(1, 0, 'frozen')], requests, question).answer,
    ).toBe('refuted')
  })
})

describe('closure oracle: #543, a clear that depends on a local filter', () => {
  type State = typeof M.Todos.Type
  type Todo = State['todos'][number]
  const lists: ReadonlyArray<ReadonlyArray<Todo>> = [[], [false], [true]].flatMap(first =>
    [[], [false], [true]].map(second => [
      ...first.map(done => ({ id: 1, done })),
      ...second.map(done => ({ id: 2, done })),
    ]),
  )
  const filters = ['all', 'done', 'active'] as const
  const states: ReadonlyArray<State> = lists.flatMap(todos =>
    filters.map(filter => ({ todos, filter })),
  )
  const t = Path.from(M.Todos)
  const todos = retain<State>({ todos: t.todos })
  const question = { shows: todos, retained: todos }

  it('refutes one ClearedShown message where the filter stays local', () => {
    const clear: Request<State> = {
      name: 'ClearedShown',
      step: state => Transition.step(M.ClearShown, state, {}),
    }
    expect(closed(states, [clear], question)).toMatchObject({
      answer: 'refuted',
      request: 'ClearedShown',
    })
  })

  it('is closed with the filter captured in the message', () => {
    const clears = filters.map((filter): Request<State> => ({
      name: `ClearedShown(${filter})`,
      step: state => Transition.step(M.ClearFiltered, state, { filter }),
    }))
    expect(closed(states, clears, question).answer).toBe('closed')
  })

  it('is closed with ids captured, which keeps a row added meanwhile that the filter clears', () => {
    const clears = [[], [1], [2], [1, 2]].map((ids): Request<State> => ({
      name: `ClearedShown(${ids.join()})`,
      step: state => Transition.step(M.ClearIds, state, { ids }),
    }))
    expect(closed(states, clears, question).answer).toBe('closed')
    // Sent while only row 1 was shown as done; row 2 is added, done, before it lands.
    const landed: State = {
      todos: [
        { id: 1, done: true },
        { id: 2, done: true },
      ],
      filter: 'done',
    }
    const byFilter = Result.getOrThrow(
      Transition.step(M.ClearFiltered, landed, { filter: 'done' }),
    ).state
    const byIds = Result.getOrThrow(Transition.step(M.ClearIds, landed, { ids: [1] })).state
    expect(byFilter.todos).toEqual([])
    expect(byIds.todos).toEqual([{ id: 2, done: true }])
  })
})

describe('closure oracle: a count badge', () => {
  type State = typeof M.Rows.Type
  const states: ReadonlyArray<State> = [7, 8, 9].reduce<ReadonlyArray<State>>(
    (sets, id) => [...sets, ...sets.map(({ ids }) => ({ ids: [...ids, id] }))],
    [{ ids: [] }],
  )
  const count = retain<State>({ count: Arr.count(Path.from(M.Rows).ids) })
  const question = { shows: count, retained: count }

  it('is refuted under delete-by-id', () => {
    const remove: Request<State> = {
      name: 'Delete(7)',
      step: state => Transition.step(M.Delete, state, { id: 7 }),
    }
    expect(closed(states, [remove], question)).toMatchObject({
      answer: 'refuted',
      left: { ids: [7] },
      right: { ids: [8] },
    })
  })

  it('is closed under a change that carries the row before', () => {
    let sent = 0
    const deleted = change('Deleted(7)', M.Deleted, ({ ids }) => {
      sent++
      return { id: 7, before: ids.includes(7) ? { id: 7 } : null }
    })
    const result = closed(states, [deleted], question)
    expect(sent).toBe(states.length)
    expect(result).toMatchObject({ answer: 'closed', needed: Option.none() })
    // Pairs of equal count hearing the same message exist, so this is not vacuous.
    expect(result).toHaveProperty('compared', 2)
  })
})
