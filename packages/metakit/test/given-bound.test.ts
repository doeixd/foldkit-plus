import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Cause, Effect, Exit, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { coreOps } from '../src/build.js'
import * as Change from '../src/change.js'
import * as Conformance from '../src/conformance.js'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import { givenBound, givenMillis } from '../src/givenBound.js'
import * as History from '../src/history.js'
import * as HostBatch from '../src/hostBatch.js'
import { jsHost, jsHostSupportReport } from '../src/hostJs.js'
import { decodeWireValue, encodeWireValue, wireValueSchema } from '../src/hostWire.js'
import * as Journal from '../src/journal.js'
import * as Kit from '../src/kit.js'
import { safeIntK3 } from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import { mutantsOfNode } from '../src/mutantExpr.js'
import { mutantsOfMachine } from '../src/mutantMachine.js'
import { mutantsOfTransition } from '../src/mutantTransition.js'
import * as Operation from '../src/operation.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import * as Tooling from '../src/tooling.js'
import { verify } from '../src/toolingVerify.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const State = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const state = Path.from(State)
const sum = Num.add(Num.mul(state.a, state.b), 1)
const contract = Transition.contract({ state: State, input: Schema.Struct({}) })
  .requires(({ state }) => Ord.gt(state.a, 3))
  .ensures(({ state, next }) => Eq.is(next.a, Num.add(state.b, 1)))
const step = contract.implement({
  apply: ({ state }) => [Transition.set(state.a, Num.add(state.b, 1))],
})
const machine = Machine.make({ state: State, start: { a: 0, b: 0 }, transitions: { Step: step } })
const moved = Migration.machine({
  from: machine,
  to: machine,
  state: Migration.make({
    from: State,
    to: State,
    transform: ({ from }) => Rec.make(State, { a: from.a, b: from.b }),
  }),
  commands: ({ from }) => [Migration.retire(from.Step, 'gone')],
})
const addOne = Fn.make({ n: Schema.Int }, ({ n }) => Num.add(n, 1)).returns(Schema.Int)
const derived = Operation.derived({
  id: 'given-bound/add-one',
  version: 1,
  definition: addOne,
  args: p => [p.n],
})
const artifact = Effect.runSync(Artifact.encodeExpr(sum))
const bundled = { env: { state: State }, profile: safeIntK3 }
const overState = Expr.in({ state: State }, ({ state }) => Num.add(state.a, 1))
const bundle = Effect.runSync(Artifact.encodeExprBundle(overState, bundled))
const refs = Kit.refs('GivenBound', { machine })
const entries = [Tooling.Definition.machine(refs.machine)]
const request = {
  version: HostBatch.BATCH_PROTOCOL_VERSION,
  identity: 'i',
  program: 'p',
  calls: [],
}
const response: HostBatch.BatchResponse = {
  _tag: 'Unloadable',
  version: HostBatch.BATCH_PROTOCOL_VERSION,
  reasons: [{ code: 'malformed-request', detail: 'x' }],
}
const solver: Prove.SolverBackend = {
  name: 'stub',
  encoding: 'none',
  solve: () => Effect.succeed(Prove.SolverAnswer.Unsat()),
}

/** One option of the public API that bounds something: the call that is given `value` for it. */
type Ask = (value: number) => unknown

const perLimit = (
  what: string,
  ask: (limits: Partial<Artifact.ArtifactLimits>) => unknown,
): Record<string, Ask> => ({
  [`${what}: limits.maxDepth`]: value => ask({ maxDepth: value }),
  [`${what}: limits.maxNodes`]: value => ask({ maxNodes: value }),
  [`${what}: limits.maxStringLength`]: value => ask({ maxStringLength: value }),
})

const perTextLimit = (
  what: string,
  ask: (limits: History.DecodeOptions) => unknown,
): Record<string, Ask> => ({
  [`${what}: maxBytes`]: value => ask({ maxBytes: value, maxDepth: 64 }),
  [`${what}: maxDepth`]: value => ask({ maxBytes: 1000, maxDepth: value }),
})

/** Every option that asks `givenBound`, under the name its error gives. */
const ASKED: Record<string, Ask> = {
  ...perLimit('Artifact.encodeExpr', limits => Artifact.encodeExpr(sum, { limits })),
  ...perLimit('Artifact.fingerprint', limits => Artifact.fingerprint(sum, { limits })),
  ...perLimit('Artifact.decodeExpr', limits =>
    Artifact.decodeExpr(artifact, {
      env: { a: Schema.Int, b: Schema.Int },
      result: Schema.Int,
      limits,
    }),
  ),
  ...perLimit('Artifact.decodeForSchema', limits =>
    Artifact.decodeForSchema(artifact, { schema: State, result: Schema.Int, limits }),
  ),
  ...perLimit('Artifact.decodeValue', limits =>
    Artifact.decodeValue({ a: 1, b: 2 }, { schema: State, limits }),
  ),
  ...perLimit('Artifact.encodeExprBundle', limits =>
    Artifact.encodeExprBundle(overState, {
      ...bundled,
      profile: { ...safeIntK3, limits: { ...safeIntK3.limits, ...limits } },
    }),
  ),
  ...perLimit('Artifact.decodeBundle', limits =>
    Artifact.decodeBundle(bundle, {
      ...bundled,
      profile: { ...safeIntK3, limits: { ...safeIntK3.limits, ...limits } },
    }),
  ),
  ...perTextLimit('History.decode', limits => History.decode(machine, '[]', limits)),
  ...perTextLimit('Journal.restore', limits => Journal.restore('[]', limits)),
  ...perTextLimit('Journal.decodePending', limits => Journal.decodePending(machine, '[]', limits)),
  ...perLimit('encodeWireValue', limits => encodeWireValue([['x']], limits)),
  ...perLimit('decodeWireValue', limits => decodeWireValue([['x']], limits)),
  ...perLimit('wireValueSchema', limits => wireValueSchema(limits)),
  ...perLimit('BatchRequestSchema', limits => HostBatch.BatchRequestSchema(Schema.String, limits)),
  ...perLimit('batchResponseSchema', limits => HostBatch.batchResponseSchema(limits)),
  ...perLimit('encodeBatchRequest', limits =>
    HostBatch.encodeBatchRequest(Schema.String, request, limits),
  ),
  ...perLimit('decodeBatchRequest', limits =>
    HostBatch.decodeBatchRequest(Schema.String, request, limits),
  ),
  ...perLimit('encodeBatchResponse', limits => HostBatch.encodeBatchResponse(response, limits)),
  ...perLimit('decodeBatchResponse', limits => HostBatch.decodeBatchResponse(response, limits)),
  ...perLimit('jsHost', limits => jsHost({ limits })),
  ...perLimit('jsHost profile', limits =>
    jsHost({ profile: { ...safeIntK3, limits: { ...safeIntK3.limits, ...limits } } }),
  ),
  ...perLimit('jsHostSupportReport', limits => jsHostSupportReport({ limits })),
  'Fn.iterate: maxNodes': maxNodes => Fn.iterate(addOne, 1, { maxNodes }),
  'Operation.expandDerived: maxNodes': maxNodes =>
    Operation.expandDerived(sum, [derived], { maxNodes }),
  'mutantsOfNode: maxMutants': maxMutants => mutantsOfNode(Path.nodeOf(sum), { maxMutants }),
  'mutantsOfNode: maxDepth': maxDepth => mutantsOfNode(Path.nodeOf(sum), { maxDepth }),
  'mutantsOfTransition: maxMutants': maxMutants => mutantsOfTransition(step, { maxMutants }),
  'mutantsOfTransition: maxDepth': maxDepth => mutantsOfTransition(step, { maxDepth }),
  'mutantsOfMachine: maxMutants': maxMutants => mutantsOfMachine(machine, { maxMutants }),
  'mutantsOfMachine: maxDepth': maxDepth => mutantsOfMachine(machine, { maxDepth }),
  'checkExprMutants: prove.maxProofs': maxProofs =>
    Conformance.checkExprMutants(State, sum, { envs: [], maxMutants: 0, prove: { maxProofs } }),
  'checkExprMutants: prove.timeoutMs': timeoutMs =>
    Conformance.checkExprMutants(State, sum, { envs: [], maxMutants: 0, prove: { timeoutMs } }),
  'checkTransitionMutants: prove.maxProofs': maxProofs =>
    Conformance.checkTransitionMutants(State, step, {
      cases: [],
      maxMutants: 0,
      prove: { maxProofs },
    }),
  'checkTransitionMutants: prove.timeoutMs': timeoutMs =>
    Conformance.checkTransitionMutants(State, step, {
      cases: [],
      maxMutants: 0,
      prove: { timeoutMs },
    }),
  'checkMachineMutants: prove.maxProofs': maxProofs =>
    Conformance.checkMachineMutants(machine, {
      histories: [],
      maxMutants: 0,
      prove: { maxProofs },
    }),
  'checkMachineMutants: prove.timeoutMs': timeoutMs =>
    Conformance.checkMachineMutants(machine, {
      histories: [],
      maxMutants: 0,
      prove: { timeoutMs },
    }),
  'Change.plans: budget.questions': questions =>
    Change.plans({ transitions: [step], values: [state.a] }, { budget: { questions } }),
  'Change.plans: budget.millis': millis =>
    Change.plans({ transitions: [step], values: [state.a] }, { budget: { millis } }),
  'checkMachineMigration: samples': samples =>
    Conformance.checkMachineMigration(moved, { samples }),
  'checkOpLowerings: samples': samples =>
    Conformance.checkOpLowerings(coreOps['num.add'], { samples, solver }),
  'checkOpLowerings: timeoutMs': timeoutMs =>
    Conformance.checkOpLowerings(coreOps['num.add'], { samples: 1, timeoutMs, solver }),
  'Prove.invariant: timeoutMs': timeoutMs =>
    Prove.invariant(State, Eq.is(state.a, state.a), { timeoutMs }),
  'Prove.transition: timeoutMs': timeoutMs => Prove.transition(State, step, { timeoutMs }),
  'Prove.machine: timeoutMs': timeoutMs => Prove.machine(machine, { timeoutMs }),
  'Prove.fn: timeoutMs': timeoutMs => Prove.fn(addOne, { timeoutMs }),
  'Prove.implies: timeoutMs': timeoutMs =>
    Prove.implies(State, Ord.gt(state.a, 3), Ord.gt(state.a, 2), { timeoutMs }),
  'Prove.direction: timeoutMs': timeoutMs =>
    Prove.direction(State, Ord.gt(state.a, 3), Ord.gt(state.a, 2), { timeoutMs }),
  'Prove.implements: timeoutMs': timeoutMs => Prove.implements(contract, step, { timeoutMs }),
  'Prove.diffDirection: timeoutMs': timeoutMs =>
    Prove.diffDirection(entries, entries, { timeoutMs }),
  'Prove.diffDirection: totalTimeoutMs': totalTimeoutMs =>
    Prove.diffDirection(entries, entries, { totalTimeoutMs }),
  'Tooling verify: timeoutMs': timeoutMs =>
    Effect.flatMap(Tooling.makeIndex(entries), index => verify(index, { timeoutMs })),
  'Tooling verify: totalTimeoutMs': totalTimeoutMs =>
    Effect.flatMap(Tooling.makeIndex(entries), index => verify(index, { totalTimeoutMs })),
}

/** What the call came to: the defect it gave, or `undefined` where it answered or refused. */
const defectOf = async (ask: Ask, value: number): Promise<unknown> => {
  let answer: unknown
  try {
    answer = await ask(value)
  } catch (thrown) {
    return thrown
  }
  if (!Effect.isEffect(answer)) return undefined
  // cast: no Effect of the table needs a service that has no default.
  const exit = await Effect.runPromiseExit(answer as Effect.Effect<unknown, unknown>)
  return Exit.isFailure(exit) && Cause.hasDies(exit.cause) ? Cause.squash(exit.cause) : undefined
}

// Past `NaN` and text every comparison is false. A time may have a fraction, a count may not.
const COUNT = {
  wanted: 'a whole number',
  bad: [NaN, -1, 1.5, -Infinity, 2 ** 53, JSON.parse('"7"')],
  good: [0, 3000, Infinity],
}
const TIME = {
  wanted: 'a number of milliseconds',
  bad: [NaN, -1, -Infinity, JSON.parse('"7"')],
  good: [0, 0.5, 3000, Infinity],
}
const kindOf = (option: string): { wanted: string; bad: Array<number>; good: Array<number> } =>
  /timeoutMs$|millis$/i.test(option) ? TIME : COUNT

describe('a limit or budget a caller gives', () => {
  it.each(Object.entries(ASKED))('%s refuses a value that bounds nothing', async (name, ask) => {
    const option = name.slice(name.indexOf(': ') + 2)
    const { bad, wanted } = kindOf(option)
    for (const value of bad) {
      expect(await defectOf(ask, value), `${name} given ${value}`).toMatchObject({
        message: expect.stringMatching(
          new RegExp(`${option} must be ${wanted} of 0 or more, or Infinity, got `),
        ),
      })
    }
  })

  it.each(Object.entries(ASKED))('%s takes 0, more and Infinity', async (name, ask) => {
    for (const value of kindOf(name).good) {
      const defect = await defectOf(ask, value)
      // A term within a limit of 0 is refused as one past any other limit is.
      if (value === 0 && defect instanceof RangeError)
        expect(defect.message).toMatch(/exceeded budget of 0 nodes/)
      else expect(defect, `${name} given ${value}`).toBeUndefined()
    }
  })

  it('gives a defect of the Effect, not a throw, where the API returns an Effect', () => {
    const built = Object.entries(ASKED).filter(([, ask]) => Effect.isEffect(ask(3000)))
    expect(built.length).toBeGreaterThan(30)
    for (const [name, ask] of built) expect(Effect.isEffect(ask(NaN)), name).toBe(true)
  })

  it('gives the solver as long as it needs where a proof has no timeout', async () => {
    // Too hard for the checks before the solver: 391 is 17 times 23.
    const factored = Bool.and(
      Eq.is(Num.mul(state.a, state.b), 391),
      Bool.and(Ord.gt(state.a, 1), Ord.lt(state.a, 20)),
    )
    const verdict = await Effect.runPromise(
      Prove.invariant(State, Bool.not(factored), { timeoutMs: Infinity }),
    )
    expect(Verdict.isFalse(verdict)).toBe(true)
  }, 30_000)

  it('says what it was given, but not a text', () => {
    expect(() => givenBound('x', -1)).toThrow('got -1')
    expect(() => givenBound('x', JSON.parse('"secret"'))).toThrow('got a string')
    expect(() => givenMillis('x', JSON.parse('"secret"'))).toThrow('got a string')
  })
})

/**
 * Every optional number an option record of `src` names. A new one is put in
 * the list that says how a value that bounds nothing meets it.
 */
const OPTIONAL_NUMBERS: Record<string, ReadonlyArray<string>> = {
  'asks givenBound or givenMillis': [
    'changeStep.ts millis',
    'changeStep.ts questions',
    'conformanceLowerings.ts samples',
    'conformanceMigration.ts samples',
    'conformanceLowerings.ts timeoutMs',
    'fnCombinators.ts maxNodes',
    'mutantKinds.ts maxDepth',
    'mutantKinds.ts maxMutants',
    'mutantReport.ts maxProofs',
    'mutantReport.ts timeoutMs',
    'operationDerived.ts maxNodes',
    'prove.ts timeoutMs',
    'prove/diffDirection.ts totalTimeoutMs',
    'prove/evidence.ts timeoutMs',
    'prove/solve.ts timeoutMs',
    'toolingVerify.ts timeoutMs',
    'toolingVerify.ts totalTimeoutMs',
  ],
  // A count that must end, or a decimal scale: `Infinity` is refused too.
  'has a check of its own that throws': [
    'conformance.ts samples',
    'conformanceValues.ts count',
    'conformanceValues.ts maxDiscards',
    'conformanceValues.ts size',
    'domain/decimal.ts scale',
    'domain/id.ts maxLength',
    'domain/id.ts minLength',
    'domain/money.ts scale',
    'journalReplay.ts upTo',
    'keptMake.ts limit',
    'pairs.ts checks',
    'pairs.ts runs',
    'temporalDiagnose.ts maxFields',
    'temporalDiagnose.ts maxObservedPairs',
    'temporalDiagnose.ts maxObservedValues',
    'temporalDiagnose.ts maxPathDepth',
    'temporalExploreTypes.ts finiteCap',
    'temporalExploreTypes.ts maxDeadEnds',
    'temporalExploreTypes.ts maxDepth',
    'temporalExploreTypes.ts maxInputsPerArm',
    'temporalExploreTypes.ts maxStarts',
    'temporalExploreTypes.ts maxStates',
    'temporalExploreTypes.ts maxSteps',
    'temporalGenerate.ts maxLength',
    'temporalGenerate.ts refusedRatio',
    'temporalGenerate.ts scenarios',
    'temporalShrink.ts maxShrinkSteps',
    'temporalWalk.ts runs',
  ],
  // No run, and no declined call, is ever enough for what was claimed.
  'fails the report': ['hostLaw.ts maxDeclined', 'storeCheck.ts runs'],
  // The most parameters a database binds: no database binds without end, so `Infinity` is
  // refused too. `list-parameter.test.ts` of metakit-drizzle gives every door each bad value.
  'refused by name in the Result of the statement': [
    'sqlBinding.ts parameterLimit',
    'sqlText.ts parameterLimit',
  ],
  'bounds nothing: a seed, a position, a revision, a layout, a fact of a column type': [
    'compileNode.ts arity',
    'conformance.ts seed',
    'conformanceLowerings.ts seed',
    'conformanceMigration.ts seed',
    'conformanceValues.ts seed',
    'historyEncode.ts space',
    'historyTypes.ts entry',
    'journalCodec.ts space',
    'journalPending.ts space',
    'journalRedactNormalize.ts from',
    'journalTake.ts expectedRevision',
    'journalVerify.ts fromSegment',
    'journalVisibleCore.ts baseRevision',
    'keptDelta.ts at',
    'loweredObservedTable.ts from',
    'mutantKinds.ts seed',
    'operationChecks.ts seed',
    'pairs.ts seed',
    'prove/solve.ts spentMs',
    'sqlColumns.ts exactTo',
    'syntaxDual.ts self',
    'temporalExploreTypes.ts seed',
    'temporalWalk.ts seed',
    'toolingDefinitions.ts endColumn',
    'toolingDefinitions.ts endLine',
  ],
}

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

it('every optional number of an option record is on a list', () => {
  const found = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts'))
    .flatMap(file =>
      Array.from(
        readFileSync(SRC + file, 'utf8').matchAll(/readonly (\w+)\?: number\b/g),
        match => `${file.replaceAll('\\', '/')} ${match[1]}`,
      ),
    )
  expect(Array.from(new Set(found)).sort()).toEqual(Object.values(OPTIONAL_NUMBERS).flat().sort())
})
