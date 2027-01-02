/**
 * A bounded check that compared nothing has shown nothing: none of them says
 * its claim holds. Each checker is asked here about a claim no case of which
 * runs, beside the same checker with a case that does, so the refusal is the
 * missing case's and not the checker's.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import { Pass } from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'
import { Law } from '@doeixd/metakit/pass/laws'
import { checkStore, type StoreAdapter } from '@doeixd/metakit/store/check'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Temporal from '@doeixd/metakit/temporal'
import { countProperties } from '../src/propertyChecks.js'
import { writeProperties, type OpProperties } from '../src/properties.js'
import { dischargeWalkObligations } from '../src/toolingVerifyWitness.js'

const BUDGET = { steps: 100, evaluations: 1_000 }
const run = Effect.runPromise
const Nothing = Schema.Struct({})

const Counter = Schema.Struct({ n: Schema.Int, open: Schema.Boolean })
/** A step whose guard no state keeps. */
const Never = Transition.make({
  state: Counter,
  input: Nothing,
  when: ({ state }) => Num.lt(state.n, state.n),
  apply: ({ state }) => [Transition.set(state.n, 0)],
})
const Bump = Transition.make({
  state: Counter,
  input: Nothing,
  when: ({ state }) => Num.lt(state.n, 1_000),
  apply: ({ state }) => [Transition.set(state.n, 1_000)],
})
const Shut = Transition.make({
  state: Counter,
  input: Nothing,
  apply: ({ state }) => [Transition.set(state.open, false)],
})
const M = Machine.make({
  state: Counter,
  start: { n: 0, open: true },
  transitions: { Never, Bump, Shut },
})
const { Never: never, Bump: bump, Shut: shut } = M.transitions

describe('a walk of a pair', () => {
  it('that never ran a step is Unwitnessed, naming the step', () => {
    expect(Pairs.walkPair(M, [never, never])).toEqual(
      Temporal.WalkResult.Unwitnessed({
        seed: 1,
        reason: 'Never refused every one of the 100 cases drawn',
      }),
    )
    // `Bump` ran, and still nothing is known of `Never` beside it.
    expect(Pairs.walkPair(M, [bump, never], { seed: 7, runs: 20 })).toEqual(
      Temporal.WalkResult.Unwitnessed({
        seed: 7,
        reason: 'Never refused every one of the 20 cases drawn',
      }),
    )
  })

  it('counts the cases that ran, not the cases drawn', () => {
    // A case is refused in both orders where `open` is false already, about half of them.
    const Close = Transition.make({
      state: Counter,
      input: Nothing,
      when: ({ state }) => Eq.equals(state.open, true),
      apply: ({ state }) => [Transition.set(state.open, false)],
    })
    const Closing = Machine.make({ state: Counter, transitions: { Close } })
    const { Close: close } = Closing.transitions
    const walked = Pairs.walkPair(Closing, [close, close], { runs: 40 })
    const runs = Temporal.WalkResult.$match(walked, {
      Held: held => held.runs,
      Unwitnessed: () => 0,
      Broken: () => -1,
    })
    expect(runs).toBeGreaterThan(0)
    expect(runs).toBeLessThan(40)
  })

  it('leaves its obligation open and refutes no decision', () => {
    const report = Temporal.report(Pairs.settle(M, { owner: 'counter' }))
    expect(report.open.map(({ obligation }) => obligation.name)).toContain('Never/Bump')
    expect(report.refuted).toEqual([])
    expect(report.format()).toContain('compared nothing from seed 1: Never refused every one')
  })
})

describe('a walk of a scenario', () => {
  const holds = () => Option.some('asked')

  it('with no steps is Unwitnessed, in each of the three walks', async () => {
    const expected = Temporal.WalkResult.Unwitnessed({
      seed: 3,
      reason: 'the scenario has no steps, so its property was never asked',
    })
    expect(Temporal.walk({ initial: () => 0, steps: [], holds }, { seed: 3 })).toEqual(expected)
    expect(
      await run(
        Temporal.walkEffect(
          { initial: Effect.succeed(0), steps: [], holds: () => Effect.succeed(holds()) },
          { seed: 3 },
        ),
      ),
    ).toEqual(expected)
    expect(
      await Temporal.walkAsync(
        { initial: async () => 0, steps: [], holds: async () => holds() },
        { seed: 3 },
      ),
    ).toEqual(expected)
  })

  it('that is Unwitnessed discharges nothing, and says so in the report', () => {
    const owed = Temporal.obligation({ name: 'order', shows: 'it does not matter', over: [] })
    const discharge = Temporal.discharge(owed, { initial: () => 0, steps: [], holds })
    expect(Temporal.undischarged([owed], [discharge])).toEqual([owed])
    const report = Temporal.report(
      Temporal.evidence({ owner: 'o', where: 'w' }, { owed: [owed], discharges: [discharge] }),
    )
    expect(report.ok).toBe(false)
    expect(report.open[0]?.why).toBe(
      'compared nothing from seed 1: the scenario has no steps, so its property was never asked',
    )
  })

  it.each([0, -1, Number.NaN])('cannot be written by hand as Held over %s runs', runs => {
    expect(() => Temporal.WalkResult.Held({ seed: 1, runs })).toThrow(
      /a walk that compared no run holds nothing/,
    )
  })
})

describe('a pass law', () => {
  const same = Pass.rewrite({ id: 'test.same', version: 1, rewrite: (n: number) => n })
  const law = (cases: ReadonlyArray<Law.Case<number, number>>) =>
    Law.same({
      pass: same,
      cases,
      evaluateInput: (n, env) => n + env,
      evaluateOutput: (n, env) => n + env,
    })

  it.each([
    ['no case', [], 0],
    ['a case with no environment', [{ input: 1, envs: [] }], 1],
  ] as const)('given %s is an UncheckedLaw', (_, cases, given) => {
    const failure = Option.getOrThrow(Result.getFailure(law(cases)))
    expect(failure._tag).toBe('UncheckedLaw')
    expect(failure.message).toBe(
      `[test.same@1] same compared nothing: ${given} cases were given and the pass declined 0`,
    )
  })

  it('given one case succeeds', () => {
    expect(law([{ input: 1, envs: [2] }])).toEqual(Result.succeed({ checked: 1, declined: 0 }))
  })
})

describe('a conformance report', () => {
  it('of a residual over no environment is not ok', () => {
    const expr = Num.lt(Path.forSchema(Counter).n, 3)
    const mask = () => ({})
    expect(Conformance.checkResidualizeSoundness(expr, Counter, mask, { samples: 0 })).toEqual({
      ok: false,
      checked: 0,
      seed: 1,
      uncompared: [
        { part: 'residual', reason: 'no environment was drawn' },
        { part: 'judge', reason: 'no environment was drawn' },
      ],
    })
    // With nothing known the judge decides nothing, and the report says so beside its `ok`.
    expect(Conformance.checkResidualizeSoundness(expr, Counter, mask, { samples: 5 })).toEqual({
      ok: true,
      checked: 5,
      seed: 1,
      uncompared: [{ part: 'judge', reason: 'the judge decided none of the environments' }],
    })
    const known = Conformance.checkResidualizeSoundness(expr, Counter, env => env, { samples: 5 })
    expect(known.uncompared).toEqual([])
  })

  it('names each property claimed that no case compared, and none that was not claimed', () => {
    const claimed: OpProperties = {
      commutative: true,
      idempotent: true,
      monotone: ['up', 'down'],
    }
    const counts = countProperties(claimed, { monotone: ['argument 0', 'argument 1'] })
    counts.compared('commutative', 0)
    counts.compared('monotone', 0)
    expect(counts.untested()).toEqual([
      { property: 'idempotent', operands: [], claim: 'was compared on no case (every case)' },
      { property: 'monotone', operands: [], claim: 'was compared on no case (argument 1)' },
    ])
  })

  it('counts the cases of a write that ran', () => {
    const report = Conformance.checkWriteProperties('set', writeProperties.set)
    expect(report.ok).toBe(true)
    expect(report.checked).toBeGreaterThan(0)
  })
})

describe('a language test', () => {
  const Lang = Language.make({
    n: {
      neg: Operation.define({
        id: 'test.neg',
        version: 1,
        args: [Schema.Int] as const,
        returns: Schema.Int,
      }),
    },
  })
  const foreign = Language.complete(
    Lang,
    Operation.implementations(
      'js',
      Operation.implement(Lang.families.n.neg, n => -(n ?? 0)),
    ),
  )
  const testCase = (samples: ReadonlyArray<{ readonly n: number }>) =>
    Syntax.testCase({
      name: 'negate',
      env: { n: Schema.Int },
      result: Schema.NullOr(Schema.Int),
      expr: Expr.in({ n: Schema.Int }, ({ n }) => Lang.families.n.neg(n)),
      samples,
    })
  const failuresOf = async (cases: ReadonlyArray<ReturnType<typeof testCase>>) => {
    const report = await run(Syntax.testLanguage({ language: Lang, foreign, cases }))
    expect(report.passed).toBe(report.failures.length === 0)
    return report.failures
  }

  it('with no case, or a case with no samples, does not pass', async () => {
    expect(await failuresOf([])).toEqual([
      'no cases were given, so nothing of the language was tested',
    ])
    expect(await failuresOf([testCase([])])).toEqual([
      'negate: it has no samples, so evaluation was compared on nothing',
    ])
    expect(await failuresOf([testCase([{ n: 2 }])])).toEqual([])
  })
})

describe('a store probe', () => {
  const declared = {
    name: 'Broken',
    isolation: 'serializable',
    isolates: 'transaction',
    parentRowLock: true,
  } as const
  const adapter = (transaction: 'fails' | 'empty'): StoreAdapter => ({
    seed: async () => {},
    connect: async () => ({
      read: async () => undefined,
      write: async () => {},
      transaction: async body => {
        if (transaction === 'fails') throw new Error('no transactions here')
        return body({ read: async () => undefined, write: async () => {} })
      },
    }),
  })

  it.each([
    ['whose transactions all fail', 'fails'],
    ['that seeds nothing and lists no children', 'empty'],
  ] as const)('of a store %s does not pass', async (_, transaction) => {
    const report = await checkStore(declared, adapter(transaction))
    expect(report.passed).toBe(false)
    expect(report.failures.map(({ probe }) => probe)).toEqual([
      'serializable-transaction',
      'parent-row-lock',
    ])
    expect(report.failures[0]?.message).toContain('so nothing was raced')
  })

  it('of no runs does not pass, and of a store that declares neither has nothing to race', async () => {
    expect((await checkStore(declared, adapter('empty'), { runs: 0 })).passed).toBe(false)
    const plain = {
      name: 'Plain',
      isolation: 'read-committed',
      isolates: 'transaction',
      parentRowLock: false,
    } as const
    expect((await checkStore(plain, adapter('empty'))).passed).toBe(true)
  })
})

// Not a sample of cases: `verify` reads the whole of the history it is given. With no step that is
// its start, held to the state Schema, so it agrees, and `compared` says how many steps there were.
describe('a history with no steps', () => {
  it('is wholly read, and agrees over 0 steps', async () => {
    const history = History.author(M, { n: 0, open: true }).done()
    const verification = await run(History.verify(M, history, History.runner, { budget: BUDGET }))
    expect(verification.run).toMatchObject({ _tag: 'Agreed', compared: 0 })
    const badStart = { ...history, start: { n: 'none', open: true } }
    const refused = await run(
      // cast: the start is wrong on purpose, as a history from outside may be
      History.verify(M, badStart as unknown as typeof history, History.runner, { budget: BUDGET }),
    )
    expect(refused.run).toEqual({ _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
  })
})

describe('walks over the histories a machine is indexed with', () => {
  const sent = (arm: string) => ({ command: { _tag: 'Sent', arm, input: {}, supplied: {} } })
  // The walk reads the start and the sends of an indexed history and nothing else of it.
  const discharging = (...arms: ReadonlyArray<'Never' | 'Bump' | 'Shut'>) =>
    dischargeWalkObligations(
      M,
      [Temporal.obligation({ name: 'pair', shows: 'either order', over: [...arms] })],
      [
        {
          label: 'h',
          history: {
            _tag: 'Authored',
            format: 'test',
            mode: 'host',
            start: { n: 0, open: true },
            entries: arms.map(sent),
          },
        },
      ],
      true,
    ).map(({ status }) => status._tag)

  it('test an obligation only where each of its transitions ran', () => {
    expect(discharging('Never', 'Never')).toEqual(['Unknown'])
    expect(discharging('Bump', 'Never')).toEqual(['Unknown'])
    expect(discharging('Bump', 'Shut')).toEqual(['Tested'])
  })
})
