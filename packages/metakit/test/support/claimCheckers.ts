/**
 * Every checker that can say a sampled claim holds (`claim-parts.test.ts`):
 * how to run it on a claim it does hold, and programs in which one part of
 * what it is asked compares no case while another part compares some.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Effect, Option, Result, Schema } from 'effect'
import { Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { attestClaims, coreOps, type ClaimSamples } from '@doeixd/metakit/build'
import * as Conformance from '@doeixd/metakit/conformance'
import { Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'
import { Law } from '@doeixd/metakit/pass/laws'
import { Solver, type SolverBackend } from '@doeixd/metakit/prove'
import { checkStore, type StoreAdapter } from '@doeixd/metakit/store/check'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Temporal from '@doeixd/metakit/temporal'
import {
  BATCH_PROTOCOL_VERSION,
  inProcessHost,
  type BatchResponse,
  type Host,
} from '../../src/hostBatch.js'
import { hostedLaw } from '../../src/hostLaw.js'
import { folds } from '../../src/ops/folds.js'
import { foldProperties, writeProperties } from '../../src/properties.js'
import { SolverAnswer } from '../../src/prove/solve.js'
import { dischargeWalkObligations } from '../../src/toolingVerifyWitness.js'

/**
 * What `src` or an export has the shape of such a checker and is none: it
 * samples no case, or its answer is made of others' that are listed above.
 */
const PROOF = 'a proof over the whole domain; what a solver leaves undecided is not `ok`'
export const answersOfNoChecker: Readonly<Record<string, string>> = {
  'checkOf.ts': 'the `Tested` of a Schema check, not of a claim',
  'historyStateClaim.ts': 'its `claimOf` names the claim a refusal breaks, never one that holds',
  'interpreterBackend.ts': 'whether a run succeeded',
  'keyedRegion.ts': 'whether a rule reads only the key: read whole, from its nodes',
  'machineEachInput.ts': 'the `Tested` of a placed input check, not of a claim',
  'mutantKinds.ts': "the report type of `calibrateLawRuns`, and a tree's shape",
  'ops/partialRows.ts': 'the elements held of a partly known list',
  'ops/rows.ts': 'the elements held of a list',
  'prove/change.ts': 'its `claimOf` is the claim as a term, for a proof',
  'prove/machine.ts': PROOF,
  'prove/machineMigration.ts': PROOF,
  'prove/migration.ts': PROOF,
  'prove/policy.ts': PROOF,
  'temporalReport.ts': 'rolls up walks already settled, and copies a `Held` one was given',
  'toolingObligations.ts': 'the types of what the tooling reports',
  'toolingVerify.ts': 'rolls up walks and proofs already settled',
}

/** The exports of the checkers' modules that say of no claim that it holds. */
export const exportsOfNoChecker: Readonly<Record<string, ReadonlyArray<string>>> = {
  conformance: [
    'residualSettled',
    'residualVerdict',
    'sameOutcome',
    'bundleVectors',
    'slotProblem',
    'lawObligations',
    'valuesForSchema',
    'mutantsOfExpr',
    'mutantsOfNode',
    'mutantsOfTransition',
    'mutantsOfMachine',
    // Proofs over the whole domain.
    'proveExprEquivalent',
    'proveTransitionEquivalent',
    // A score of the caller's own tests: none where no mutant was judged.
    'checkExprMutants',
    'checkMachineMutants',
    'checkTransitionMutants',
  ],
  laws: ['LawFailure', 'UncheckedLaw', 'UnreachedWitness', 'UnplacedWitness', 'witness'],
  pairs: ['idempotent', 'commutes', 'pairs', 'owed', 'declare'],
  temporal: [
    'obligation',
    'obligations',
    'requirements',
    'generator',
    'discharged',
    'protocol',
    'undischarged',
    'evidence',
    'report',
    'narrow',
    'canonicalStateKey',
    // They answer that a state was reached, or `Unknown` with what was searched.
    'explore',
    'reach',
    'generate',
    'shrink',
    'diagnose',
    'pretty',
  ],
  syntax: ['dual', 'dualLanguage', 'testCase'],
  store: [],
}

/** Whether the checker said that the claim holds. */
type Says = () => boolean | Promise<boolean>

export interface ClaimChecker {
  /** The exports that give this checker's answer, as `module.export`. */
  readonly exports: ReadonlyArray<string>
  /** The files of `src` its answer is made in. */
  readonly files: ReadonlyArray<string>
  /** A claim it holds, every part of it compared. */
  readonly holds: Says
  /** Why it holds its claim over a count it never settles, where it does. */
  readonly unsettled?: string
  /** Claims one part of which compares nothing. */
  readonly hidden: Readonly<Record<string, Says>>
}

const run = Effect.runPromise
const Nothing = Schema.Struct({})

// ── attestClaims, checkOperation ─────────────────────────────────────────────

const binary = <
  const C extends Operation.Claims<
    readonly [typeof Schema.Int, typeof Schema.Int],
    typeof Schema.Int
  >,
>(
  id: string,
  claims: C,
) =>
  Operation.define({
    id: `parts.${id}`,
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims,
  })

const Monotone = binary('monotone', { monotone: ['up', 'down'] })
const Unit = binary('unit', { identity: { value: 0, side: 'both' } })
const Swaps = binary('swaps', { commutative: true })

/** Whether the claim held and evidence for it was minted: the two must agree. */
const attested = (
  descriptor: Parameters<typeof attestClaims>[0],
  implementation: Operation.Implementation,
  samples: ClaimSamples,
): boolean => {
  const { results, evidence } = attestClaims(
    descriptor,
    Operation.implementations('parts', implementation),
    samples,
  )
  const held = results.every(result => result._tag === 'Held')
  if (held !== Option.isSome(evidence)) throw new Error('the results and the evidence disagree')
  return held
}

const OverConstant = Operation.define({
  id: 'parts.constant',
  version: 1,
  args: [Schema.Int, Schema.Literal(1)],
  returns: Schema.Int,
  claims: { monotone: ['up', 'down'] },
})
const Smaller = Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
const Bounded = Operation.define({
  id: 'parts.bounded',
  version: 1,
  args: [Smaller, Smaller],
  returns: Schema.Int,
  claims: { monotone: ['up', 'down'], identity: { value: 0, side: 'right' } },
})

// ── checkMachineMigration ────────────────────────────────────────────────────

const Few = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })) })
const Step = Transition.make({
  state: Few,
  input: Nothing,
  apply: ({ state }) => [Transition.set(state.n, state.n)],
})
const Refuses = Transition.make({
  state: Few,
  input: Nothing,
  when: () => Expr.lit(false),
  apply: ({ state }) => [Transition.set(state.n, state.n)],
})

/** Whether the migration of each arm to itself, commuting or not, is reported to hold. */
const migrated = (arms: ReadonlyArray<readonly [typeof Step, boolean]>): boolean => {
  const machine = Machine.make({
    state: Few,
    transitions: Object.fromEntries(arms.map(([arm], at) => [`arm${at}`, arm])),
  })
  return Conformance.checkMachineMigration(
    Migration.machine({
      from: machine,
      to: machine,
      state: Migration.make({ from: Few, to: Few, transform: ({ from }) => from }),
      commands: ({ from, to }) =>
        arms.map(([, commutes], at) =>
          Migration.keep(from[`arm${at}`]!, to[`arm${at}`]!, { commutes }),
        ),
    }),
  ).ok
}

// ── the readers of an operator ───────────────────────────────────────────────

const sqliteRunner: Conformance.SqlRunner = {
  dialect: 'sqlite',
  evaluate: async statements => {
    const db = new DatabaseSync(':memory:')
    const answers = statements.map(({ text, params }) =>
      Result.try(() => {
        // cast: SQLite's parameters are the numbers, text and null a statement holds
        const row = db.prepare(text).get(...(params as ReadonlyArray<SQLInputValue>))
        return row?.['v']
      }),
    )
    db.close()
    return answers
  },
}

/** A solver that decides nothing. */
const undecided: SolverBackend = {
  name: 'undecided',
  encoding: 'none',
  solve: () =>
    Effect.succeed(
      SolverAnswer.Undecided({
        reason: 'it never decides',
        obligation: { kind: 'budget', detail: 'on purpose' },
      }),
    ),
}

const solver = (): Promise<SolverBackend> => run(Effect.service(Solver))

const refused = new Node.Refusal({ reason: 'failed', at: 'parts', detail: 'on purpose' })

// ── passes ───────────────────────────────────────────────────────────────────

const same = Pass.rewrite({ id: 'parts.same', version: 1, rewrite: (n: number) => n })
const later = Pass.rewrite({ id: 'parts.later', version: 1, rewrite: (n: number) => n })
const stops = Pass.sync({
  id: 'parts.stops',
  version: 1,
  kind: 'rewrite',
  run: (n: number) => (n < 0 ? Result.fail('negative' as const) : Result.succeed(n)),
})
const pipeline = Pipeline.start(stops).pipe(Pipeline.andThen(later))

const lawful = (cases: ReadonlyArray<Law.Case<number, number>>): boolean =>
  Result.isSuccess(
    Law.same({
      pass: same,
      cases,
      evaluateInput: (n, env) => n + env,
      evaluateOutput: (n, env) => n + env,
    }),
  )

const traced = (input: number): boolean => {
  const answer = Law.trace(Pipeline.runSyncWithTrace(pipeline, input), [
    Law.witness({ pass: later, law: 'same', check: () => Option.none() }),
  ])
  return Result.isSuccess(answer) && Option.isNone(answer.success)
}

const calibrated = (
  notReaching: ReadonlyArray<Conformance.MutantKind>,
  wrong: ReadonlyArray<Conformance.MutantKind>,
): boolean => {
  const mutant = (kind: Conformance.MutantKind, definition: number) =>
    Conformance.GeneratedMutant.Mutant({
      id: kind,
      kind,
      location: Conformance.MutantLocation.Expr({ nodePath: [] }),
      description: kind,
      definition,
    })
  return Conformance.calibrateLawRuns({
    original: 1,
    mutants: [...notReaching.map(kind => mutant(kind, 1)), ...wrong.map(kind => mutant(kind, 2))],
    pass: same,
    toCases: (n: number) => [{ input: n, envs: [0] }],
    reference: (_original, n: number) => n,
    execute: (n: number) => n,
    notReaching: ({ kind }) =>
      notReaching.includes(kind) ? Option.some('nothing lowers it') : Option.none(),
  }).ok
}

// ── walks ────────────────────────────────────────────────────────────────────

const Counter = Schema.Struct({ n: Schema.Int })
/** Runs where its input says so. */
const Take = Transition.make({
  state: Counter,
  input: Schema.Struct({ go: Schema.Boolean }),
  when: ({ input }) => input.go,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})
const Idle = Transition.make({
  state: Counter,
  input: Nothing,
  when: ({ state }) => Num.lt(state.n, state.n),
  apply: ({ state }) => [Transition.set(state.n, 0)],
})
const M = Machine.make({ state: Counter, start: { n: 0 }, transitions: { Take, Idle } })

const walked = (result: Temporal.WalkResult): boolean => Temporal.WalkResult.$is('Held')(result)
const scenario = (steps: ReadonlyArray<string>) => ({
  initial: () => 0,
  steps: steps.map(name => ({ name, run: (n: number) => n })),
  holds: () => Option.none<string>(),
})

/** The status of `Take/Take` over a history whose sends of `Take` go or not. */
const indexed = (...goes: ReadonlyArray<boolean>): boolean =>
  dischargeWalkObligations(
    M,
    [Temporal.obligation({ name: 'Take/Take', shows: 'either order', over: ['Take', 'Take'] })],
    [
      {
        label: 'h',
        history: {
          _tag: 'Authored',
          format: 'test',
          mode: 'host',
          start: { n: 0 },
          entries: goes.map(go => ({
            command: { _tag: 'Sent', arm: 'Take', input: { go }, supplied: {} },
          })),
        },
      },
    ],
    true,
  ).every(({ status }) => status._tag === 'Tested' && status.passed)

// ── hosts, stores, languages ─────────────────────────────────────────────────

const Sum = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const $sum = Path.forSchema(Sum)
const program = { _tag: 'Expr', expr: Num.add($sum.a, $sum.b) } as const

/** `host`, its answer to the call `c2` left out. */
const forgets = <P>(host: Host<P>): Host<P> => ({
  id: `${host.id}/forgets`,
  runBatch: request =>
    host.runBatch(request).pipe(
      Effect.map((response): BatchResponse =>
        response._tag === 'Loaded'
          ? {
              _tag: 'Loaded',
              version: BATCH_PROTOCOL_VERSION,
              answers: response.answers.filter(({ id }) => id !== 'c2'),
            }
          : response,
      ),
    ),
})
const hosts = (change: <P>(host: Host<P>) => Host<P>): Promise<boolean> =>
  run(
    hostedLaw({
      host: change(inProcessHost()),
      referenceHost: change(inProcessHost()),
      program,
      referenceProgram: program,
      identity: 'parts',
      calls: [
        { id: 'c1', call: { _tag: 'Expr', env: { a: 1, b: 2 } } },
        { id: 'c2', call: { _tag: 'Expr', env: { a: 3, b: 4 } } },
      ],
    }).pipe(Effect.match({ onFailure: () => false, onSuccess: ({ ok }) => ok })),
  )

/** A store of one row that runs one transaction at a time; `children` says whether it has any to list. */
const store = (children: boolean): StoreAdapter => {
  let balance = 0
  let rows: Array<{ readonly id: string; readonly balance: number }> = []
  let last: Promise<unknown> = Promise.resolve()
  const read = async () => ({ id: 'p1', balance })
  const write = async (_id: string, next: number) => {
    balance = next
  }
  return {
    seed: async ({ parent }) => {
      balance = parent.balance
      rows = []
    },
    connect: async () => ({
      read,
      write,
      transaction: body => {
        const mine = last.then(() =>
          body({
            read,
            write,
            ...(children
              ? {
                  listChildren: async () => rows,
                  addChild: async (row: { readonly id: string; readonly balance: number }) => {
                    rows = [...rows, row]
                  },
                }
              : {}),
          }),
        )
        last = mine.catch(() => undefined)
        return mine
      },
    }),
  }
}
const stored = async (children: boolean): Promise<boolean> =>
  (
    await checkStore(
      {
        name: 'parts',
        isolation: 'serializable',
        isolates: 'transaction',
        parentRowLock: true,
      },
      store(children),
    )
  ).passed

const Lang = Language.make({
  n: {
    neg: Operation.define({
      id: 'parts.neg',
      version: 1,
      args: [Schema.Int],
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
const spoken = async (...cases: ReadonlyArray<ReadonlyArray<{ readonly n: number }>>) =>
  (
    await run(
      Syntax.testLanguage({
        language: Lang,
        foreign,
        cases: cases.map((samples, index) =>
          Syntax.testCase({
            name: `case ${index}`,
            env: { n: Schema.Int },
            result: Schema.NullOr(Schema.Int),
            expr: Expr.in({ n: Schema.Int }, ({ n }) => Lang.families.n.neg(n)),
            samples,
          }),
        ),
      }),
    )
  ).passed

export const claimCheckers: Readonly<Record<string, ClaimChecker>> = {
  attestClaims: {
    exports: ['build.attestClaims'],
    files: ['ops/lawEquations.ts', 'ops/lawsForeign.ts'],
    holds: () =>
      attested(
        Monotone.descriptor,
        Operation.implement(Monotone, (a, b) => a - b),
        {
          monotone: [
            [[1, 0], 0, 5],
            [[1, 0], 1, 5],
          ],
        },
      ),
    hidden: {
      // `a + b` rises in its second argument, which is claimed to fall.
      'the second argument of a monotone claim, which is false': () =>
        attested(
          Monotone.descriptor,
          Operation.implement(Monotone, (a, b) => a + b),
          { monotone: [[[1, 0], 0, 5]] },
        ),
      // `op(a, 0)` is 0, not `a`.
      'the right side of an identity, which is false': () =>
        attested(
          Unit.descriptor,
          Operation.implement(Unit, (_a, b) => b),
          { identity: [[null, 5]] },
        ),
      // Both orders of `[2, 2]` are one call.
      'a commutative claim over equal arguments, which is false': () =>
        attested(
          Swaps.descriptor,
          Operation.implement(Swaps, (a, b) => a - b),
          { commutative: [[2, 2]] },
        ),
    },
  },
  checkOperation: {
    exports: ['conformance.checkOperation'],
    files: ['operationChecks.ts'],
    holds: () =>
      Conformance.checkOperation(
        Bounded,
        Operation.implementations(
          'parts',
          Operation.implement(Bounded, (a, b) => a - b),
        ),
      ).ok,
    hidden: {
      'an argument its Schema gives one value': () =>
        Conformance.checkOperation(
          OverConstant,
          Operation.implementations(
            'parts',
            Operation.implement(OverConstant, a => a),
          ),
        ).ok,
    },
  },
  checkProperties: {
    exports: ['conformance.checkProperties', 'conformance.checkAllProperties'],
    files: ['propertyChecks.ts'],
    holds: () =>
      Conformance.checkProperties(
        coreOps['num.sub'],
        { monotone: ['up', 'down'], identity: { value: 0, side: 'right' } },
        { arity: 2, resolve: id => coreOps[id] },
      ).ok,
    hidden: {
      // It answers only where its second operand is 0, so that operand is never moved.
      'the second argument of a monotone claim': () =>
        Conformance.checkProperties(
          { ...coreOps['num.add'], evaluate: ([a, b]) => (b === 0 ? a : refused) },
          { monotone: ['up', 'down'] },
          { arity: 2, resolve: id => coreOps[id] },
        ).ok,
    },
  },
  checkFoldProperties: {
    exports: ['conformance.checkFoldProperties', 'conformance.checkAllFoldProperties'],
    files: ['foldChecks.ts'],
    holds: () =>
      Conformance.checkFoldProperties(folds.countDistinct, foldProperties.countDistinct).ok,
    hidden: {},
  },
  checkWriteProperties: {
    exports: ['conformance.checkWriteProperties', 'conformance.checkAllWriteProperties'],
    files: ['writeChecks.ts'],
    holds: () => Conformance.checkWriteProperties('set', writeProperties.set).ok,
    hidden: {},
  },
  checkMachineMigration: {
    exports: ['conformance.checkMachineMigration'],
    files: ['conformanceMigration.ts'],
    holds: () => migrated([[Step, true]]),
    hidden: {
      'no arm that claims to commute': () => migrated([[Step, false]]),
      'an arm no case of which both routes accept': () =>
        migrated([
          [Step, true],
          [Refuses, true],
        ]),
    },
  },
  checkOpSoundness: {
    exports: ['conformance.checkOpSoundness', 'conformance.checkAllOps'],
    files: ['conformance.ts', 'conformanceSamples.ts'],
    holds: () => Conformance.checkOpSoundness(coreOps['bool.not']).ok,
    hidden: {},
  },
  checkOpLowerings: {
    exports: ['conformance.checkOpLowerings', 'conformance.checkAllLowerings'],
    files: ['conformanceLowerings.ts', 'conformanceSamples.ts'],
    holds: async () =>
      (
        await Conformance.checkOpLowerings(coreOps['bool.and'], {
          sql: [sqliteRunner],
          solver: await solver(),
          samples: 4,
        })
      ).ok,
    hidden: {
      'a solver that decides nothing beside a database that answers': async () =>
        (
          await Conformance.checkOpLowerings(coreOps['num.add'], {
            sql: [sqliteRunner],
            solver: undecided,
            samples: 4,
          })
        ).ok,
    },
  },
  checkResidualizeSoundness: {
    exports: ['conformance.checkResidualizeSoundness'],
    files: ['conformance.ts'],
    holds: () =>
      Conformance.checkResidualizeSoundness(Num.add($sum.a, $sum.b), Sum, () => ({}), {
        samples: 5,
      }).ok,
    hidden: {},
  },
  calibrateLawRuns: {
    exports: ['conformance.calibrateLawRuns'],
    files: ['mutantCalibrate.ts'],
    unsettled: 'a caught mutant is a law broken by a counterexample, which needs no count',
    holds: () => calibrated(['drop-ensures'], ['const-bool']),
    hidden: {
      'every mutant, each excused': () => calibrated(['drop-ensures', 'const-bool'], []),
    },
  },
  'Law.same': {
    exports: ['laws.same', 'laws.sound', 'laws.runs', 'laws.prints'],
    files: ['passes/laws.ts'],
    holds: () =>
      lawful([
        { input: 1, envs: [2] },
        { input: 2, envs: [2] },
      ]),
    hidden: {
      'a case given no environment': () =>
        lawful([
          { input: 1, envs: [2] },
          { input: 2, envs: [] },
        ]),
    },
  },
  'Law.trace': {
    exports: ['laws.trace'],
    files: ['passes/laws.ts'],
    holds: () => traced(1),
    hidden: { 'a pass the run stopped before': () => traced(-1) },
  },
  'Pairs.walkPair': {
    exports: ['pairs.walkPair', 'pairs.settle'],
    files: ['pairs.ts'],
    holds: () => walked(Pairs.walkPair(M, [M.transitions.Take, M.transitions.Take])),
    hidden: {
      'one of two steps of one transition': () =>
        // Seed 1 draws one step that goes and one that does not.
        walked(Pairs.walkPair(M, [M.transitions.Take, M.transitions.Take], { seed: 1, runs: 1 })),
    },
  },
  'Temporal.walk': {
    exports: ['temporal.walk', 'temporal.walkEffect', 'temporal.walkAsync', 'temporal.discharge'],
    files: ['temporalWalk.ts', 'temporalDischarge.ts'],
    holds: () => walked(Temporal.walk(scenario(['a', 'b']))),
    hidden: { 'a scenario with no steps': () => walked(Temporal.walk(scenario([]))) },
  },
  dischargeWalkObligations: {
    exports: [],
    files: ['toolingVerifyWitness.ts'],
    holds: () => indexed(true, true),
    hidden: { 'one of two sends of one transition': () => indexed(true, false) },
  },
  hostedLaw: {
    exports: [],
    files: ['hostLaw.ts'],
    holds: () => hosts(host => host),
    hidden: { 'a call neither host answered': () => hosts(forgets) },
  },
  checkStore: {
    exports: ['store.checkStore', 'store.checkStoreEffect'],
    files: ['storeCheck.ts'],
    holds: () => stored(true),
    hidden: { 'the parent race of a store that lists no children': () => stored(false) },
  },
  testLanguage: {
    exports: ['syntax.testLanguage'],
    files: ['syntax.ts'],
    holds: () => spoken([{ n: 1 }], [{ n: 2 }]),
    hidden: { 'a case with no samples beside one with some': () => spoken([{ n: 1 }], []) },
  },
}
