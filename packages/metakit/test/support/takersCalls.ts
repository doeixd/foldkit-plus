/**
 * The calls `takers-read-once.test.ts` makes of the published functions that
 * take a caller's value: those written here by name, and those drawn from pools
 * of values. A test that reads it imports `lyingValue.ts` first.
 */
import type { Call } from './lyingValue.js'
import { Duration, Effect, Option, Result, Schema } from 'effect'
import * as Address from '../../src/address.js'
import * as Aggregate from '../../src/aggregates.js'
import * as Artifact from '../../src/artifact.js'
import * as Conformance from '../../src/conformance.js'
import { Id } from '../../src/domain.js'
import * as Fn from '../../src/fn.js'
import * as Graph from '../../src/graph.js'
import * as History from '../../src/history.js'
import { Segment } from '../../src/storedPath.js'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Path, Rec, Transition } from '../../src/index.js'
import * as Journal from '../../src/journal.js'
import * as Visible from '../../src/journalVisible.js'
import * as Key from '../../src/key.js'
import * as Keyed from '../../src/keyed.js'
import * as Kept from '../../src/kept.js'
import * as Language from '../../src/language.js'
import * as Lowered from '../../src/lowered.js'
import * as LoweredObserved from '../../src/loweredObserved.js'
import * as Structured from '../../src/loweredStructured.js'
import { checkOf } from '../../src/checkOf.js'
import { selectorId } from '../../src/loweredKey.js'
import { evalNode, readPath } from '../../src/ops/eval.js'
import { placeGuideDataOf } from '../../src/placeGuideData.js'
import { openedFor } from '../../src/openedFor.js'
import { givenTo, openedWhole } from '../../src/termValue.js'
import { readBy, readWhole, sameRead } from '../../src/readBySchema.js'
import { portableCheck } from '../../src/valueCheck.js'
import * as Machine from '../../src/machine.js'
import * as Interpreter from '../../src/interpreter.js'
import * as Migration from '../../src/migration.js'
import * as Operation from '../../src/operation.js'
import * as Policy from '../../src/policy.js'
import * as Relation from '../../src/relation.js'
import * as Sql from '../../src/sql.js'
import * as SqlStored from '../../src/sqlStored.js'
import * as Tooling from '../../src/tooling.js'
import * as Kit from '../../src/kit.js'
import { publishedEntries, srcDirectory } from './typeCensusProgram.js'
import type { Param, Taker } from './valueTakers.js'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
const Rows = Arr.keyed(Row, row => row.id)
const Shelved = Arr.keyed(
  Schema.Struct({ shelf: Schema.Int, n: Schema.Int, qty: Schema.Int }),
  Key.by(each => [each.shelf, each.n]),
)
const State = Schema.Struct({
  n: Schema.Int,
  tags: Schema.Array(Schema.Int),
  lists: Schema.Array(Row),
  row: Row,
  rows: Rows,
})
const Input = Schema.Struct({ n: Schema.Int, row: Row })
const row = () => ({ id: 'a', n: 1 })
const rows = () => [row(), { id: 'b', n: 2 }]
const state = () => ({
  n: 1,
  tags: [1, 2],
  lists: rows(),
  row: row(),
  rows: Keyed.make(Rows, rows()),
})
const input = () => ({ n: 2, row: row() })
// Each place is read twice by the guard, the writes and the record.
const step = Transition.make({
  state: State,
  input: Input,
  when: ({ state: s, input: i }) =>
    Bool.and(
      Bool.and(Num.gt(s.n, 0), Num.lt(s.n, 9)),
      Bool.and(Eq.equals(s.row, i.row), Eq.is(s.row, i.row)),
    ),
  apply: ({ state: s, input: i }) => [
    Transition.set(s.n, Num.add(s.n, i.n)),
    Transition.set(s.row, i.row),
  ],
})
const machine = Machine.make({ state: State, transitions: { Set: step } })
const $ = Path.from(State)
const env = Path.from(Schema.Struct({ state: State, input: Input }))
const total = Arr.sum($.rows, each => Num.add(each.n, each.n))
const twice = Fn.make({ a: Row }, ({ a }) => Num.add(a.n, a.n))
/** What a server sends a page of a step. */
const writes = () =>
  structuredClone(Result.getOrThrow(Machine.stepObserved(step, state(), input())).writes)
const moved = Migration.make({
  from: Row,
  to: Row,
  transform: ({ from }) => Rec.make(Row, { id: from.id, n: Num.add(from.n, from.n) }),
})
const both = Migration.reversible({ up: moved, down: moved })
const policy = Policy.make({
  row: Row,
  principal: Input,
  rules: ({ row: r, principal }) => ({
    Read: Bool.and(Num.gt(r.n, 0), Num.lt(r.n, principal.n)),
  }),
})
const held = () => ({ row: row(), principal: input() })
const sum = Aggregate.sum(Row, each => Num.add(each.n, each.n))
const sent = () => ({ _tag: 'Sent', arm: 'Set', input: input(), supplied: {} }) as const
const derived = { double: { expr: Num.add($.n, $.n) } }
const visible = Visible.make(machine, state(), { derived })
const stream = Journal.stream('takers')
const inJournal = <A, E>(use: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.provideServiceEffect(
    Effect.andThen(Journal.open(stream, machine, state()), use),
    Journal.JournalStore,
    Journal.makeMemoryStore,
  )
const table = Result.getOrThrow(Sql.toKeyedTable('rows', Shelved, { dialect: 'postgres' }))
const recording = () => Result.getOrThrow(History.recording(machine, state()))

const bump = Transition.make({
  state: Schema.Struct({ n: Schema.Int }),
  input: Input,
  apply: ({ state: s, input: i }) => [Transition.set(s.n, Num.add(i.n, i.n))],
})
const shelve = Transition.make({
  state: Schema.Struct({ rows: Shelved }),
  input: Schema.Struct({ at: Schema.Tuple([Schema.Int, Schema.Int]), qty: Schema.Int }),
  apply: ({ state: s, input: i }) => [Transition.patch(s.rows, i.at, () => ({ qty: i.qty }))],
})
const across = Migration.machine({
  from: machine,
  to: machine,
  state: Migration.make({ from: State, to: State, transform: ({ from }) => from }),
  commands: ({ from, to }) => [Migration.keep(from.Set, to.Set)],
})
const entries = () => rows().map(each => [each.id, each] as const)
const kept = {
  list: Arr.keyed(Row, each => each.id),
  sum: Kept.sum(Row, each => Num.add(each.n, each.n)),
  sort: Kept.sort(Row, [{ by: each => each.n }, { by: each => each.id }]),
  pipeline: Kept.fromExpr(total).pipeline,
}
const slot = Kit.readerSlot<unknown>()('test/takers-read-once')
const profile = Language.safeIntK3
const Count = Schema.Struct({ n: Schema.Int })
/** A step a bundle may carry: this profile takes no text. */
const count = Transition.make({
  state: Count,
  input: Count,
  apply: ({ state: s, input: i }) => [Transition.set(s.n, Num.add(i.n, i.n))],
})
const stages = { state: Count, input: Count, supplied: Schema.Struct({}) }
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
/** What this package writes and reads back, as it arrives. */
const wire = {
  expr: json(await Effect.runPromise(Artifact.encodeExpr(Num.add($.n, $.n)))),
  bundle: json(await Effect.runPromise(Artifact.encodeTransitionBundle(count, { profile }))),
  loadable: json((await Effect.runPromise(Artifact.encodeLoadable(count, { profile }))).bundle),
  manifest: json(await Effect.runPromise(Tooling.manifest([]))),
}
/** A record's check, as a page holds it. */
const check = {
  _tag: 'Struct',
  fields: [
    { name: 'id', check: { _tag: 'Text', rules: [] }, optional: false },
    { name: 'n', check: { _tag: 'Number', rules: [{ _tag: 'Int' }] }, optional: false },
  ],
} as const

/** The one check of a step's state, at its root. */
const owners = [[check, []]] as const
/** The rows of a page's list by a key of two parts. */
const parts = { tuple: ['shelf', 'n'] } as const
const shelf = () => ({ shelf: 1, n: 2, qty: 3 })
const shelves = () => LoweredObserved.keyedStructured(parts, [shelf(), { ...shelf(), n: 4 }])
const partsId = selectorId(parts)
const shown = (list: unknown): unknown => (Lowered.isTable(list) ? list.toArray() : list)
const shelfKey = Schema.Tuple([Schema.Int, Schema.Int])
const byParts = {
  _tag: 'Keyed',
  field: { selector: parts, admission: Option.getOrThrow(portableCheck(checkOf(shelfKey))) },
} as const
const byField = { _tag: 'Keyed', field: 'id' } as const
const optional = { _tag: 'Fields', fields: [['n', { _tag: 'Option' }]] } as const
const least = Aggregate.min(Row, each => Num.add(each.n, each.n))
/** What a sum says after a batch of changes. */
const stepped = (deltas: ReadonlyArray<Kept.RowChange<typeof Row.Type, unknown>>): unknown =>
  Kept.foldOutcome(Kept.stepFold(Kept.initFold(kept.sum, entries()), deltas))
const lines = Relation.make('Row.lines', Row)
const Child = Schema.Struct({ id: Schema.String, of: Schema.String, n: Schema.Int })
const joined = Kept.join(
  Relation.define({
    name: 'Child.of',
    from: Child,
    to: Row,
    by: one => one.of,
    key: one => one.id,
  }),
  Kept.sum(Child, one => Num.add(one.n, one.n)),
)
const children = () => [['c', { id: 'c', of: 'a', n: 3 }]] as const
const either = Operation.define({
  id: 'takers.or',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
  claims: {
    total: true,
    associative: true,
    commutative: true,
    identity: { value: 0, side: 'both' },
  },
})
/** The step whose one write takes a key, run over a shelf. */
const byKey = (write: (rows: any) => unknown): unknown => {
  const made = Transition.make({
    state: Schema.Struct({ rows: Shelved }),
    input: Schema.Struct({}),
    apply: ({ state: s }) => [write(s.rows) as never],
  })
  return Transition.run(made, { rows: Keyed.make(Shelved, [shelf()]) }, {})
}
const given = Migration.make({
  from: Row,
  to: Row,
  supplied: { by: Schema.Int, name: Schema.String },
  transform: ({ from, supplied }) =>
    Rec.make(Row, { id: supplied.name, n: Num.add(from.n, supplied.by) }),
})
const supply = () => ({ supplied: { by: 1, name: 'a' } })
const refuted = { _tag: 'Predicate', expr: Num.lt($.n, 0) } as const

/** The calls the pools below do not make, by name. Each `lie` is one value a caller hands over. */
const stateGuide = Result.getOrThrow(placeGuideDataOf(State.ast))
const rowGuide = Result.getOrThrow(placeGuideDataOf(Row.ast))

export const calls: Readonly<Record<string, Call>> = {
  '/fn#run': lie => Fn.run(twice, lie({ a: row() })),
  '/fn#runChecked': lie => Fn.runChecked(twice, lie({ a: row() })),
  '/history#record': lie => {
    const one = Result.getOrThrow(
      History.record(recording(), lie({ _tag: 'Set', input: input() }), {}),
    )
    return [one.result, one.recording.entries]
  },
  '/history#recording': lie => History.recording(machine, lie(state())),
  '/journal#install': lie =>
    inJournal(
      Journal.install(
        stream,
        machine,
        Journal.authority('takers'),
        lie([{ kind: 'path', path: ['row'], value: row() }]),
      ),
    ),
  '/kept#deltasFromObserved': lie =>
    Kept.deltasFromObserved(
      ['rows'],
      Keyed.make(Rows, rows()),
      Keyed.make(Rows, [{ id: 'a', n: 5 }]),
      lie([
        { kind: 'keyed-remove', path: ['rows'], key: { field: 'id', value: 'b' } },
        {
          kind: 'keyed-field',
          path: ['rows'],
          key: { field: 'id', value: 'a' },
          field: 'n',
          value: 5,
        },
      ]),
    ),
  '/#Node.Lit': lie => Node.Lit(lie({ value: row() })),
  '/#Path.formatPlace': lie =>
    Path.formatPlace(lie([Segment.Field({ name: 'a' }), Segment.Index({ index: 1 })])),
  '/history#segmentsToWire': lie =>
    History.segmentsToWire(lie([Segment.Field({ name: 'a' }), Segment.Index({ index: 1 })])),
  '/history#stopWirePlaceAtRedacted': lie =>
    History.stopWirePlaceAtRedacted(State.ast, lie([{ _tag: 'Field', name: 'row' }])),
  '/journal#append': lie =>
    inJournal(Journal.append(stream, machine, lie({ _tag: 'Set', input: input() }))),
  '/journal#appendRaw': lie =>
    inJournal(Journal.appendRaw(stream, machine, lie({ _tag: 'Set', input: input() }))),
  '/journal#open': lie =>
    Effect.provideServiceEffect(
      Journal.open(stream, machine, lie(state())),
      Journal.JournalStore,
      Journal.makeMemoryStore,
    ),
  '/journal/visible#make': lie => {
    const one = Visible.make(machine, lie(state()), { derived })
    return [one.state, one.derived]
  },
  '/journal#encodePending': lie =>
    Journal.encodePending(machine, lie([{ id: 'a', command: sent() }])),
  '/journal/visible#enqueue': lie => {
    const one = Result.getOrThrow(Visible.enqueue(visible, lie({ id: 'a', command: sent() })))
    // A rebase replays what was enqueued, not what the caller's object says by then.
    const again = Visible.rebase(one, state(), 1)
    return [one.state, one.derived, again.state, again.derived]
  },
  '/journal/visible#rebase': lie => {
    const one = Visible.rebase(visible, lie(state()), 1)
    return [one.state, one.derived]
  },
  '/migration#can': lie => Migration.can(moved, lie(row())),
  '/migration#rollback': lie => Migration.rollback(both, lie(row())),
  '/migration#run': lie => Migration.run(moved, lie(row())),
  '/migration#runChain': lie => Migration.runChain(Migration.chain(moved), lie(row())),
  '/migration#runReversible': lie => Migration.runReversible(both, lie(row())),
  '/policy#allow': lie => Policy.allow(policy, policy.rules.Read, lie(held())),
  '/policy#can': lie => Policy.can(policy, policy.rules.Read, lie(held())),
  '/policy#decide': lie => Policy.decide(policy, policy.rules.Read, lie(held())),
  '/#Path.set': lie => Path.set($.rows, state(), lie(rows())),
  '/#Transition.evaluateStep': lie => Transition.evaluateStep(step, lie(state()), lie(input()), []),
  '/#Transition.insert': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.insert(s.lists, lie(row()))],
    }),
  '/#Transition.setAt': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.setAt(s.lists, 0, lie(row()))],
    }),
  '/#Transition.set': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.set(s.row, lie(row()))],
    }),
  '/artifact#decodeExpr': lie =>
    Artifact.decodeExpr(lie(wire.expr), { env: { ...State.fields }, result: Schema.Int }),
  '/artifact#decodeForSchema': lie =>
    Artifact.decodeForSchema(lie(wire.expr), { schema: State, result: Schema.Int }),
  '/artifact#decodeValue': lie =>
    Artifact.decodeValue(lie({ _tag: 'Set', input: input() }), {
      schema: Machine.messages(machine),
    }),
  '/artifact#decodeBundle': lie =>
    Artifact.decodeBundle(lie(wire.bundle), { env: stages, profile }),
  '/artifact#decodeLoadable': lie =>
    Artifact.decodeLoadable(lie(wire.loadable), { env: stages, profile }),
  '/fn#constant': lie => Fn.constant({ a: Row }, lie(row())),
  '/history#authorContract': lie =>
    History.authorContract(Transition.contract({ state: State, input: Input }), lie(state()))
      .send(input(), History.Expect.refused('Input'))
      .done(),
  '/history#generated': lie =>
    History.generated(machine, lie(state()), [lie(sent())], {
      seed: 1,
      bounds: {},
      assumptions: {},
    }),
  '/history#witnessTrace': lie =>
    History.witnessTrace(machine, lie(state()), [lie(sent())], {
      _tag: 'Predicate',
      expr: Num.lt($.n, 0),
    }),
  '/history#upcastCommand': lie => History.upcastCommand(across, lie(state()), lie(sent())),
  '/interpreter#allow': lie => Interpreter.allow(policy, policy.rules.Read, lie(held())),
  '/interpreter#runFn': lie => Interpreter.runFn(twice, lie({ a: row() })),
  '/kept#evaluateFold': lie => Kept.evaluateFold(kept.sum, lie(rows())),
  '/kept#initFold': lie => Kept.foldOutcome(Kept.initFold(kept.sum, lie(entries()))),
  '/kept#evaluateOperator': lie => Kept.evaluateOperator(kept.list, kept.sort, lie(entries())),
  '/kept#initOperator': lie =>
    Kept.operatorEntries(Kept.initOperator(kept.list, kept.sort, lie(entries()))),
  '/kept#evaluatePipeline': lie => Kept.evaluatePipeline(kept.pipeline, lie(entries())),
  '/kept#initPipeline': lie => Kept.initPipeline(kept.pipeline, lie(entries())),
  '/kept#snapshotPipeline': lie => Kept.snapshotPipeline(kept.pipeline, lie(entries())),
  '/kit#findReader': lie => Kit.findReader(lie(row()), slot),
  '/kit#hasReader': lie => Kit.hasReader(lie(row()), slot),
  '/kit#carry': lie => Kit.findReader(Kit.carry({}, slot, lie(row())), slot),
  '/lowered#copiedRoot': lie => Lowered.copiedRoot(check, lie(row())),
  '/lowered#decoded': lie => Lowered.decoded(check, lie(row())),
  '/lowered#taken': lie => Lowered.taken(check, lie(row()), 'Input'),
  '/machine#applyObserved': lie => Machine.applyObserved(state(), lie(writes())),
  '/lowered/observed#applyObserved': lie => LoweredObserved.applyObserved(state(), lie(writes())),
  '/machine#dispatch': lie =>
    Machine.dispatch(machine, lie(state()), lie({ _tag: 'Set', input: input() })),
  '/machine#dispatchClient': lie =>
    Machine.dispatchClient(machine, lie(state()), lie({ _tag: 'Set', input: input() })),
  '/sql#toKeyedUpdate': lie =>
    Sql.toKeyedUpdate(table, shelve, lie({ at: [1, 2], qty: 3 } as const)),
  '/sql#toUpdate': lie => Sql.toUpdate('rows', bump, lie(input())),
  '/sql/stored#toUpdate': lie =>
    Effect.provide(
      SqlStored.toUpdate('rows', bump, lie(input())),
      Artifact.EvidenceStore.layerMemory,
    ),
  '/tooling#decodeManifest': lie => Tooling.decodeManifest(lie(wire.manifest)),
  '/machine#update': lie =>
    Machine.update(machine, lie(state()), lie({ _tag: 'Set', input: input() })),
  '/sql#toKeyWhere': lie => Sql.toKeyWhere(table, lie([1, 2] as const)),
  '/#Arr.reduce': lie => Arr.reduce(lie(rows()), either, each => each.n),
  '/#Arr.keyed': () => Arr.keyed(Row, each => each.id),
  '/#Transition.admits': lie => Transition.admits(check, lie(row())),
  '/#Transition.stepWith': lie =>
    Transition.stepWith(
      (node, env) => evalNode(node, env),
      step,
      lie(state()),
      lie(input()),
      undefined,
    ),
  '/#Transition.remove': lie => byKey(list => Transition.remove(list, lie([1, 2]) as never)),
  '/#Transition.move': lie => byKey(list => Transition.move(list, lie([1, 2]) as never, 0)),
  '/#Transition.patch': lie =>
    byKey(list => Transition.patch(list, lie([1, 2]) as never, () => ({ qty: 4 }) as never)),
  '/#Arr.byKey': lie =>
    Expr.evalResult(
      Arr.byKey(Path.from(Schema.Struct({ rows: Shelved })).rows, lie([1, 2] as const)),
      {
        rows: Keyed.make(Shelved, [shelf()]),
      },
    ),
  '/#Opt.getOrElse': lie => Opt.getOrElse(lie(row()), row()),
  '/#Opt.match': lie => Opt.match(lie(row()), { onNone: () => 0, onSome: () => 1 }),
  '/build#givenTo': lie =>
    givenTo(readBy(State.ast, lie(state())), Option.some(State.ast), undefined),
  '/build#openedFor': lie => openedFor(readBy(State.ast, lie(state())), State.ast),
  '/build#readBy': lie => openedWhole(readBy(State.ast, lie(state()))),
  '/build#readPath': lie => readPath(Path.nodeOf($.row.n), lie(state())),
  '/build#readWhole': lie => readWhole(State.ast, lie(state())),
  '/build#sameRead': lie => {
    const held = lie(row())
    return sameRead(Row.ast, held, held)
  },
  '/lowered#movedFields': lie => Lowered.movedFields(lie(row()), rowGuide),
  '/lowered#movedWhole': lie => Lowered.movedWhole(lie(state()), stateGuide),
  '/lowered#heldAgain': lie => Lowered.heldAgain(lie(state()), stateGuide),
  '/lowered#readAgain': lie => Lowered.readAgain(lie(state()), stateGuide),
  '/lowered#readPlaced': lie => Lowered.readPlaced(lie(state()), stateGuide),
  '/address#make': lie =>
    Address.text(Address.make(Address.define('shelf', shelfKey), lie([1, 2] as const))),
  '/aggregates#insertStep': lie => Aggregate.insertStep(least, Option.some(9), lie(row())),
  '/conformance#bundleVectors': lie =>
    Conformance.bundleVectors(count, wire.bundle as never, [
      lie({ state: { n: 1 }, input: { n: 2 }, supplied: {} }),
    ]),
  '/graph#pruneStatic': lie =>
    Object.values(
      Graph.pruneStatic({ total: Num.add($.n, $.row.n) }, lie({ n: 1, row: row() }) as never),
    ),
  '/history#author': lie => {
    const one = History.author(machine, lie(state())).send(
      machine.transitions.Set,
      input(),
      History.Expect.refused('Input'),
    )
    return one.done()
  },
  '/history#witness': lie =>
    History.witness(
      machine,
      machine.transitions.Set,
      lie({ before: state(), input: input(), supplied: {} }) as never,
      refuted,
    ),
  '/kept#addedDelta': lie => stepped([Kept.addedDelta('c', lie(row()))]),
  '/kept#removedDelta': lie =>
    Kept.composeKeyDeltas(Kept.removedDelta('a', lie(row()), 0), Kept.addedDelta('a', row(), 0)),
  '/kept#updatedChange': lie => stepped([Kept.updatedChange('a', lie(row()))]),
  '/kept#updatedDelta': lie =>
    stepped([Kept.updatedDelta('a', lie(row()), lie({ id: 'a', n: 5 }))]),
  '/kept#initJoin': lie => Kept.joinEntries(Kept.initJoin(joined, lie(entries()), lie(children()))),
  '/kept#evaluateJoin': lie => Kept.evaluateJoin(joined, lie(entries()), lie(children())),
  '/journal#shouldCheckpointOnAppend': lie =>
    Journal.shouldCheckpointOnAppend(
      { checkpointEvery: Option.none(), collapseStreamsOnExit: true } as never,
      1,
      lie(state()),
      lie(state()),
      () => true,
    ),
  '/#Transition.combine': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.combine(s.n, either, lie(3))],
    }),
  '/keyed#get': lie => Keyed.get(Keyed.make(Shelved, [shelf()]), lie([1, 2] as const)),
  '/keyed#has': lie => Keyed.has(Keyed.make(Shelved, [shelf()]), lie([1, 2] as const)),
  '/keyed#indexOf': lie => Keyed.indexOf(Keyed.make(Shelved, [shelf()]), lie([1, 2] as const)),
  '/machine#startsOf': lie => Machine.startsOf(machine, 'test', [lie(state())]),
  '/relation#withRows': lie =>
    Expr.evalResult(
      Relation.sum($.row, lines as never, (each: any) => Num.add(each.n, each.n)) as never,
      {
        ...state(),
        row: Relation.withRows(row(), lines as never, lie(rows()) as never),
      } as never,
    ),
  '/sql#migrationSelect': lie => Sql.migrationSelect('t', given, lie(supply())),
  '/sql#migrationUpdate': lie => Sql.migrationUpdate('t', given, lie(supply())),
  '/sql#migrationPreflight': lie => Sql.migrationPreflight('t', given, lie(supply())),
  '/sql#migrationPreflightPartial': lie => Sql.migrationPreflightPartial('t', given, lie(supply())),
  '/lowered#sets.isOrdered': lie => {
    // The order of a plain record needs no field read. A Duration reads its plain payload.
    const duration = Duration.millis(3)
    Object.defineProperty(duration, 'value', { value: lie(duration.value) })
    return Lowered.sets.isOrdered(duration)
  },
  '/lowered#copied': lie => Lowered.copied(owners, lie(row())),
  '/lowered#written': lie => Lowered.written(owners, undefined, lie(row()), []),
  '/lowered#writtenRoot': lie => Lowered.writtenRoot(check, undefined, lie(row()), []),
  '/lowered#startedRow': lie =>
    Lowered.startedRow(owners, { rows: [row()] }, ['rows'], 'id', lie(row())),
  '/lowered#keptRow': lie => Lowered.keptRow(owners, { rows: [row()] }, ['rows'], 'id', lie(row())),
  '/lowered#keyed': lie => shown(Lowered.keyed('id', lie(rows()))),
  '/lowered#hold': lie => Lowered.hold(lie(row()), optional, undefined, ['row']),
  '/lowered#holdKeyed': lie =>
    shown(Lowered.holdKeyed(lie([shelf()]), byParts, undefined, ['rows'])),
  '/lowered#holdFieldKeyed': lie =>
    shown(Lowered.holdFieldKeyed(lie(rows()), byField, undefined, ['rows'])),
  '/domain#Id.value': lie => Id.value(Id.make('Takers'), lie('a')),
  '/lowered#and': lie => Lowered.and(lie(true), lie(false)),
  '/lowered#or': lie => Lowered.or(lie(false), lie(true)),
  '/lowered#not': lie => Lowered.not(lie(true)),
  '/lowered#branch': lie => Lowered.branch(lie(true)),
  '/lowered#unmatched': lie => Lowered.unmatched(lie(null)),
  '/lowered#record': lie => Lowered.record(['row'], lie(row())),
  '/lowered#rekeyed': lie => shown(Lowered.rekeyed(Lowered.keyed('id', rows()), lie(rows()))),
  '/lowered#keyedRows': lie => Lowered.keyedRows('sum', lie(rows())),
  '/lowered#rows': lie => Lowered.rows('sum', lie(rows())),
  '/lowered#keepsTag': lie =>
    Lowered.keepsTag(lie({ row: { _tag: 'A' } }), ['row', '_tag'], 'A', ['row'], '_tag'),
  '/lowered#variant': lie =>
    Lowered.variant(lie({ row: { _tag: 'A' } }), ['row', 'n'], ['row'], '_tag', ['A']),
  '/lowered#stepMachine': lie =>
    Lowered.stepMachine(
      {
        Set: (now, sentInput, supplied) =>
          ({ ok: true, state: [now, sentInput, supplied], emits: [] }) as never,
      },
      lie(state()),
      lie({ _tag: 'Set', input: input() }),
      lie({ supplied: {} }),
    ),
  '/lowered#reads': lie => {
    const read = Lowered.reads(lie({ row: row() }))
    return read.end(read.at(read.at(read.root, 'row'), 'n'))
  },
  '/lowered/observed#hold': lie => shown(LoweredObserved.hold(lie(rows()), byField)),
  '/lowered/observed#keyedStructured': lie =>
    LoweredObserved.keyedStructured(parts, lie([shelf()])).toArray(),
  '/lowered/structured#rows': lie => Structured.rows(lie([shelf()]), partsId),
  '/lowered/structured#pin': lie => Structured.pin(shelves(), partsId, () => lie([1, 2])),
  '/lowered/structured#remove': lie => shown(Structured.remove(shelves(), partsId, lie([1, 2]))),
  '/lowered/structured#move': lie => shown(Structured.move(shelves(), parts, lie([1, 2]), 1)),
  '/lowered/structured#replace': lie =>
    shown(Structured.replace(shelves(), partsId, lie([1, 2]), lie({ ...shelf(), qty: 9 }))),
  '/lowered/structured#rekeyed': lie =>
    shown(Structured.rekeyed(shelves(), partsId, lie([shelf()]))),
  '/#Arr.make': lie => Arr.make(Schema.Array(Row), lie(rows())),
  '/#Transition.append': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.append(s.lists, lie(row()))],
    }),
}

const values: Readonly<Record<string, () => unknown>> = {
  row,
  rows,
  input,
  state,
  env: () => ({ state: state(), input: input(), supplied: {} }),
  message: () => ({ _tag: 'Set', input: input() }),
  command: sent,
  number: () => 1,
  text: () => 'a',
}
const terms = [Num.add($.n, $.n), Num.gt(env.state.n, env.state.n), total, $.rows]
/** What stands for a parameter that takes a thing of ours, by its type's name. */
const things: Readonly<Record<string, ReadonlyArray<unknown>>> = {
  Transition: [step],
  Admitting: [step],
  AnyMachine: [machine],
  Machine: [machine],
  Expr: terms,
  ExprInput: terms,
  StatePath: [$.n, $.rows],
  Path: [$.n, $.rows],
  Keyed: [Keyed.make(Rows, rows())],
  KeyedTable: [Keyed.make(Rows, rows())],
  List: [Keyed.make(Rows, rows())],
  Top: [State, Rows],
  Schema: [State, Rows],
  Codec: [State],
  Struct: [State],
  Group: [sum],
  Definition: [sum],
  Pick: [sum],
}

/** The arguments tried for a parameter: a caller's value (`true`), or a thing of ours. */
const pool = ({ kind, type }: Param): ReadonlyArray<readonly [boolean, unknown]> => {
  if (kind === 'value') return Object.values(values).map(make => [true, make] as const)
  if (type.startsWith('Fn')) return [[false, twice]]
  if (kind === 'function') return [[false, (value: unknown) => value]]
  if (kind === 'list') return [[false, ['n']]]
  if (kind === 'scalar') {
    if (type.startsWith('"')) return [[false, type.slice(1, type.indexOf('"', 1))]]
    return [[false, type === 'number' ? 0 : type === 'string' ? 'n' : false]]
  }
  const named = Object.entries(things).find(([name]) => type === name || type.includes(`<${name}`))
  return (named?.[1] ?? [undefined]).map(thing => [false, thing] as const)
}

/** The most argument lists tried for one function: an even spread of them all. */
const MOST = 120

/** The calls of `run` the pools make for one signature. */
export const drawn = (run: Function, params: ReadonlyArray<Param>): ReadonlyArray<Call> => {
  const pools = params
    .filter(each => each.kind === 'value' || !(each.optional || each.rest))
    .map(pool)
  const all = pools.reduce((count, each) => count * each.length, 1)
  const by = Math.max(1, Math.ceil(all / MOST))
  return Array.from({ length: Math.ceil(all / by) }, (_, nth): Call => lie => {
    let left = nth * by
    const args = pools.map(each => {
      const [isValue, given] = each[left % each.length]!
      left = Math.floor(left / each.length)
      return isValue ? lie((given as () => unknown)()) : given
    })
    return Reflect.apply(run, undefined, args)
  })
}

const modules = import.meta.glob('../../src/**/*.ts')

/** The function a taker names. */
export const loaded = async ({ name, entry, path }: Taker): Promise<Function> => {
  const file = sourceOf.get(entry)
  let at: unknown = file === undefined ? undefined : await modules[file]?.()
  // cast: a module, or an object of functions in one
  for (const each of path) at = (at as Readonly<Record<string, unknown>> | undefined)?.[each]
  if (typeof at !== 'function') throw new Error(`${name} is no function`)
  return at
}
const sourceOf = new Map(
  publishedEntries().map(({ specifier, file }) => [
    specifier.replace(/^[^/]*\/[^/]*/, '') || '/',
    `../../src/${file.slice(srcDirectory.length)}`,
  ]),
)
