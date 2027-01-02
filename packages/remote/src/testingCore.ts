/**
 * `foldkit-remote/testing`: what every read shows, Model by Model, while an
 * application runs over scripted Messages and answers (#250).
 *
 * A list that blinks to `Loading` for one frame is a property of the reducer,
 * the Subscriptions and the order answers land in, so it can be caught without
 * a browser: run the real `update` and the real read entries, hold every
 * request they make, and release each when the test says. Every Model in
 * between is recorded, so nothing falls between samples.
 */
import { Cause, Clock, Duration, Effect, Exit, type Fiber, Option, Schema, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import type { Equivalence } from 'effect'
import type * as Update from 'foldkit/update'
import type { ActiveSurface, Projection, SurfaceSource } from 'foldkit-surface'
import { RemoteClient } from './client.js'
import type { EntityLike, ClientDomain, SubscriptionsOptions } from './index.js'
import type { PredictionMismatch, RemoteDiagnostic } from './diagnostics.js'
import type { RemoteMessage } from './model.js'
import type { MutationDescriptor } from './mutationDescriptor.js'
import type { OutboxWiring } from './outbox.js'
import { OutboxLocks } from './outboxStore.js'
import type { QueryRef } from './query.js'
import { IDENTITY_SEPARATOR, queryIdentity, stableStringify } from './queryIdentity.js'
import type { RemoteData } from './remoteData.js'
import * as RespondMembers from './respondMembers.js'
import * as TraceMembers from './traceMembers.js'
import { timeline, why, type ReadStep, type ReadWhy } from './why.js'
import type {
  RemoteForbidden,
  RemoteMutationError,
  RemoteProtocolError,
  RemoteQueryError,
  RemoteReadError,
  RemoteUnauthenticated,
  RemoteUnreachable,
} from './wire.js'

type Tag = RemoteData<unknown>['_tag']
type Client = RemoteClient['Service']

/** A request the trace holds: what it asked, and how to let it go on. */
interface Held {
  /** What `Respond` matches it by: one per row a read batch asks for. */
  readonly keys: ReadonlySet<string>
  readonly description: string
  readonly ask: (client: Client) => Effect.Effect<unknown, unknown>
  readonly resume: (exit: Exit.Exit<unknown, unknown>) => void
}

const queryKey = (identity: string) => `query${IDENTITY_SEPARATOR}${identity}`
const readKey = (entity: string, id: string) =>
  `read${IDENTITY_SEPARATOR}${entity}${IDENTITY_SEPARATOR}${id}`
const mutationKey = (name: string) => `mutation${IDENTITY_SEPARATOR}${name}`

/** A step that lets held requests go on: from `Respond`, never built by hand. */
class Release {
  constructor(
    readonly label: string,
    /** None for `Respond.all`, which lets every held request go on. */
    readonly key: Option.Option<string>,
    readonly fail: Option.Option<unknown>,
  ) {}
}

/** A step of a trace that answers held requests. */
export type Respond = Release

/**
 * `Respond.query`: answers the oldest held query of `ref`'s connection (any
 * window of it) with what `client` returns for it, or fails it with `fail`.
 */
export const respondQuery = (
  ref: QueryRef<string, unknown>,
  options: {
    readonly fail?: RemoteQueryError | RemoteUnauthenticated | RemoteUnreachable
  } = {},
): Respond =>
  new Release(
    `Respond.query(${ref.query})`,
    Option.some(queryKey(ref.identity)),
    Option.fromUndefinedOr(options.fail),
  )

/**
 * `Respond.read`: answers the oldest held read batch that asks for this row. A
 * batch is answered whole, other rows included, as the server answers it.
 */
export const respondRead = (
  entity: EntityLike,
  id: string,
  options: {
    readonly fail?:
      | RemoteReadError
      | RemoteProtocolError
      | RemoteUnauthenticated
      | RemoteUnreachable
  } = {},
): Respond =>
  new Release(
    `Respond.read(${entity.name}, ${id})`,
    Option.some(readKey(entity.name, id)),
    Option.fromUndefinedOr(options.fail),
  )

/** `Respond.mutation`: answers the oldest held request of this mutation. */
export const respondMutation = (
  mutation: MutationDescriptor<string, any, any>,
  options: {
    readonly fail?:
      | RemoteMutationError
      | RemoteForbidden
      | RemoteUnauthenticated
      | RemoteUnreachable
  } = {},
): Respond =>
  new Release(
    `Respond.mutation(${mutation.name})`,
    Option.some(mutationKey(mutation.name)),
    Option.fromUndefinedOr(options.fail),
  )

/**
 * `Respond.all`: answers every held request, then every request those answers
 * lead to, until none is held: none at all, when nothing is.
 */
export const respondAll: Respond = /* @__PURE__ */ new Release(
  'Respond.all',
  Option.none(),
  Option.none(),
)

// The steps that answer what the application asked, each in the order the test
// puts it: a namespace, not an object, so a page keeps only the members it
// reads (rule 29); exported under the type's name.
export { RespondMembers as Respond }

/** One Message the application handled, and the Model it left. */
export interface TraceEntry<AppModel, Message> {
  /** The step it followed: 0 while the Subscriptions start, 1 for the first step. */
  readonly step: number
  readonly message: Message
  readonly model: AppModel
  /** The Commands its `update` returned that the trace did not run: every one but Remote's. */
  readonly skipped: ReadonlyArray<string>
}

/** What `Trace.run` recorded. */
export interface Trace<AppModel, Message> {
  readonly start: AppModel
  /** Every Message in the order `update` handled it, with the Model after it. */
  readonly entries: ReadonlyArray<TraceEntry<AppModel, Message>>
  /** The requests still held when the steps ran out. */
  readonly pending: ReadonlyArray<string>
  /** `why` of a read at a Model, given the trace's active record. */
  readonly why: (model: AppModel, read: Projection<AppModel, RemoteData<unknown>>) => ReadWhy
  /** `timeline` over the trace, given its active record. */
  readonly timeline: (
    reads: Readonly<Record<string, Projection<AppModel, RemoteData<unknown>>>>,
  ) => ReadonlyArray<ReadStep<Message>>
}

/** A read that showed a value, and then did not, though nothing removed the value. */
export interface Regression<Message> {
  /** The read's name, as `regressions` was given it. */
  readonly read: string
  readonly step: number
  /** The Message after which it no longer showed its value. */
  readonly message: Message
  readonly from: Tag
  readonly to: Tag
  /** `why`, for the Model it regressed in. */
  readonly why: ReadWhy
}

export interface TraceConfig<
  AppModel,
  Message,
  Reads extends NamedReads<AppModel> = Readonly<Record<never, never>>,
> {
  /** The Model the trace starts from; its Subscriptions start at it. */
  readonly start: AppModel
  /**
   * The application's `update`. Remote's Subscriptions send it Remote's
   * Messages, so its union must hold them. Its Commands other than Remote's are
   * not run.
   */
  readonly update: ((
    model: AppModel,
    message: Message,
  ) => Update.Return<AppModel, Message, unknown>) &
    // Said apart, so the application's union is inferred from `update` alone.
    ((model: AppModel, message: RemoteMessage) => unknown)
  /** The active record, as `Data.subscriptions` and `why` take it. */
  readonly active: Readonly<Record<string, ActiveSurface<AppModel> | SurfaceSource<AppModel>>>
  /** As `Data.subscriptions` takes them; the trace's clock stands still, so it sets `now`. */
  readonly options?: Omit<SubscriptionsOptions<AppModel>, 'now'>
  /**
   * The time the trace's clock stands at, in milliseconds since the epoch:
   * what every Command and Subscription it runs reads (`Remote.now`, an
   * answer's date), and what the answers it asks for are given. Default 0.
   */
  readonly now?: number
  /** What answers each request once a step lets it go on: a fake, or a server's in-process client. */
  readonly client: Client
  /**
   * The application's `outbox(Data, …)`, when it makes durable writes: the trace
   * starts from its `restore` over an empty store of its own, and runs its
   * Subscriptions as one tab does (without Web Locks, and with no other tab
   * to hear), so a durable write is stored and sent by it.
   */
  readonly outbox?: OutboxWiring<AppModel>
  readonly steps: ReadonlyArray<NoInfer<Message> | Respond>
  /**
   * The reads whose timeline must not regress: a read that showed a value
   * and stopped with no reason a reader can see fails the run (#350).
   */
  readonly reads?: Reads
  /** A read of `reads` that regresses on purpose, with the reason. */
  readonly regresses?: { readonly [Name in keyof NoInfer<Reads>]?: string }
}

/** Reads by name, as `timeline` takes them. */
type NamedReads<AppModel> = Readonly<Record<string, Projection<AppModel, RemoteData<unknown>>>>

/** A `PredictionMismatch` the reducer recorded, and the Message it recorded it for. */
export interface Mismatch<Message> {
  /** The history entry it was recorded at, from 0. */
  readonly index: number
  readonly message: Message
  readonly mismatch: PredictionMismatch
}

/** What a run or a recording met that the domain did not declare it expects (#350). */
export interface Disagreements<Message> {
  readonly mismatches: ReadonlyArray<Mismatch<Message>>
  readonly regressions: ReadonlyArray<ReadStep<Message>>
}

/** Subscription entries as the trace drives them: Foldkit's shape, with or without keep-alive. */
interface Entry<AppModel, Message> {
  readonly dependenciesSchema: Schema.Top
  readonly modelToDependencies: (model: AppModel) => unknown
  readonly keepAliveEquivalence?: Equivalence.Equivalence<unknown>
  readonly dependenciesToStream: (
    dependencies: unknown,
    read: () => unknown,
  ) => Stream.Stream<Message, never, RemoteClient | KeyValueStore.KeyValueStore>
}

/** A Command as the trace runs it: one of Remote's needs `RemoteClient` alone. */
type Runnable<Message> = Effect.Effect<Message, never, RemoteClient>

/** Remote's Commands, `Remote.mutate(…)` and `Remote.preload`, are the ones the trace runs. */
const isRemoteCommand = (name: string) => name.startsWith('Remote.')

/** How many Messages one step may cause before the trace calls it a loop. */
const MESSAGES_PER_STEP = 10_000
/** How many requests one `Respond.all` answers before it calls it a loop. */
const ANSWERS = 1_000

/**
 * A scheduler that runs fiber tasks only when told: after each Message, the
 * trace runs every fiber until each waits on a held request.
 */
const makeScheduler = () => {
  const tasks: Array<() => void> = []
  const dispatcher = {
    scheduleTask: (task: () => void) => {
      tasks.push(task)
    },
    flush: () => {
      while (tasks.length > 0) tasks.shift()!()
    },
  }
  return {
    flush: dispatcher.flush,
    scheduler: {
      executionMode: 'sync' as const,
      shouldYield: () => false,
      makeDispatcher: () => dispatcher,
    },
  }
}

/**
 * A clock that stands still at `at`: a wait of no time ends, as the next tick
 * would end it, and every longer one never does, so age-outs, a retention
 * `grace` and live restarts wait for good.
 */
const stopped = (at: number): Clock.Clock => {
  const nanos = BigInt(at) * 1_000_000n
  return {
    currentTimeMillisUnsafe: () => at,
    currentTimeMillis: Effect.succeed(at),
    currentTimeNanosUnsafe: () => nanos,
    currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos,
    monotonicTimeNanos: Effect.succeed(nanos),
    sleep: duration => (Duration.isZero(duration) ? Effect.void : Effect.never),
  }
}

/**
 * Each `PredictionMismatch` the Models of `history` recorded, after `start`,
 * and each regression of `reads` that `regresses` does not name.
 */
const disagreementsOf = <AppModel, Message>(
  Data: ClientDomain<AppModel, any, any, any, any>,
  start: AppModel,
  history: ReadonlyArray<{ readonly message: Message; readonly model: AppModel }>,
  reads: NamedReads<AppModel>,
  regresses: Readonly<Record<string, string | undefined>>,
  surfaces: TraceConfig<AppModel, Message>['active'] | undefined,
): Disagreements<Message> => {
  const diagnosticsOf = (model: AppModel): ReadonlyArray<RemoteDiagnostic> =>
    Data.store.get(model).diagnostics
  // The reducer appends what it records, and `forget` clears it all: compare by identity.
  let known = new Set(diagnosticsOf(start))
  const mismatches = history.flatMap(({ message, model }, index) => {
    const recorded = diagnosticsOf(model)
    const found = recorded.flatMap(diagnostic => {
      if (diagnostic._tag !== 'PredictionMismatch' || known.has(diagnostic)) return []
      return [diagnostic]
    })
    known = new Set(recorded)
    return found.map(mismatch => ({ index, message, mismatch }))
  })
  const regressions = timeline(Data, start, history, reads, { surfaces }).filter(
    step => step.regression && regresses[step.read] === undefined,
  )
  return { mismatches, regressions }
}

/** The Message's tag, for a failure's words. */
const tagOf = (message: unknown): string =>
  typeof message === 'object' && message !== null && '_tag' in message
    ? String(message._tag)
    : String(message)

/** Throws, naming each disagreement, its Message and what the Model says of it. */
const failOn = <Message>(where: string, found: Disagreements<Message>): void => {
  const lines = [
    ...found.mismatches.map(
      ({ index, message, mismatch }) =>
        `after ${tagOf(message)} (entry ${index}): ${mismatch.message}`,
    ),
    ...found.regressions.map(
      ({ read, index, message, from, to, why }) =>
        `after ${tagOf(message)} (entry ${index}): ${read} went ${from} to ${to}: ${why.message}`,
    ),
  ]
  if (lines.length > 0)
    throw new Error(
      `${where}: the client's prediction and what it showed disagree, ${lines.length} time(s). ` +
        'Fix the prediction or the server; a disagreement on purpose is declared on the domain ' +
        `(verifyPredictions.expected) or the read (regresses).\n  ${lines.join('\n  ')}`,
    )
}

/**
 * Refuses a domain that writes and does not verify its predictions: a trace
 * over it could not see the server disagree with one. A domain that registers
 * no mutation predicts nothing an answer settles, so it needs no verifying.
 */
const requireVerified = (where: string, Data: ClientDomain<any, any, any, any, any>): void => {
  if (!Data.verifiesPredictions && Data.registry.mutations.size > 0)
    throw new Error(
      `${where}: this domain does not verify its predictions, so it cannot see ` +
        'the server disagree with one. Declare it with ' +
        '`Remote.make({ verifyPredictions: import.meta.env?.DEV === true })`, which Vitest turns on.',
    )
}

export const run = async <
  AppModel,
  Message,
  Reads extends NamedReads<AppModel> = Record<never, never>,
>(
  Data: ClientDomain<AppModel, any, any, any, any>,
  config: TraceConfig<AppModel, Message, Reads>,
): Promise<Trace<AppModel, Message>> => {
  requireVerified('Trace.run', Data)
  const { scheduler, flush } = makeScheduler()
  const at = config.now ?? 0
  const clock = stopped(at)
  const held: Array<Held> = []
  const queue: Array<Message> = []
  const entries: Array<TraceEntry<AppModel, Message>> = []
  const defects: Array<Cause.Cause<unknown>> = []
  const fibers = new Set<Fiber.Fiber<unknown, unknown>>()
  // One tab's own store: an outbox restores from it and writes to it.
  const store = Effect.runSync(
    Effect.gen(function* () {
      return yield* KeyValueStore.KeyValueStore
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  )
  let model =
    config.outbox === undefined
      ? config.start
      : Effect.runSync(
          config.outbox
            .restore(config.start)
            .pipe(Effect.provideService(KeyValueStore.KeyValueStore, store)),
        )
  let step = 0

  const hold = <A, E>(
    keys: ReadonlyArray<string>,
    description: string,
    ask: (client: Client) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    Effect.callback<A, E>(resume => {
      const request: Held = {
        keys: new Set(keys),
        description,
        ask,
        // The answer is the one `ask` gave for this very request.
        resume: exit => resume(exit as Exit.Exit<A, E>),
      }
      held.push(request)
      // A restarted stream abandons its request: its answer reaches no one.
      return Effect.sync(() => {
        const at = held.indexOf(request)
        if (at >= 0) held.splice(at, 1)
      })
    })

  const client: Client = {
    read: batch =>
      hold(
        batch.requests.map(request => readKey(request.entity, request.id)),
        `read ${batch.requests.map(request => `${request.entity}:${request.id}`).join(', ')}`,
        answer => answer.read(batch),
      ),
    query: request =>
      hold(
        [queryKey(queryIdentity(request.query, request.input))],
        `query ${request.query} ${stableStringify(request.input)}`,
        answer => answer.query(request),
      ),
    mutate: request =>
      hold([mutationKey(request.mutation)], `mutation ${request.mutation}`, answer =>
        answer.mutate(request),
      ),
    // A live stream is never answered: its events are scripted as Messages.
    live: () => Stream.never,
  }

  const fork = (effect: Effect.Effect<void, never, RemoteClient | KeyValueStore.KeyValueStore>) => {
    const fiber = Effect.runFork(
      effect.pipe(
        Effect.provideService(RemoteClient, client),
        Effect.provideService(KeyValueStore.KeyValueStore, store),
        Effect.provideService(OutboxLocks, Option.none()),
        Effect.provideService(Clock.Clock, clock),
      ),
      { scheduler },
    )
    fibers.add(fiber)
    fiber.addObserver(exit => {
      fibers.delete(fiber)
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) defects.push(exit.cause)
    })
    return fiber
  }

  /** Runs every fiber until each waits, and fails loudly on a defect, as the runtime crashes on one. */
  const settle = () => {
    flush()
    const defect = defects.shift()
    if (defect !== undefined) {
      throw new Error(
        `Trace: a Subscription or Command died at step ${step}\n${Cause.pretty(defect)}`,
      )
    }
  }

  const send = (message: Message) => Effect.sync(() => void queue.push(message))

  // The entries send Remote's Messages, which `update`'s type makes the application's own.
  const subscriptions = [
    ...Object.entries(Data.subscriptions(config.active, { ...config.options, now: () => at })),
    // A trace is one tab: there is no other to hear over the channel.
    ...Object.entries(config.outbox?.subscriptions ?? {}).filter(([key]) => key !== 'outbox.watch'),
  ] as unknown as ReadonlyArray<[string, Entry<AppModel, Message>]>
  const running = new Map<
    string,
    { readonly dependencies: unknown; readonly fiber: Fiber.Fiber<unknown, unknown> }
  >()
  const latest = new Map<string, unknown>()
  const equivalences = new Map(
    subscriptions.map(([key, entry]) => [
      key,
      entry.keepAliveEquivalence ?? Schema.toEquivalence(entry.dependenciesSchema),
    ]),
  )

  /** Restarts each entry whose dependencies changed, as Foldkit's runtime does (`switchMap`). */
  const reconcile = () => {
    for (const [key, entry] of subscriptions) {
      const dependencies = entry.modelToDependencies(model)
      latest.set(key, dependencies)
      const current = running.get(key)
      if (current !== undefined && equivalences.get(key)!(current.dependencies, dependencies)) {
        continue
      }
      current?.fiber.interruptUnsafe()
      const stream = entry.dependenciesToStream(dependencies, () => latest.get(key))
      running.set(key, {
        dependencies,
        fiber: fork(Stream.runForEach(stream, send)),
      })
    }
    settle()
  }

  const handle = (message: Message) => {
    const result = config.update(model, message)
    model = result.model
    const skipped: Array<string> = []
    for (const command of result.commands ?? []) {
      if (isRemoteCommand(command.name)) {
        fork(Effect.flatMap(command.effect as Runnable<Message>, send))
      } else {
        skipped.push(command.name)
      }
    }
    entries.push({ step, message, model, skipped })
    reconcile()
  }

  const drain = () => {
    let handled = 0
    while (queue.length > 0) {
      if (++handled > MESSAGES_PER_STEP) {
        throw new Error(`Trace: step ${step} caused more than ${MESSAGES_PER_STEP} Messages`)
      }
      handle(queue.shift()!)
    }
  }

  const answer = async (request: Held, fail: Option.Option<unknown>) => {
    held.splice(held.indexOf(request), 1)
    const exit = await Effect.runPromiseExit(
      Option.match(fail, {
        onNone: () => request.ask(config.client),
        onSome: error => Effect.fail(error),
      }).pipe(Effect.provideService(Clock.Clock, clock)),
    )
    request.resume(exit)
    settle()
    drain()
  }

  const describeHeld = () =>
    held.length === 0 ? 'none' : held.map(request => request.description).join('; ')

  const answerOne = async (key: string, respond: Release) => {
    const found = held.find(request => request.keys.has(key))
    if (found === undefined) {
      throw new Error(
        `Trace: step ${step}, ${respond.label}, answers nothing: no such request is held. Held: ${describeHeld()}`,
      )
    }
    await answer(found, respond.fail)
  }

  const answerAll = async () => {
    for (let answered = 0; held.length > 0; answered++) {
      if (answered >= ANSWERS) {
        throw new Error(
          `Trace: step ${step}, Respond.all, still holds requests after ${ANSWERS} answers: ${describeHeld()}`,
        )
      }
      await answer(held[0]!, Option.none())
    }
  }

  const release = (respond: Release) =>
    Option.match(respond.key, {
      onNone: answerAll,
      onSome: key => answerOne(key, respond),
    })

  try {
    reconcile()
    drain()
    for (const next of config.steps) {
      step++
      if (next instanceof Release) {
        await release(next)
      } else {
        queue.push(next)
        drain()
      }
    }
    failOn(
      'Trace.run',
      disagreementsOf(
        Data,
        config.start,
        entries,
        config.reads ?? {},
        config.regresses ?? {},
        config.active,
      ),
    )
    return {
      start: config.start,
      entries,
      pending: held.map(request => request.description),
      why: (at, read) => why(Data, at, read, { surfaces: config.active }),
      timeline: reads => timeline(Data, config.start, entries, reads, { surfaces: config.active }),
    }
  } finally {
    for (const fiber of [...fibers]) fiber.interruptUnsafe()
    flush()
  }
}

/** What `Trace.record` keeps of an application running on Foldkit's runtime. */
export interface Recording<AppModel, Message, Return> {
  /** The application's `update`, keeping each Message and the Model it left: give it to the runtime. */
  readonly update: (model: AppModel, message: Message) => Return
  /** Throws as `Trace.run` does, for what the recording has met so far. */
  readonly check: () => void
}

/**
 * Records a running application's `update` (a browser test's `Runtime.embed`)
 * and checks it as `Trace.run` checks its steps: every `PredictionMismatch`
 * the reducer recorded, and every regression of `reads` that `regresses`
 * does not name, fail `check`, which a test calls once its steps are done.
 */
export const record = <
  AppModel,
  Message,
  Return extends { readonly model: AppModel },
  Reads extends NamedReads<AppModel> = Record<never, never>,
>(
  Data: ClientDomain<AppModel, any, any, any, any>,
  update: (model: AppModel, message: Message) => Return,
  options: {
    readonly reads?: Reads
    readonly regresses?: { readonly [Name in keyof NoInfer<Reads>]?: string }
    /** The active record, for `why` in a regression's words. */
    readonly active?: TraceConfig<AppModel, Message>['active']
  } = {},
): Recording<AppModel, Message, Return> => {
  requireVerified('Trace.record', Data)
  let start = Option.none<AppModel>()
  const history: Array<{ readonly message: Message; readonly model: AppModel }> = []
  return {
    update: (model, message) => {
      if (Option.isNone(start)) start = Option.some(model)
      const result = update(model, message)
      history.push({ message, model: result.model })
      return result
    },
    check: () =>
      Option.match(start, {
        onNone: () => undefined,
        onSome: from =>
          failOn(
            'Trace.record',
            disagreementsOf(
              Data,
              from,
              history,
              options.reads ?? {},
              options.regresses ?? {},
              options.active,
            ),
          ),
      }),
  }
}

/** The Models of a trace, the start first. */
const models = <AppModel>(trace: Trace<AppModel, unknown>): ReadonlyArray<AppModel> => [
  trace.start,
  ...trace.entries.map(entry => entry.model),
]

/**
 * `Trace.tags`: what the read showed across the trace, the start first: each
 * change of tag, so a one-Message blink reads `['Ready', 'Loading', 'Ready']`.
 */
export const traceTags = <AppModel>(
  trace: Trace<AppModel, unknown>,
  read: Projection<AppModel, RemoteData<unknown>>,
): ReadonlyArray<Tag> =>
  models(trace).reduce<Array<Tag>>((tags, model) => {
    const tag = read.read(model)._tag
    if (tags.at(-1) !== tag) tags.push(tag)
    return tags
  }, [])

/**
 * `Trace.regressions`: every time a read that showed a value (`Ready`,
 * `Refreshing`) stopped showing it without a reason a reader can see: it read
 * `Loading` or `Initial`, or `Failed` without the value (#234). `NotFound` is a
 * reason: the server said the row is gone.
 */
export const traceRegressions = <AppModel, Message>(
  trace: Trace<AppModel, Message>,
  reads: Readonly<Record<string, Projection<AppModel, RemoteData<unknown>>>>,
): ReadonlyArray<Regression<Message>> =>
  trace
    .timeline(reads)
    .filter(change => change.regression)
    .map(({ read, index, message, from, to, why }) => ({
      read,
      step: trace.entries[index]!.step,
      message,
      from,
      to,
      why,
    }))

// A namespace, not an object, so a page keeps only the members it reads (rule 29);
// exported under the interface's name.
export { TraceMembers as Trace }
