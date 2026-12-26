/**
 * A document's laws (#534): what every snapshot keeps, judged where an
 * operation commits, refused as `Invalid` with the law's id, and judged as a
 * hint by a replica's `submit` before its outbox.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Exit, Option, Result, Schema, Scope } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import type * as Update from 'foldkit/update'
import {
  ActorId,
  Cursor,
  DocumentId as JournalDocumentId,
  Journal,
  OpId,
  type Journal as JournalShape,
} from 'foldkit-durable'
import { MessageSet, Projection, Surface } from 'foldkit-surface'
import { Arr, Eq, Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { afterEach, describe, expect, it } from 'vitest'
import {
  Sync,
  SyncRefusal,
  documentId,
  localSequence,
  opId,
  replicaId,
  sequence,
  type Operation,
  type WrittenOperation,
} from '../src/index.js'
import { journalExchange, reaction, serverJournal } from '../src/journal.js'
import { SyncDeclared } from '../src/metakit.js'
import { memoryStorage } from './memoryStorage.js'

const Todo = Schema.Struct({ id: Schema.String, title: Schema.String })
const Model = Schema.Struct({ todos: Schema.Array(Todo), filter: Schema.String })
type Model = typeof Model.Type
const Message = defineMessageUnion({
  CreatedTodo: { id: Schema.String, title: Schema.String },
  DuplicatedTodo: { id: Schema.String, from: Schema.String },
  RemovedTodo: { id: Schema.String },
  ImportedTodo: { id: Schema.String, title: Schema.String },
  ChangedFilter: { filter: Schema.String },
})
type Message = typeof Message.Type

const added = (model: Model, todo: typeof Todo.Type): Model => ({
  ...model,
  todos: [...model.todos, todo],
})
const update = (model: Model, message: Message): Update.Return<Model, Message> =>
  Message.match<Update.Return<Model, Message>>(message, {
    CreatedTodo: ({ id, title }) => ({ model: added(model, { id, title }) }),
    ImportedTodo: ({ id, title }) => ({ model: added(model, { id, title }) }),
    DuplicatedTodo: ({ id, from }) => ({
      model: added(model, {
        id,
        title: model.todos.find(todo => todo.id === from)?.title ?? '',
      }),
    }),
    RemovedTodo: ({ id }) => ({
      model: { ...model, todos: model.todos.filter(todo => todo.id !== id) },
    }),
    ChangedFilter: ({ filter }) => ({ model: { ...model, filter } }),
  })
const App = Surface.application({ Model, Message, initial: { todos: [], filter: '' }, update })
const Created = MessageSet.make(App, [Message.CreatedTodo])
const Imported = MessageSet.make(App, [Message.ImportedTodo])

const options = {
  documentId: documentId('todos-capped'),
  shared: Projection.pick(App.model.todos),
  durable: MessageSet.make(App, [Message.CreatedTodo, Message.DuplicatedTodo, Message.RemovedTodo]),
  serverOnly: Imported,
}

/** The guide's cap, as a law: no rule of `authorize` names it. */
const { model } = Path.forEnv({ model: options.shared.schema })
const Capped = Sync.forApplication(App)
  .withPrincipal<string>()
  .make({
    ...options,
    laws: {
      atMost100Todos: {
        holds: SyncDeclared.holds(Num.lte(Arr.count(model.todos), 100)),
        message: 'A list holds 100 todos',
        path: ['todos'],
      },
    },
  })
/** The same document before the law was added. */
const Uncapped = Sync.forApplication(App).withPrincipal<string>().make(options)
const most = Number.MAX_SAFE_INTEGER
/** A law metakit cannot evaluate from the second todo on: the product is past ±(2^53−1). */
const Exact = Sync.forApplication(App)
  .withPrincipal<string>()
  .make({
    ...options,
    laws: {
      exact: {
        holds: SyncDeclared.holds(Num.lte(Num.mul(Arr.count(model.todos), most), most)),
        message: 'The count stays exact',
        path: ['todos'],
      },
    },
  })
type Shared = Parameters<typeof Capped.replay>[0]
const key = JournalDocumentId.make('todos-capped')
const encode = Schema.encodeSync(Message)
const decodeRefusal = Schema.decodeUnknownSync(SyncRefusal)

const scopes: Array<Scope.Closeable> = []
const folders: Array<string> = []
afterEach(() => {
  for (const scope of scopes.splice(0)) Effect.runSync(Scope.close(scope, Exit.void))
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

type TodosJournal = JournalShape<Operation, Shared, string>

const openJournal = (
  sync: typeof Capped | typeof Uncapped | typeof Exact,
  at = ':memory:',
): TodosJournal => {
  const scope = Effect.runSync(Scope.make())
  scopes.push(scope)
  return Effect.runSync(
    Journal.make<Operation, Shared, string>({
      ...sync.journalContract(),
      file: at,
      opId: operation => OpId.make(operation.opId),
      actorId: principal => ActorId.make(principal),
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  )
}

const file = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'laws-'))
  folders.push(folder)
  return join(folder, 'todos.sqlite')
}

/** An entry as a replica would send it. */
const entry = (message: Message, replica = 'tab', n = 1): WrittenOperation =>
  Capped.journalContract().operation.encode({
    protocolVersion: 1,
    schemaVersion: 1,
    documentId: documentId('todos-capped'),
    replicaId: replicaId(replica),
    localSequence: localSequence(n),
    opId: opId(`${replica}:${n}`),
    baseCursor: sequence(0),
    message: encode(message),
  })

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

/** `count` todos committed, from the replica `seed`. */
const fill = (journal: TodosJournal, count: number, from = 1) =>
  run(
    journal.appendAll(
      key,
      Array.from({ length: count }, (_, index) =>
        entry(
          Message.CreatedTodo({ id: `t${from + index}`, title: 'chore' }),
          'seed',
          from + index,
        ),
      ),
      'ada',
    ),
  )

interface Reply {
  readonly rejected: ReadonlyArray<string>
  readonly acknowledged: ReadonlyArray<string>
  readonly refusals?: ReadonlyArray<{ readonly opId: string; readonly refusal: unknown }>
}

const exchange = async (
  journal: TodosJournal,
  pending: ReadonlyArray<WrittenOperation>,
): Promise<Reply> =>
  (await journalExchange({ sync: Capped, journal, principal: 'ada' }).exchange(
    sequence(0),
    pending,
  )) as Reply

const count = (journal: TodosJournal) =>
  run(journal.load(key)).then(loaded => loaded.snapshot.todos.length)

/** `transition` as a page that is sent its definition holds it: with no Schema, and what it asks on record. */
const loaded = async <S, I, Sup>(transition: Transition.Transition<S, I, never, Sup>) =>
  Result.getOrThrow(
    Interpreter.load(
      await run(Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 })),
      [],
    ),
  )

describe('a transition loaded from its definition', () => {
  it('is checked against the laws, and keeps in the replay what it asks of the Message', async () => {
    const Counted = Schema.Struct({ count: Schema.Int })
    const By = Schema.Literals(['a', 'b', 'c'])
    const Named = defineMessageUnion({ Set: { by: By } })
    const Counting = Surface.application({
      Model: Counted,
      Message: Named,
      initial: { count: 0 },
      update: (model: typeof Counted.Type) => ({ model: { ...model, count: 1 } }),
    })
    const shared = Projection.pick(Counting.model.count)
    const { model } = Path.forEnv({ model: shared.schema })
    const setting = (count: number, by: Schema.Codec<typeof By.Type>) =>
      Transition.make({
        state: Schema.Struct({ model: shared.schema }),
        input: Schema.TaggedStruct('Set', { by }),
        apply: ({ state }) => [Transition.set(state.model.count, count)],
      })
    const make = (
      transition: Transition.Transition<
        { readonly model: { readonly count: number } },
        { readonly _tag: 'Set'; readonly by: typeof By.Type }
      >,
    ) =>
      Sync.forApplication(Counting).make({
        documentId: documentId('counted'),
        shared,
        durable: MessageSet.make(Counting, [Named.Set]),
        laws: {
          low: { holds: SyncDeclared.holds(Num.lte(model.count, 9)), message: 'At most 9' },
        },
        transitions: { Set: SyncDeclared.transition(transition) },
      })
    // The Message's own Schema allows 'c': what refuses it is on the definition's record alone.
    const asking = Schema.Literals(['a', 'b'])
    for (const over of [setting(10, By), await loaded(setting(10, asking))])
      expect(() => make(over)).toThrow('violates a shared-state invariant')
    const document = make(await loaded(setting(1, asking)))
    const replica = await run(document.openReplica(memoryStorage(), { replicaId: replicaId('r') }))
    const submit = (by: typeof By.Type) => run(Effect.exit(replica.submit(Named.Set({ by }))))
    expect(Exit.isFailure(await submit('c'))).toBe(true)
    expect(await run(replica.shared)).toEqual({ count: 0 })
    expect(Exit.isSuccess(await submit('a'))).toBe(true)
    expect(await run(replica.shared)).toEqual({ count: 1 })
  })
})

describe('a law', () => {
  it('rejects an unreachable transition and a transition that breaks an expression law', () => {
    const state = Schema.Struct({ model: options.shared.schema })
    const input = Message.CreatedTodo
    const rule = {
      holds: SyncDeclared.holds(Num.lte(Arr.count(model.todos), 0)),
      message: 'Must stay empty',
    }
    const make = (transition: Transition.Transition<typeof state.Type, typeof input.Type>) =>
      Sync.forApplication(App).make({
        ...options,
        laws: { empty: rule },
        transitions: { CreatedTodo: SyncDeclared.transition(transition) },
      })
    expect(() =>
      make(Transition.make({ state, input, when: () => false, apply: () => [] })),
    ).toThrow('unreachable guard')
    // Reachable on its own, and never under the law.
    expect(() =>
      make(
        Transition.make({
          state,
          input,
          when: ({ state }) => Num.gt(Arr.count(state.model.todos), 0),
          apply: () => [],
        }),
      ),
    ).toThrow('unreachable guard')
    expect(() =>
      make(
        Transition.make({
          state,
          input,
          apply: ({ state }) => [Transition.set(state.model.todos, [{ id: '1', title: 'one' }])],
        }),
      ),
    ).toThrow('violates a shared-state invariant')
  })

  it('rejects a transition under a tag the document does not record', () => {
    const local = SyncDeclared.transition(
      Transition.make({
        state: Schema.Struct({ model: options.shared.schema }),
        input: Message.ChangedFilter,
        apply: () => [],
      }),
    )
    expect(() =>
      Sync.forApplication(App).make({
        ...options,
        // @ts-expect-error ChangedFilter is neither durable nor server-only
        transitions: { ChangedFilter: local },
      }),
    ).toThrow('Sync.make: "ChangedFilter" is not a recorded Message')
  })

  it('refuses a Message whose transition guard is false, in the replica and in the journal', async () => {
    const only = [{ id: 'only', title: 'The one todo' }]
    const Single = Sync.forApplication(App)
      .withPrincipal<string>()
      .make({
        ...options,
        transitions: {
          CreatedTodo: SyncDeclared.transition(
            Transition.make({
              state: Schema.Struct({ model: options.shared.schema }),
              input: Message.CreatedTodo,
              when: ({ state }) => Num.lt(Arr.count(state.model.todos), 1),
              apply: ({ state }) => [Transition.set(state.model.todos, only)],
            }),
          ),
        },
      })
    const journal = openJournal(Single)
    const reply = (await journalExchange({ sync: Single, journal, principal: 'ada' }).exchange(
      sequence(0),
      [1, 2].map(n => entry(Message.CreatedTodo({ id: `t${n}`, title: 'x' }), 'tab', n)),
    )) as Reply
    expect([reply.acknowledged, reply.rejected]).toEqual([['tab:1'], ['tab:2']])
    expect((await run(journal.load(key))).snapshot.todos).toEqual(only)

    const replica = await run(Single.openReplica(memoryStorage(), { replicaId: replicaId('r') }))
    const submit = (id: string) =>
      run(Effect.exit(replica.submit(Message.CreatedTodo({ id, title: 'x' }))))
    expect(Exit.isSuccess(await submit('a'))).toBe(true)
    expect(Exit.isFailure(await submit('b'))).toBe(true)
    expect((await run(replica.shared)).todos).toEqual(only)
    expect((await run(replica.status)).pending).toBe(1)
    // A tag with no declaration is still replayed by the application's update.
    await run(replica.submit(Message.RemovedTodo({ id: 'only' })))
    expect((await run(replica.shared)).todos).toEqual([])
  })
  it('refuses at 100 every durable Message that grows the list, as Invalid naming the law', async () => {
    const journal = openJournal(Capped)
    await fill(journal, 100)
    const reply = await exchange(journal, [
      entry(Message.DuplicatedTodo({ id: 'copy', from: 't1' }), 'tab', 1),
      entry(Message.CreatedTodo({ id: 'new', title: 'one more' }), 'tab', 2),
      entry(Message.RemovedTodo({ id: 't1' }), 'tab', 3),
    ])
    expect(reply.rejected).toEqual(['tab:1', 'tab:2'])
    expect(reply.acknowledged).toEqual(['tab:3'])
    const invalid = SyncRefusal.Invalid({
      entity: Option.none(),
      rule: Option.some('atMost100Todos'),
      message: 'A list holds 100 todos',
      path: ['todos'],
    })
    expect(reply.refusals?.map(({ refusal }) => decodeRefusal(refusal))).toEqual([invalid, invalid])
    expect(Sync.isInvalidBy(invalid, Capped.laws.atMost100Todos)).toBe(true)
    expect(await count(journal)).toBe(99)
  })

  it('reaches the replica whose concurrent edit lost, which reads it with isInvalidBy', async () => {
    const journal = openJournal(Capped)
    await fill(journal, 99)
    const transport = Sync.transport.fromPromise(
      journalExchange({ sync: Capped, journal, principal: 'ada' }),
    )
    const open = (name: string) =>
      run(Capped.openReplica(memoryStorage(), { replicaId: replicaId(name) }))
    const ada = await open('ada')
    const ben = await open('ben')
    for (const replica of [ada, ben]) await run(replica.synchronize.pipe(Effect.provide(transport)))
    // Each adds the hundredth: each holds the law over what it holds.
    await run(ada.submit(Message.CreatedTodo({ id: 'a', title: 'mine' })))
    await run(ben.submit(Message.CreatedTodo({ id: 'b', title: 'mine' })))
    for (const replica of [ada, ben]) await run(replica.synchronize.pipe(Effect.provide(transport)))
    expect((await run(ada.status)).rejected).toEqual([])
    const [rejection] = (await run(ben.status)).rejected
    expect(
      Option.exists(rejection!.refusal, refusal =>
        Sync.isInvalidBy(refusal, Capped.laws.atMost100Todos),
      ),
    ).toBe(true)
    expect((await run(ben.shared)).todos.map(todo => todo.id)).not.toContain('b')
  })

  it('names itself, and judges any two snapshots for an audit', () => {
    expect(Capped.laws).toEqual({
      atMost100Todos: { id: 'atMost100Todos', message: 'A list holds 100 todos', path: ['todos'] },
    })
    const of = (n: number): Shared => ({
      todos: Array.from({ length: n }, (_, index) => ({ id: `t${index}`, title: '' })),
    })
    expect(Capped.judge(of(100), of(100))).toEqual(Option.none())
    expect(Capped.judge(of(101), of(101))).toEqual(Option.some(Capped.laws.atMost100Todos))
    expect(Uncapped.laws).toEqual({})
    expect(Uncapped.judge(of(101), of(101))).toEqual(Option.none())
  })

  it('is matched by its id only, in an Invalid', () => {
    const law = Capped.laws.atMost100Todos
    const invalidBy = (rule: Option.Option<string>) =>
      SyncRefusal.Invalid({ entity: Option.none(), rule, message: law.message, path: [] })
    expect(Sync.isInvalidBy(invalidBy(Option.some('another')), law)).toBe(false)
    expect(Sync.isInvalidBy(invalidBy(Option.none()), law)).toBe(false)
    expect(Sync.isInvalidBy(SyncRefusal.Forbidden({ reason: Option.some(law.message) }), law)).toBe(
      false,
    )
  })

  it('names the first broken law in the order declared', () => {
    const Two = Sync.forApplication(App).make({
      ...options,
      laws: {
        named: { holds: ({ after }) => after.todos.every(todo => todo.title !== ''), message: 'n' },
        few: { holds: ({ after }) => after.todos.length <= 1, message: 'f' },
      },
    })
    const after = {
      todos: [
        { id: 'a', title: '' },
        { id: 'b', title: '' },
      ],
    }
    expect(Two.judge({ todos: [] }, after)).toEqual(Option.some(Two.laws.named))
    expect(Two.laws.few.path).toEqual([])
  })

  it('refuses where the contract is made words a refusal cannot carry', () => {
    const law = (message: string, path: ReadonlyArray<'todos'> = []) => ({
      holds: () => true,
      message,
      path,
    })
    expect(() =>
      Sync.forApplication(App).make({ ...options, laws: { ['l'.repeat(501)]: law('m') } }),
    ).toThrow(/does not fit a refusal/)
    expect(() =>
      Sync.forApplication(App).make({ ...options, laws: { long: law('m'.repeat(501)) } }),
    ).toThrow(/does not fit a refusal/)
    expect(() =>
      Sync.forApplication(App).make({
        ...options,
        laws: {
          wide: law(
            'm',
            Array.from({ length: 17 }, () => 'todos' as const),
          ),
        },
      }),
    ).toThrow(/does not fit a refusal/)
    expect(
      Sync.forApplication(App).make({ ...options, laws: { fits: law('m'.repeat(500)) } }).laws.fits
        .message,
    ).toHaveLength(500)
  })
})

describe('a document already breaking a law', () => {
  it('takes the operation that repairs it, and refuses one that does not', async () => {
    const at = file()
    // 101 todos, committed before the law was added.
    await fill(openJournal(Uncapped, at), 101)
    const journal = openJournal(Capped, at)
    const reply = await exchange(journal, [
      entry(Message.CreatedTodo({ id: 'more', title: 'x' }), 'tab', 1),
      entry(Message.RemovedTodo({ id: 't1' }), 'tab', 2),
    ])
    expect(reply.rejected).toEqual(['tab:1'])
    expect(reply.acknowledged).toEqual(['tab:2'])
    expect(await count(journal)).toBe(100)
  })
})

describe("the server's own appends", () => {
  it('are judged: appendAsServer is refused with the law', async () => {
    const journal = openJournal(Capped)
    await fill(journal, 100)
    const server = await run(serverJournal({ sync: Capped, journal, server: 'todos-server' }))
    const refused = await run(
      Effect.flip(
        server.appendAsServer(Message.ImportedTodo({ id: 'i', title: 'x' }), { key: 'import/i' }),
      ),
    )
    expect(refused).toMatchObject({ _tag: 'OperationRejectedError', rule: 'atMost100Todos' })
    expect(await count(journal)).toBe(100)
  })

  it("park a reaction's refused append at once", async () => {
    const journal = openJournal(Capped)
    await fill(journal, 99)
    let calls = 0
    const server = await run(
      serverJournal({
        sync: Capped,
        journal,
        server: 'todos-server',
        reactions: [
          reaction(Capped, {
            name: 'import',
            on: Created,
            appends: Imported,
            run: trigger =>
              Effect.sync(() => {
                calls += 1
                return [Message.ImportedTodo({ id: `i-${trigger.message.id}`, title: 'x' })]
              }),
          }),
        ],
      }),
    )
    // The reaction's cursor starts here: only what commits next triggers it.
    await run(server.react)
    await exchange(journal, [entry(Message.CreatedTodo({ id: 'last', title: 'x' }), 'tab', 1)])
    await run(server.react)
    expect(calls).toBe(1)
    expect((await run(server.parked)).map(parked => parked.sequence)).toEqual([100])
    expect(await count(journal)).toBe(100)
    expect((await run(journal.read(key, Cursor.make(99)))).map(row => row.operation.opId)).toEqual([
      'tab:1',
    ])
  })
})

/**
 * A law metakit refuses to evaluate over a snapshot does not hold of it: the
 * operation is refused by the law, as one that makes it false is.
 */
describe('a law whose evaluation is refused', () => {
  it('is a broken law in the replica, before the outbox', async () => {
    const replica = await run(Exact.openReplica(memoryStorage(), { replicaId: replicaId('ada') }))
    await run(replica.submit(Message.CreatedTodo({ id: 't1', title: 'chore' })))
    const failure = await run(
      Effect.flip(replica.submit(Message.CreatedTodo({ id: 't2', title: 'chore' }))),
    )
    expect(failure).toMatchObject({ _tag: 'LawBrokenError', rule: 'exact' })
    expect(await run(replica.pending)).toHaveLength(1)
  })

  it('is a broken law where the journal commits, as Invalid naming it', async () => {
    const journal = openJournal(Exact)
    const reply = (await journalExchange({ sync: Exact, journal, principal: 'ada' }).exchange(
      sequence(0),
      [
        entry(Message.CreatedTodo({ id: 't1', title: 'chore' }), 'tab', 1),
        entry(Message.CreatedTodo({ id: 't2', title: 'chore' }), 'tab', 2),
      ],
    )) as Reply
    expect(reply.acknowledged).toEqual(['tab:1'])
    expect(reply.rejected).toEqual(['tab:2'])
    expect(reply.refusals?.map(({ refusal }) => decodeRefusal(refusal))).toEqual([
      SyncRefusal.Invalid({
        entity: Option.none(),
        rule: Option.some('exact'),
        message: 'The count stays exact',
        path: ['todos'],
      }),
    ])
    expect(await count(journal)).toBe(1)
  })
})

describe('a replica', () => {
  it('refuses with LawBrokenError, before the outbox, a Message whose result breaks a law', async () => {
    const replica = await run(Capped.openReplica(memoryStorage(), { replicaId: replicaId('ada') }))
    for (let n = 1; n <= 100; n += 1)
      await run(replica.submit(Message.CreatedTodo({ id: `t${n}`, title: 'chore' })))
    const failure = await run(
      Effect.flip(replica.submit(Message.DuplicatedTodo({ id: 'copy', from: 't1' }))),
    )
    expect(failure).toMatchObject({
      _tag: 'LawBrokenError',
      rule: 'atMost100Todos',
      message: 'A list holds 100 todos',
      path: ['todos'],
    })
    expect(await run(replica.pending)).toHaveLength(100)
    expect((await run(replica.shared)).todos).toHaveLength(100)
    // A Message the law takes still goes.
    await run(replica.submit(Message.RemovedTodo({ id: 't1' })))
    expect(await run(replica.pending)).toHaveLength(101)
  })
})

describe('SyncDeclared.fromMachine', () => {
  const AppMachine = Machine.make({
    state: Model,
    transitions: {
      CreatedTodo: Transition.make({
        state: Model,
        input: Message.CreatedTodo,
        apply: ({ state, input }) => [
          Transition.insert(state.todos, { id: input.id, title: input.title }),
        ],
      }),
      RemovedTodo: Transition.make({
        state: Model,
        input: Message.RemovedTodo,
        apply: ({ state, input }) => [Transition.remove(state.todos, input.id)],
      }),
      ChangedFilter: Transition.make({
        state: Model,
        input: Message.ChangedFilter,
        apply: ({ state, input }) => [Transition.set(state.filter, input.filter)],
      }),
      Emitting: Transition.make({
        state: Model,
        input: Message.CreatedTodo,
        apply: () => [],
        emits: () => [Transition.emit('Notify', {})],
      }),
      Supplied: Transition.make({
        state: Model,
        input: Message.CreatedTodo,
        supplied: { id: Schema.String },
        apply: ({ state, input, supplied }) => [
          Transition.insert(state.todos, { id: supplied.id, title: input.title }),
        ],
      }),
      Unbounded: Transition.make({
        state: Model,
        input: Message.CreatedTodo,
        when: () => Expr.opaque({ name: 'clock' }, () => true),
        apply: ({ state, input }) => [
          Transition.insert(state.todos, { id: input.id, title: input.title }),
        ],
      }),
      ReadsFilter: Transition.make({
        state: Model,
        input: Message.CreatedTodo,
        when: ({ state }) => Eq.is(state.filter, ''),
        apply: ({ state, input }) => [
          Transition.insert(state.todos, { id: input.id, title: input.title }),
        ],
      }),
    },
  })
  const fromMachine = (
    tag: keyof typeof AppMachine.transitions,
    dependencies = options.shared.dependencies,
  ) =>
    SyncDeclared.fromMachine(
      AppMachine,
      [tag],
      { dependencies, get: options.shared.get, set: options.shared.set },
      App.initial,
    )

  it.each([
    [
      'writes outside the shared slice',
      'ChangedFilter',
      /writes "filter", outside the shared slice/,
    ],
    ['emits a Command', 'Emitting', /emits a Command; durable transitions are state-only/],
    ['declares supplied values', 'Supplied', /declares supplied values, and a replay passes none/],
    ['has reads it does not bound', 'Unbounded', /reads it does not bound/],
    ['reads outside the shared slice', 'ReadsFilter', /reads "filter", outside the shared slice/],
  ] as const)('refuses, at definition, a tag that %s', (_, tag, reason) => {
    expect(() => fromMachine(tag)).toThrow(reason)
  })

  it('refuses supplied values a definition loaded without their Schema records', async () => {
    const Supplied = await loaded(
      Transition.make({
        state: Model,
        input: Schema.TaggedStruct('CreatedTodo', {}),
        supplied: { filter: Schema.String },
        apply: ({ state, supplied }) => [Transition.set(state.filter, supplied.filter)],
      }),
    )
    expect(Option.isNone(Supplied.suppliedSchema)).toBe(true)
    expect(() =>
      SyncDeclared.fromMachine(
        Machine.make({ state: Model, transitions: { Supplied } }),
        ['Supplied'],
        options.shared,
        App.initial,
      ),
    ).toThrow('declares supplied values, and a replay passes none')
  })

  it('refuses a copy of a transition, which no step runs', () => {
    const { transitions } = AppMachine
    const copied = {
      ...AppMachine,
      transitions: { ...transitions, CreatedTodo: { ...transitions.CreatedTodo } },
    }
    expect(() =>
      SyncDeclared.fromMachine(copied, ['CreatedTodo'], options.shared, App.initial),
    ).toThrow(/not a transition of this Machine/)
  })

  it('refuses a tag the Machine does not declare', () => {
    expect(() =>
      SyncDeclared.fromMachine(
        AppMachine,
        // @ts-expect-error not a transition of the Machine
        ['Missing'],
        options.shared,
        App.initial,
      ),
    ).toThrow(/not a transition of this Machine/)
  })

  it('refuses a write to a parent of the shared slice', () => {
    // `CreatedTodo` writes `todos`, which is above the slice `todos.*.title`.
    expect(() => fromMachine('CreatedTodo', [['todos', '*', 'title']])).toThrow(
      /writes "todos", outside the shared slice/,
    )
  })

  it('keeps the Model where the transition refuses, as SyncDeclared.transition does', () => {
    const Guarded = Machine.make({
      state: Model,
      transitions: {
        RemovedTodo: Transition.make({
          state: Model,
          input: Message.RemovedTodo,
          when: ({ state }) => Num.gt(Arr.count(state.todos), 0),
          apply: ({ state, input }) => [Transition.remove(state.todos, input.id)],
        }),
      },
    })
    const sync = Sync.forApplication(App).make({
      ...options,
      transitions: SyncDeclared.fromMachine(Guarded, ['RemovedTodo'], options.shared, App.initial),
    })
    expect(() => sync.replay({ todos: [] }, Message.RemovedTodo({ id: 'gone' }))).toThrow()
  })

  it('gives the live Model: the next one, and the same one where refused or unchanged', () => {
    const Same = Machine.make({
      state: Model,
      transitions: {
        CreatedTodo: Transition.make({
          state: Model,
          input: Message.CreatedTodo,
          when: ({ state }) => Num.lt(Arr.count(state.todos), 1),
          apply: ({ state, input }) => [
            Transition.insert(state.todos, { id: input.id, title: input.title }),
          ],
        }),
        RemovedTodo: Transition.make({
          state: Model,
          input: Message.RemovedTodo,
          apply: ({ state }) => [Transition.set(state.todos, state.todos)],
        }),
      },
    })
    const sync = Sync.forApplication(App).make({
      ...options,
      transitions: SyncDeclared.fromMachine(
        Same,
        ['CreatedTodo', 'RemovedTodo'],
        options.shared,
        App.initial,
      ),
    })
    const created = Message.CreatedTodo({ id: 'a', title: 'first' })
    const filled = Option.getOrThrow(sync.live(App.initial, created))
    expect(filled.todos).toEqual([{ id: 'a', title: 'first' }])
    expect(Option.getOrThrow(sync.live(filled, created))).toBe(filled)
    expect(Option.getOrThrow(sync.live(filled, Message.RemovedTodo({ id: 'a' })))).toBe(filled)
    expect(sync.live(filled, Message.ChangedFilter({ filter: 'x' }))).toEqual(Option.none())
  })

  it('extracts durable transitions from an application Machine', () => {
    const FromMachine = Sync.forApplication(App).make({
      ...options,
      transitions: SyncDeclared.fromMachine(
        AppMachine,
        ['CreatedTodo', 'RemovedTodo'],
        options.shared,
        App.initial,
      ),
    })
    const replayed = FromMachine.replay(
      { todos: [] },
      Message.CreatedTodo({ id: 'a', title: 'first' }),
    )
    expect(replayed.todos).toEqual([{ id: 'a', title: 'first' }])
    expect(FromMachine.replay(replayed, Message.RemovedTodo({ id: 'a' })).todos).toEqual([])
  })
})
