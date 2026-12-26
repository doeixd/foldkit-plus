import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import { valuePrinter } from '../src/historyPretty.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Prove from '../src/prove.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'
import { scrubFlatWitness, scrubWitnessReport } from '../src/valueScrub.js'
import * as Verdict from '../src/verdict.js'
import { matchers } from '../src/vitest.js'

expect.extend(matchers)

const SECRET = 'SUPER_SECRET_7731'
const MARKER = '{"_id":"metakit/Redacted"}'
const WITHHELD = '(withheld: pass the machine to print values)'

const State = Schema.Struct({
  n: Schema.Int,
  apiKey: Schema.Option(Schema.Redacted(Schema.String)),
})
const Inc = Transition.make({
  state: State,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.n, 3),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})
const Counter = Machine.make({
  state: State,
  start: { n: 0, apiKey: Option.some(Redacted.make(SECRET)) },
  transitions: { Inc },
})
const start = Option.getOrThrow(Counter.start)

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const passing = History.author(Counter, start)
  .send(
    Counter.transitions.Inc,
    {},
    History.Expect.admitted($ => Num.lte($.next.n, 1)),
  )
  .done()
const failing = History.author(Counter, start)
  .send(Counter.transitions.Inc, {}, History.Expect.refused('Guard'))
  .done()

const entry = (
  verdict: Prove.Proof,
  status: Prove.MachineProofEntry['status'],
  witness: Prove.MachineProofEntry['witness'] = Option.none(),
): Prove.MachineProofEntry => ({
  tag: 'Inc',
  status,
  pinned: false,
  pinBroken: false,
  allowedReason: Option.none(),
  verdict,
  witness,
  reused: false,
})
const report = (
  entries: ReadonlyArray<Prove.MachineProofEntry>,
  startChecked = true,
): Prove.MachineProofReport => ({
  ok: entries.every(e => e.status !== 'refuted'),
  startChecked,
  entries,
  obligations: [],
  format: () => '',
})
const provedTrue: Prove.Proof = Verdict.True(Option.some(Verdict.Proved('z3')))
const vacuousTrue: Prove.Proof = Verdict.True(
  Option.some({ ...Verdict.Proved('z3'), vacuous: true as const }),
)
const unknown: Prove.Proof = Verdict.Unknown('z3 gave up after 10ms')
const refutedProof: Prove.Proof = Verdict.False(Option.some({ 'state.n': 4 }))

describe('History.pretty and toPass, toDiffer', () => {
  it('passes a history that passes, and prints the differing step of one that does not', async () => {
    const good = await run(History.verify(Counter, passing, History.runner))
    const bad = await run(History.verify(Counter, failing, History.runner))
    expect(good).toPass()
    expect(bad).toDiffer()
    expect(() => expect(bad).toPass()).toThrow(
      [
        'History.verify: the history did not pass.',
        '  Step 1 differs.',
        '',
        '  expected   refused',
        '  actual     admitted',
      ].join('\n'),
    )
    expect(() => expect(good).toDiffer()).toThrow('expected the history to differ')
  })

  it('reads History.passed, so an agreement checked on state only does not pass', () => {
    const stateOnly: History.Verification<typeof Counter> = {
      identity: { _tag: 'Unpinned' },
      run: {
        _tag: 'Agreed',
        fidelity: 'state-only',
        compared: 1,
        reached: { admitted: 1, refused: {} },
      },
      verified: Result.fail({ _tag: 'NotPassed' }),
    }
    expect(() => expect(stateOnly).toPass()).toThrow('the runner compares state only')
  })

  it('names the default budget when a run exceeds it', () => {
    const exceeded: History.Verification<typeof Counter> = {
      identity: { _tag: 'Unpinned' },
      run: { _tag: 'Exceeded', budget: 'steps', entry: 10_000, limit: 10_000, defaulted: true },
      verified: Result.fail({ _tag: 'NotPassed' }),
    }
    expect(() => expect(exceeded).toPass()).toThrow(
      'Exceeded: the default steps budget (10000) ran out at step 10001.',
    )
  })

  it('takes the Effect, and throws when the Effect fails, whatever the polarity', async () => {
    await expect(History.verify(Counter, passing, History.runner)).toPass()
    await expect(expect(Effect.fail('no runner')).toPass()).rejects.toThrow(
      'toPass: the Effect failed',
    )
  })
})

describe('Temporal.pretty and toFindDefect, toReach', () => {
  it('prints the witness through the machine, the secret as the marker', async () => {
    const found = await run(Temporal.explore(Counter, { invariants: [$ => Ord.lt($.n, 2)] }))
    expect(found).toFindDefect(Counter)
    const text = Temporal.pretty(found, Counter)
    expect(text).toContain(
      "Temporal.explore found a defect: a run of 2 steps from the machine's start breaks the invariant",
    )
    expect(text).toContain(`  start      {"n":0,"apiKey":{"_tag":"Some","value":${MARKER}}}`)
    expect(text).toContain('  step 2     Inc {}   admitted   n := 2')
    expect(text).not.toContain(SECRET)
  })

  it('withholds every value given no machine', async () => {
    const found = await run(Temporal.explore(Counter, { invariants: [$ => Ord.lt($.n, 2)] }))
    const text = Temporal.pretty(found)
    expect(text).toContain(`  start      ${WITHHELD}`)
    expect(text).toContain(`n := ${WITHHELD}`)
    expect(text).not.toContain('"n":0')
    expect(text).not.toContain(SECRET)
  })

  it('fails toFindDefect on a walk that found nothing, printing the walk', async () => {
    const none = await run(Temporal.explore(Counter))
    expect(() => expect(none).toFindDefect(Counter)).toThrow(
      'Temporal.explore found no defect (Unknown',
    )
  })

  it('passes toReach on Reached and fails it on Unreached, naming the cut', async () => {
    await expect(Temporal.reach(Counter, $ => Num.lte(3, $.n))).toReach(Counter)
    const cut = await run(
      Temporal.reach(Counter, $ => Num.lte(3, $.n), { bounds: { maxDepth: 1 } }),
    )
    expect(() => expect(cut).toReach()).toThrow('A bound (maxDepth, maxStates or maxSteps) cut')
  })
})

describe('Prove.pretty and toBeProved, toBeRefuted', () => {
  it('reads the verdict: True passes, a vacuous True and Unknown fail', () => {
    expect(provedTrue).toBeProved()
    expect(() => expect(vacuousTrue).toBeProved()).toThrow('no step can commit')
    expect(() => expect(unknown).toBeProved()).toThrow('UNDECIDED: z3 gave up after 10ms')
    expect(refutedProof).toBeRefuted()
    expect(() => expect(unknown).toBeRefuted()).toThrow('expected it to be refuted')
  })

  it('reads each arm of a report, not report.ok, and needs the start checked', () => {
    expect(report([entry(provedTrue, 'proved')])).toBeProved()
    const allowed = report([entry(unknown, 'undecided')])
    expect(allowed.ok).toBe(true)
    expect(() => expect(allowed).toBeProved()).toThrow('UNDECIDED')
    expect(() => expect(report([entry(vacuousTrue, 'proved')])).toBeProved()).toThrow('VACUOUS Inc')
    expect(() => expect(report([entry(provedTrue, 'proved')], false)).toBeProved()).toThrow(
      'START not checked',
    )
    expect(report([entry(refutedProof, 'refuted')])).toBeRefuted()
  })

  it('scrubs a refuted arm through the machine and rebuilds its reproducer (#885)', () => {
    const leaky = report([
      entry(
        refutedProof,
        'refuted',
        Option.some({
          before: { n: 3, apiKey: SECRET },
          input: {},
          after: { n: 4, apiKey: SECRET },
          violated: ['n <= 3'],
          reproducer: `Transition.run(Inc, {"n":3,"apiKey":"${SECRET}"}, {})`,
        }),
      ),
    ])
    const text = Prove.pretty(leaky, Counter)
    expect(text).not.toContain(SECRET)
    expect(text).toContain(`  before:   {"n":3,"apiKey":${MARKER}}`)
    expect(text).toContain(`  repro:    Transition.run(Inc, {"n":3,"apiKey":${MARKER}}, {})`)
    expect(Prove.pretty(leaky)).toContain(`  before:   ${WITHHELD}`)
    expect(Prove.pretty(leaky)).not.toContain(SECRET)
  })

  it('withholds a counterexample value that has no Schema in scope', () => {
    const scrubbed = scrubWitnessReport(
      'Inc',
      { before: {}, input: { token: SECRET }, after: {}, violated: [], reproducer: '' },
      State,
      Option.none(),
    )
    expect(JSON.stringify(scrubbed)).not.toContain(SECRET)
    const flat = scrubFlatWitness({ 'state.n': 4, 'params.token': SECRET }, { state: State })
    expect(flat).toEqual({ 'state.n': 4, 'params.token': { _id: 'metakit/Redacted' } })
  })
})

describe('the value printer', () => {
  it('withholds every value of a machine History.schema refuses, saying why', () => {
    const Keyed = Schema.Struct({
      m: Schema.ReadonlyMap(Schema.Redacted(Schema.String), Schema.Int),
    })
    const Bad = Machine.make({
      state: Keyed,
      transitions: {
        Noop: Transition.make({ state: Keyed, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    const shown = valuePrinter(Option.some(Bad)).state({
      m: new Map([[Redacted.make(SECRET), 1]]),
    })
    expect(shown).toContain('(withheld: History.schema refuses the machine (redacted-key')
    expect(shown).not.toContain(SECRET)
  })

  it('withholds a value its Schema refuses rather than printing it raw', () => {
    expect(valuePrinter(Option.some(Counter)).state({ n: 1, apiKey: SECRET })).toBe(
      '(withheld: the value does not fit its Schema)',
    )
  })
})

describe('a matcher on the wrong result is a type error on its line', () => {
  it('compiles only the matchers the result has', () => {
    const typed = () => {
      // @ts-expect-error a proof is not a history's verification
      expect(provedTrue).toPass()
      // @ts-expect-error a proof report is not a walk
      expect(report([])).toFindDefect()
      // @ts-expect-error an Effect that needs a service cannot be run by the matcher
      void expect(Effect.service(History.Foreign)).toPass()
      expect(provedTrue).toBeProved(Counter)
    }
    expect(typeof typed).toBe('function')
  })
})

describe('.not is refused on every matcher, on the verdict it would have passed', () => {
  it('refuses each', async () => {
    const bad = await run(History.verify(Counter, failing, History.runner))
    const good = await run(History.verify(Counter, passing, History.runner))
    const cut = await run(
      Temporal.reach(Counter, $ => Num.lte(3, $.n), { bounds: { maxDepth: 1 } }),
    )
    const none = await run(Temporal.explore(Counter))
    const cases: ReadonlyArray<readonly [string, () => unknown]> = [
      ['toPass', () => expect(bad).not.toPass()],
      ['toDiffer', () => expect(good).not.toDiffer()],
      ['toReach', () => expect(cut).not.toReach()],
      ['toFindDefect', () => expect(none).not.toFindDefect()],
      ['toBeProved', () => expect(unknown).not.toBeProved()],
      ['toBeRefuted', () => expect(unknown).not.toBeRefuted()],
    ]
    for (const [name, call] of cases) expect(call).toThrow(`.not.${name}() is refused`)
  })
})
