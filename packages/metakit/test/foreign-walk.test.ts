/**
 * Which foreign operations a term runs is one answer (`foreignCallsIn` and
 * `foreignRunBy`, `nodeReads.ts`), and every reader that acts on it gives that
 * one. A foreign operation is put at every place a term can hold one, one
 * place inside another, and each reader is asked. `places` is keyed by every
 * kind of node and every field of it, so a new one does not compile until it
 * says where it holds a term. What is expected comes from a crawl of the
 * object, which knows no kind of node.
 * `pnpm mutate packages/metakit/test/foreign-walk.mutations.ts`.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { restricted } from '../src/implementationTableMake.js'
import { fieldsOf } from '../src/abstract/fields.js'
import { invariantCounterexample } from '../src/abstract/replay.js'
import { AbstractState } from '../src/abstract/state.js'
import * as Fn from '../src/fn.js'
import { snapshotCoreExpr } from '../src/historyBudget.js'
import { computePins } from '../src/historyRecord.js'
import { hasOnlyCoreOps } from '../src/historySchema.js'
import * as Interpreter from '../src/interpreter.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import { readerOptions } from '../src/optionReads.js'
import { foreignCallsIn, foreignRunBy } from '../src/nodeReads.js'
import { collectNodeOps } from '../src/operationChecksDependencies.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import { wrap } from '../src/ops/core.js'
import * as Eq from '../src/ops/eq.js'
import { settleNode } from '../src/ops/judge.js'
import { patchFold } from '../src/ops/folds.js'
import * as Num from '../src/ops/num.js'
import * as Path from '../src/path.js'
import * as Relation from '../src/relation.js'
import { residualSettled } from '../src/residualJudge.js'
import * as Transition from '../src/transition.js'

/** Small, so that no sum here leaves the safe integers, which refutes a goal with every implementation given. */
const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
const Row = Schema.Struct({ id: Schema.String, n: Small })
const State = Schema.Struct({ n: Small, tag: Schema.String, rows: Schema.Array(Row) })
const $ = Path.from(State)
const Orders = Relation.define({
  name: 'orders',
  from: Row,
  to: Row,
  by: row => row.id,
  key: row => row.id,
})

const add = (id: string) =>
  Operation.define({
    id,
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
const called = add('walk.called')
const reduced = add('walk.reduced')
const inner = add('walk.inner')
const plus = (a: number, b: number): number => a + b
const innerTable = Operation.implementations('inner', Operation.implement(inner, plus))
const derived = Operation.derived({
  id: 'walk.derived',
  version: 1,
  definition: Fn.make({ n: Schema.Int }, ({ n }) => inner(n, 1)).returns(Schema.Int),
  args: p => [p.n],
  foreign: innerTable,
  claims: {},
})
const table = Operation.implementations(
  'all',
  Operation.implement(called, plus),
  Operation.implement(reduced, plus),
  derived.implementation,
)
const without = (name: string): Node.ForeignImplementations =>
  restricted(table, key => key !== name, 'foreign-walk')

const lit = (value: string | number | boolean) => Node.Lit({ value })
const rowsOf = (expr: Path.Expr<never, unknown>): Node.Rows => {
  const node = Path.nodeOf(expr)
  if (!Node.$is('Rows')(node)) throw new Error('not a fold')
  return node
}
const summed = rowsOf(Arr.sum($.rows, row => row.n))
const counted = rowsOf(Arr.count($.rows, row => Eq.is(row.n, 1)))
const patched = Node.Rows({
  fold: patchFold,
  over: counted.over,
  where: counted.where,
  value: Option.none(),
  set: [['n', lit(2)]],
  binder: counted.binder,
})
const reducing = rowsOf(Arr.reduce($.rows, reduced, row => row.n))
const count = (rows: Node.Node): Node.Node =>
  Path.nodeOf(Arr.count(wrap<unknown, ReadonlyArray<unknown>>(rows)))
const is = (a: Node.Node, b: Node.Node): Node.Node =>
  Path.nodeOf(Eq.is(wrap<unknown, number>(a), wrap<unknown, number>(b)))

type Place = (hole: Node.Node) => Node.Node
type FieldsOf<K extends Node.Node['_tag']> = Exclude<
  keyof Extract<Node.Node, { readonly _tag: K }>,
  '_tag' | 'label'
>
/** Where each field of each kind of node holds a term, each place giving a number of a number. */
const places: {
  readonly [K in Node.Node['_tag']]: Readonly<Record<FieldsOf<K>, ReadonlyArray<Place>>>
} = {
  Lit: { value: [] },
  Path: { segments: [], ast: [], bound: [], root: [], forms: [] },
  Opaque: { name: [], gives: [], reads: [], run: [] },
  Call: { op: [], args: [hole => Path.nodeOf(Num.add(wrap<unknown, number>(hole), 1))] },
  If: {
    cond: [hole => Node.If({ cond: is(hole, lit(1)), then: lit(1), otherwise: lit(2) })],
    then: [hole => Node.If({ cond: is(Path.nodeOf($.n), lit(1)), then: hole, otherwise: lit(2) })],
    otherwise: [
      hole => Node.If({ cond: is(Path.nodeOf($.n), lit(1)), then: lit(1), otherwise: hole }),
    ],
  },
  Match: {
    on: [
      hole =>
        Node.Match({
          on: Node.If({ cond: is(hole, lit(1)), then: lit('a'), otherwise: lit('b') }),
          cases: [['a', lit(1)]],
          otherwise: Option.some(lit(2)),
        }),
    ],
    cases: [
      hole =>
        Node.Match({
          on: Path.nodeOf($.tag),
          cases: [['a', hole]],
          otherwise: Option.some(lit(2)),
        }),
    ],
    otherwise: [
      hole =>
        Node.Match({
          on: Path.nodeOf($.tag),
          cases: [['a', lit(1)]],
          otherwise: Option.some(hole),
        }),
    ],
  },
  Rows: {
    fold: [],
    binder: [],
    over: [
      hole =>
        Node.Rows({
          ...summed,
          over: Node.RowsOver.List({
            list: Node.If({
              cond: is(hole, lit(1)),
              then: Path.nodeOf($.rows),
              otherwise: Path.nodeOf($.rows),
            }),
          }),
        }),
      hole =>
        Node.Rows({
          ...summed,
          over: Node.RowsOver.Related({
            of: Node.If({
              cond: is(hole, lit(1)),
              then: Path.nodeOf($.tag),
              otherwise: Path.nodeOf($.tag),
            }),
            relation: Orders,
          }),
        }),
    ],
    where: [hole => Node.Rows({ ...counted, where: Option.some(is(hole, lit(1))) })],
    value: [hole => Node.Rows({ ...summed, value: Option.some(hole) })],
    set: [hole => count(Node.Rows({ ...patched, set: [['n', hole]] }))],
    op: [
      hole => Path.nodeOf(Num.add(wrap<unknown, number>(reducing), wrap<unknown, number>(hole))),
    ],
  },
}

const each = Object.entries(places).flatMap(([kind, fields]) =>
  Object.entries(fields).flatMap(([field, list]: [string, ReadonlyArray<Place>]) =>
    list.map((place, i): readonly [string, Place] => [
      `${kind}.${field}${i === 0 ? '' : i}`,
      place,
    ]),
  ),
)
const holes: ReadonlyArray<readonly [string, Node.Node]> = [
  ['a call', Path.nodeOf(called($.n, 1))],
  ['a reduction', reducing],
  ['a derived call', Path.nodeOf(derived($.n))],
]
const terms = holes.flatMap(([name, hole]) => [
  [name, hole] as const,
  ...each.flatMap(([at, place]) => [
    [`${name} in ${at}`, place(hole)] as const,
    ...each.map(
      ([outer, around]) => [`${name} in ${at} in ${outer}`, around(place(hole))] as const,
    ),
  ]),
])

/** The names of the foreign descriptors `value` reaches, found with no knowledge of a node's kinds. */
const crawl = (value: unknown, defined: boolean): ReadonlyArray<string> => {
  const names = new Set<string>()
  const seen = new Set<unknown>()
  const visit = (at: unknown): void => {
    if (typeof at !== 'object' || at === null || seen.has(at)) return
    seen.add(at)
    if ('_tag' in at && at._tag === 'Foreign' && 'id' in at && 'version' in at) {
      names.add(`${at.id}@${at.version}`)
      if (defined && 'definition' in at) visit(at.definition)
      return
    }
    for (const [key, held] of Object.entries(at)) {
      if (key !== 'ast' && key !== 'params' && key !== 'result' && key !== 'schema') visit(held)
    }
  }
  visit(value)
  return [...names].sort()
}
const sorted = (names: Iterable<string>): ReadonlyArray<string> => [...new Set(names)].sort()

const machineOf = (node: Node.Node) =>
  Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(
            state.n,
            wrap<Transition.TransitionEnv<typeof State.Type, {}, {}>, number>(underState(node)),
          ),
        ],
      }),
    },
  })
/** `node` with its reads of the state put under `state`, as a transition reads them. */
const underState = (node: Node.Node): Node.Node =>
  Node.mapPaths(node, path =>
    path.bound === undefined
      ? Node.Path({ ...path, segments: ['state', ...path.segments], forms: undefined })
      : path,
  )

describe('the foreign operations a term runs', () => {
  it('has a place for each part of a node that holds a term', () => {
    expect(each.length).toBe(13)
    expect(terms.length).toBe(3 * (1 + 13 + 169))
  })

  it.each(terms)('%s', async (at, node) => {
    const direct = crawl(node, false)
    const run = crawl(node, true)
    expect(direct.length).toBeGreaterThan(0)
    expect(sorted(foreignCallsIn(node).map(Node.foreignName))).toEqual(direct)
    expect(sorted(foreignRunBy(node).map(Node.foreignName))).toEqual(run)

    // What an operation's checks depend on.
    const collected = new Set<Node.ForeignOp>()
    collectNodeOps(node, collected)
    expect(sorted([...collected].map(Node.foreignName))).toEqual(direct)

    // What a recording pins.
    const machine = machineOf(node)
    const pins = await Effect.runPromise(computePins(machine, ['Go']))
    expect(Object.keys(pins.foreign)).toEqual(run)

    // What evidence is kept under: nothing, while one of them has no name of its own.
    const keyed = (names: ReadonlyArray<string>) =>
      Effect.runPromise(
        Interpreter.prepare(wrap<unknown, number>(node), {
          foreignIdentities: [called, reduced, inner, derived]
            .filter(({ descriptor }) => names.includes(Node.foreignName(descriptor)))
            .map(op => [op, Option.some('one')] as const),
        }).pipe(
          Effect.provide(Interpreter.withForeign(table)),
          Effect.map(plan => plan.evidenceKey),
        ),
      )
    expect(Option.isSome(await keyed(run))).toBe(true)
    for (const name of run) {
      expect(Option.isNone(await keyed(run.filter(other => other !== name)))).toBe(true)
    }

    // What a predicate of a history may not hold.
    expect(hasOnlyCoreOps(node)).toBe(false)
    expect(() => snapshotCoreExpr(wrap(node))).toThrow('core operators only')

    // A verdict where one is not implemented here.
    for (const name of direct) {
      const settled = settleNode(node, {}, without(name))
      const residual = residualSettled(node, {}, without(name))
      for (const answer of [settled, residual]) {
        expect(answer).toMatchObject({
          _tag: 'Open',
          verdict: { obligation: { value: { kind: 'unsupported', detail: name } } },
        })
      }
    }

    // The checker finds no counterexample for want of an implementation that it does not find with it.
    const goal = is(node, node)
    const fields = fieldsOf([[[], State]])
    const refuted = (foreign: Node.ForeignImplementations): boolean => {
      const state = new AbstractState([], fields, undefined, readerOptions({ foreign }))
      return Option.isSome(invariantCounterexample(state, State, [], goal))
    }
    // Related rows are not held in a state, so a goal that reads some may fail with every one given.
    if (refuted(table)) expect(at).toContain('Rows.over1')
    else expect(run.filter(name => refuted(without(name)))).toEqual([])
  })
})
