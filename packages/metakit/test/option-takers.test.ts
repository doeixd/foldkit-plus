/**
 * Every published function that takes a table of implementations or a rewrite
 * policy meets one this copy of MetaKit did not make, and one behind a getter.
 * It refuses each by name, wherever the call hands it over, and runs nothing
 * of it; and it answers for a made one. Where they are options it reads each
 * once, when it is called, and takes one that the options inherit, or that
 * throws when it is asked for, for a mistake, not for none; and what it does not read there is none of its business.
 *
 * The functions are the ones the checker finds either type in the parameters
 * of (`publishedTakers`). A new one is in no row here and fails the first test
 * until it has a call, or a reason to need none.
 */
import { BigDecimal, Cause, Effect, Exit, Layer, Option, Result, Schema } from 'effect'
import { inspect } from 'node:util'
import { beforeEach, describe, expect, it } from 'vitest'
import { Abstract } from '../src/abstract.js'
import * as Build from '../src/build.js'
import * as Conformance from '../src/conformance.js'
import { Decimal, Domain, Money } from '../src/domain.js'
import * as Fn from '../src/fn.js'
import * as History from '../src/history.js'
import {
  Arr,
  Expr,
  foldPropertiesOf,
  Node,
  Num,
  Ord,
  Path,
  Rec,
  reduceProperties,
  Transition,
} from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import * as Journal from '../src/journal.js'
import * as Visible from '../src/journalVisible.js'
import * as Kept from '../src/kept.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import { lowerings } from '../src/operationSql.js'
import * as Pairs from '../src/pairs.js'
import { pairKeys } from '../src/pairsEvidence.js'
import * as Policy from '../src/policy.js'
import * as Prove from '../src/prove.js'
import { inProcessHost, type InProcessProgram } from '../src/hostBatch.js'
import { specializingFront } from '../src/passes/specialize.js'
import { run as runFront } from '../src/passes/front.js'
import * as Relation from '../src/relation.js'
import * as SqlStored from '../src/sqlStored.js'
import * as Artifact from '../src/artifact.js'
import * as Sql from '../src/sql.js'
import * as Syntax from '../src/syntax.js'
import * as Temporal from '../src/temporal.js'
import { NodeKey } from '../src/term.js'
import { declarationFaults } from './support/declarationFaults.js'
import { publishedTakers } from './support/publishedTakers.js'
import { Text } from './support/textWriter.js'

let ran = 0
const run = () => {
  ran += 1
  return Option.some({ value: true })
}
beforeEach(() => {
  ran = 0
})

const Larger = Operation.define({
  id: 'takers.larger',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: {
    commutative: true,
    associative: true,
    total: true,
    identity: { value: 0, side: 'both' },
  },
})
const larger = Larger.descriptor
const table = Operation.implementations(
  'made',
  Operation.implement(Larger, (a, b) => Math.max(a, b)),
)
const { trusted } = Expr.RewritePolicy
/** Made as well, and never the one a call was given: a run of it is counted. */
const otherTable = Operation.implementations(
  'another',
  Operation.implement(Larger, () => {
    ran += 1
    return 99
  }),
)
const otherPolicy = Expr.RewritePolicy.verified([])
const handTable: Node.ForeignImplementations = {
  ...table,
  'takers.larger@1': { ...table['takers.larger@1'], run, call: run },
}
const handPolicy: Expr.ForeignRewritePolicy = {
  ...trusted,
  applies: () => run() !== undefined,
  rewrite: run,
  callCannotRefuse: () => run() !== undefined,
}

const State = Schema.Struct({ n: Schema.Int, all: Schema.Array(Schema.Int) })
const state = { n: 1, all: [1, 2] }
const $ = Path.from(State)
const term = Larger($.n, 2)
const test = Ord.gt(term, 0)
const reduced = Arr.reduce($.all, Larger, each => each)
const Given = Schema.Struct({ by: Schema.Int })
const input = { by: 2 }
const add = Transition.make({
  state: State,
  input: Given,
  when: ({ state: s, input: given }) => Ord.gt(Larger(s.n, given.by), 0),
  apply: ({ state: s, input: given }) => [Transition.combine(s.n, Larger, given.by)],
})
const machine = Machine.make({ state: State, transitions: { Add: add } })
const Counted = Schema.Struct({ id: Schema.Int, n: Schema.Int })
const Listed = Schema.Struct({ rows: Arr.keyed(Counted, each => each.id) })
const listed = { rows: Keyed.make(Listed.fields.rows, [{ id: 2, n: 1 }]) }
/** Its key is a custom call, which the observer evaluates again to find the row. */
const bump = Transition.make({
  state: Listed,
  input: Given,
  apply: ({ state: s, input: given }) => [
    Transition.patch(s.rows, Larger(given.by, 0), () => ({ n: 5 })),
  ],
})
const Staged = Schema.Struct({ stage: Schema.Literals(['Open', 'Closed']) })
const { from: leaving, phase } = Machine.phases(Staged, row => row.stage)
const phased = Machine.make({
  state: Staged,
  transitions: { Close: leaving(phase.Open).to(phase.Closed) },
})
const message = { _tag: 'Add', input } as const
const policy = Policy.make({
  row: State,
  principal: State,
  rules: ({ row }) => ({ Read: Ord.gt(Larger(row.n, 1), 0), Write: Ord.gt(Larger(row.n, 2), 0) }),
})
const held = { row: state, principal: state }
const One = Schema.Struct({ n: Schema.Int })
const up = Migration.make({
  from: One,
  to: One,
  transform: ({ from }) => Rec.make(One, { n: Larger(from.n, 1) }),
})
const both = Migration.reversible({ up, down: up })
const one = { n: 1 }
const bigger = Fn.make({ a: Schema.Int }, ({ a }) => Larger(a, 1))
  .returns(Schema.Int)
  .where(({ a }) => Ord.gt(Larger(a, 1), 0))
  .ensures(({ params, result }) => Ord.gte(result, Larger(params.a, 1)))
const across = Migration.machine({
  from: machine,
  to: machine,
  state: Migration.make({
    from: State,
    to: State,
    transform: ({ from }) => Rec.make(State, { n: Larger(from.n, 1), all: from.all }),
  }),
  commands: ({ from, to }) => [
    Migration.upcast(from.Add, to.Add, {
      input: ({ input: given }) => Rec.make(Given, { by: given.by }),
    }),
  ],
})
const recording = Result.getOrThrow(History.recording(machine, state))
const recorded = await Effect.runPromise(History.finish(recording))
const visible = Visible.make(machine, state)
const sent = { _tag: 'Sent', arm: 'Add', input, supplied: {} } as const
const intent = { id: 'a', command: sent }
const pending = Result.getOrThrow(Visible.enqueue(visible, intent, { foreign: table }))
const stream = Journal.stream('takers')
const reducedNode = Path.nodeOf(reduced)
if (!Node.$is('Rows')(reducedNode)) throw new Error('a reduce is a fold')
const spec = Kept.reduce(State, Larger, row => row.n, table, { rewritePolicy: trusted })
/** What holds a kept reduce fold, each with `given` for the one it was made with. */
const alike = Relation.define({
  name: 'takers.alike',
  parent: State,
  child: State,
  parentKey: each => each.n,
  foreignKey: each => each.n,
})
const Parents = Arr.keyed(State, each => each.n)
const entries: ReadonlyArray<readonly [number, typeof State.Type]> = [[1, state]]
const grouped = (given: typeof spec) => Kept.group(State, each => each.n, given)
const joined = (given: typeof spec) => Kept.join(alike, given)
const piped = (given: typeof spec) =>
  Kept.pipeFold(
    Kept.pipe(
      Parents,
      Kept.filter(State, each => Ord.gt(each.n, 0)),
    ),
    given,
  )
/** The state of a made fold, holding `given` where a step or a read asks it. */
const steppedFold = (given: typeof spec) => {
  const made = Kept.initFold(spec, entries, {})
  if (made._tag !== 'Reduce') throw new Error('a kept reduce has the state of one')
  return { ...made, spec: given }
}
const steppedPipe = (given: typeof spec) => {
  const made = Kept.initPipeline(piped(spec), entries)
  if (made.fold?._tag !== 'Reduce') throw new Error('its fold is a reduce')
  // cast: a state a caller wrote, whose fold is of the rows of the pipeline
  return { ...made, fold: { ...made.fold, spec: given } as typeof made.fold }
}
const added2: typeof State.Type = { n: 2, all: [2] }
const fresh = [Kept.addedDelta(2, added2)]

const inJournal = <A, E>(use: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.provideServiceEffect(
    Effect.andThen(Journal.open(stream, machine, state), use),
    Journal.JournalStore,
    Journal.makeMemoryStore,
  )

const supplying = Migration.machine({
  from: machine,
  to: machine,
  state: Migration.make({
    from: State,
    to: State,
    supplied: Given.fields,
    transform: ({ from, supplied }) => Rec.make(State, { n: supplied.by, all: from.all }),
  }),
  commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
})
const readLog = Effect.flatMap(Journal.JournalStore, store => store.read(stream))
const crossed = await Effect.runPromise(
  inJournal(Effect.andThen(Journal.migrate(stream, across, { foreign: table }), readLog)),
)
const suppliedLog = await Effect.runPromise(
  inJournal(Effect.andThen(Journal.migrate(stream, supplying, { supplied: { by: 5 } }), readLog)),
)

const start = { _tag: 'Sent', arm: 'Add', input, supplied: {} } as const
const bounds = { seed: 1, bounds: {}, assumptions: {} }
const generated = await Effect.runPromise(
  Effect.provide(
    History.generated(machine, state, [start], bounds),
    History.foreignLayer(table, { 'takers.larger@1': Option.some('v1') }),
  ),
)

interface Claims {
  readonly implementations?: Node.ForeignImplementations
  readonly rewritePolicy?: Expr.ForeignRewritePolicy
}
interface Options extends Claims {
  readonly foreign?: Node.ForeignImplementations
}
type Key = keyof Options
/** A call that takes options, and the ones of ours it reads; and a call for each part handed over beside the others. */
interface Row {
  readonly reads?: ReadonlyArray<Key>
  readonly call?: (options: Options) => unknown
  /** What it answers for a table or a policy it refuses, where its answer has no room for a reason. */
  readonly quiet?: string
  readonly table?: (given: Node.ForeignImplementations) => unknown
  readonly policy?: (given: Expr.ForeignRewritePolicy) => unknown
  /** A call that takes both inside a fold `Kept.reduce` made. */
  readonly spec?: (given: typeof spec) => unknown
}

const reader = (call: (options: Options) => unknown, quiet?: string): Row => ({
  reads: ['foreign', 'rewritePolicy'],
  call,
  ...(quiet === undefined ? {} : { quiet }),
})
/** One that evaluates: no claim changes what it answers, so it reads the implementations and no policy. */
const runner = (call: (options: Options) => unknown, quiet?: string): Row => ({
  reads: ['foreign'],
  call,
  ...(quiet === undefined ? {} : { quiet }),
})
/** `options` as they were given, a trap, a getter and a prototype of theirs included, with `base` beside them. */
const beside = <A extends object>(base: A, options: Options): A & Options =>
  // Over an object of its own: JavaScript reads the target too, to compare it with what a trap says.
  new Proxy(
    {},
    {
      ownKeys: () => [...Reflect.ownKeys(base), ...Reflect.ownKeys(options)],
      has: (_, key) => key in base || key in options,
      get: (_, key) => Reflect.get(key in base ? base : options, key),
      getOwnPropertyDescriptor: (_, key) => {
        const found = Reflect.getOwnPropertyDescriptor(
          Object.hasOwn(base, key) ? base : options,
          key,
        )
        return found && { ...found, configurable: true }
      },
    },
  ) as A & Options // cast: the proxy answers for the keys of both
/** One that lowers: its `foreign` is how it writes each call, and no table of these. */
const lowering = (call: (options: Claims) => unknown): Row => ({
  reads: ['implementations', 'rewritePolicy'],
  call,
})
const overNodes = (
  call: (given: Node.ForeignImplementations, policy?: Expr.ForeignRewritePolicy) => unknown,
): Row => ({ table: given => call(given), policy: given => call(table, given) })

const takers: Readonly<Record<string, Row>> = {
  '/#Expr.RewritePolicy.applies': {
    table: given => Expr.RewritePolicy.applies(trusted, larger, 'total', given),
    policy: given => Expr.RewritePolicy.applies(given, larger, 'total', table),
  },
  '/#Expr.RewritePolicy.diagnose': {
    table: given => Expr.RewritePolicy.diagnose(trusted, larger, 'total', given),
    policy: given => Expr.RewritePolicy.diagnose(given, larger, 'total', table),
  },
  '/#Expr.eval': runner(o => Expr.eval(term, state, o)),
  '/#Expr.evalResult': runner(o => Expr.evalResult(term, state, o)),
  '/#Expr.explain': reader(o => Expr.explain(test, {}, o)),
  '/#Expr.holds': runner(o => Expr.holds(test, state, o), 'false'),
  '/#Expr.judge': reader(o => Expr.judge(test, {}, o)),
  '/#Expr.residualize': reader(o => Expr.residualize(term, {}, o)),
  '/#Expr.specialize': reader(o => Expr.specialize(term, {}, o)),
  '/#Transition.can': reader(o => Transition.can(add, { state }, o)),
  '/#Transition.evaluateStep': runner(o => Transition.evaluateStep(add, state, input, [{}, o])),
  '/#Transition.explain': reader(o => Transition.explain(add, { state }, o)),
  '/#Transition.refusal': reader(o => Transition.refusal(add, { state }, o), "outcome: 'unknown'"),
  '/#Transition.run': runner(o => Transition.run(add, state, input, {}, o)),
  '/#Transition.step': runner(o => Transition.step(add, state, input, {}, o)),
  '/#foldPropertiesOf': reader(o => foldPropertiesOf(reducedNode, o)),
  '/#reduceProperties': reader(o => reduceProperties(larger, o)),
  '/abstract#Abstract.checkGoal': reader(o =>
    Abstract.checkGoal(State, add, beside({ goal: Expr.lit(true) }, o)),
  ),
  '/abstract#Abstract.checkInvariant': reader(o => Abstract.checkInvariant(State, test, o)),
  '/abstract#Abstract.checkTransition': reader(o => Abstract.checkTransition(State, add, o)),
  '/artifact#pairKeys': reader(o => pairKeys(machine, Pairs.pairs(machine), o)),
  '/build#applyForeign': { table: given => Build.applyForeign(larger, [1, 2], given) },
  '/build#attestClaims': {
    table: given => Build.attestClaims(larger, given, { commutative: [[1, 2]] }),
  },
  '/build#checkReaderOptions': reader(o => Build.checkReaderOptions(o)),
  '/build#evalNode': { table: given => Build.evalNode(Path.nodeOf(term), state, given) },
  '/build#evaluateWith': {
    table: given => Build.evaluateWith(given)(Path.nodeOf(term), state, 'term'),
  },
  '/build#judgeNode': overNodes((given, by) => Build.judgeNode(Path.nodeOf(test), {}, given, by)),
  '/build#residualizeNode': overNodes((given, by) =>
    Build.residualizeNode(Path.nodeOf(term), {}, given, by),
  ),
  '/build#settleNode': overNodes((given, by) => Build.settleNode(Path.nodeOf(term), {}, given, by)),
  '/conformance#checkMachineMigration': runner(o => Conformance.checkMachineMigration(across, o)),
  '/conformance#checkOperation': {
    table: given => Conformance.checkOperation(Larger, given as typeof table),
  },
  '/conformance#lawObligations': {
    table: given => Conformance.lawObligations([Larger], [given as typeof table]),
  },
  '/conformance#residualSettled': overNodes((given, by) =>
    Conformance.residualSettled(Path.nodeOf(term), {}, given, by),
  ),
  '/conformance#residualVerdict': overNodes((given, by) =>
    Conformance.residualVerdict(Path.nodeOf(test), {}, given, by),
  ),
  '/fn#run': runner(o => Fn.run(bigger, { a: 1 }, o)),
  '/fn#runChecked': runner(o => Fn.runChecked(bigger, { a: 1 }, o)),
  '/history#crossSegment': runner(o => History.crossSegment(across, recorded, o)),
  '/history#foreignLayer': {
    table: given => Effect.scoped(Layer.build(History.foreignLayer(given, {}))),
  },
  '/history#record': runner(o => History.record(recording, message, o)),
  '/history#upcastCommand': runner(o => History.upcastCommand(across, state, sent, o)),
  '/interpreter#InterpreterBackend.step': runner(o =>
    Interpreter.makeMemoryBackend().step(add, state, input, {}, o),
  ),
  '/interpreter#layer': reader(o => Interpreter.layer(o)),
  '/interpreter#makeMemoryBackend': reader(o => Interpreter.makeMemoryBackend(o)),
  '/interpreter#memoryBackend.rebind': runner(o =>
    // cast: `foreign` is what each call gives
    Interpreter.memoryBackend.rebind?.(o as { readonly foreign: Node.ForeignImplementations }),
  ),
  '/interpreter#memoryBackend.step': runner(o =>
    Interpreter.memoryBackend.step(add, state, input, {}, o),
  ),
  '/interpreter#run': reader(o => Interpreter.run(add, state, input, {}, o)),
  '/interpreter#step': reader(o => Interpreter.step(add, state, input, {}, o)),
  '/interpreter#withForeign': {
    table: given => Effect.scoped(Layer.build(Interpreter.withForeign(given))),
  },
  '/journal#append': runner(o => inJournal(Journal.append(stream, machine, message, o))),
  '/journal#appendRaw': runner(o => inJournal(Journal.appendRaw(stream, machine, message, o))),
  '/journal#migrate': runner(o => inJournal(Journal.migrate(stream, across, o))),
  '/journal#replayAcross': runner(o => Journal.replayAcross(crossed, [across], o)),
  '/journal/visible#drop': runner(o => Visible.drop(pending, 'a', o)),
  '/journal/visible#enqueue': runner(o => Visible.enqueue(visible, intent, o)),
  '/journal/visible#make': runner(o => Visible.make(machine, state, o)),
  '/journal/visible#rebase': runner(o => Visible.rebase(visible, state, 1, o)),
  '/artifact#keptFingerprint': { spec: given => Artifact.keptFingerprint(piped(given)) },
  '/kept#classifyFold': { spec: given => Kept.classifyFold(given) },
  '/kept#classifyOperation': lowering(o => Kept.classifyOperation(Larger, o)),
  '/kept#evaluateFold': { spec: given => Kept.evaluateFold(given, [state], {}) },
  '/kept#fromExpr': lowering(o => Kept.fromExpr(reduced, o)),
  '/kept#initFold': { spec: given => Kept.initFold(given, [[1, state]], {}) },
  '/kept#classifyOperator': { spec: given => Kept.classifyOperator(grouped(given)) },
  '/kept#rescanReport': {
    spec: given => Kept.rescanReport([{ name: 'a', kind: 'fold', spec: given }]),
  },
  '/kept#evaluateJoin': { spec: given => Kept.evaluateJoin(joined(given), entries, entries) },
  '/kept#initJoin': { spec: given => Kept.initJoin(joined(given), entries, entries) },
  '/kept#stepJoin': {
    spec: given =>
      Kept.stepJoin(
        { ...Kept.initJoin(joined(spec), entries, entries), spec: joined(given) },
        fresh,
        fresh,
      ),
  },
  '/kept#evaluateOperator': {
    spec: given => Kept.evaluateOperator(Parents, grouped(given), entries),
  },
  '/kept#initOperator': { spec: given => Kept.initOperator(Parents, grouped(given), entries) },
  '/kept#stepOperator': {
    spec: given => {
      const made = Kept.initOperator(Parents, grouped(spec), entries)
      if (made._tag !== 'Group') throw new Error('a group has the state of one')
      return Kept.stepOperator({ ...made, spec: grouped(given) }, fresh)
    },
  },
  '/kept#evaluatePipeline': { spec: given => Kept.evaluatePipeline(piped(given), entries) },
  '/kept#initPipeline': { spec: given => Kept.initPipeline(piped(given), entries) },
  '/kept#snapshotPipeline': { spec: given => Kept.snapshotPipeline(piped(given), entries) },
  '/kept#pipelineOutcome': { spec: given => Kept.pipelineOutcome(steppedPipe(given)) },
  '/kept#stepPipeline': { spec: given => Kept.stepPipeline(steppedPipe(given), fresh) },
  '/kept#stepResumable': {
    spec: given => Kept.stepResumable(Kept.asResumable(steppedPipe(given)), fresh),
  },
  '/kept#readResumable': {
    spec: given =>
      Kept.readResumable(
        Kept.markUnknown({ ...Kept.initPipeline(piped(spec), entries), spec: piped(given) }),
        () => entries,
      ),
  },
  '/kept#foldOutcome': { spec: given => Kept.foldOutcome(steppedFold(given)) },
  '/kept#stepFold': { spec: given => Kept.stepFold(steppedFold(given), fresh) },
  '/kept#reduce': {
    table: given => Kept.reduce(State, Larger, row => row.n, given),
    reads: ['rewritePolicy'],
    call: o => Kept.reduce(State, Larger, row => row.n, table, o),
  },
  '/language#complete': {
    table: given => Language.complete(Language.make({ n: { Larger } }), given as typeof table),
  },
  '/language#readiness': runner(o =>
    Language.readiness(Larger(1, 2), beside({ _tag: 'js' } as const, o)),
  ),
  '/machine#affordances': reader(o => Machine.affordances(machine, state, o), "pending: [ 'Add' ]"),
  '/machine#dispatch': runner(o => Machine.dispatch(machine, state, message, o)),
  '/machine#dispatchClient': runner(o => Machine.dispatchClient(machine, state, message, o)),
  '/machine#intent': reader(o => Machine.intent(machine.transitions.Add, o).can({ state })),
  '/machine#phaseTable': reader(o => Machine.phaseTable(phased, o)),
  '/machine#stepObserved': runner(o => Machine.stepObserved(bump, listed, input, {}, o)),
  '/machine#update': runner(
    o => Machine.update(machine, state, message, o),
    '[ { n: 1, all: [ 1, 2 ] }, [] ]',
  ),
  '/migration#can': runner(o => Migration.can(up, one, o), 'false'),
  '/migration#rollback': runner(o => Migration.rollback(both, one, o)),
  '/migration#run': runner(o => Migration.run(up, one, o)),
  '/migration#runChain': runner(o => Migration.runChain(Migration.chain(up), one, o)),
  '/migration#runReversible': runner(o => Migration.runReversible(both, one, o)),
  '/operation#derived': runner(o =>
    Operation.derived(
      beside(
        {
          id: 'takers.derived',
          definition: bigger,
          args: ({ a }: { readonly a: Path.Path<unknown, number> }) => [a] as const,
        },
        o,
      ) as never,
    ),
  ),
  '/operation#implementationsMeta': {
    table: given => Operation.implementationsMeta(given as typeof table),
  },
  '/operation#override': { table: given => Operation.override(given as typeof table, table) },
  '/operation#restrict': { table: given => Operation.restrict(given as typeof table, [Larger]) },
  '/pairs#commutes': reader(o => Pairs.commutes(add, add, o)),
  '/pairs#declare': reader(o => Pairs.declare(machine, beside({ owner: 'takers' }, o))),
  '/pairs#idempotent': reader(o => Pairs.idempotent(add, o)),
  '/pairs#owed': reader(o => Pairs.owed(machine, o)),
  '/pairs#pairs': reader(o => Pairs.pairs(machine, o)),
  '/pairs#settle': reader(o =>
    Pairs.settle(machine, beside({ owner: 'takers', runs: 1, checks: 1 }, o)),
  ),
  '/pairs#walkPair': runner(o =>
    Pairs.walkPair(
      machine,
      [machine.transitions.Add, machine.transitions.Add],
      beside({ runs: 1 }, o),
    ),
  ),
  '/policy#allow': runner(o => Policy.allow(policy, policy.rules.Read, held, o), 'false'),
  '/policy#can': reader(o => Policy.can(policy, policy.rules.Read, {}, o)),
  '/policy#checkConsistent': reader(o => Policy.checkConsistent(policy, policy.rules.Read, o)),
  '/policy#checkImplication': reader(o =>
    Policy.checkImplication(policy, policy.rules.Read, policy.rules.Write, o),
  ),
  '/policy#decide': runner(o => Policy.decide(policy, policy.rules.Read, held, o)),
  '/prove#policyAllConsistent': reader(o => Prove.policyAllConsistent(policy, o)),
  '/prove#policyConsistent': reader(o => Prove.policyConsistent(policy, policy.rules.Read, o)),
  '/prove#policyImplies': reader(o =>
    Prove.policyImplies(policy, policy.rules.Read, policy.rules.Write, o),
  ),
  '/sql#migrationPreflight': lowering(o => Sql.migrationPreflight('t', up, o)),
  '/sql#migrationPreflightPartial': lowering(o => Sql.migrationPreflightPartial('t', up, o)),
  '/sql#migrationSelect': lowering(o => Sql.migrationSelect('t', up, o)),
  '/sql#migrationUpdate': lowering(o => Sql.migrationUpdate('t', up, o)),
  '/sql#readiness': lowering(o => Sql.readiness('sqlite', o)),
  '/sql#toUpdate': lowering(o => Sql.toUpdate('t', add, input, o)),
  '/sql#toValue': lowering(o => Sql.toValue(term, o)),
  '/sql#toWhere': lowering(o => Sql.toWhere(test, o)),
  '/sql/writer#SqlStatements.toUpdate': lowering(o => Text.toUpdate(add, input, null, o)),
  '/sql/writer#SqlStatements.toValue': lowering(o => Text.toValue(term, null, o)),
  '/sql/writer#SqlStatements.toWhere': lowering(o => Text.toWhere(test, null, o)),
  '/syntax#testLanguage': runner(o =>
    Syntax.testLanguage(
      // cast: `foreign` is what each call gives
      beside({ language: Language.make({ n: { Larger } }), cases: [] }, o) as never,
    ),
  ),
}

const asked = 'what a made table or policy is called with: its reader asked who made it'
const passesOn = 'gives back what holds the table; the reader of that asks'
const fromState =
  'reads the rows a step has made, whose fold was asked about when it was made or stepped'
const ofTerms = 'reads the terms of a kept definition, and runs no fold of it'
const ofTarget = 'reads a readiness target through Language.readiness'
/** Those with no row above, and why. */
const noCall: Readonly<Record<string, string>> = {
  '/#Expr.ForeignRewritePolicy.applies': asked,
  '/#Expr.ForeignRewritePolicy.callCannotRefuse': asked,
  '/#Expr.ForeignRewritePolicy.rewrite': asked,
  '/#Expr.RewritePolicy.trusted.applies': asked,
  '/#Expr.RewritePolicy.trusted.callCannotRefuse': asked,
  '/#Expr.RewritePolicy.trusted.rewrite': asked,
  '/#Node.Fold.evaluate': asked,
  '/#Node.Fold.judge': asked,
  '/#Node.ForeignImplementation.call': asked,
  '/#Node.ForeignImplementation.misbound': asked,
  '/#Node.ForeignImplementation.run': asked,
  '/#Node.termResult.view': 'runs a term body with the table already authenticated by its reader',
  '/#anyFold.evaluate': asked,
  '/#anyFold.judge': asked,
  '/artifact#operationFingerprint': 'takes an operation, whose table Operation.derived asked about',
  '/operation#expandDerived': 'takes operations, whose tables Operation.derived asked about',
  '/operation#implementations':
    'takes implementations, each asked as a part of made-tables.test.ts',
  '/kept#asResumable': passesOn,
  '/kept#group': passesOn,
  '/kept#join': passesOn,
  '/kept#joinEntries': fromState,
  '/kept#markUnknown': passesOn,
  '/kept#operatorEntries': fromState,
  '/kept#operatorOutcome': fromState,
  '/kept#parts': passesOn,
  '/kept#pipe': passesOn,
  '/kept#pipeFold': passesOn,
  '/sql/stored#toValue': 'takes no claim option: `StoredSqlOptions` leaves both out',
  '/sql/stored#toWhere': 'takes no claim option: `StoredSqlOptions` leaves both out',
  '/tooling#SemanticIndexService.diagnostics': ofTarget,
  '/tooling#Definition.kept': passesOn,
  '/tooling#SemanticIndexService.explain': ofTarget,
  '/tooling#SemanticIndexService.explainById': ofTarget,
  '/tooling#SemanticIndexService.obligations': ofTerms,
  '/tooling#formatReadinessTarget': 'prints the target',
  '/tooling#obligations': ofTerms,
  '/tooling/verify#verify': ofTerms,
  '/tooling/verify#verifyById': ofTerms,
}

/** What a call answers, refuses or throws, in words; `meanwhile` runs between the call and its Effect. */
const said = async (call: () => unknown, meanwhile = () => {}): Promise<string> => {
  const shown = (part: unknown): string =>
    Cause.isCause(part)
      ? Cause.pretty(part) + inspect(part, { depth: 12 })
      : part instanceof Error
        ? `${part.message} ${inspect(part, { depth: 12 })}`
        : inspect(part, { depth: 12 })
  try {
    const given = call()
    meanwhile()
    const answer = Layer.isLayer(given) ? Effect.scoped(Layer.build(given)) : given
    if (!Effect.isEffect(answer)) return shown(answer)
    // cast: each call gives an Effect that needs nothing
    const exit = await Effect.runPromiseExit(answer as Effect.Effect<unknown, unknown>)
    return shown(Exit.isFailure(exit) ? exit.cause : exit.value)
  } catch (thrown) {
    return shown(thrown)
  }
}

const UNMADE = {
  table: 'the table of implementations this copy of MetaKit did not make',
  policy: 'the rewrite policy this copy of MetaKit did not make',
}
const kindOf = (key: Key) => (key === 'rewritePolicy' ? 'policy' : 'table')
const madeOf = { foreign: table, implementations: table, rewritePolicy: trusted }
const otherOf = { foreign: otherTable, implementations: otherTable, rewritePolicy: otherPolicy }
const handOf = { foreign: handTable, implementations: handTable, rewritePolicy: handPolicy }
const only = (key: Key, from: Required<Options>): Options => ({ [key]: from[key] })
/** Options that hold what `held` does, and throw when asked for a `key` that is not their own. */
const silent = (key: string, held: Options = {}): Options =>
  new Proxy(held, {
    has: (given, name) => {
      if (name === key) throw new Error(`asked whether it inherits ${key}`)
      return Reflect.has(given, name)
    },
  })
/** How a plain property is described, for a trap that gives another value at each read. */
const madeEntry = { configurable: true, enumerable: true, writable: true }

/** The two inputs differ at one named option and give distinct answers. */
const numericCase = <A extends object>(
  name: string,
  key: keyof A & string,
  first: A,
  later: A,
  call: (options: A) => unknown,
  answer: unknown,
) => ({
  name,
  key,
  refuses: () => {
    const inherited = { ...first }
    Reflect.deleteProperty(inherited, key)
    Object.setPrototypeOf(inherited, { [key]: first[key] })
    const behind = Object.defineProperty({ ...first }, key, {
      get: () => {
        ran++
        return first[key]
      },
    })
    const throwing = new Proxy(first, {
      getOwnPropertyDescriptor: (given, name) => {
        if (name === key) throw new Error('the options cannot be read here')
        return Reflect.getOwnPropertyDescriptor(given, name)
      },
      get: (given, name) => {
        ran++
        return Reflect.get(given, name)
      },
    })
    for (const unread of [inherited, behind, throwing]) {
      expect(() => call(unread)).toThrow(new RegExp(`${key}.*cannot be read`))
      expect(ran).toBe(0)
    }
  },
  readsOnce: () => {
    expect(call(first)).toEqual(answer)
    expect(call(later)).not.toEqual(answer)
    let reads = 0
    const changing = new Proxy(first, {
      getOwnPropertyDescriptor: (given, name) =>
        name === key
          ? { ...madeEntry, value: ++reads === 1 ? first[key] : later[key] }
          : Reflect.getOwnPropertyDescriptor(given, name),
      get: (given, name) => {
        ran++
        return name === key ? later[key] : Reflect.get(given, name)
      },
    })
    expect(call(changing)).toEqual(answer)
    expect([reads, ran]).toEqual([1, 0])
  },
})

describe('a numeric option has one own data reading at definition time', () => {
  type Division = { readonly rounding: Num.RoundingMode; readonly onZero: Num.OnZero }
  type ToInt = { readonly scale: number; readonly rounding: Num.RoundingMode }
  type Round = {
    readonly fromScale: number
    readonly toScale: number
    readonly rounding: Num.RoundingMode
  }
  const division = (o: Division) => Expr.eval(Num.div(5, 2, o), {})
  const byZero = (o: Division) => Expr.evalResult(Num.div(5, Expr.lit(0), o), {})
  const toInt = (o: ToInt) => Expr.eval(Num.toInt(125, o), {})
  const round = (o: Round) => Expr.eval(Num.round(125, o), {})
  const dec = Decimal.units<number>(25, 1)
  const decimalMul = (o: {
    readonly leftScale: number
    readonly rightScale: number
    readonly scale: number
  }) => Expr.eval(Decimal.mul(dec, dec, o), {})
  const usd = Money.make('USD')
  const cases = [
    numericCase<Division>(
      'Num.div',
      'rounding',
      { rounding: 'floor', onZero: 'null' },
      { rounding: 'ceiling', onZero: 'null' },
      division,
      2,
    ),
    numericCase<Division>(
      'Num.div',
      'onZero',
      { rounding: 'floor', onZero: 'null' },
      { rounding: 'floor', onZero: 'refuse' },
      byZero,
      Result.succeed(null),
    ),
    numericCase<{ readonly onZero: Num.OnZero }>(
      'Num.rem',
      'onZero',
      { onZero: 'null' },
      { onZero: 'refuse' },
      o => Expr.evalResult(Num.rem(5, Expr.lit(0), o), {}),
      Result.succeed(null),
    ),
    numericCase<ToInt>(
      'Num.toInt',
      'scale',
      { scale: 1, rounding: 'floor' },
      { scale: 2, rounding: 'floor' },
      toInt,
      12,
    ),
    numericCase<ToInt>(
      'Num.toInt',
      'rounding',
      { scale: 1, rounding: 'floor' },
      { scale: 1, rounding: 'ceiling' },
      toInt,
      12,
    ),
    numericCase<Round>(
      'Num.round',
      'fromScale',
      { fromScale: 2, toScale: 1, rounding: 'floor' },
      { fromScale: 3, toScale: 1, rounding: 'floor' },
      round,
      12,
    ),
    numericCase<Round>(
      'Num.round',
      'toScale',
      { fromScale: 2, toScale: 1, rounding: 'floor' },
      { fromScale: 2, toScale: 0, rounding: 'floor' },
      round,
      12,
    ),
    numericCase<Round>(
      'Num.round',
      'rounding',
      { fromScale: 2, toScale: 1, rounding: 'floor' },
      { fromScale: 2, toScale: 1, rounding: 'ceiling' },
      round,
      12,
    ),
    numericCase(
      'Num.mulScaled',
      'shift',
      { shift: 1 },
      { shift: 2 },
      o => Expr.eval(Num.mulScaled(25, 25, o), {}),
      62,
    ),
    numericCase(
      'Decimal.mul',
      'leftScale',
      { leftScale: 1, rightScale: 1, scale: 1 },
      { leftScale: 2, rightScale: 1, scale: 1 },
      decimalMul,
      62,
    ),
    numericCase(
      'Decimal.mul',
      'rightScale',
      { leftScale: 1, rightScale: 1, scale: 1 },
      { leftScale: 1, rightScale: 2, scale: 1 },
      decimalMul,
      62,
    ),
    numericCase(
      'Decimal.mul',
      'scale',
      { leftScale: 1, rightScale: 1, scale: 1 },
      { leftScale: 1, rightScale: 1, scale: 2 },
      decimalMul,
      62,
    ),
    numericCase(
      'Decimal.make',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => Option.getOrThrow(Domain.domainOf(Decimal.make(o))),
      { kind: 'decimal', scale: 1 },
    ),
    numericCase(
      'Decimal.fromBigDecimal',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => BigDecimal.format(Schema.decodeUnknownSync(Decimal.fromBigDecimal(o))(125)),
      '12.5',
    ),
    numericCase(
      'Decimal.parse',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => Result.getOrThrow(Decimal.parse('1.2', o)),
      12,
    ),
    numericCase(
      'Decimal.format',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => Decimal.format(Decimal.units<number>(125, 1), o),
      '12.5',
    ),
    numericCase(
      'Money.make',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => Option.getOrThrow(Domain.domainOf(Money.make('USD', o))),
      { kind: 'money', currency: 'USD', scale: 1 },
    ),
    numericCase(
      'Money.fromBigDecimal',
      'scale',
      { scale: 1 },
      { scale: 2 },
      o => BigDecimal.format(Schema.decodeUnknownSync(Money.fromBigDecimal('USD', o))(125)),
      '12.5',
    ),
    numericCase(
      'Money.mul',
      'rateScale',
      { rateScale: 1 },
      { rateScale: 2 },
      o => Expr.eval(Money.mul(Money.minor(usd, 100), dec, o), {}),
      250,
    ),
  ]
  it.each(cases)('$name refuses an unreadable $key', ({ refuses }) => refuses())
  it.each(cases)('$name reads $key once through its own data descriptor', ({ readsOnce }) =>
    readsOnce(),
  )
})

describe('a published function that takes a table or a policy', () => {
  it('has a row, or a reason to need none', { timeout: 120_000 }, () => {
    const found = [
      publishedTakers({
        named: ['ForeignImplementations'],
        every: 'foreignImplementation.ts#ForeignImplementations',
      }),
      publishedTakers({
        named: ['ForeignRewritePolicy'],
        every: 'ops/rewritePolicy.ts#ForeignRewritePolicy',
      }),
    ].flatMap(({ takes }) => takes)
    expect(Object.keys({ ...takers, ...noCall }).sort()).toEqual([...new Set(found)].sort())
  })

  const options = Object.entries(takers).flatMap(([name, { reads = [], call, quiet }]) =>
    call === undefined ? [] : reads.map(key => ({ name, key, call, quiet })),
  )
  it.each(options)('$name refuses an unmade options.$key', async ({ key, call, quiet }) => {
    expect(await said(() => call(only(key, handOf)))).toContain(quiet ?? UNMADE[kindOf(key)])
    expect(ran).toBe(0)
  })

  it.each(options)('$name runs no getter for options.$key', async ({ key, call, quiet }) => {
    const behind = Object.defineProperty({}, key, { enumerable: true, get: run })
    expect(await said(() => call(behind))).toContain(
      quiet ?? 'cannot be read: give it as an own property, for example { ...options }',
    )
    expect(ran).toBe(0)
  })

  it.each(options)('$name refuses an options.$key it inherits', async ({ key, call, quiet }) => {
    expect(await said(() => call(Object.create(only(key, madeOf))))).toContain(
      quiet ?? 'cannot be read: give it as an own property',
    )
  })

  it.each(options)(
    '$name refuses options that throw when asked for an options.$key',
    async ({ key, call, quiet }) => {
      expect(await said(() => call(silent(key)))).toContain(
        quiet ?? 'cannot be read: give it as an own property',
      )
      expect(ran).toBe(0)
    },
  )

  it.each(options)('$name reads options.$key once', async ({ key, call }) => {
    let reads = 0
    /** The made one at the first read, and another made one after it. */
    const next = () => (++reads === 1 ? madeOf : otherOf)[key]
    const turning = new Proxy(only(key, madeOf), {
      get: (given, name) => (name === key ? next() : Reflect.get(given, name)),
      getOwnPropertyDescriptor: (given, name) =>
        name === key
          ? { value: next(), configurable: true, enumerable: true, writable: true }
          : Reflect.getOwnPropertyDescriptor(given, name),
    })
    expect(await said(() => call(turning))).toBe(await said(() => call(only(key, madeOf))))
    expect(reads).toBe(1)
    expect(ran).toBe(0)
  })

  it.each(options)('$name holds options.$key as it was called with', async ({ key, call }) => {
    const given: Options = only(key, madeOf)
    const answer = await said(
      () => call(given),
      () => Object.assign(given, only(key, otherOf)),
    )
    expect(answer).toBe(await said(() => call(only(key, madeOf))))
    expect(ran).toBe(0)
  })

  const effects = options.filter(({ key, call }) => Effect.isEffect(call(only(key, madeOf))))
  it.each(effects)('$name refuses options.$key in its Effect, not at the call', ({ key, call }) => {
    expect(() => call(only(key, handOf))).not.toThrow()
  })

  const calls = Object.entries(takers).flatMap(([name, { reads = [], call }]) =>
    call === undefined ? [] : [{ name, reads, call }],
  )
  it.each(calls)('$name leaves alone the options it does not read', async ({ reads, call }) => {
    const own = Object.fromEntries(reads.map(key => [key, madeOf[key]]))
    const others = {
      implementations: otherTable,
      rewritePolicy: trusted,
      // What `Sql` and `Drizzle` take under the name: how each call is written, and no table.
      foreign: lowerings() as never, // cast: no reader below it reads it as a table
    }
    expect(await said(() => call({ ...others, ...own }))).toBe(await said(() => call(own)))
    expect(ran).toBe(0)
  })

  const claiming = options.filter(({ key }) => key === 'rewritePolicy')
  it.each(claiming)(
    '$name refuses an unmade policy beside a made table',
    async ({ call, quiet }) => {
      expect(await said(() => call({ ...madeOf, rewritePolicy: handPolicy }))).toContain(
        quiet ?? UNMADE.policy,
      )
      expect(ran).toBe(0)
    },
  )

  it.each([
    ['an unmade policy beside it', { foreign: otherTable, rewritePolicy: handPolicy }],
    [
      'a policy behind a getter',
      Object.defineProperty({ foreign: otherTable }, 'rewritePolicy', { get: run }),
    ],
    ['a table it inherits', Object.create({ foreign: otherTable })],
    [
      'an unmade table at the first read',
      (() => {
        let reads = 0
        return new Proxy(
          { foreign: otherTable },
          {
            getOwnPropertyDescriptor: () => ({
              value: ++reads === 1 ? handTable : otherTable,
              configurable: true,
              enumerable: true,
              writable: true,
            }),
          },
        )
      })(),
    ],
  ])('a backend runs nothing outside its allowlist: %s', async (_, given: Options) => {
    const backend = Interpreter.makeMemoryBackend({ allowlist: [] })
    expect(await said(() => backend.step(add, state, input, {}, given))).toContain('Refusal')
    expect(ran).toBe(0)
  })

  it.each(options)('$name takes a made options.$key', async ({ key, call }) => {
    expect(await said(() => call(only(key, madeOf)))).not.toMatch(/did not make|cannot be read/)
  })

  const parts = Object.entries(takers).flatMap(([name, row]) => [
    ...(row.table === undefined
      ? []
      : [{ name, part: 'table' as const, call: row.table, hand: handTable, made: table }]),
    ...(row.policy === undefined
      ? []
      : [{ name, part: 'policy' as const, call: row.policy, hand: handPolicy, made: trusted }]),
  ])
  // cast: a row pairs each call with a part of the kind it takes
  type AnyPart = (given: unknown) => unknown
  it.each(parts)('$name refuses an unmade $part', async ({ part, call, hand }) => {
    expect(await said(() => (call as AnyPart)(hand))).toContain(UNMADE[part])
    expect(ran).toBe(0)
  })

  it.each(parts)('$name takes a made $part', async ({ call, made }) => {
    expect(await said(() => (call as AnyPart)(made))).not.toContain('did not make')
  })

  const ofSpec = Object.entries(takers).flatMap(([name, row]) =>
    row.spec === undefined ? [] : [{ name, call: row.spec }],
  )
  it.each(ofSpec)('$name takes no reduce fold but one that was made', async ({ call }) => {
    expect(await said(() => call(spec))).not.toContain('did not make')
    // One with the parts of a made one, and one whose parts would turn after they were asked.
    for (const given of [{ ...spec }, new Proxy(spec, {})]) {
      expect(await said(() => call(given))).toContain(
        'the kept reduce fold this copy of MetaKit did not make',
      )
    }
  })

  it('no claim of an operation is read off a descriptor MetaKit did not make', async () => {
    const claims = { ...larger.claims, invertible: { inverse: 'self' as const } }
    const descriptor = { ...larger, claims }
    const forged = { ...Larger, descriptor } as unknown as typeof Larger // cast: written by hand
    for (const call of [
      () => Kept.reduce(State, forged, row => row.n, table, { rewritePolicy: trusted }),
      () => Kept.classifyOperation(forged, { rewritePolicy: trusted }),
      () => reduceProperties(descriptor, { rewritePolicy: trusted }),
      () => foldPropertiesOf({ ...reducedNode, op: descriptor }, { rewritePolicy: trusted }),
    ]) {
      expect(await said(call)).toMatch(
        /operator "takers\.larger@1" this copy of MetaKit did not make/,
      )
    }
  })

  it('a reduce fold holds what it was asked with', () => {
    expect([spec, spec.value].map(Object.isFrozen)).toEqual([true, true])
  })

  /** A library's function that takes the options of a reader, as the comment of `checkReaderOptions` has it. */
  const guardOf = (options?: Expr.ReaderOptions) => {
    const asked = Build.checkReaderOptions(options)
    if (!asked.ok) throw asked.refusal
    return (row: typeof State.Type) => Transition.can(add, { state: row, input }, asked)
  }

  it('a library asks for the options of its caller once, and hands on the answer', async () => {
    const reads: Array<PropertyKey> = []
    const watched = new Proxy(
      { foreign: table, rewritePolicy: trusted },
      {
        get: (given, key) => (reads.push(key), Reflect.get(given, key)),
        getOwnPropertyDescriptor: (given, key) => (
          reads.push(key),
          Reflect.getOwnPropertyDescriptor(given, key)
        ),
      },
    )
    const guard = guardOf(watched)
    expect([guard(state), guard(state)].map(({ _tag }) => _tag)).toEqual(['True', 'True'])
    expect(reads).toEqual(['foreign', 'rewritePolicy'])
    expect(guardOf({})(state)._tag).toBe('Unknown')
    expect(guardOf()(state)._tag).toBe('Unknown')
    expect(await said(() => guardOf({ foreign: handTable }))).toContain(UNMADE.table)
    expect(await said(() => guardOf({ rewritePolicy: handPolicy }))).toContain(UNMADE.policy)
  })

  it('the answer holds the table under the name it was asked by, and does not change', async () => {
    const given = { implementations: table, rewritePolicy: trusted }
    const asked = Build.checkReaderOptions(given, 'implementations')
    if (!asked.ok) throw asked.refusal
    expect(asked).toEqual({ ok: true, ...given })
    expect(Object.isFrozen(asked)).toBe(true)
    expect(Kept.classifyOperation(Larger, asked)).toEqual(Kept.classifyOperation(Larger, given))
    const { pipeline } = Kept.fromExpr(reduced, asked)
    expect(inspect(pipeline, { depth: 12 })).toBe(
      inspect(Kept.fromExpr(reduced, given).pipeline, { depth: 12 }),
    )
  })

  it.each([
    ['null', null],
    ['a number', 1],
    ['a list', [table]],
    ['a table in their place', table],
    ['a policy in their place', trusted],
    ['an operation in their place', larger],
    ['a node in their place', Path.nodeOf($.n)],
  ])('%s is no options', async (_, given) => {
    const options = given as never // cast: what no caller with types can give
    for (const call of [
      () => guardOf(options),
      () => Expr.eval(term, state, options),
      () => Transition.step(add, state, input, {}, options),
      () => Kept.classifyOperation(Larger, options),
    ]) {
      expect(await said(call)).toContain('the table of implementations cannot be read')
    }
  })

  it(
    'a library that infers the type of the answer can write its declarations',
    { timeout: 120_000 },
    () => {
      expect(
        declarationFaults(`import { checkReaderOptions } from '@doeixd/metakit/build'
import type { Expr } from '@doeixd/metakit'
export const asked = (options?: Expr.ReaderOptions) => {
  const answer = checkReaderOptions(options)
  if (!answer.ok) throw answer.refusal
  return answer
}
export const parts = (options: Expr.ReaderOptions) => {
  const { foreign, rewritePolicy } = asked(options)
  return { foreign, all: [foreign!, rewritePolicy!] as const }
}
export const lowering = (options: { readonly implementations?: Expr.ForeignImplementations }) => {
  const answer = checkReaderOptions(options, 'implementations')
  return answer.ok ? answer.implementations : answer.refusal
}`),
      ).toEqual([])
      const wrong = (call: string) =>
        declarationFaults(`import { checkReaderOptions } from '@doeixd/metakit/build'
import type { Expr } from '@doeixd/metakit'
declare const table: Expr.ForeignImplementations
export const asked = ${call}
export const read = asked.ok ? asked.foreign : undefined`)
      expect(wrong('checkReaderOptions({ foreign: table })')).toEqual([])
      expect(wrong('checkReaderOptions(table)')).not.toEqual([])
      expect(wrong('checkReaderOptions({ implementations: table })')).not.toEqual([])
      expect(wrong("checkReaderOptions({ implementations: table }, 'implementations')")).toEqual([
        expect.stringMatching(/^TS2339 Property 'foreign' does not exist/),
      ])
    },
  )

  const readers: ReadonlyArray<readonly [string, () => Effect.Effect<unknown, unknown>]> = [
    ['runner.prepare', () => History.runner.prepare(machine, ['Add'], 'host')],
    ['verify', () => History.verify(machine, recorded, History.runner)],
    ['generated', () => History.generated(machine, state, [start], bounds)],
    ['Temporal.explore', () => Temporal.explore(machine, { from: [state] })],
    ['Temporal.shrink', () => Temporal.shrink(machine, generated, () => Effect.succeed(false))],
  ]
  it.each(readers)(
    '%s asks for the table of a History.Foreign layer of the caller',
    async (_, call) => {
      const under = (implementations: Node.ForeignImplementations) =>
        said(() =>
          Effect.provideService(call(), History.Foreign, {
            implementations,
            identities: { 'takers.larger@1': Option.some('v1') },
          }),
        )
      expect(await under(handTable)).toContain(UNMADE.table)
      expect(ran).toBe(0)
      expect(await under(table)).not.toContain('did not make')
      const behind = said(() =>
        Effect.provideService(call(), History.Foreign, {
          get implementations() {
            ran += 1
            return table
          },
          identities: {},
        }),
      )
      expect(await behind).toContain('the table of implementations cannot be read')
      expect(ran).toBe(0)
    },
  )

  const Dated = Schema.Struct({ n: Schema.Int, at: Schema.Date })
  const born = { n: 1, at: new Date(0) }
  const dated = Machine.make({
    state: Dated,
    transitions: {
      Move: Transition.make({
        state: Dated,
        input: Schema.Struct({ at: Schema.Date }),
        apply: ({ state: s, input: given }) => [
          Transition.combine(s.n, Larger, 2),
          Transition.set(s.at, given.at),
        ],
      }),
    },
  })
  const move = { _tag: 'Move', input: { at: new Date(1) } } as const
  it.each<readonly [string, (options: Options) => unknown]>([
    [
      'History.record',
      o => History.record(Result.getOrThrow(History.recording(dated, born)), move, o),
    ],
    [
      'Journal.append',
      o =>
        Effect.provideServiceEffect(
          Effect.andThen(Journal.open(stream, dated, born), Journal.append(stream, dated, move, o)),
          Journal.JournalStore,
          Journal.makeMemoryStore,
        ),
    ],
  ])('%s runs a step it cannot observe under the table it asked about', async (_, call) => {
    let reads = 0
    const turning = new Proxy(
      { foreign: table },
      {
        getOwnPropertyDescriptor: (given, key) =>
          key === 'foreign'
            ? { ...madeEntry, value: ++reads === 1 ? table : otherTable }
            : Reflect.getOwnPropertyDescriptor(given, key),
      },
    )
    const answer = await said(() => call(turning))
    expect(answer).toBe(await said(() => call({ foreign: table })))
    expect(answer).toContain('n: 2')
    expect([reads, ran]).toEqual([1, 0])
  })

  it('a backend of the caller’s own is handed the options a step was given, and nothing where there were none', async () => {
    const handed: Array<ReadonlyArray<unknown>> = []
    const memory = Interpreter.makeMemoryBackend()
    const backend: Interpreter.InterpreterBackend = {
      ...memory,
      step: (transition, from, given, ...args) => {
        handed.push(args)
        return memory.step(transition, from, given, ...args)
      },
    }
    const stepped = (...args: [] | [supplied: {}, options?: Expr.ReaderOptions]) =>
      said(() =>
        Effect.provideService(
          Interpreter.step(add, state, input, ...args),
          Interpreter.Interpreter,
          backend,
        ),
      )
    await stepped({}, { foreign: table, rewritePolicy: trusted })
    await stepped({})
    await stepped()
    expect(handed).toHaveLength(3)
    expect(handed[0]).toEqual([{}, { ok: true, foreign: table, rewritePolicy: trusted }])
    expect(handed.slice(1)).toEqual([[{}], []])
    expect(await stepped({}, only('rewritePolicy', handOf))).toContain(UNMADE.policy)
    expect(handed).toHaveLength(3)
  })

  it('a step does not fall back to the table of the ambient interpreter where its own cannot be read', async () => {
    const never = Operation.implementations(
      'never',
      Operation.implement(Larger, () => -1),
    )
    const denied = [
      { foreign: never },
      silent('foreign'),
      silent('foreign', Object.create({ foreign: never })),
      // It holds a table, and says it does not.
      new Proxy(silent('foreign', { foreign: never }), {
        getOwnPropertyDescriptor: () => undefined,
      }),
      // It cannot be asked twice.
      (() => {
        const { proxy, revoke } = Proxy.revocable<Options>(
          {},
          {
            getOwnPropertyDescriptor: () => {
              revoke()
              return undefined
            },
          },
        )
        return proxy
      })(),
    ]
    const ambient = Interpreter.makeMemoryBackend({ foreign: table })
    for (const options of denied) {
      for (const step of [
        () => ambient.step(add, state, input, {}, options),
        () =>
          Effect.provideService(
            Interpreter.step(add, state, input, {}, options),
            Interpreter.Interpreter,
            ambient,
          ),
      ]) {
        const answer = await said(step)
        expect(answer).toMatch(/cannot be read|Guard/)
        expect(answer).not.toContain('n: 2')
      }
    }
    expect(await said(() => ambient.step(add, state, input, {}, {}))).toContain('n: 2')
  })

  // cast in each call: it is given what it takes, and what no caller with types can give
  type Supplies<A> = { supplied?: A }
  const migrating: ReadonlyArray<
    readonly [string, unknown, unknown, string, (options: Supplies<unknown>) => unknown]
  > = [
    [
      'Journal.migrate',
      { by: 5 },
      { by: 7 },
      'n: 5',
      o => {
        const migrated = Journal.migrate(stream, supplying, o as { supplied: { by: number } })
        return inJournal(
          Effect.andThen(
            migrated,
            Effect.flatMap(readLog, log => Journal.replayAcross(log, [supplying])),
          ),
        )
      },
    ],
    [
      'Journal.replayAcross',
      [{ by: 5 }],
      [{ by: 7 }],
      "'Agreed'",
      o =>
        Journal.replayAcross(suppliedLog, [supplying], o as { supplied: ReadonlyArray<unknown> }),
    ],
    [
      'History.crossSegment',
      { by: 5 },
      { by: 7 },
      'n: 5',
      o => History.crossSegment(supplying, recorded, o as { supplied: { by: number } }),
    ],
  ]
  it.each(migrating)(
    '%s reads the values it is supplied once, at the call, and refuses ones it cannot read',
    async (_, supplied, others, answer, call) => {
      expect(await said(() => call({ supplied }))).toContain(answer)
      const values = { by: 5 }
      const nested = Array.isArray(supplied) ? [values] : values
      expect(
        await said(
          () => call({ supplied: nested }),
          () => (values.by = 7),
        ),
      ).toContain(answer)
      const given: Supplies<unknown> = { supplied }
      expect(
        await said(
          () => call(given),
          () => (given.supplied = others),
        ),
      ).toContain(answer)
      const behind = Object.defineProperty({}, 'supplied', { get: run })
      for (const unread of [behind, Object.create({ supplied }), silent('supplied')]) {
        const refused = await said(() => call(unread))
        expect(refused).toContain('Unreadable')
        expect(refused).not.toContain(answer)
      }
      expect(ran).toBe(0)
    },
  )

  const facts = Abstract.facts(State, { assume: [Ord.gt($.n, 5)] })
  const known = Ord.gt($.n, 0)
  it.each<readonly [string, (options: Expr.PartialOptions<typeof State.Type>) => unknown]>([
    ['Expr.judge', o => Expr.judge(known, {}, o)],
    ['Expr.residualize', o => Expr.residualize(known, {}, o)],
    ['Expr.specialize', o => Expr.specialize(known, {}, o)],
  ])('%s refuses facts it cannot read', async (_, call) => {
    expect(await said(() => call({ facts }))).not.toContain('cannot be read')
    const behind = Object.defineProperty({}, 'facts', { get: run })
    for (const given of [behind, Object.create({ facts }), silent('facts')]) {
      expect(await said(() => call(given))).toContain('the facts cannot be read')
    }
    expect(ran).toBe(0)
  })

  it('a specializing front refuses assumptions it cannot read', async () => {
    const front = (more: object) =>
      runFront(specializingFront<typeof State.Type>({ partial: {}, ...more }), Path.nodeOf(known))
    expect(front({})).not.toEqual(front({ assumptions: facts }))
    const behind = Object.defineProperty({ partial: {} }, 'assumptions', { get: run })
    const inheriting = Object.assign(Object.create({ assumptions: facts }), { partial: {} })
    for (const given of [behind, inheriting, silent('assumptions')]) {
      expect(await said(() => specializingFront(given as never))).toContain(
        'the assumptions cannot be read',
      )
    }
    expect(ran).toBe(0)
  })

  it('a sandbox, a front and a host keep nothing of the caller to read again', async () => {
    const Other = Operation.define({ id: 'takers.other', args: [Schema.Int], returns: Schema.Int })
    const both = Operation.implementations(
      'both',
      Operation.implement(Larger, (a, b) => Math.max(a, b)),
      Operation.implement(Other, () => (ran += 1)),
    )
    const allowed: Array<Node.ForeignOp> = [larger]
    const sandbox = Interpreter.withAllowlist(allowed)
    allowed.push(Other.descriptor)
    const sandboxed = Effect.provide(
      Interpreter.evalExpr(Other($.n), state),
      Layer.provide(sandbox, Interpreter.layer({ foreign: both })),
    )
    expect(await said(() => sandboxed)).toContain('no implementation was given')
    // One MetaKit did not make can take another name after the call.
    expect(() => Interpreter.withAllowlist([{ ...larger }])).toThrow(/did not make/)
    expect(() => Interpreter.makeMemoryBackend({ allowlist: [{ ...larger }] })).toThrow(
      /did not make/,
    )
    const handed: Array<unknown> = []
    const watching: Interpreter.InterpreterBackend = {
      ...Interpreter.makeMemoryBackend({ foreign: both }),
      rebind: next => {
        handed.push(next.allowlist)
        return Interpreter.makeMemoryBackend({ foreign: next.foreign })
      },
    }
    const over = Layer.provide(
      Interpreter.withAllowlist([larger]),
      Layer.succeed(Interpreter.Interpreter, watching),
    )
    await Effect.runPromise(Effect.provide(Interpreter.foreign, over))
    expect(handed).toEqual([[larger]])
    expect(Object.isFrozen(handed[0])).toBe(true)

    const knows: { partial: { n?: number } } = { partial: { n: 1 } }
    const front = specializingFront<typeof State.Type>(knows)
    knows.partial = { n: 2 }
    expect(runFront(front, Path.nodeOf($.n))).toEqual(Path.nodeOf(Expr.lit(1)))

    let reads = 0
    const program = new Proxy<InProcessProgram>(
      { _tag: 'Expr', expr: term, foreign: table },
      {
        getOwnPropertyDescriptor: (given, key) =>
          key === 'foreign'
            ? { ...madeEntry, value: ++reads === 1 ? table : otherTable }
            : Reflect.getOwnPropertyDescriptor(given, key),
      },
    )
    const batch = inProcessHost().runBatch({
      version: 1,
      identity: 'takers',
      program,
      calls: ['a', 'b'].map(id => ({ id, call: { _tag: 'Expr' as const, env: state } })),
    })
    expect(reads).toBe(1)
    expect(await Effect.runPromise(batch)).toMatchObject({
      answers: [{ answer: { value: 2 } }, { answer: { value: 2 } }],
    })
    expect([reads, ran]).toEqual([1, 0])
  })
})

describe('the assumptions and goal the abstract checker uses', () => {
  const yes = Expr.lit(true)
  const no = Expr.lit(false)
  it('takes the same goal for checking and replay', () => {
    let reads = 0
    const choices = new Proxy(
      { goal: yes },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'goal') return { configurable: true, value: ++reads === 1 ? no : yes }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const simple = Schema.Struct({ n: Schema.Int })
    const idle = Transition.make({ state: simple, input: Schema.Struct({}), apply: () => [] })
    expect(Abstract.checkGoal(simple, idle, choices)._tag).toBe('False')
    expect(reads).toBe(1)
  })

  it('refuses getters and copied expressions before reading their nodes', () => {
    let ran = 0
    const getter = {
      get() {
        ran++
        return yes
      },
    }
    const copied = Object.defineProperty({ ...yes }, NodeKey, getter)
    expect(() =>
      Abstract.checkGoal(State, add, Object.defineProperty({ goal: yes }, 'goal', getter)),
    ).toThrow(/goal.*cannot be read/)
    expect(() => Abstract.checkGoal(State, add, { goal: copied })).toThrow(/did not make/)
    expect(() => Abstract.checkInvariant(State, copied)).toThrow(/did not make/)
    expect(ran).toBe(0)
  })

  for (const [name, call] of [
    [
      'goal',
      (assume: ReadonlyArray<typeof yes>) => Abstract.checkGoal(State, add, { goal: yes, assume }),
    ],
    ['facts', (assume: ReadonlyArray<typeof yes>) => Abstract.facts(State, { assume })],
  ] as const) {
    it(name + ' takes only own, dense arrays of made assumptions', () => {
      let ran = 0
      const accessor = Object.defineProperty([yes], '0', {
        get() {
          ran++
          return yes
        },
      })
      for (const list of [accessor, new Array<typeof yes>(1), [{ ...yes }]]) {
        expect(() => call(list)).toThrow(/assume/)
      }
      expect(ran).toBe(0)
    })
  }

  it('reads per-slice options once, including prototype names', () => {
    const slices = { constructor: Schema.Int, other: Schema.Int }
    let reads = 0
    const selected = new Proxy(
      {
        labels: { constructor: 'first', other: 'second' },
        scopes: Object.defineProperty({}, 'other', { value: 'step-input' }),
      },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'labels') reads++
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const facts = Abstract.facts(slices, selected)
    expect(facts.assumptions).toMatchObject([
      { scope: 'decoded', label: Option.some('first') },
      { scope: 'step-input', label: Option.some('second') },
    ])
    expect(reads).toBe(1)
    expect(() =>
      Abstract.facts(slices, {
        scopes: Object.defineProperty({}, 'other', { get: () => 'invariant' }),
      }),
    ).toThrow(/scopes/)
  })
})

describe('SQL supplied values', () => {
  const update = Transition.make({
    state: One,
    input: Given,
    supplied: Given.fields,
    apply: ({ state, supplied }) => [Transition.set(state.n, supplied.by)],
  })
  const inventory = Arr.keyed(
    Counted,
    Key.by(each => [each.id]),
  )
  const patch = Transition.make({
    state: Schema.Struct({ rows: inventory }),
    input: Schema.Struct({ key: Schema.Tuple([Schema.Int]) }),
    supplied: Given.fields,
    apply: ({ state, supplied, input }) => [
      Transition.patch(state.rows, input.key, () => ({ n: supplied.by })),
    ],
  })
  const rows = Result.getOrThrow(Sql.toKeyedTable('rows', inventory, { dialect: 'sqlite' }))
  const migrate = Migration.make({
    from: One,
    to: One,
    supplied: Given.fields,
    transform: ({ supplied }) => Rec.make(One, { n: supplied.by }),
  })
  type Options = { supplied: { by: number } }
  const stored = (o: Options) =>
    SqlStored.toUpdate('counts', update, input, o).pipe(
      Effect.provide(Artifact.EvidenceStore.layerMemory),
    )
  const readers: Record<string, (options: Options) => unknown> = {
    update: o => Sql.toUpdate('counts', update, input, o),
    writer: o => Text.toUpdate(update, input, null, o),
    keyed: o => Sql.toKeyedUpdate(rows, patch, { key: [2] }, o),
    migration: o => Sql.migrationSelect('counts', migrate, o),
    stored,
  }
  for (const [name, call] of Object.entries(readers)) {
    it(name + ' refuses inherited or getter-backed supplied without running a getter', async () => {
      let reads = 0
      const supplied = { by: 7 }
      const inherited = { supplied }
      Reflect.deleteProperty(inherited, 'supplied')
      Object.setPrototypeOf(inherited, { supplied })
      const behind = Object.defineProperty({ supplied }, 'supplied', {
        get() {
          reads++
          return supplied
        },
      })
      for (const options of [behind, inherited]) {
        expect(await said(() => call(options))).toContain('supplied cannot be read')
      }
      expect(reads).toBe(0)
    })
  }
  it('stored SQL binds the supplied record checked at the call', async () => {
    const options = { supplied: { by: 7 } }
    const pending = stored(options)
    options.supplied.by = 13
    const expected = (await Effect.runPromise(stored({ supplied: { by: 7 } }))).sql
    expect(expected.params).toContain(7)
    expect((await Effect.runPromise(pending)).sql).toEqual(expected)
  })
})
