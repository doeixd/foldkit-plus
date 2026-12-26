/**
 * Every published function that takes a caller's value meets one that answers
 * otherwise when it is read again. What the function says must be what it says
 * of a value that holds still: a place read twice, with both readings acted
 * on, is two values (rule 35, row 298).
 *
 * The functions are the ones the checker finds a caller's value in the
 * parameters of (`valueTakers`), so a new export is asked with no edit here.
 * One no call reaches is in `UNREACHED`, compared exactly: a new export that
 * no call reaches fails, and the list may only shrink. A method of a value a
 * function gives back (`intent(...).can`) is no export and is not asked.
 */
import { tried, type Call, type Tried } from './support/lyingValue.js'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Aggregate from '../src/aggregates.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as History from '../src/history.js'
import { Arr, Bool, Eq, Expr, Num, Path, Rec, Transition } from '../src/index.js'
import * as Journal from '../src/journal.js'
import * as Visible from '../src/journalVisible.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Kept from '../src/kept.js'
import * as Language from '../src/language.js'
import * as Lowered from '../src/lowered.js'
import * as LoweredObserved from '../src/loweredObserved.js'
import * as Machine from '../src/machine.js'
import * as Interpreter from '../src/interpreter.js'
import * as Migration from '../src/migration.js'
import * as Policy from '../src/policy.js'
import * as Sql from '../src/sql.js'
import * as SqlStored from '../src/sqlStored.js'
import * as Tooling from '../src/tooling.js'
import * as Kit from '../src/kit.js'
import { UNREACHED } from './support/takersUnreached.js'
import { publishedEntries, srcDirectory } from './support/typeCensusProgram.js'
import { valueTakers, type Param, type Taker } from './support/valueTakers.js'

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

/** The calls the pools below do not make, by name. Each `lie` is one value a caller hands over. */
const calls: Readonly<Record<string, Call>> = {
  '/fn#run': lie => Fn.run(twice, lie({ a: row() })),
  '/fn#runChecked': lie => Fn.runChecked(twice, lie({ a: row() })),
  '/history#record': lie => {
    const one = Result.getOrThrow(
      History.record(recording(), lie({ _tag: 'Set', input: input() }), {}),
    )
    return [one.result, one.recording.entries]
  },
  '/history#recording': lie => History.recording(machine, lie(state())),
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
    History.authorContract(Transition.contract({ state: State, input: Input }), lie(state())),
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
  '/kit#carry': lie => Kit.findReader(Kit.carry({}, slot, lie(row())), slot),
  '/lowered#copiedRoot': lie => Lowered.copiedRoot(check, lie(row())),
  '/lowered#decoded': lie => Lowered.decoded(check, lie(row())),
  '/lowered#taken': lie => Lowered.taken(check, lie(row()), 'Input'),
  '/machine#applyObserved': lie => Machine.applyObserved(lie(state()), lie(writes())),
  '/lowered/observed#applyObserved': lie =>
    LoweredObserved.applyObserved(lie(state()), lie(writes())),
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
  '/#Arr.keyed': () => Arr.keyed(Row, each => each.id),
  '/#Arr.make': lie => Arr.make(Schema.Array(Row), lie(rows())),
  '/#Transition.append': lie =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state: s }) => [Transition.append(s.tags, lie(3))],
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
const drawn = (run: Function, params: ReadonlyArray<Param>): ReadonlyArray<Call> => {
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

/**
 * The functions that read a place twice and act on both readings, each with
 * why that decides nothing. Compared exactly.
 */
const READS_TWICE: Readonly<Record<string, string>> = {
  '/#Node.textIdentity':
    'gives back the value it was given where nothing in it changes, so its parts keep their identity; it is run on values a reader has copied',
  '/#Path.set':
    'keeps the rows it is given as they are, since a view tells rows apart by identity, and a program’s own state is what the program gives',
  '/journal#encodePending':
    'reads the command again to check that its text reads back as it, and refuses where the two differ',
  '/lowered/observed#applyObserved':
    'owed: puts a write in the state as it was given, after comparing it with what stands there. A write parsed from JSON holds still',
  '/machine#applyObserved': 'owed, as the one of `./lowered/observed`',
  '/lowered#among': 'called by emitted code, on the copy its step made of what a caller gave',
  '/lowered#equals': 'as `among`',
  '/lowered#is': 'as `among`',
  '/lowered#isIn': 'as `among`',
  '/sql#toKeyWhere':
    'may bind the second reading whole, never one it did not admit: what is bound is decoded from the text the key was admitted as (`key-sql.test.ts`)',
}

const modules = import.meta.glob('../src/**/*.ts')
const takers = valueTakers()

/** The function a taker names. */
const loaded = async ({ name, entry, path }: Taker): Promise<Function> => {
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
    `../src/${file.slice(srcDirectory.length)}`,
  ]),
)

const summed = async (tries: ReadonlyArray<Call>): Promise<Pick<Tried, 'read' | 'twice'>> => {
  let read = false
  let twice: string | undefined
  for (const call of tries) {
    const one = await tried(call)
    read ||= one.read
    twice ??= one.twice
  }
  return { read, twice }
}

describe('a published function that takes a value', () => {
  it('says of one that answers otherwise what it says of one that holds still', async () => {
    const unreached: Array<string> = []
    const twice: Record<string, string> = {}
    for (const taker of takers) {
      const run = await loaded(taker)
      const own = calls[taker.name]
      const found = await summed([
        ...(own === undefined ? [] : [own]),
        ...taker.calls.flatMap(params => drawn(run, params)),
      ])
      if (!found.read) unreached.push(taker.name)
      if (found.twice !== undefined) twice[taker.name] = found.twice
    }
    expect([
      ...Object.entries(twice)
        .filter(([name]) => !Object.hasOwn(READS_TWICE, name))
        .map(
          ([name, places]) =>
            `${name} answers by a second reading. Take the value once where it enters; only where the second reading decides nothing, add a row to READS_TWICE in test/takers-read-once.test.ts that says why. Read twice: ${places}`,
        ),
      ...Object.keys(READS_TWICE)
        .filter(name => !Object.hasOwn(twice, name))
        .map(
          name =>
            `${name} is not seen to read twice: delete its row of READS_TWICE in test/takers-read-once.test.ts`,
        ),
      ...unreached
        .filter(name => !UNREACHED.includes(name))
        .map(
          name =>
            `${name} takes a value and no call reads one and answers. Add a call to \`calls\` in test/takers-read-once.test.ts, "'${name}': lie => …"; where it takes no data of a caller's, add the line "'${name}'," to test/support/takersUnreached.ts`,
        ),
      ...UNREACHED.filter(name => !unreached.includes(name)).map(
        name =>
          `${name} is reached, or is no published taker of a value: delete its line of test/support/takersUnreached.ts`,
      ),
    ]).toEqual([])
  }, 180_000)

  it('is what each call here is of', () => {
    const names = new Set(takers.map(each => each.name))
    expect(Object.keys(calls).filter(name => !names.has(name))).toEqual([])
  })
})

/** What the question itself must tell apart. */
describe('a value read again', () => {
  type N = { readonly n: number }
  it.each<readonly [string, boolean, (given: N) => unknown]>([
    ['is read once', false, ({ n }) => [n, n]],
    ['is spread', false, given => ({ ...given })],
    [
      'is tested for a key, then read',
      false,
      given => ('n' in given && Object.hasOwn(given, 'n') ? given.n : 0),
    ],
    ['is checked in one reading and used in another', true, given => (given.n === 1 ? given.n : 0)],
    [
      'is checked by its descriptor and used by a get',
      true,
      given => [Object.getOwnPropertyDescriptor(given, 'n')?.value, given.n],
    ],
  ])('%s', async (_, caught, run) => {
    const { read, twice } = await tried(lie => run(lie({ n: 1 })))
    expect([read, twice !== undefined]).toEqual([true, caught])
  })
  it('is one argument of two', async () => {
    const same = (a: N, b: N) => a.n === b.n && a.n === b.n
    expect((await tried(lie => same(lie({ n: 1 }), lie({ n: 1 })))).twice).toBeDefined()
  })
})
