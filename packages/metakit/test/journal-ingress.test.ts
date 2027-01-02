/**
 * What every function of `Journal` does with a record its caller made: it
 * reads each field at most once, so what was checked is what is used, and a
 * live secret in the place of any field is in no error, answer or log.
 *
 * `CASES` is typed by the functions `Journal` exports: a new one does not
 * compile until it has a case here.
 */
import { Cause, Effect, Exit, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { runner as referenceRunner } from '../src/historyRunner.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Num from '../src/ops/num.js'
import * as Rec from '../src/ops/rec.js'
import * as Transition from '../src/transition.js'

const Count = Schema.Struct({ count: Schema.Int })
const By = Schema.Struct({ by: Schema.Int })
const Counter = Machine.make({
  state: Count,
  transitions: {
    Add: Transition.make({
      state: Count,
      input: By,
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
    }),
  },
})
const same = Migration.machine({
  from: Counter,
  to: Counter,
  state: Migration.make({
    from: Count,
    to: Count,
    transform: ({ from }) => Rec.make(Count, { count: from.count }),
  }),
  commands: ({ from, to }) => [
    Migration.upcast(from.Add, to.Add, {
      input: ({ input }) => Rec.make(By, { by: input.by }),
    }),
  ],
})

const LIMITS = { maxBytes: 1_000_000, maxDepth: 64 }
const budget = { steps: 100, evaluations: 100 }
const add = { _tag: 'Add', input: { by: 1 } } as const
const sent = { _tag: 'Sent', arm: 'Add', input: { by: 1 }, supplied: {} } as const

/** Gives a record of the caller's to a function: its fields are counted, and one may be another value. */
type Give = <A>(name: string, value: A) => A

interface Watch {
  readonly give: Give
  /** How often each field was got, and how often its descriptor was. */
  readonly got: Map<string, number>
  readonly described: Map<string, number>
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return false
  return Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype
}

const watch = (swap?: { readonly at: string; readonly by: unknown }): Watch => {
  const got = new Map<string, number>()
  const described = new Map<string, number>()
  const count = (reads: Map<string, number>, at: string, target: object, key: PropertyKey) => {
    if (typeof key === 'symbol' || !Object.hasOwn(target, key)) return
    // Code is called, not checked and then used.
    if (typeof Reflect.get(target, key) === 'function') return
    reads.set(`${at}.${String(key)}`, (reads.get(`${at}.${String(key)}`) ?? 0) + 1)
  }
  const held = (value: unknown, at: string): unknown => {
    if (swap?.at === at) return swap.by
    // What is frozen cannot give another answer, and what is no plain record is a value of its own.
    if (!isRecord(value)) return value
    const copy: Record<string, unknown> | Array<unknown> = Array.isArray(value)
      ? value.map((each, i) => held(each, `${at}.${i}`))
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, held(v, `${at}.${k}`)]))
    return new Proxy(copy, {
      get: (target, key) => {
        count(got, at, target, key)
        return Reflect.get(target, key)
      },
      getOwnPropertyDescriptor: (target, key) => {
        count(described, at, target, key)
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
  }
  return {
    // cast: a proxy of a copy of the value has its shape
    give: (name, value) => held(value, name) as typeof value,
    got,
    described,
  }
}

type Run = (give: Give) => Effect.Effect<unknown, unknown, Journal.JournalStore>

type Functions = {
  [K in keyof typeof Journal]: (typeof Journal)[K] extends (...args: never) => unknown ? K : never
}[keyof typeof Journal]

/** A handle, as JavaScript can write one. */
const handle = (give: Give, name: string) =>
  // cast: a handle's type is a brand on this shape
  give('stream', { name }) as Journal.StreamId

const begun = (name: string) =>
  Effect.gen(function* () {
    const s = Journal.stream(name)
    yield* Journal.open(s, Counter, { count: 0 })
    yield* Journal.append(s, Counter, add)
    yield* Journal.checkpoint(s, Counter)
    yield* Journal.append(s, Counter, add)
    const store = yield* Journal.JournalStore
    return { s, store, log: yield* store.read(s) }
  })

const policy = () => ({
  maxEntries: Option.some(0),
  checkpointEvery: Option.none(),
  keepRefused: true,
  compactEvery: Option.none(),
  collapseStreamsOnExit: false,
})

/** How each function is called with every record it takes, or why it takes none of a caller's. */
const CASES: Record<Functions, Run | string> = {
  authority: 'takes a text',
  stream: 'takes a text',
  validateIdentifier: 'takes a text',
  floorRevision: 'reads a log `Journal` or a store gave',
  headRevision: 'reads a log `Journal` or a store gave',
  computeRetentionFloor: 'a calculation on a log that commits nothing',
  shouldCheckpointOnAppend: 'a calculation on a policy that commits nothing',
  applyCommit: 'a store calls it with a log it keeps and a change `Journal` made',
  passed: 'reads a report `Journal.verify` gave',
  routeOf: 'reads a command of a machine and commits nothing',
  makeRetention: give => Effect.sync(() => Journal.makeRetention(give('policy', policy()))),
  open: give =>
    Journal.open(handle(give, 'opened'), Counter, give('start', { count: 0 }), {
      ...give('options', { mode: 'host' as const, foreignIdentities: {} }),
      policy: give('policy', policy()),
    }),
  append: give =>
    Effect.andThen(
      begun('one'),
      Journal.append(
        handle(give, 'one'),
        Counter,
        give('message', { _tag: 'Add', input: { by: 1 } }),
        give('options', {
          expectedRevision: 2,
          supplied: {},
          foreign: EMPTY_FOREIGN,
          foreignIdentities: {},
        }),
      ),
    ),
  appendRaw: give =>
    Effect.andThen(
      begun('one'),
      Journal.appendRaw(
        handle(give, 'one'),
        Counter,
        give('message', { _tag: 'Add', input: { by: 'no' } }),
        give('options', {
          expectedRevision: 2,
          supplied: {},
          foreign: EMPTY_FOREIGN,
          foreignIdentities: {},
        }),
      ),
    ),
  install: give =>
    Effect.andThen(
      begun('one'),
      Journal.install(
        handle(give, 'one'),
        Counter,
        // cast: a handle's type is a brand on this shape
        give('authority', { name: 'who' }) as Journal.AuthorityId,
        give('writes', [{ kind: 'path' as const, path: ['count'], value: 4 }]),
        give('options', { expectedRevision: 2, foreignIdentities: {} }),
      ),
    ),
  checkpoint: give =>
    Effect.andThen(
      begun('one'),
      Journal.checkpoint(
        handle(give, 'one'),
        Counter,
        give('options', { expectedRevision: 2, foreignIdentities: {} }),
      ),
    ),
  compact: give =>
    Effect.gen(function* () {
      const s = Journal.stream('short')
      yield* Journal.open(s, Counter, { count: 0 }, { policy: policy() })
      yield* Journal.append(s, Counter, add)
      yield* Journal.migrate(s, same)
      yield* Journal.checkpoint(s, Counter)
      return yield* Journal.compact(
        handle(give, 'short'),
        Count,
        give('options', { expectedRevision: 2, acceptMigrations: [1], earlier: [Count] }),
      )
    }),
  replay: give =>
    Effect.andThen(
      begun('one'),
      Journal.replay(handle(give, 'one'), give('options', { schema: Count, upTo: 1 })),
    ),
  migrate: give =>
    Effect.andThen(
      begun('one'),
      Journal.migrate(
        handle(give, 'one'),
        same,
        give('options', {
          expectedRevision: 2,
          foreign: EMPTY_FOREIGN,
          foreignIdentities: {},
          inFlight: [
            { _tag: 'Sent' as const, arm: 'Add' as const, input: { by: 1 }, supplied: {} },
          ],
        }),
      ),
    ),
  replayAcross: give =>
    Effect.gen(function* () {
      const { s, store } = yield* begun('one')
      yield* Journal.migrate(s, same)
      yield* Journal.migrate(s, same)
      const log = yield* store.read(s)
      return yield* Journal.replayAcross(
        give('log', { ...log, segments: [...log.segments] }),
        give('migrations', [same, same]),
        give('options', { supplied: [undefined, undefined], foreign: EMPTY_FOREIGN }),
      )
    }),
  verify: give =>
    Effect.andThen(
      begun('one'),
      Journal.verify(handle(give, 'one'), Counter, {
        ...give('options', { fromSegment: 0, runner: referenceRunner, earlier: [Counter] }),
        budget: give('budget', { ...budget }),
      }),
    ),
  verifyDecoded: give =>
    Effect.flatMap(begun('one'), ({ log }) =>
      Journal.verifyDecoded(
        Journal.encode(log),
        Counter,
        give('options', { ...LIMITS, budget: { ...budget }, earlier: [Counter] }),
      ),
    ),
  encode: give =>
    Effect.flatMap(begun('one'), ({ log }) =>
      Effect.sync(() =>
        Journal.encode(
          give('log', { ...log, segments: [...log.segments] }),
          give('options', { space: 1 }),
        ),
      ),
    ),
  restore: give =>
    Effect.flatMap(begun('one'), ({ log }) =>
      Journal.restore(Journal.encode(log), give('options', { ...LIMITS })),
    ),
  encodePending: give =>
    Journal.encodePending(
      Counter,
      give('pending', [{ id: 'a', command: { ...sent, input: { by: 1 }, supplied: {} } }]),
      give('options', { space: 1 }),
    ),
  decodePending: give =>
    Effect.flatMap(Journal.encodePending(Counter, [{ id: 'a', command: sent }]), text =>
      Journal.decodePending(Counter, text, give('options', { ...LIMITS, mode: 'host' as const })),
    ),
}

/** What a store of someone else's gives is read as a caller's record is. */
const storeGives: Run = give =>
  Effect.flatMap(begun('one'), ({ s, store, log }) =>
    Effect.provideService(Journal.append(s, Counter, add), Journal.JournalStore, {
      ...store,
      read: () =>
        Effect.succeed(give('snapshot', { ...log, policy: policy(), segments: [...log.segments] })),
    }),
  )

/** So is what a runner of someone else's answers. */
const runnerGives: Run = give =>
  Effect.gen(function* () {
    const s = Journal.stream('one')
    yield* Journal.open(s, Counter, { count: 0 })
    yield* Journal.append(s, Counter, add)
    return yield* Journal.verify(s, Counter, {
      budget,
      runner: {
        ...referenceRunner,
        prepare: (machine, arms, mode) =>
          Effect.map(referenceRunner.prepare(machine, arms, mode), prepared => ({
            hashes: prepared.hashes,
            step: (...sent: Parameters<typeof prepared.step>) =>
              Effect.map(
                prepared.step(...sent),
                // cast: what a runner of any machine gives, read by whoever holds it
                answer => give('answer', answer) as never,
              ),
          })),
      },
    })
  })

const cases: ReadonlyArray<readonly [string, Run]> = [
  ...Object.entries(CASES).flatMap(([name, run]) =>
    typeof run === 'string' ? [] : [[name, run] as const],
  ),
  ['a store’s read', storeGives],
  ['a runner’s answers', runnerGives],
]

const exitOf = (run: Run, give: Give) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const inner = yield* Journal.makeMemoryStore
      const logs: Array<unknown> = []
      const store: Journal.JournalStoreService = {
        ...inner,
        create: log => Effect.tap(inner.create(log), kept => Effect.sync(() => logs.push(kept))),
        commit: (s, version, change) =>
          Effect.tap(inner.commit(s, version, change), kept => Effect.sync(() => logs.push(kept))),
      }
      const exit = yield* Effect.exit(
        Effect.provideService(
          Effect.suspend(() => run(give)),
          Journal.JournalStore,
          store,
        ),
      )
      return { exit, logs }
    }),
  )

/** The path to `wanted` in what `root` reaches; none where it does not. */
const reaching = (root: unknown, wanted: object): string | undefined => {
  const seen = new Set<unknown>()
  const visit = (value: unknown, at: string): string | undefined => {
    if (value === wanted) return at
    if (typeof value !== 'object' || value === null || seen.has(value)) return undefined
    seen.add(value)
    for (const key of Reflect.ownKeys(value)) {
      const { value: inner } = Reflect.getOwnPropertyDescriptor(value, key) ?? {}
      const found = visit(inner, `${at}.${String(key)}`)
      if (found !== undefined) return found
    }
    return undefined
  }
  return visit(root, '')
}

describe('a record of the caller’s, in every function of Journal', () => {
  it.each(cases)('%s reads each field at most once', async (_, run) => {
    const { give, got, described } = watch()
    const { exit } = await exitOf(run, give)
    if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
    expect(got.size + described.size).toBeGreaterThan(0)
    // A descriptor is asked to list a record's keys too, so only what is got is counted.
    const twice = [...got].filter(([, times]) => times > 1)
    expect(twice).toEqual([])
  })

  it.each(cases)('%s lets no secret in the place of a field out', async (name, run) => {
    const { give, got, described } = watch()
    await exitOf(run, give)
    const out: Array<string> = []
    for (const at of new Set([...got.keys(), ...described.keys()])) {
      const secret = Redacted.make({ text: 'top-secret' })
      const { exit, logs } = await exitOf(run, watch({ at, by: secret }).give)
      const found = reaching({ exit, logs }, secret)
      if (found !== undefined) out.push(`${name} ${at}: ${found}`)
    }
    expect(out).toEqual([])
  })
})
