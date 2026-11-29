import { Effect, Option, Schema } from 'effect'
import { Expr, Num, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Store from '@doeixd/metakit/store'
import * as Temporal from '@doeixd/metakit/temporal'
import { describe, expect, it } from 'vitest'

const Account = Schema.Struct({ balance: Schema.Int, label: Schema.String }).pipe(
  Expr.refine($ => Num.gte($.balance, 0)),
)
const Amount = Schema.Struct({ amount: Schema.Int.pipe(Expr.refine($ => Num.gt($, 0))) })

const Deposit = Transition.make({
  state: Account,
  input: Amount,
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
})
const Withdraw = Transition.make({
  state: Account,
  input: Amount,
  when: ({ state, input }) => Num.lte(input.amount, state.balance),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.sub(state.balance, input.amount)),
  ],
})
const Relabel = Transition.make({
  state: Account,
  input: Schema.Struct({ label: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.label, input.label)],
})
const Bank = Machine.make({ state: Account, transitions: { Deposit, Withdraw, Relabel } })

const Entry = Schema.Struct({ account: Schema.String, delta: Schema.Int })
const aggregates = {
  balanceIsItsEntries: Rows.sum(Entry, $ => $.delta),
  entryLimit: Rows.count(Entry),
}

const store = (
  isolation: Store.Isolation,
  parentRowLock: boolean,
  isolates: Store.Isolates = 'transaction',
): Store.StoreCapabilities => ({
  name: `${isolation}-${isolates}-store`,
  isolation,
  isolates,
  parentRowLock,
})

describe('what each declared rule needs of its store', () => {
  it('reads row-atomic off a transition and parent-serialized off an aggregate', () => {
    expect(Temporal.requirements({ machine: Bank, aggregates })).toEqual([
      { rule: 'Deposit', needs: 'row-atomic', because: 'it writes from the state it read' },
      { rule: 'Withdraw', needs: 'row-atomic', because: 'it writes from the state it read' },
      {
        rule: 'Relabel',
        needs: 'row-atomic',
        because: "it writes a state whose Schema's rules it must keep",
      },
      {
        rule: 'balanceIsItsEntries',
        needs: 'parent-serialized',
        because: 'it reads every row under one parent',
      },
      {
        rule: 'entryLimit',
        needs: 'parent-serialized',
        because: 'it reads every row under one parent',
      },
    ])
  })

  it('asks nothing for a write that reads no state into a state with no rules', () => {
    const Note = Schema.Struct({ title: Schema.String })
    const Retitle = Transition.make({
      state: Note,
      input: Schema.Struct({ title: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.title, input.title)],
    })
    const Notes = Machine.make({ state: Note, transitions: { Retitle } })
    expect(Temporal.requirements({ machine: Notes })).toEqual([])
  })

  it('refuses one key naming a transition and an aggregate', () => {
    expect(() =>
      Temporal.requirements({ machine: Bank, aggregates: { Deposit: Rows.count(Entry) } }),
    ).toThrow('"Deposit" names both a transition and an aggregate')
  })
})

describe('mounting on a store', () => {
  const transitions = Temporal.requirements({ machine: Bank })
  const rows = Temporal.requirements({ aggregates })
  const transitionsInStatement = transitions.map(rule => ({
    ...rule,
    judged: 'in-statement' as const,
  }))

  it.each([
    { needed: transitionsInStatement, on: store('read-committed', false) },
    { needed: transitionsInStatement, on: store('serializable', false, 'statement') },
    { needed: transitions, on: store('serializable', false) },
    { needed: rows, on: store('serializable', false) },
    { needed: rows, on: store('read-committed', true) },
  ])('mounts on $on.name (lock: $on.parentRowLock)', ({ needed, on }) => {
    expect(needed.length).toBeGreaterThan(0)
    expect(() => Store.mount(on, needed)).not.toThrow()
  })

  it.each([
    { needed: transitions, on: store('eventual', false), rule: 'Withdraw', needs: 'row-atomic' },
    // A lock is no use to a store that merges writes after the fact.
    { needed: transitions, on: store('eventual', true), rule: 'Deposit', needs: 'row-atomic' },
    {
      needed: transitionsInStatement,
      on: store('eventual', false),
      rule: 'Deposit',
      needs: 'row-atomic',
    },
    // A row read before the write may have moved by then: at read committed, or on D1.
    {
      needed: transitions,
      on: store('read-committed', true),
      rule: 'Withdraw',
      needs: 'row-atomic',
    },
    {
      needed: transitions,
      on: store('serializable', false, 'statement'),
      rule: 'Deposit',
      needs: 'row-atomic',
    },
    {
      needed: rows,
      on: store('read-committed', false),
      rule: 'balanceIsItsEntries',
      needs: 'parent-serialized',
    },
    { needed: rows, on: store('eventual', true), rule: 'entryLimit', needs: 'parent-serialized' },
  ])('throws on $on.name (lock: $on.parentRowLock) for $rule', ({ needed, on, rule, needs }) => {
    expect(() => Store.mount(on, needed)).toThrow(Store.StoreRefused)
    expect(() => Store.mount(on, needed)).toThrow(`store "${on.name}"`)
    expect(() => Store.mount(on, needed)).toThrow(`"${rule}" needs ${needs}`)
  })

  describe('on a store whose isolation reaches one statement (D1)', () => {
    const d1 = store('serializable', false, 'statement')
    const inStatement = rows.map(rule => ({ ...rule, judged: 'in-statement' as const }))

    it('refuses an aggregate judged from a read before the write', () => {
      expect(() => Store.mount(d1, rows)).toThrow(
        '[metakit] store "serializable-statement-store" (serializable per statement, does not lock the parent row) cannot hold:\n  - "balanceIsItsEntries" needs parent-serialized (writers of the rows under one parent run one at a time), judged from a read before the write: it reads every row under one parent',
      )
    })

    it('holds an aggregate judged in the statement that writes', () => {
      expect(() => Store.mount(d1, inStatement)).not.toThrow()
    })

    it('is what a store that does not say how far its isolation reaches is taken for', () => {
      const unsaid = { name: 'unsaid', isolation: 'serializable', parentRowLock: false } as const
      expect(Store.refused(unsaid, rows).map(({ rule }) => rule)).toEqual([
        'balanceIsItsEntries',
        'entryLimit',
      ])
      expect(Store.refused(unsaid, inStatement)).toEqual([])
    })

    it('a parent lock held for one statement serializes only a rule judged in it', () => {
      const locking = store('read-committed', true, 'statement')
      expect(Store.refused(locking, rows)).toHaveLength(2)
      expect(Store.refused(locking, inStatement)).toEqual([])
    })
  })

  it('judging in the statement gives no store what its isolation lacks', () => {
    const inStatement = rows.map(rule => ({ ...rule, judged: 'in-statement' as const }))
    expect(Store.refused(store('read-committed', false), inStatement)).toHaveLength(2)
    expect(Store.refused(store('eventual', true), inStatement)).toHaveLength(2)
  })

  it('a constraint the database enforces holds a rule at any isolation but eventual', () => {
    const constrained = rows.map(rule => ({ ...rule, judged: 'constraint' as const }))
    expect(Store.refused(store('read-committed', false), constrained)).toEqual([])
    expect(Store.refused(store('read-committed', false, 'statement'), constrained)).toEqual([])
    expect(Store.refused(store('eventual', true), constrained)).toHaveLength(2)
    expect(() => Store.mount(store('eventual', false), constrained)).toThrow(
      'held by a constraint the database enforces',
    )
  })

  it('names only the rules the store cannot hold', () => {
    // A writer that checks a transition's guard in its UPDATE: the statement re-reads the row.
    const all = Temporal.requirements({ machine: Bank, aggregates }).map(rule =>
      rule.needs === 'row-atomic' ? { ...rule, judged: 'in-statement' as const } : rule,
    )
    expect(Store.refused(store('read-committed', false), all).map(({ rule }) => rule)).toEqual([
      'balanceIsItsEntries',
      'entryLimit',
    ])
  })
})

describe('walk obligations of a machine', () => {
  it('names each pair whose order matters, and no pair on disjoint state', () => {
    expect(Temporal.obligations(Bank).map(({ name }) => name)).toEqual([
      'Deposit/Deposit',
      'Deposit/Withdraw',
      'Withdraw/Withdraw',
      'Relabel/Relabel',
    ])
    const [first] = Temporal.obligations(Bank)
    expect(first).toEqual({
      kind: 'walk',
      name: 'Deposit/Deposit',
      detail:
        'answers to Deposit and Deposit arriving in either order leave the state their sending order leaves',
      over: ['Deposit', 'Deposit'],
      eitherOrder: true,
    })
  })

  it('pairs a write under a path with a write of the whole', () => {
    const Meta = Schema.Struct({ title: Schema.String })
    const Doc = Schema.Struct({ meta: Meta, body: Schema.String })
    const Retitle = Transition.make({
      state: Doc,
      input: Meta,
      apply: ({ state, input }) => [Transition.set(state.meta.title, input.title)],
    })
    const Replace = Transition.make({
      state: Doc,
      input: Schema.Struct({ meta: Meta }),
      apply: ({ state, input }) => [Transition.set(state.meta, input.meta)],
    })
    const Rewrite = Transition.make({
      state: Doc,
      input: Schema.Struct({ body: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.body, input.body)],
    })
    const Docs = Machine.make({ state: Doc, transitions: { Retitle, Replace, Rewrite } })
    expect(Temporal.obligations(Docs).map(({ name }) => name)).toEqual([
      'Retitle/Retitle',
      'Retitle/Replace',
      'Replace/Replace',
      'Rewrite/Rewrite',
    ])
  })

  it('rides on the proof report beside the proved entries', async () => {
    const report = await Effect.runPromise(Prove.machine(Bank))
    expect(report.ok).toBe(true)
    expect(report.obligations).toEqual(Temporal.obligations(Bank))
    expect(report.format()).toContain('OBLIGATION (walk) Deposit/Withdraw: answers to Deposit')
  })
})

/** A page showing a title: each edit shows at once, and an answer shows what the server stored. */
interface Page {
  readonly shown: string
  readonly latest: number
}

/** Two edits of one title, answered in any order; `dropsStale` is the check under test. */
const twoEdits = (dropsStale: boolean): Temporal.Scenario<Page, string, 'Deposit'> => {
  const send =
    (request: number, title: string) =>
    (page: Page): Page => ({
      shown: title,
      latest: request,
    })
  const answer =
    (request: number, title: string) =>
    (page: Page): Page =>
      dropsStale && request < page.latest ? page : { ...page, shown: title }
  const sendFirst: Temporal.Step<Page, string> = { name: 'send first', run: send(1, 'first') }
  const sendSecond: Temporal.Step<Page, string> = {
    name: 'send second',
    after: [sendFirst],
    run: send(2, 'second'),
  }
  return {
    initial: () => ({ shown: 'original', latest: 0 }),
    steps: [
      sendFirst,
      sendSecond,
      { name: 'answer first', of: 'Deposit', after: [sendFirst], run: answer(1, 'first') },
      { name: 'answer second', of: 'Deposit', after: [sendSecond], run: answer(2, 'second') },
      { name: 'reconnect', run: page => page },
    ],
    holds: (page, ran) =>
      ran.includes('send second') && page.shown !== 'second'
        ? Option.some(`shows "${page.shown}" after the second edit`)
        : Option.none(),
  }
}

describe('walking a scenario', () => {
  it('holds where a stale answer is dropped', () => {
    expect(Temporal.walk(twoEdits(true))).toEqual(Temporal.WalkResult.Held({ seed: 1, runs: 200 }))
  })

  it('finds a planted race, its seed and its fewest steps', () => {
    const result = Temporal.walk(twoEdits(false))
    expect(result._tag).toBe('Broken')
    if (result._tag !== 'Broken') return
    expect(result.reason).toBe('shows "first" after the second edit')
    expect(result.minimal).toEqual(['send first', 'send second', 'answer first'])
    expect(result.interleaving.at(-1)).toBe('answer first')
    // The reported seed alone runs the same order again.
    expect(Temporal.walk(twoEdits(false), { seed: result.seed, runs: 1 })).toEqual(result)
  })

  it('tries the orders its seeds give, and no more than asked', () => {
    // Seed 1's order answers in turn, so one run of it finds nothing.
    const found = Temporal.walk(twoEdits(false))
    expect(found._tag === 'Broken' && found.seed).toBeGreaterThan(1)
    expect(Temporal.walk(twoEdits(false), { seed: 1, runs: 1 })._tag).toBe('Held')
  })

  it('asks the property after every step, not only the last', () => {
    const breaks: Temporal.Step<boolean, 'break'> = { name: 'break', run: () => false }
    const result = Temporal.walk<boolean, 'break' | 'mend'>({
      initial: () => true,
      steps: [breaks, { name: 'mend', after: [breaks], run: () => true }],
      holds: sound => (sound ? Option.none() : Option.some('broken between the steps')),
    })
    expect(result).toEqual(
      Temporal.WalkResult.Broken({
        seed: 1,
        interleaving: ['break'],
        minimal: ['break'],
        reason: 'broken between the steps',
      }),
    )
  })

  it('never runs a step before one it waits on', () => {
    type Ran = ReadonlyArray<string>
    type Name = 'a' | 'b' | 'c'
    const a: Temporal.Step<Ran, Name> = { name: 'a', run: ran => [...ran, 'a'] }
    const b: Temporal.Step<Ran, Name> = { name: 'b', after: [a], run: ran => [...ran, 'b'] }
    const c: Temporal.Step<Ran, Name> = { name: 'c', after: [b], run: ran => [...ran, 'c'] }
    const scenario: Temporal.Scenario<Ran, Name> = {
      initial: () => [],
      steps: [c, b, a],
      holds: ran =>
        ran.join('') === 'abc'.slice(0, ran.length) ? Option.none() : Option.some(ran.join('')),
    }
    expect(Temporal.walk(scenario)._tag).toBe('Held')
  })

  it('refuses steps no order can run', () => {
    type N = Temporal.Step<number, 'a' | 'b'>
    const holds = () => Option.none<string>()
    const a: { -readonly [K in keyof N]: N[K] } = { name: 'a', run: n => n }
    const b: N = { name: 'b', after: [a], run: n => n }
    a.after = [b]
    expect(() => Temporal.walk({ initial: () => 0, steps: [a, b], holds })).toThrow(
      'steps "a", "b" wait on each other',
    )
    expect(() => Temporal.walk({ initial: () => 0, steps: [a, { ...a }], holds })).toThrow(
      'two steps are named "a"',
    )
    // A step of the same name that is not in the scenario is not the step waited on.
    expect(() =>
      Temporal.walk({ initial: () => 0, steps: [b, { ...a, after: [] }], holds }),
    ).toThrow('step "b" runs after "a", which is no step of this scenario')
  })
})

describe('discharging obligations', () => {
  const owed = Temporal.obligations(Bank)
  const deposits = owed.find(({ name }) => name === 'Deposit/Deposit')!

  it('lists every obligation until a walk that held covers it', () => {
    expect(Temporal.undischarged(owed, [])).toEqual(owed)
    const held = Temporal.discharge(deposits, twoEdits(true))
    expect(held).toEqual({
      obligation: 'Deposit/Deposit',
      result: Temporal.WalkResult.Held({ seed: 1, runs: 202 }),
      coverage: {
        steps: ['answer first', 'answer second'],
        forward: 'observed',
        reverse: 'observed',
      },
    })
    expect(Temporal.undischarged(owed, [held]).map(({ name }) => name)).toEqual([
      'Deposit/Withdraw',
      'Withdraw/Withdraw',
      'Relabel/Relabel',
    ])
  })

  it('leaves an obligation owed when its walk broke', () => {
    const broke = Temporal.discharge(deposits, twoEdits(false))
    expect(broke.result._tag).toBe('Broken')
    expect(Temporal.undischarged(owed, [broke])).toEqual(owed)
  })

  it('keeps a two-way obligation open when a causal chain forbids the reverse order', () => {
    const pair = owed.find(({ name }) => name === 'Deposit/Withdraw')!
    const A: Temporal.Step<string, string, 'Deposit'> = {
      name: 'A',
      of: 'Deposit',
      run: value => `${value}A`,
    }
    const ready: Temporal.Step<string, string> = { name: 'ready', after: [A], run: value => value }
    const scenario: Temporal.Scenario<string, string, 'Deposit' | 'Withdraw'> = {
      initial: () => '',
      steps: [A, ready, { name: 'B', of: 'Withdraw', after: [ready], run: value => `${value}B` }],
      holds: value => (value === 'BA' ? Option.some('order changed the result') : Option.none()),
    }
    const evidence = Temporal.discharge(pair, scenario, { runs: 1 })
    expect(evidence.coverage).toEqual({
      steps: ['A', 'B'],
      forward: 'observed',
      reverse: 'causally-forbidden',
    })
    expect(Temporal.undischarged([pair], [evidence])).toEqual([pair])
    const report = Temporal.report(
      Temporal.evidence(
        { owner: 'Bank', where: 'fixture' },
        { owed: [pair], discharges: [evidence] },
      ),
    )
    expect(report.ok).toBe(false)
    expect(report.format()).toContain('B before A: causally-forbidden')
  })

  it('finds and replays a counterexample in the reverse direction before random sampling', () => {
    const pair = owed.find(({ name }) => name === 'Deposit/Withdraw')!
    const scenario: Temporal.Scenario<string, string, 'Deposit' | 'Withdraw'> = {
      initial: () => '',
      steps: [
        { name: 'A', of: 'Deposit', run: value => `${value}A` },
        { name: 'B', of: 'Withdraw', run: value => `${value}B` },
      ],
      holds: value => (value === 'BA' ? Option.some('order changed the result') : Option.none()),
    }
    const evidence = Temporal.discharge(pair, scenario, { seed: 7, runs: 1 })
    expect(evidence.result).toEqual(
      Temporal.WalkResult.Broken({
        seed: 7,
        interleaving: ['B', 'A'],
        minimal: ['B', 'A'],
        reason: 'order changed the result',
      }),
    )
    expect(evidence.coverage).toEqual({
      steps: ['A', 'B'],
      forward: 'observed',
      reverse: 'observed',
    })
    expect(Temporal.discharge(pair, scenario, { seed: 7, runs: 1 })).toEqual(evidence)
    expect(Temporal.undischarged([pair], [evidence])).toEqual([pair])
  })

  it('refuses a scenario with too few steps of what the obligation is over', () => {
    const once: Temporal.Scenario<Page, string, 'Deposit'> = {
      ...twoEdits(true),
      steps: twoEdits(true).steps.filter(
        ({ name }) => name !== 'send second' && name !== 'answer second',
      ),
    }
    expect(() => Temporal.discharge(deposits, once)).toThrow(
      'obligation "Deposit/Deposit" is over Deposit, Deposit, but the scenario has too few steps of "Deposit"',
    )
  })

  it('carries an obligation a check of your own emits', () => {
    const reconnect = Temporal.obligation({
      name: 'reconnect',
      shows: 'a reconnect between an edit and its answer loses neither',
      over: ['Deposit'],
    })
    expect(reconnect).toEqual({
      kind: 'walk',
      name: 'reconnect',
      detail: 'a reconnect between an edit and its answer loses neither',
      over: ['Deposit'],
    })
    expect(
      Temporal.undischarged([reconnect], [Temporal.discharge(reconnect, twoEdits(true))]),
    ).toEqual([])
  })
})

describe('steps waiting on steps in effect and async walks', () => {
  type Name = 'open' | 'use'
  it('walkEffect runs a step after the step it waits on, and refuses one that is not in the scenario', async () => {
    const open: Temporal.EffectStep<Array<string>, Name> = {
      name: 'open',
      run: log => Effect.sync(() => void log.push('open')),
    }
    const use: Temporal.EffectStep<Array<string>, Name> = {
      name: 'use',
      after: [open],
      run: log => Effect.sync(() => void log.push('use')),
    }
    const scenario = (steps: ReadonlyArray<typeof open>) => ({
      initial: Effect.sync((): Array<string> => []),
      steps,
      holds: (log: Array<string>) =>
        Effect.succeed(log[0] === 'use' ? Option.some('used before open') : Option.none<string>()),
    })
    expect(await Effect.runPromise(Temporal.walkEffect(scenario([use, open])))).toEqual(
      Temporal.WalkResult.Held({ seed: 1, runs: 30 }),
    )
    await expect(Effect.runPromise(Temporal.walkEffect(scenario([use])))).rejects.toThrow(
      'step "use" runs after "open", which is no step of this scenario',
    )
  })

  it('walkAsync runs a step after the step it waits on, and refuses one that is not in the scenario', async () => {
    const open: Temporal.AsyncStep<Array<string>, Name> = {
      name: 'open',
      run: async log => void log.push('open'),
    }
    const use: Temporal.AsyncStep<Array<string>, Name> = {
      name: 'use',
      after: [open],
      run: async log => void log.push('use'),
    }
    const scenario = (steps: ReadonlyArray<typeof open>) => ({
      initial: async (): Promise<Array<string>> => [],
      steps,
      holds: async (log: Array<string>) =>
        log[0] === 'use' ? Option.some('used before open') : Option.none<string>(),
    })
    expect(await Temporal.walkAsync(scenario([use, open]))).toEqual(
      Temporal.WalkResult.Held({ seed: 1, runs: 30 }),
    )
    await expect(Temporal.walkAsync(scenario([use]))).rejects.toThrow(
      'step "use" runs after "open", which is no step of this scenario',
    )
  })
})
