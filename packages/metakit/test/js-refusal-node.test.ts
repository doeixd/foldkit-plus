import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Relation from '@doeixd/metakit/relation'
import { Lines } from './support/eachRows.js'

const double = Operation.define({
  id: 'js-refusal.double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})

// A front whose pass builds a fresh node for every call and branch, as an author's rewrite may.
const rebuild = Pass.rewrite({
  id: 'test.js-rebuild',
  version: 1,
  rewrite: Front.bottomUp(node =>
    Node.$match(node, {
      Call: call => Node.Call({ op: call.op, args: call.args }),
      If: branch => Node.If({ cond: branch.cond, then: branch.then, otherwise: branch.otherwise }),
      Lit: lit => lit,
      Path: path => path,
      Opaque: opaque => opaque,
      Match: match => match,
      Rows: rows => rows,
    }),
  ),
})
const rebuilding = Front.standard.pipe(Pipeline.after(Normalize.pass, rebuild))
const fronts = [Front.standard, rebuilding]

/** The error `make` throws, which must be a refusal naming the very node `node`. */
const refused = (make: () => unknown, node: Node.Node) => {
  let caught: unknown
  try {
    make()
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof LowerUnsupportedError)) throw new Error('expected JavaScript to refuse')
  for (const part of caught.parts) expect(Option.getOrThrow(part.node), part.detail).toBe(node)
}

const State = Schema.Struct({ count: Schema.Int })
const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
const items = Relation.make('items', Row)

describe('a refusal of a transition names the term the definition holds', () => {
  const written = (definition: {
    readonly writes: ReadonlyArray<{ value: Expr.Expr<never, never> }>
  }) => Path.nodeOf(definition.writes[0]!.value)
  it.each(
    fronts.map(
      (front, index) => [index === 0 ? 'the standard front' : 'a rebuilding front', front] as const,
    ),
  )('%s', (_, front) => {
    const Div = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.count, Num.div(state.count, 2, { rounding: 'floor' })),
      ],
    })
    refused(() => Compile.transition(Div, { front }), written(Div as never))

    const Custom = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, double(state.count))],
    })
    refused(() => Compile.transition(Custom, { front }), written(Custom as never))

    const Opaque = Transition.opaque({
      name: 'bump',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.count],
      writes: ({ state }) => [state.count],
      run: state => ({ ...state, count: state.count + 1 }),
    })
    refused(() => Compile.transition(Opaque, { front }), written(Opaque as never))

    const Keyed = Transition.make({
      state: Schema.Struct({ lines: Lines }),
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.lines, state.lines),
      apply: ({ state }) => [Transition.remove(state.lines, 'a')],
    })
    refused(() => Compile.transition(Keyed, { front }), Path.nodeOf(Keyed.when))

    const Combined = Schema.Struct({ tags: Sets.of(Schema.String) })
    const Tags = Transition.make({
      state: Combined,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.tags, ['x'])],
    })
    refused(() => Compile.transition(Tags, { front }), written(Tags as never))
  })

  it('names the arm of a machine, with the same node', () => {
    const Div = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.count, Num.div(state.count, 2, { rounding: 'floor' })),
      ],
    })
    for (const front of fronts) {
      refused(
        () => Compile.machine(Machine.make({ state: State, transitions: { Div } }), { front }),
        Path.nodeOf(Div.writes[0]!.value),
      )
    }
  })
})

describe('a refusal of an expression names the term the definition holds', () => {
  const { row } = Path.forEnv({ row: Row })

  it('through each front', () => {
    for (const front of fronts) {
      const call = double(row.qty)
      refused(() => Compile.expr(Ord.gt(call, 0), { front }), Path.nodeOf(call))
      const div = Num.div(row.qty, 2, { rounding: 'floor' })
      refused(() => Compile.expr(Ord.gt(div, 0), { front }), Path.nodeOf(div))
      const related = Relation.count(row, items)
      refused(() => Compile.expr(Ord.gt(related, 0), { front }), Path.nodeOf(related))
    }
  })

  const Env = Schema.Struct({ yes: Schema.Boolean, no: Schema.Boolean })
  const both = Path.forEnv({ row: Row, input: Env })
  type Term = Expr.Expr<
    { readonly row: typeof Row.Type; readonly input: typeof Env.Type },
    boolean | null
  >

  it('over generated terms, each refused part is the very node the definition holds', () => {
    const bad = Ord.gt(double(both.row.qty), 0)
    let seed = 0x5eed
    const next = (n: number): number => {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0
      return ((seed >>> 0) % 1_000_003) % n
    }
    const leaves: ReadonlyArray<() => Term> = [
      () => bad,
      () => both.input.yes,
      () => both.input.no,
      () => Expr.lit(true),
      () => Expr.lit(false),
      () => Ord.gt(both.row.id, 0),
      () => Ord.lt(both.row.qty, 3),
    ]
    const term = (depth: number): Term => {
      if (depth === 0 || next(4) === 0) return leaves[next(leaves.length)]!()
      const pick = next(4)
      if (pick === 0) return Bool.and(term(depth - 1), term(depth - 1))
      if (pick === 1) return Bool.or(term(depth - 1), term(depth - 1))
      if (pick === 2) return Bool.not(term(depth - 1))
      return Expr.when(term(depth - 1), { then: term(depth - 1), else: term(depth - 1) })
    }
    const node = Path.nodeOf(bad)
    const call = Node.$is('Call')(node) ? node.args[0]! : node
    let refusals = 0
    for (let i = 0; i < 400; i++) {
      const predicate = term(4)
      for (const front of fronts) {
        try {
          Compile.expr(predicate, { front })
        } catch (error) {
          if (!(error instanceof LowerUnsupportedError)) throw error
          refusals++
          for (const part of error.parts) expect(Option.getOrThrow(part.node)).toBe(call)
        }
      }
    }
    expect(refusals).toBeGreaterThan(200)
  })
})

it('keeps no node for a refusal about no term', () => {
  const Checked = Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int.check(Schema.isMultipleOf(2)) }),
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
  })
  try {
    Compile.transition(Checked)
    throw new Error('expected a refusal')
  } catch (error) {
    if (!(error instanceof LowerUnsupportedError)) throw error
    expect(Option.isNone(error.parts[0].node)).toBe(true)
  }
})
