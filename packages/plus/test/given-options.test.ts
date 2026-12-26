// @vitest-environment jsdom
/**
 * Every function of a sibling package that takes a caller's table of
 * implementations or rewrite policy and hands it to MetaKit asks about it
 * where it is given, once: one MetaKit did not make, one the options inherit
 * and one behind a getter are refused there by name, and nothing below reads
 * the caller's object again, though it changes later. An object that also holds
 * what another function takes is no mistake.
 *
 * `places` lists the functions as `support/optionPlaces.ts` finds them, each
 * with its rows or with who asked before it. A new function fails the first
 * test until it is listed. One the search cannot see (it says which) gets its
 * row by hand, where its author adds it.
 */
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { Agent } from 'foldkit-agent'
import { machineTools } from 'foldkit-agent/metakit'
import { Entity, Expr as EntityExpr, Operators, Query, Write } from 'foldkit-entity'
import { Form } from 'foldkit-form'
import { Declared as FormDeclared } from 'foldkit-form/metakit'
import { Entity as RemoteEntity, Mutation, Remote } from 'foldkit-remote'
import { classifyOperation, covers, Maintained } from 'foldkit-remote/maintained'
import { bind, DrizzleOperators, writer } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import {
  Binder,
  BINDER_MESSAGE_ATTRIBUTE,
  BINDER_PAYLOAD_ATTRIBUTE,
  Binding,
  type BinderTransition,
} from 'foldkit-ssr/binder'
import { Surface } from 'foldkit-surface'
import { Declared as SurfaceDeclared } from 'foldkit-surface/declared'
import { convergence, settleConvergence } from 'foldkit-sync/metakit'
import { defineMessageUnion } from 'foldkit/message'
import { Expr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Temporal from '@doeixd/metakit/temporal'
import { describe, expect, it } from 'vitest'
import { optionPlaces } from './support/optionPlaces.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Larger = Operation.define({
  id: 'given.larger',
  args: [Small, Small],
  returns: Small,
  claims: {
    commutative: true,
    associative: true,
    idempotent: true,
    total: true,
    identity: { value: 0, side: 'both' },
  },
})
const Positive = Operation.define({
  id: 'given.positive',
  args: [Schema.Int],
  returns: Schema.Boolean,
})
const table = Operation.implementations(
  'given',
  Operation.implement(Larger, (a, b) => Math.max(a, b)),
  Operation.implement(Positive, n => n > 0),
)
const { trusted } = Expr.RewritePolicy

/** The same members on an object MetaKit did not make. */
const copyOf = (made: unknown) => Object.assign(Object.create(null), made)

type Key = 'foreign' | 'implementations' | 'rewritePolicy'

/** What `base` with a made option under `key` is given as instead, each a mistake the types do not see. */
const mistakes: ReadonlyArray<readonly [string, <O extends object>(base: O, key: Key) => O]> = [
  ['one MetaKit did not make', (base, key) => ({ ...base, [key]: copyOf(Reflect.get(base, key)) })],
  [
    'one the options inherit',
    (base, key) => {
      const options = Object.assign(Object.create({ [key]: Reflect.get(base, key) }), base)
      Reflect.deleteProperty(options, key)
      return options
    },
  ],
  [
    'one behind a getter',
    (base, key) =>
      Object.defineProperty({ ...base }, key, {
        enumerable: true,
        get: () => Reflect.get(base, key),
      }),
  ],
]

/** `base`, whose option under `key` is the made one the first time it is read and a copy after. */
const changing = <O extends object>(base: O, key: Key) => {
  let reads = 0
  const read = () => {
    reads += 1
    return reads === 1 ? Reflect.get(base, key) : copyOf(Reflect.get(base, key))
  }
  const options = new Proxy(base, {
    get: (target, name) => (name === key ? read() : Reflect.get(target, name)),
    getOwnPropertyDescriptor: (target, name) => {
      const found = Reflect.getOwnPropertyDescriptor(target, name)
      return found === undefined || name !== key ? found : { ...found, value: read() }
    },
  })
  return { options, reads: () => reads }
}

interface Attempt {
  /** What the function said where it was given the options, when it refused there. */
  readonly refused?: string
  /** What using its answer gave, or threw. */
  readonly used?: unknown
}
type Given = <O extends object>(base: O, key: Key) => O

interface Taker {
  readonly name: string
  readonly keys: ReadonlyArray<Key>
  /** `after` runs once the function has been called, before its answer is used. */
  readonly attempt: (given: Given, key: Key, after?: () => void) => Promise<Attempt>
  /** What using it gives with a made table and policy. */
  readonly right: unknown
}

const said = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** `take` is the function's call with the options; `use` asks its answer something that runs the table or the policy. */
const taker = <O extends object, A>(
  name: string,
  options: O & NoInfer<{ readonly [K in Key]?: unknown }>,
  take: (options: O) => A,
  use: (answer: Awaited<A>) => unknown,
  right: unknown,
  /** The options reach the function only while `take` runs, as a loaded entry does. */
  asksLater = false,
): Taker => ({
  name,
  keys: (['foreign', 'implementations', 'rewritePolicy'] as const).filter(key => key in options),
  right,
  attempt: async (given, key, after = () => {}) => {
    let answer: Awaited<A>
    try {
      const taken = take(given<O>(options, key))
      if (!asksLater) after()
      answer = await taken
      if (asksLater) after()
    } catch (cause) {
      return { refused: said(cause) }
    }
    try {
      return { used: await use(answer) }
    } catch (cause) {
      return { used: `threw: ${said(cause)}` }
    }
  },
})

const Counter = Schema.Struct({ count: Small })
type Counter = typeof Counter.Type
const Message = defineMessageUnion({ Raise: { by: Small }, Late: {} })
const raiseLate = Transition.make({
  state: Counter,
  input: Message.Late,
  when: ({ state }) => Positive(state.count),
  apply: ({ state }) => [Transition.combine(state.count, Larger, 4)],
})
const By = Schema.Struct({ by: Small })
const Raise = Transition.make({
  state: Counter,
  input: By,
  when: ({ input }) => Positive(input.by),
  apply: ({ state, input }) => [Transition.combine(state.count, Larger, input.by)],
})
const counterMachine = Machine.make({ state: Counter, transitions: { Raise } })

// foldkit-agent
const CounterAgent = Agent.forModel<Counter>()
const RaiseMessage = defineMessageUnion({ Raise: { by: Small } })

// foldkit-form
const RaiseForm = Form.make('Raise', Form.input(By), { inputs: FormDeclared.inputs(By) })
const entered = RaiseForm.bundle.update(
  RaiseForm.bundle.init(undefined).model,
  RaiseForm.Message.Changed({ key: 'by', value: '0' }),
).model

// foldkit-surface
const App = Surface.application({ Model: Counter, Message })
const declaredMachine = Machine.make({
  state: Counter,
  transitions: {
    Raise: Transition.make({
      state: Counter,
      input: Message.Raise,
      when: ({ input }) => Positive(input.by),
      apply: ({ state, input }) => [Transition.combine(state.count, Larger, input.by)],
    }),
  },
})

// foldkit-remote
const Role = RemoteEntity.make('Role', Schema.Struct({ id: Schema.String, granted: Schema.Number }))
const Grant = Mutation.make('Grant', { Input: { id: Schema.String }, Output: {} })
const RemoteModel = Schema.Struct({ remote: Remote.Model })
const RemoteApp = Surface.application({
  Model: RemoteModel,
  Message: defineMessageUnion({ ...Remote.messages }),
})
const domain = { model: RemoteApp.model.remote, entities: [Role], mutations: [Grant] }
const combining = {
  _tag: 'MutationStarted',
  requestId: 'one',
  optimistic: [
    {
      entity: 'Role',
      id: 'r1',
      values: {},
      combines: { granted: { op: 'given.larger@1', value: 4 } },
    },
  ],
} as const
const readAt = (granted: number, revision: number) =>
  ({
    _tag: 'ReadReceived',
    requests: [{ entity: 'Role', id: 'r1', fields: ['granted'] }],
    result: {
      entities: [{ entity: 'Role', id: 'r1', values: { granted }, revision }],
      settled: [],
    },
    now: 1,
  }) as const
/** The fields read again once a pending combine settled with what replaying it gives: none when it was replayed. */
const readAgain = (data: Pick<ReturnType<typeof makeRemote>, 'reduce'>) => {
  const answered = {
    _tag: 'MutationSucceeded',
    requestId: 'one',
    entities: [{ entity: 'Role', id: 'r1', values: { granted: 4 }, revision: 3 }],
    now: 2,
  } as const
  const model = [readAt(1, 1), combining, readAt(3, 2), answered].reduce<typeof RemoteModel.Type>(
    (now, step) => data.reduce(now, step),
    { remote: Remote.initial },
  )
  return [...(model.remote.entities['Role:r1']?.stale ?? [])]
}
type Replay = NonNullable<Parameters<typeof Remote.make>[0]['replay']>
const makeRemote = (replay: Replay) => Remote.make({ ...domain, replay })

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, price: Schema.Int }))
const cheap = (limit: number) =>
  Query.from(Item).pipe(Query.where(EntityExpr.lt(Item.fields.price, limit)))

// foldkit-remote-drizzle
const added = EntityExpr.operator('given.add', {
  input: [Schema.Int, Schema.Int],
  output: Schema.Int,
  claims: { commutative: true, associative: true },
})
const Part = Entity.define('Part', Schema.Struct({ id: Schema.String, score: Schema.Int }))
const stored = sqliteTable('parts', {
  id: text('id').primaryKey(),
  score: integer('score').notNull(),
})
const ledger = sqliteTable(
  'ledger',
  {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: integer('at').notNull(),
    request: text('request'),
  },
  columns => [primaryKey({ columns: [columns.scope, columns.operation, columns.target] })],
)
const bound = bind(
  { Part },
  { Part: { table: stored } },
  {
    operators: {
      memory: Operators.memory(Operators.implement(added, (a, b) => a + b)),
      sql: DrizzleOperators.make(
        DrizzleOperators.implement(added, ({ args: [a, b] }) => sql`(${a} + ${b})`),
      ),
    },
  },
)
const Score = Mutation.write(
  'Score',
  Write.update(
    Entity.input(Part, Schema.Struct({ id: Schema.String, by: Schema.Int }), {
      by: Entity.unmapped,
    }),
    { id: 'id', compute: { score: ({ row, input }) => added(row.score, input.by) } },
  ),
)

const held = Temporal.WalkResult.Held({ seed: 1, runs: 1 })

type Entry = BinderTransition<Counter, 'Raise'>
/** The page of a binder that answers `Raise` by an entry of its manifest, or by one it loads. */
const page = (
  transitions: Readonly<Record<string, Entry>>,
  chunks?: { readonly Raise: () => Promise<Entry> },
) => {
  const root = document.createElement('div')
  root.innerHTML = `<button ${BINDER_MESSAGE_ATTRIBUTE}="Raise" ${BINDER_PAYLOAD_ATTRIBUTE}='{"by":4}'></button>`
  document.body.replaceChildren(root)
  let woken = 0
  let failure: unknown
  const handle = Binder.start({
    manifest: {
      bindings: Binding.define<Counter>({ count: Binding.text(Path.from(Counter).count) }),
      transitions,
    },
    envelope: { model: { count: 1 }, root },
    ...(chunks === undefined ? {} : { chunks }),
    onChunkFailed: ({ error }) => {
      failure = error
    },
    wake: () => {
      woken += 1
      return Promise.resolve()
    },
  })
  return {
    press: () => root.querySelector('button')?.click(),
    seen: () => ({ count: handle.model().count, woken }),
    failure: () => failure,
  }
}

const takers: ReadonlyArray<Taker> = [
  taker(
    'foldkit-agent machineTools',
    { agent: CounterAgent, machine: counterMachine, foreign: table },
    options => machineTools(options),
    async tools => {
      const runtime = CounterAgent.bind({
        definition: CounterAgent.make({
          messages: CounterAgent.expose(RaiseMessage, { Raise: tools.Raise('Raise the count') }),
        }),
        host: { model: () => ({ count: 1 }), principal: () => undefined, dispatch: () => {} },
      })
      const listed = Effect.runSync(runtime.messages.available).map(each => each.name)
      const called = await Effect.runPromise(
        Effect.result(runtime.messages.dispatchUnknown('raise', { by: 4 })),
      )
      return { listed, called: Result.isSuccess(called) ? 'done' : said(called.failure) }
    },
    { listed: ['raise'], called: 'done' },
  ),
  taker(
    'foldkit-form Declared.of',
    { foreign: table },
    options => FormDeclared.of(RaiseForm, options),
    declared => ({ disabled: declared.disabled(entered, Raise, { count: 1 }) }),
    { disabled: true },
  ),
  taker(
    'foldkit-surface Declared.of',
    { fallback: (model: Counter) => ({ model }), foreign: table },
    options => SurfaceDeclared.of(App, declaredMachine, options),
    declared => declared.update({ count: 1 }, Message.Raise({ by: 4 })).model,
    { count: 4 },
  ),
  taker(
    'foldkit-surface Declared.of, an arm that loads late',
    { fallback: (model: Counter) => ({ model }), foreign: table, lazyTags: ['Late'] as const },
    options => SurfaceDeclared.of(App, declaredMachine, options),
    declared => {
      // @ts-expect-error -- registerArm's type takes no transition `Transition.make` gives.
      declared.registerArm('Late', raiseLate)
      return declared.update({ count: 1 }, Message.Late()).model
    },
    { count: 4 },
  ),
  taker(
    'foldkit-ssr Binder.start',
    { tag: 'Raise' as const, schema: By, transition: Raise, foreign: table },
    entry => page({ Raise: entry }),
    ({ press, seen }) => {
      press()
      return seen()
    },
    { count: 4, woken: 0 },
  ),
  taker(
    'foldkit-ssr Binder.start, an entry it loads',
    { tag: 'Raise' as const, schema: By, transition: Raise, foreign: table },
    async entry => {
      const { press, seen, failure } = page({}, { Raise: () => Promise.resolve(entry) })
      press()
      await new Promise(done => setTimeout(done, 20))
      if (failure() !== undefined) throw failure()
      return seen
    },
    seen => seen(),
    { count: 4, woken: 0 },
    true,
  ),
  taker(
    'foldkit-ssr Binding.define, evaluate',
    { foreign: table, rewritePolicy: trusted },
    options =>
      Binding.define<Counter>({
        most: Binding.text(Larger(Path.from(Counter).count, 4)),
        least: Binding.text(Larger(Path.from(Counter).count, 0)),
      }).evaluate({ count: 1 }, options),
    ({ most, least }) => [most, least],
    [
      { _tag: 'Text', text: '4' },
      { _tag: 'Text', text: '1' },
    ],
  ),
  taker(
    'foldkit-remote Remote.make',
    { foreign: table, rewritePolicy: trusted },
    makeRemote,
    readAgain,
    [],
  ),
  taker(
    'foldkit-remote Remote.at',
    { foreign: table, rewritePolicy: trusted },
    replay =>
      Remote.at(Remote.define({ entities: [Role], mutations: [Grant] }), domain.model, { replay }),
    data =>
      Remote.storeOf(
        data,
        [readAt(1, 1), combining].reduce<typeof RemoteModel.Type>(
          (now, step) => Remote.make(domain).reduce(now, step),
          { remote: Remote.initial },
        ),
      )['Role:r1']?.values['granted'],
    4,
  ),
  taker(
    'foldkit-remote/maintained Maintained.reduce',
    { rewritePolicy: trusted },
    options => Maintained.reduce(Larger, (row: Counter) => row.count, table, options),
    definition => ({ kind: definition._tag, frozen: Object.isFrozen(definition) }),
    { kind: 'Reduce', frozen: true },
  ),
  taker(
    'foldkit-remote/maintained classifyOperation',
    { on: 'insert' as const, implementations: table, rewritePolicy: trusted },
    options => classifyOperation(Larger, options),
    answer => answer,
    { _tag: 'Update', by: 'fold-insert-only' },
  ),
  taker(
    'foldkit-remote/maintained covers',
    { foreign: table, rewritePolicy: trusted },
    options => covers(cheap(20), cheap(10), options),
    verdict => verdict._tag,
    'True',
  ),
  taker(
    'foldkit-remote/maintained covers, every row held',
    { foreign: table, rewritePolicy: trusted },
    options => covers(Query.from(Item), cheap(10), options),
    verdict => verdict._tag,
    'True',
  ),
  taker(
    'foldkit-sync convergence',
    { foreign: table, rewritePolicy: trusted },
    options => convergence(counterMachine, [counterMachine.transitions.Raise], options),
    read => ({
      rebase: read.pairs.map(({ rebase }) => rebase),
      copies: read.redelivery.map(({ copy }) => copy),
    }),
    { rebase: ['never'], copies: ['harmless'] },
  ),
  taker(
    'foldkit-sync settleConvergence',
    {
      owner: 'given-options',
      where: 'given-options.test.ts:1',
      foreign: table,
      rewritePolicy: trusted,
      walkPair: () => Promise.resolve({ result: held, orderMatters: false }),
      walkRedelivery: () => Promise.resolve(held),
    },
    options => settleConvergence(counterMachine, [counterMachine.transitions.Raise], options),
    evidence => Temporal.report(evidence).open.length,
    0,
  ),
  taker(
    'foldkit-remote-drizzle writer',
    {
      ledger: { table: ledger, scope: (principal: string) => principal },
      rewritePolicy: trusted,
    },
    options => writer<string>(bound.Part, options),
    // Served with no revision, which only a claim the policy applies allows.
    made => typeof RemoteServer.write(Score, made),
    'object',
  ),
]

const parts: Readonly<Record<Key, string>> = {
  foreign: 'table of implementations',
  implementations: 'table of implementations',
  rewritePolicy: 'rewrite policy',
}

/** The types that hold a table or policy some function below asked about when it made the value. */
const made = new Set([
  // Remote.make and Remote.at.
  'Capabilities',
  'LayerCapability',
  'LiveCapability',
  'BodyCapability',
  'Lists',
  // Maintained.reduce.
  'ReduceDefinition',
  // An entity operator, which makes the table from its own implementation.
  'ForeignOperation',
])

/** Each function found, with the start of its rows' names, or with why it has none. */
const places: Readonly<Record<string, { readonly rows: string } | { readonly asked: string }>> = {
  'agent/metakit.ts#machineTools': { rows: 'foldkit-agent machineTools' },
  'entity/judgeRun.ts#run': { asked: 'takes none: it makes the table by foreignOf' },
  'entity/reading.ts#foreignOf': { asked: 'takes none: implementedOf makes the table' },
  'entity/reading.ts#implementedOf': {
    asked: 'takes none: Conformance.claims and foreignOf give it entity operators',
  },
  'form/metakitMembers.ts#of': { rows: 'foldkit-form Declared.of' },
  'remote-drizzle/index.ts#writer': { rows: 'foldkit-remote-drizzle writer' },
  'remote/domain.ts#bindRemote': { asked: 'Remote.make and Remote.at call it' },
  'remote/layers.ts#visibleStoreOf': { asked: 'handed the table bindRemote was given' },
  'remote/maintained/classify.ts#classifyOperation': {
    rows: 'foldkit-remote/maintained classifyOperation',
  },
  'remote/maintained/coverage.ts#covers': { rows: 'foldkit-remote/maintained covers' },
  'remote/maintained/reduce.ts#reduce': { rows: 'foldkit-remote/maintained Maintained.reduce' },
  'remote/optimistic.ts#resolvedPatches': { asked: 'handed the table bindRemote was given' },
  'remote/optimistic.ts#visibleStore': { asked: 'handed the table bindRemote was given' },
  'remote/remote.ts#at': { rows: 'foldkit-remote Remote.at' },
  'remote/remote.ts#bindDomain': { asked: 'Remote.make calls it' },
  'remote/remote.ts#makeWithDefinition': { rows: 'foldkit-remote Remote.make' },
  'remote/replay.ts#applyCombine': { asked: 'handed the table bindRemote was given' },
  'remote/replay.ts#askedReplay': { asked: 'Remote.make and Remote.at ask by it' },
  'remote/replay.ts#replayed': { asked: 'handed the options bindRemote was given' },
  'remote/replay.ts#settleReplayed': { asked: 'handed the options bindRemote was given' },
  'ssr/binder.ts#canAnswerLocally': { asked: 'reads what the bindings read, and evaluates none' },
  'ssr/binder.ts#start': { rows: 'foldkit-ssr Binder.start' },
  'ssr/binding.ts#defineBindings': { rows: 'foldkit-ssr Binding.define' },
  'ssr/binding.ts#evaluateBinding': { asked: 'evaluate of Binding.define calls it' },
  'ssr/static.ts#checkStaticRegion': { asked: 'calls evaluate with no options' },
  'ssr/static.ts#evaluateStaticBindings': { asked: 'calls evaluate with no options' },
  'surface/declaredCore.ts#of': { rows: 'foldkit-surface Declared.of' },
  'sync/convergence.ts#convergence': { rows: 'foldkit-sync convergence' },
  'sync/convergence.ts#settleConvergence': { rows: 'foldkit-sync settleConvergence' },
}

it('has a row, or a reason to need none, for each function that takes one', () => {
  expect(optionPlaces(made)).toEqual(Object.keys(places).sort())
  const rows = Object.values(places).flatMap(place => ('rows' in place ? [place.rows] : []))
  expect(rows.filter(row => !takers.some(({ name }) => name.startsWith(row)))).toEqual([])
  expect(takers.filter(({ name }) => !rows.some(row => name.startsWith(row)))).toEqual([])
})

/** What foldkit-ssr and foldkit-surface do not keep yet, by row: each test named here must fail. */
const open: Readonly<Record<string, ReadonlyArray<string>>> = {
  'foldkit-surface Declared.of': ['refuses foreign', 'reads foreign'],
  'foldkit-surface Declared.of, an arm that loads late': ['refuses foreign', 'reads foreign'],
  'foldkit-ssr Binder.start': ['refuses foreign', 'keeps foreign', 'reads foreign'],
  'foldkit-ssr Binder.start, an entry it loads': ['refuses foreign', 'reads foreign'],
  'foldkit-ssr Binding.define, evaluate': [
    'refuses rewritePolicy',
    'reads foreign',
    'reads rewritePolicy',
  ],
}

describe.each(takers)('$name', ({ name, attempt, keys, right }) => {
  const isOpen = (claim: string) => ({ fails: open[name]?.includes(claim) === true })

  it('answers with a table and a policy MetaKit made', async () => {
    expect(await attempt(options => options, keys[0]!)).toEqual({ used: right })
  })

  describe.each(keys)('%s', key => {
    it.each(mistakes)(
      'refuses by name, where it is given, %s',
      isOpen(`refuses ${key}`),
      async (_, given) => {
        expect(await attempt(given, key)).toEqual({ refused: expect.stringContaining(parts[key]) })
      },
    )

    it('keeps what it was given when the object changes', isOpen(`keeps ${key}`), async () => {
      let change = () => {}
      const outcome = await attempt(
        (base, asked) => {
          const given = { ...base }
          change = () => void Reflect.set(given, asked, copyOf(Reflect.get(base, asked)))
          return given
        },
        key,
        () => change(),
      )
      expect(outcome).toEqual({ used: right })
    })

    it('is read once', isOpen(`reads ${key}`), async () => {
      let reads = () => 0
      const outcome = await attempt((base, asked) => {
        const given = changing(base, asked)
        reads = given.reads
        return given.options
      }, key)
      expect({ ...outcome, reads: reads() }).toEqual({ used: right, reads: 1 })
    })
  })

  it('takes an options object that holds the options of other functions too', async () => {
    const all: Given = base => ({
      foreign: table,
      implementations: table,
      rewritePolicy: trusted,
      ...base,
    })
    expect(await attempt(all, keys[0]!)).toEqual({ used: right })
  })
})

it('Maintained.reduce refuses a table MetaKit did not make, which it is given by itself', () => {
  expect(() => Maintained.reduce(Larger, (row: Counter) => row.count, copyOf(table))).toThrow(
    parts.implementations,
  )
})

it('Remote.make refuses a replay that names no table, only a policy', () => {
  const replay: object = { rewritePolicy: trusted }
  // @ts-expect-error -- the type requires the table; a caller past the types can leave it out.
  expect(() => makeRemote(replay)).toThrow('replay: no foreign was given')
})
