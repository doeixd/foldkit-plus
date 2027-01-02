/**
 * The calls `methods-read-once.test.ts` makes of the functions a published
 * function gives back, by the name `valueMethods` finds each under. A test
 * that reads it imports `lyingValue.ts` first.
 */
import type { Call } from './lyingValue.js'
import { Effect, Option, Result, Schema } from 'effect'
import { nodeOf } from '../../src/build.js'
import * as Compile from '../../src/compile.js'
import { OrderedEnum } from '../../src/domain.js'
import * as Fn from '../../src/fn.js'
import * as History from '../../src/history.js'
import { Arr, Bool, Eq, Node, Num, Ord, Path, Rec, Transition } from '../../src/index.js'
import * as Interpreter from '../../src/interpreter.js'
import * as Key from '../../src/key.js'
import { reads } from '../../src/lowered.js'
import * as Machine from '../../src/machine.js'
import * as Migration from '../../src/migration.js'
import * as Policy from '../../src/policy.js'
import * as SqlWriter from '../../src/sqlWriter.js'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
const State = Schema.Struct({ n: Schema.Int, row: Row, list: Schema.Array(Row) })
const Input = Schema.Struct({ n: Schema.Int, row: Row })
const row = () => ({ id: 'a', n: 1 })
const state = () => ({ n: 1, row: row(), list: [row(), { id: 'b', n: 2 }] })
const input = () => ({ n: 2, row: row() })
/** Each place is read by the guard, the writes and the record. */
const step = Transition.make({
  state: State,
  input: Input,
  when: ({ state: s, input: i }) =>
    Bool.and(Bool.and(Num.gt(s.n, 0), Num.lt(s.n, 9)), Eq.equals(s.row, i.row)),
  apply: ({ state: s, input: i }) => [
    Transition.set(s.n, Num.add(s.n, Num.add(i.n, i.n))),
    Transition.set(s.row, i.row),
  ],
})
const machine = Machine.make({ state: State, transitions: { Set: step } })
const set = Machine.intent(machine.transitions.Set)
const $ = Path.from(State)
const doubled = Num.add($.n, $.n)
const small = Bool.and(Num.gt($.n, 0), Num.lt($.n, 9))
const twice = Fn.make({ a: Row }, ({ a }) => Num.add(a.n, a.n))
const moved = Migration.make({
  from: Row,
  to: Row,
  transform: ({ from }) => Rec.make(Row, { id: from.id, n: Num.add(from.n, from.n) }),
})
const policy = Policy.make({
  row: Row,
  principal: Input,
  rules: ({ row: r, principal }) => ({
    Read: Bool.and(Num.gt(r.n, 0), Num.lt(r.n, principal.n)),
  }),
})
const backend = Interpreter.makeMemoryBackend()
const plan = Effect.runSync(
  Effect.provideService(Interpreter.prepare(doubled), Interpreter.Interpreter, backend),
)
const contract = Transition.contract({ state: State, input: Input })
const Pair = Schema.Struct({ id: Schema.Int, at: Schema.Tuple([Schema.Int, Schema.Int]) })
const pair = () => ({ id: 1, at: [1, 2] as const })
const Parted = Arr.keyed(
  Pair,
  Key.by(each => [each.id, each.at]),
)
const structured = Option.getOrThrow(
  Option.flatMap(Option.fromUndefinedOr(Arr.keyDeclarationOfAst(Parted.ast)), each =>
    Option.fromUndefinedOr(each.structured),
  ),
)
const level = OrderedEnum.make(['low', 'mid', 'high'])
const keyed = Schema.Struct({ a: Schema.Int, b: Schema.Tuple([Schema.Int, Schema.Int]) })
const key = () => ({ a: 1, b: [2, 3] as const })
const host = Effect.runSync(
  History.fromHost({
    name: 'answers with the state it is sent',
    fidelity: 'full',
    target: Option.none(),
    run: sent => Effect.succeed({ _tag: 'Admitted', next: sent.state, emitted: [] }),
  }).prepare(machine, ['Set'], 'host'),
)
interface Table {
  readonly name: string
  readonly columns: Readonly<Record<string, string>>
}
const statements = SqlWriter.make({
  table: ({ name, columns }: Table): SqlWriter.SqlTable<string, string> => {
    const at = (key: string) =>
      Result.succeed({
        ref: key,
        name: key,
        type: { sql: columns[key] ?? 'text', kind: 'scalar' } as const,
      })
    return { name, at: path => at(path.join('_')), named: at, id: () => at('id') }
  },
  text: (sql): ReadonlyArray<unknown> => [sql],
  param: value => [value],
  join: parts => parts.flat(),
  column: name => [name],
  from: ({ name }) => Result.succeed([name]),
  update: (sets, where) => ({ sets, where }),
})
const table: Table = { name: 'rows', columns: { n: 'integer', row_id: 'text', row_n: 'integer' } }
const Flat = Schema.Struct({ n: Schema.Int })
const add = Transition.make({
  state: Flat,
  input: Input,
  when: ({ input: i }) => Bool.and(Num.gt(i.n, 0), Num.lt(i.n, 9)),
  apply: ({ state: s, input: i }) => [Transition.set(s.n, Num.add(s.n, i.n))],
})
const sent = () => ({ _tag: 'Sent', arm: 'Set', input: input(), supplied: {} }) as const

const destination = contract.emits(Schema.TaggedStruct('Seen', { row: Row })).implement({
  apply: () => [],
  emits: ({ state }) => [Transition.emit('Seen', { row: state.row })],
}).emits[0]!.destination!
const checkEmit: Call = lie => destination.test(undefined, lie({ _tag: 'Seen', row: row() }))

export const calls: Readonly<Record<string, Call>> = {
  'Destination.test': checkEmit,
  'EmitDestination.test': checkEmit,
  'OwnShape.refused': lie => reads(null).shape!.refused!(lie({ _tag: 'Refusal', ...row() })),
  'EnvReads.compare': lie => {
    const value = lie(row())
    const walk = reads(value)
    return walk.compare(walk.end(value))
  },
  '/#Arr.count()': lie => nodeOf(Arr.count()(lie([1, 2]))),
  '/#Arr.has()': lie => nodeOf(Arr.has(2)(lie([1, 2]))),
  '/#Eq.equivalence()': lie => Eq.equivalence(keyed)(lie(key()), lie(key())),
  '/compile#expr()': lie => Compile.expr(small)(lie(state())),
  '/compile#machine()': lie =>
    Compile.machine(machine)(lie(state()), lie({ _tag: 'Set', input: input() })),
  '/compile#machineClient()': lie =>
    Compile.machineClient(machine)(lie(state()), lie({ _tag: 'Set', input: input() })),
  '/compile#migration()': lie => Compile.migration(moved)(lie(row())),
  '/compile#transition()': lie => Compile.transition(step)(lie(state()), lie(input())),
  '/key#decodeJson()': lie => Key.decodeJson(keyed)(lie(key())),
  '/key#encode()': lie => Key.encode(keyed)(lie(key())),
  '/key#encodeJson()': lie => Key.encodeJson(keyed)(lie(key())),
  '/key#encodeSegments()': lie => Key.encodeSegments(keyed)(lie(key())),
  '/key#equivalence()': lie => Key.equivalence(keyed)(lie(key()), lie(key())),
  '/key#hash()': lie => Key.hash(keyed)(lie(key())),
  '/key#order()': lie => Key.order(keyed)(lie(key()), lie(key())),
  'AuthorBuilder.send': lie =>
    History.author(machine, state())
      .send(machine.transitions.Set, lie(input()), History.Expect.refused('Input'))
      .done(),
  'AuthorBuilder.sendRaw': lie =>
    History.author(machine, state())
      .sendRaw(lie({ message: { _tag: 'Set', input: input() } }), History.Expect.refused('Input'))
      .done(),
  'ContractAuthorBuilder.send': lie =>
    History.authorContract(contract, state())
      .send(lie(input()), History.Expect.refused('Input'))
      .done(),
  'Intent.can': lie => set.can(lie({ state: state(), input: input() })),
  'Intent.message': lie => set.message(lie(input())),
  'InterpreterBackend.allow': lie =>
    backend.allow(policy, policy.rules.Read, lie({ row: row(), principal: input() })),
  'InterpreterBackend.eval': lie => backend.eval(small, lie(state())),
  'InterpreterBackend.judge': lie => backend.judge(small, lie(state())),
  'InterpreterBackend.residualize': lie =>
    Effect.map(backend.residualize(small, lie(state())), nodeOf),
  'InterpreterBackend.runFn': lie => backend.runFn(twice, lie({ a: row() })),
  'InterpreterBackend.step': lie => backend.step(step, lie(state()), lie(input())),
  'Prepared.step': lie => host.step(lie(state()), lie(sent())),
  'PreparedPlan.evaluate': lie => plan.evaluate(lie(state())),
  'PreparedPlan.evaluateSync': lie => plan.evaluateSync(lie(state())),
  'SqlStatements.toUpdate': lie =>
    statements.toUpdate(add, lie(input()), table, { dialect: 'postgres' }),
  'StructuredKey.encode': lie => structured.encode(lie([1, [2, 3]])),
  'StructuredKey.order': lie => structured.order(lie([1, [2, 3]]), lie([1, [2, 4]])),
  'StructuredKey.read': lie => structured.read(lie(pair())),
  'StructuredKey.rowKey': lie => structured.rowKey(lie(pair())),
  'StructuredKey.unchanged': lie => structured.unchanged(lie(pair()), lie(pair())),
  '/#Node.$is()': lie => Node.$is('Lit')(lie(nodeOf(doubled))),
  '/#Ord.order()': lie => Ord.order(Schema.Int)(lie(1), lie(2)),
  'OrderedEnum.between': lie => level.between(lie('low'), lie('mid'), lie('high')),
  'OrderedEnum.distance': lie => level.distance(lie('low'), lie('mid')),
  'OrderedEnum.gt': lie => level.gt(lie('low'), lie('mid')),
  'OrderedEnum.gte': lie => level.gte(lie('low'), lie('mid')),
  'OrderedEnum.lt': lie => level.lt(lie('low'), lie('mid')),
  'OrderedEnum.lte': lie => level.lte(lie('low'), lie('mid')),
  'OrderedEnum.next': lie => level.next(lie('low')),
  'OrderedEnum.prev': lie => level.prev(lie('mid')),
  'OrderedEnum.rank': lie => level.rank(lie('mid')),
  'StructuredKey.decode': lie => structured.decode(lie('[1,[2,3]]')),
}
