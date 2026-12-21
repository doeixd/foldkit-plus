/**
 * Bridge A for `tla/JournalLifecycle.tla` (W12 item 81): for every reachable
 * model state and every protocol action, the public `Journal.*` operation
 * run from that state ends where the model's step ends, and says what it
 * says. The environment's actions (a dropped or tampered cached head) are
 * done through the public `JournalStore` service.
 *
 * Where today's journal and the model differ, the difference is listed below
 * with what the journal does instead; a pair is either equal to the model or
 * equal to its listed difference, so neither side can change unnoticed.
 *
 * The model has no installed boundary, migration, redacted value or retained
 * refused entry, so none of those is bound here.
 *
 * Run TS mutants: `pnpm mutate packages/metakit/test/tla-conformance.mutations.ts`
 */
import { Effect, Match, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'
import { stateGraph, type TlaState } from './tla/stateGraph.js'

const State = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
const NoInput = Schema.Struct({})

const Counter = Machine.make({
  state: State,
  start: { count: 0 },
  transitions: {
    Inc: Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    }),
    Never: Transition.make({
      state: State,
      input: NoInput,
      when: ({ state }) => Ord.lt(state.count, 0),
      apply: () => [],
    }),
  },
})

const stream = Journal.stream('tla-lifecycle')

const protocolActions = ['AppendAdmitted', 'AppendRefused', 'Compact', 'Recover', 'Verify'] as const
type ProtocolAction = (typeof protocolActions)[number]

const environmentActions = ['DropCache', 'TamperMalformed', 'TamperValidWrong'] as const
type EnvironmentAction = (typeof environmentActions)[number]
type Action = ProtocolAction | EnvironmentAction

const headKinds = ['cold', 'matching', 'validWrong', 'malformed'] as const
type HeadKind = (typeof headKinds)[number]

/** A model state, and what the journal shows of one. `val` is null where the head holds no count. */
interface Cell {
  readonly rev: number
  /** The count replaying the retained segments gives. */
  readonly log: number
  readonly head: HeadKind
  readonly val: number | null
  readonly compacted: boolean
}

type Said = 'admitted' | 'refused' | 'done' | 'accept' | 'reject'

interface Outcome {
  readonly cell: Cell
  readonly said: Said
}

const keyOf = (cell: Cell): string =>
  JSON.stringify([cell.rev, cell.log, cell.head, cell.val, cell.compacted])

const isHeadKind = (value: unknown): value is HeadKind => headKinds.some(kind => kind === value)

const cellOf = (state: TlaState): Cell => {
  const head = state['headKind']
  if (!isHeadKind(head)) throw new Error(`unmapped headKind ${String(head)}`)
  return {
    rev: Number(state['rev']),
    log: Number(state['logState']),
    head,
    val: head === 'matching' || head === 'validWrong' ? Number(state['headVal']) : null,
    compacted: state['compacted'] === true,
  }
}

/** The count a tampered, schema-refused head holds. */
const MALFORMED = -1

/** A journal over the in-memory store whose cached head the test can drop or replace. */
const openWorld = Effect.gen(function* () {
  const base = yield* Journal.makeMemoryStore
  let tampered = Option.none<Option.Option<unknown>>()
  const store: Journal.JournalStoreService = {
    ...base,
    read: s =>
      Effect.map(base.read(s), snapshot =>
        Option.match(tampered, {
          onNone: () => snapshot,
          onSome: headState => ({ ...snapshot, headState }),
        }),
      ),
    // A commit writes the head, so it ends the tampering.
    commit: (s, revision, update) =>
      Effect.tap(base.commit(s, revision, update), () =>
        Effect.sync(() => {
          tampered = Option.none()
        }),
      ),
  }
  const run = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
    Effect.provideService(effect, Journal.JournalStore, store)

  yield* run(
    Journal.open(
      stream,
      Counter,
      { count: 0 },
      { policy: Journal.makeRetention({ keepRefused: false, maxEntries: Option.some(0) }) },
    ),
  )

  const observe = Effect.gen(function* () {
    const snapshot = yield* store.read(stream)
    const replayed = yield* run(Journal.replay(stream, { schema: State }))
    const log = replayed.state.count
    const head = Option.match(snapshot.headState, {
      onNone: () => ({ head: 'cold' as const, val: null }),
      onSome: value =>
        Schema.is(State)(value)
          ? {
              head: value.count === log ? ('matching' as const) : ('validWrong' as const),
              val: value.count,
            }
          : { head: 'malformed' as const, val: null },
    })
    return {
      rev: snapshot.headRevision,
      log,
      ...head,
      compacted: snapshot.floorRevision > 0,
    } satisfies Cell
  })

  const append = (tag: 'Inc' | 'Never') =>
    Effect.map(run(Journal.append(stream, Counter, { _tag: tag, input: {} })), appended =>
      Result.isSuccess(appended.result) ? ('admitted' as const) : ('refused' as const),
    )

  const environment = (head: Option.Option<unknown>) =>
    Effect.sync(() => {
      tampered = Option.some(head)
      return 'done' as const
    })

  const perform: Readonly<Record<Action, Effect.Effect<Said, unknown>>> = {
    AppendAdmitted: append('Inc'),
    AppendRefused: append('Never'),
    Compact: run(Journal.checkpoint(stream, Counter)).pipe(
      Effect.andThen(run(Journal.compact(stream))),
      Effect.as('done' as const),
    ),
    // The one public operation that recovers a head and keeps it.
    Recover: Effect.as(run(Journal.checkpoint(stream, Counter)), 'done' as const),
    Verify: Effect.map(
      run(Journal.verify(stream, Counter, { budget: { steps: 100, evaluations: 1_000 } })),
      report => (Journal.passed(report) ? ('accept' as const) : ('reject' as const)),
    ),
    DropCache: environment(Option.none()),
    TamperMalformed: environment(Option.some({ count: MALFORMED })),
    // The model's wrong value is the start's.
    TamperValidWrong: environment(Option.some({ count: 0 })),
  }

  // `Journal.open` caches the start; the model begins with no cached head.
  const opened = yield* observe
  tampered = Option.some(Option.none())

  return { opened, observe, perform }
})

/** A place today's journal is not the model: what it does from `pre` instead. */
interface Difference {
  readonly name: string
  readonly action: ProtocolAction
  readonly head: HeadKind
  readonly today: (pre: Cell) => Outcome
}

const done = (cell: Cell): Outcome => ({ cell, said: 'done' })
const compactedAt = (pre: Cell): boolean => pre.compacted || pre.rev > 0

/** The cached wrong count becomes what replay gives: a checkpoint starts from it unchecked. */
const wrongHeadBecomesLog = (pre: Cell): Cell => ({
  ...pre,
  log: pre.val ?? Number.NaN,
  head: 'matching',
})
const malformedHeadBecomesLog = (pre: Cell): Cell => ({ ...pre, log: MALFORMED })

const differences: ReadonlyArray<Difference> = [
  {
    name: 'append steps from a wrong cached head, which replaces the logged state',
    action: 'AppendAdmitted',
    head: 'validWrong',
    today: pre => {
      const next = (pre.val ?? Number.NaN) + 1
      return {
        cell: { ...pre, rev: pre.rev + 1, log: next, head: 'matching', val: next },
        said: 'admitted',
      }
    },
  },
  {
    name: 'compaction needs no cached head (the model is narrower than the journal)',
    action: 'Compact',
    head: 'cold',
    today: pre => done({ ...pre, head: 'matching', val: pre.log, compacted: compactedAt(pre) }),
  },
  {
    name: 'compaction writes a wrong cached head into the log and drops what it replaced',
    action: 'Compact',
    head: 'validWrong',
    today: pre => done({ ...wrongHeadBecomesLog(pre), compacted: compactedAt(pre) }),
  },
  {
    name: 'compaction writes a schema-refused cached head into the log',
    action: 'Compact',
    head: 'malformed',
    today: pre => done({ ...malformedHeadBecomesLog(pre), compacted: compactedAt(pre) }),
  },
  {
    name: 'checkpoint writes a wrong cached head into the log',
    action: 'Recover',
    head: 'validWrong',
    today: pre => done(wrongHeadBecomesLog(pre)),
  },
  {
    name: 'checkpoint writes a schema-refused cached head into the log',
    action: 'Recover',
    head: 'malformed',
    today: pre => done(malformedHeadBecomesLog(pre)),
  },
  {
    name: 'verify does not read the cached head: a wrong one passes',
    action: 'Verify',
    head: 'validWrong',
    today: pre => ({ cell: pre, said: 'accept' }),
  },
  {
    name: 'verify does not read the cached head: a schema-refused one passes',
    action: 'Verify',
    head: 'malformed',
    today: pre => ({ cell: pre, said: 'accept' }),
  },
]

const MAX_REV = 3

/** The model, one revision past the scope, so an append at the scope's edge has its step. */
const model = async () => {
  const graph = await stateGraph('JournalLifecycle', config =>
    config.replace('MaxRev = 3', `MaxRev = ${MAX_REV + 1}`),
  )
  const cells = new Map<string, Cell>()
  const edges = new Map<string, Map<string, { readonly next: Cell; readonly verdict: unknown }>>()
  for (const { from, action, to } of graph.steps) {
    const pre = cellOf(from)
    const next = cellOf(to)
    cells.set(keyOf(pre), pre)
    cells.set(keyOf(next), next)
    const at = `${action}@${keyOf(pre)}`
    const successors = edges.get(at) ?? new Map()
    successors.set(keyOf(next), { next, verdict: to['verdict'] })
    edges.set(at, successors)
  }
  const initial = graph.initial.map(cellOf)
  const actions = new Set(graph.steps.map(step => step.action))
  return { initial, cells, edges, actions }
}

type Model = Awaited<ReturnType<typeof model>>

/** What the model says `action` does from `pre`; a disabled action changes nothing. */
const expectedOf = ({ edges }: Model, action: ProtocolAction, pre: Cell): Outcome => {
  const successors = [...(edges.get(`${action}@${keyOf(pre)}`)?.values() ?? [])]
  expect(successors.length, `${action} from ${keyOf(pre)} is one step`).toBeLessThanOrEqual(1)
  const step = successors[0]
  const cell = step?.next ?? pre
  return {
    cell,
    said: Match.value(action).pipe(
      Match.when('AppendAdmitted', (): Said => (step === undefined ? 'refused' : 'admitted')),
      Match.when('AppendRefused', (): Said => 'refused'),
      Match.whenOr('Compact', 'Recover', (): Said => 'done'),
      Match.when('Verify', (): Said => {
        const verdict = step?.verdict
        if (verdict === 'accept' || verdict === 'reject') return verdict
        throw new Error(`Verify has no verdict from ${keyOf(pre)}`)
      }),
      Match.exhaustive,
    ),
  }
}

/** The actions that reach each state from the initial one, over the model's steps. */
const paths = ({ initial, cells, edges }: Model) => {
  expect(initial).toHaveLength(1)
  const found = new Map<string, ReadonlyArray<{ action: Action; to: Cell }>>([
    [keyOf(initial[0]!), []],
  ])
  const queue = [...initial]
  for (const cell of queue) {
    for (const action of [...protocolActions, ...environmentActions]) {
      for (const [key, { next }] of edges.get(`${action}@${keyOf(cell)}`) ?? []) {
        if (found.has(key)) continue
        found.set(key, [...found.get(keyOf(cell))!, { action, to: next }])
        queue.push(next)
      }
    }
  }
  expect(found.size, 'every model state has a path').toBe(cells.size)
  return found
}

describe('W12 item 81 Bridge A: JournalLifecycle.tla against the public Journal operations', () => {
  it('ends each action from each reachable state where the model does, or at a listed difference', async () => {
    const tla = await model()
    expect([...tla.actions].sort()).toEqual([...protocolActions, ...environmentActions].sort())

    const covered = new Set<string>()
    const seen = new Set<Difference>()
    for (const [key, path] of paths(tla)) {
      const pre = tla.cells.get(key)!
      if (pre.rev > MAX_REV) continue
      for (const action of protocolActions) {
        const [reached, actual] = await Effect.runPromise(
          Effect.gen(function* () {
            const world = yield* openWorld
            for (const step of path) {
              yield* world.perform[step.action]
              expect(yield* world.observe, `${step.action} on the way to ${key}`).toEqual(step.to)
            }
            const before = yield* world.observe
            const said = yield* world.perform[action]
            return [before, { cell: yield* world.observe, said }] as const
          }),
        )
        expect(reached).toEqual(pre)

        const expected = expectedOf(tla, action, pre)
        const difference = differences.find(d => d.action === action && d.head === pre.head)
        if (difference === undefined) {
          expect(actual, `${action} from ${key}`).toEqual(expected)
        } else {
          expect(actual, `${difference.name}: from ${key}`).toEqual(difference.today(pre))
          expect(actual, `${difference.name}: no longer differs from ${key}`).not.toEqual(expected)
          seen.add(difference)
        }
        covered.add(`${action}@${pre.head}`)
      }
    }

    expect([...covered].sort()).toEqual(
      protocolActions.flatMap(a => headKinds.map(h => `${a}@${h}`)).sort(),
    )
    expect(differences.filter(d => !seen.has(d)).map(d => d.name)).toEqual([])
  }, 60_000)

  // The model's `Init` has no cached head.
  it('opens with the start cached as the head', async () => {
    const world = await Effect.runPromise(openWorld)
    expect(world.opened).toEqual({
      rev: 0,
      log: 0,
      head: 'matching',
      val: 0,
      compacted: false,
    })
  })

  // The model's refused append changes nothing, which holds under `keepRefused: false` alone.
  it('records a refused append under the default policy, a step the model does not have', async () => {
    const appended = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(stream, Counter, { count: 0 })
        return yield* Journal.append(stream, Counter, { _tag: 'Never', input: {} })
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    expect(Result.isFailure(appended.result)).toBe(true)
    expect(appended.revision).toBe(1)
  })
})
