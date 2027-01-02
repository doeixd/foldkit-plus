/**
 * A rewrite of a term's reads keeps a shared subterm shared (#703): K30's
 * contracted call nested five deep is about 300 node objects and over a
 * million nodes walked as a tree. A call, a prefix, a lift, `Machine.each`
 * and the checker's `afterWrites` each give back as many objects as they were
 * given, with the same outcomes; and no memo carries an answer from one scope
 * to another.
 */
import { Option, Result, Schema } from 'effect'
import { Arr, Bool, Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { wrap } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { describe, expect, it } from 'vitest'
import { afterWrites } from '../src/abstract/afterWrites.js'

const children = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)],
  })

/** The node objects reachable from `root`, each counted once. */
const distinct = (root: Node.Node): number => {
  const seen = new Set<Node.Node>()
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    stack.push(...children(current))
  }
  return seen.size
}

/** The nodes walked when `root` is read as a tree. */
const treeSize = (root: Node.Node): number => {
  const memo = new Map<Node.Node, number>()
  const size = (node: Node.Node): number => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const total = children(node).reduce((sum, child) => sum + size(child), 1)
    memo.set(node, total)
    return total
  }
  return size(root)
}

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))

// K30's function: a bounded parameter, a `where`, a return Schema and an `ensures`.
const f = Fn.params({ x: Bounded })
  .where(({ x }) => Num.lt(x, 999_000))
  .returns(Bounded)
  .ensures(({ params, result }) => Num.gt(result, params.x))
  .body(({ x }) => Num.add(x, 1))

/** `f` called on `start`, five deep: each level reads the one below three times. */
const nest = <Env>(start: Expr.Expr<Env, number>): Expr.Expr<Env, number> => {
  let current = Path.nodeOf(start)
  for (let depth = 0; depth < 5; depth++)
    current = Path.nodeOf(f({ x: wrap<Env, number>(current) }))
  return wrap(current)
}

const outer = Fn.make({ x: Bounded }, ({ x }) => nest(x))
const body = Path.nodeOf(outer.body)
const bodyCount = distinct(body)

// A value, an inner `where` refused (998,996 + 4 reaches 999,000), and an argument refused.
const values = [41, 998_996, 2_000_000]
const outcome = (node: Node.Node, env: unknown) => Expr.evalResult(wrap(node), env)

const Child = Schema.Struct({ id: Schema.String, n: Bounded })
const Input = Schema.Struct({ by: Bounded })
const bump = () =>
  Transition.make({
    state: Child,
    input: Input,
    when: ({ state }) => Ord.gte(nest(state.n), 0),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
  })

describe('a rewrite of reads keeps sharing (#703)', () => {
  it('starts from a graph far smaller than its tree', () => {
    expect(treeSize(body)).toBeGreaterThan(1000 * bodyCount)
  })

  it('a call gives as many node objects as its body, and the same outcomes', () => {
    const $ = Path.forSchema(Schema.Struct({ a: Bounded }))
    const called = Path.nodeOf(outer.bare({ x: $.a }))
    expect(distinct(called)).toBe(bodyCount)
    for (const a of values) expect(outcome(called, { a })).toEqual(outcome(body, { x: a }))
  })

  it('a prefix gives as many node objects as it was given, and the same outcomes', () => {
    const moved = Node.inSlice(body, ['outer'])
    expect(distinct(moved)).toBe(bodyCount)
    for (const x of values) expect(outcome(moved, { outer: { x } })).toEqual(outcome(body, { x }))
  })

  it('Transition.lift moves a shared guard as one graph', () => {
    const Bump = bump()
    const Outer = Schema.Struct({ child: Child })
    const guard = Path.nodeOf(Transition.lift(Path.forSchema(Outer).child, Bump).when)
    if (!Node.$is('If')(guard)) throw new Error('the lifted guard is a choice')
    expect(distinct(guard.otherwise)).toBe(distinct(Path.nodeOf(Bump.when)))
    const env = { input: { by: 1 }, supplied: undefined }
    for (const n of values) {
      expect(outcome(guard, { ...env, state: { child: { id: 'a', n } } })).toEqual(
        outcome(Path.nodeOf(Bump.when), { ...env, state: { id: 'a', n } }),
      )
    }
  })

  it('Machine.each moves a shared guard as one graph', () => {
    const Bump = bump()
    const child = Machine.make({ state: Child, transitions: { Bump } })
    const Items = Arr.keyed(Child, item => item.id)
    const List = Schema.Struct({ items: Items })
    const each = Machine.each(Path.forSchema(List).items, child).transitions.Bump
    const guard = Path.nodeOf(each.when)
    if (!Node.$is('Rows')(guard) || Option.isNone(guard.where)) {
      throw new Error('a flat child is lifted as a fold over the list')
    }
    const element = guard.where.value
    if (!Node.$is('If')(element)) throw new Error('the element guard is a choice')
    expect(distinct(element.then)).toBe(distinct(Path.nodeOf(Bump.when)))
    const run = Transition.run(
      each,
      { items: Keyed.make(Items, [{ id: 'a', n: 41 }]) },
      {
        id: 'a',
        by: 1,
      },
    )
    expect(Result.map(run, ({ items }) => Keyed.toArray(items))).toEqual(
      Result.succeed([{ id: 'a', n: 42 }]),
    )
  })

  it("the checker's afterWrites reads a shared term over the writes as one graph", () => {
    const { state } = Path.forSchema(Schema.Struct({ state: Child }))
    const read = Path.nodeOf(nest(state.n))
    const unfollowable = (): Node.Node => {
      throw new Error('every read here can be followed')
    }
    const after = afterWrites(
      read,
      Child.ast,
      [{ target: ['n'], value: Node.Lit({ value: 41 }) }],
      unfollowable,
    )
    expect(distinct(after)).toBe(distinct(read))
    expect(outcome(after, {})).toEqual(outcome(read, { state: { id: 'a', n: 41 } }))
  })
})

describe('a memo never carries an answer across scopes (#703)', () => {
  const Item = Schema.Struct({ v: Schema.Int })
  const Lists = Schema.Struct({
    xs: Schema.Array(Item),
    ys: Schema.Array(Item),
    limit: Schema.Int,
  })

  it('a read of an element shared inside and outside its fold is refused as unbound', () => {
    const definition = () =>
      Fn.make({ xs: Lists.fields.xs }, ({ xs }) => {
        const reads: Array<Node.Node> = []
        const inside = Arr.any(xs, x => {
          const read = Ord.gt(x.v, 0)
          reads.push(Path.nodeOf(read))
          return read
        })
        const [read] = reads
        if (read === undefined) throw new Error('the fold asks its body once')
        // The fold is asked first, where the read is bound; outside it, it is not.
        return Bool.and(inside, wrap<unknown, boolean>(read))
      })
    expect(definition).toThrow(/reads the element of a fold body it is not inside/)
  })

  it('a fold body shared by two folds of one binder is rewritten right in each', () => {
    const $ = Path.forSchema(Lists)
    const overXs = Arr.any($.xs, x => Ord.gt(x.v, $.limit))
    const rows = Path.nodeOf(overXs)
    if (!Node.$is('Rows')(rows)) throw new Error('any is a fold')
    // The same binder and body objects, asked of the other list.
    const overYs = wrap<typeof Lists.Type, boolean>(
      Node.mapRows(
        rows,
        () => Path.nodeOf($.ys),
        part => part,
      ),
    )
    const both = Path.nodeOf(Bool.and(overXs, overYs))
    const moved = Node.inSlice(both, ['outer'])
    expect(distinct(moved)).toBe(distinct(both))
    const cases = [
      [{ xs: [{ v: 5 }], ys: [{ v: 5 }], limit: 1 }, true],
      [{ xs: [{ v: 5 }], ys: [{ v: 0 }], limit: 1 }, false],
      [{ xs: [{ v: 0 }], ys: [{ v: 5 }], limit: 1 }, false],
    ] as const
    for (const [env, expected] of cases) {
      expect(outcome(moved, { outer: env })).toEqual(Result.succeed(expected))
    }
  })

  it('two rewrites of one node keep their own answers', () => {
    const $ = Path.forSchema(Schema.Struct({ a: Schema.Int, b: Schema.Int }))
    const read = Path.nodeOf(Ord.gt($.a, $.b))
    const env = { left: { a: 2, b: 1 }, right: { a: 1, b: 2 } }
    expect(outcome(Node.inSlice(read, ['left']), env)).toEqual(Result.succeed(true))
    expect(outcome(Node.inSlice(read, ['right']), env)).toEqual(Result.succeed(false))
  })

  it('one child lifted by Machine.each over two lists reads each its own element', () => {
    const Items = Arr.keyed(Child, item => item.id)
    const Both = Schema.Struct({ left: Items, right: Items })
    const $ = Path.forSchema(Both)
    // A child whose guard and write both read its state, which each lift binds to its own element.
    const Grow = Transition.make({
      state: Child,
      input: Input,
      when: ({ state }) => Ord.lt(state.n, 100),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
    })
    const plain = Machine.make({ state: Child, transitions: { Grow } })
    const left = Machine.each($.left, plain).transitions.Grow
    const right = Machine.each($.right, plain).transitions.Grow
    const state = {
      left: Keyed.make(Items, [{ id: 'a', n: 1 }]),
      right: Keyed.make(Items, [{ id: 'a', n: 10 }]),
    }
    const rows = (run: Result.Result<typeof state, unknown>) =>
      Result.map(run, both => [Keyed.toArray(both.left), Keyed.toArray(both.right)])
    expect(rows(Transition.run(left, state, { id: 'a', by: 1 }))).toEqual(
      Result.succeed([[{ id: 'a', n: 2 }], [{ id: 'a', n: 10 }]]),
    )
    expect(rows(Transition.run(right, state, { id: 'a', by: 1 }))).toEqual(
      Result.succeed([[{ id: 'a', n: 1 }], [{ id: 'a', n: 11 }]]),
    )
  })
})
