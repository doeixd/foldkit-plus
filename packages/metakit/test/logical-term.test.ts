/**
 * `givesLogical` says that converting what a term gives, as a read with no
 * Schema does, gives it back. Here every core operator, every fold and every
 * branch is given values that a conversion changes (an `Option`, a set, one
 * inside a list or a record) beside plain ones, and each term it says so of is
 * evaluated and converted.
 * `pnpm mutate packages/metakit/test/logical-term.mutations.ts`
 */
import { Arr, Eq, Expr, Opt, Path, Rec, Sets } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { choices } from '../src/conformanceSamples.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { readsLogically } from '../src/logicalSchema.js'
import { givesLogical } from '../src/logicalTerm.js'
import * as Node from '../src/node.js'
import { coreOps } from '../src/ops/table.js'

const { Int } = Schema
const Maybe = Schema.Struct({ id: Int, o: Schema.Option(Int) })
const State = Schema.Struct({
  n: Int,
  o: Schema.Option(Int),
  set: Sets.of(Int),
  xs: Schema.Array(Int),
  os: Schema.Array(Schema.Option(Int)),
  rows: Schema.Array(Maybe),
  plain: Schema.Array(Schema.Struct({ id: Int, x: Int })),
  maybe: Maybe,
})
const held: typeof State.Type = {
  n: 1,
  o: Option.some(2),
  set: new Set([2, 1]),
  xs: [2, 1],
  os: [Option.some(1), Option.none()],
  rows: [{ id: 1, o: Option.some(1) }],
  plain: [{ id: 1, x: 1 }],
  maybe: { id: 1, o: Option.some(1) },
}
const $ = Path.from(State)
/** A read of an `Option` in an `Option`, which no path made of a Schema gives. */
const nested = Node.Path({
  segments: ['nested'],
  ast: Option.some(Schema.Option(Schema.Option(Int)).ast),
  forms: { positions: ['storage', 'option'], terminal: 'declared' },
})
const reads = [
  ...[$.n, $.o, $.set, $.xs, $.os, $.rows, $.plain, $.maybe].map(path => Path.nodeOf(path)),
  nested,
]

const saysLogical = (node: Node.Node) =>
  givesLogical(
    node,
    ({ ast, forms }) => Option.exists(ast, readsLogically) && forms.terminal === 'declared',
  )

/** Whether `node` gives a value here, and whether the conversion gives it back. */
const answers = (node: Node.Node): 'refused' | 'kept' | 'changed' =>
  Result.match(
    Expr.evalResult(Expr.fromNode(node), { ...held, nested: Option.some(Option.some(3)) }),
    {
      onFailure: () => 'refused',
      onSuccess: value => (Object.is(toLogicalValue(value, 'here'), value) ? 'kept' : 'changed'),
    },
  )

/** The place of a `value.as` is a literal that composition writes, never a read. */
const readable = (op: Node.Op, at: number): boolean => op.id !== 'value.as' || at === 0

/** Terms of `op`: of samples alone, with each operand of some samples in turn a read, and of reads alone. */
const termsOf = (op: Node.Op): ReadonlyArray<Node.Node> => {
  const samples = choices(op).map(chosen => chosen.map(({ value }) => Node.Lit({ value })))
  const call = (args: ReadonlyArray<Node.Node>) => Node.Call({ op, args })
  const some = samples.filter((_, at) => at % Math.ceil(samples.length / 12) === 0)
  return [
    ...samples.slice(0, 200).map(call),
    ...some.flatMap(args =>
      args.flatMap((_, at) =>
        !readable(op, at)
          ? []
          : reads.map(read => call(args.map((arg, index) => (index === at ? read : arg)))),
      ),
    ),
    ...(samples[0]?.length === 2 && readable(op, 1)
      ? reads.flatMap(a => reads.map(b => call([a, b])))
      : []),
  ]
}

const built = {
  'a literal that is an Option': Expr.fromNode(Node.Lit({ value: Option.some(1) })),
  'a literal list': Expr.lit([1, 2]),
  'a record that stores an Option': Rec.make(Maybe, { id: 1, o: $.n }),
  'a record that stores none': Rec.make(Schema.Struct({ x: Int }), { x: $.n }),
  'a record of a list of Options': Rec.make(
    Schema.Struct({ os: Schema.Array(Schema.Option(Int)) }),
    {
      os: $.os,
    },
  ),
  'rows that hold an Option, kept': Arr.keep($.rows, () => true),
  'plain rows, kept': Arr.keep($.plain, () => true),
  'a row that holds an Option, found': Arr.find($.rows, () => true),
  'a field of a row, found': Arr.find(
    $.plain,
    () => true,
    row => row.x,
  ),
  'a branch to an Option in an Option': Expr.when(Opt.isNone($.o), {
    then: $.n,
    else: Expr.fromNode(nested),
  }),
  'a branch of plain values': Expr.when(Opt.isNone($.o), { then: $.n, else: $.o }),
}

describe('a term said to give a value of the logical domain', () => {
  it('set operations yield scalar lists even without a guarantee about their operands', () => {
    for (const op of [Sets.union, Sets.intersect, Sets.difference]) {
      const term = op($.set, $.xs)
      expect(answers(Path.nodeOf(term))).toBe('kept')
      expect(givesLogical(Path.nodeOf(term), () => false)).toBe(true)
    }
  })

  it('keeping rows with an open field can pass on a nested Option', () => {
    const Rows = Schema.Array(Schema.Struct({ item: Schema.Unknown }))
    const { rows } = Path.forSchema(Schema.Struct({ rows: Rows }))
    const kept = Arr.keep(rows, () => true)
    const value = Expr.evaluate(kept, { rows: [{ item: { key: Option.some(1) } }] })
    expect(value).toEqual([{ item: { key: Option.some(1) } }])
    expect(toLogicalValue(value, 'kept')).toEqual([{ item: { key: 1 } }])
    expect(saysLogical(Path.nodeOf(kept))).toBe(false)
    expect(saysLogical(Path.nodeOf(Arr.keep($.plain, () => true)))).toBe(true)
  })

  it('does not replace a converting result read with an open parameter', async () => {
    const Row = Schema.Struct({ item: Schema.Unknown })
    const choose = Fn.make({ a: Row, b: Row, flag: Schema.Boolean }, ({ a, b, flag }) =>
      Expr.when(flag, { then: a, else: b }),
    ).ensures(({ result, params }) => Eq.is(result, params.a))
    const verdict = await Effect.runPromise(Prove.fn(choose))
    expect(verdict).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('a rule reads it in a form its Schema does not declare'),
    })
  })
  it.each(Object.values(coreOps))('gives one, by its operator: $id', op => {
    const wrong = termsOf(op).filter(node => saysLogical(node) && answers(node) === 'changed')
    expect(wrong.map(node => Expr.show(Expr.fromNode(node)))).toEqual([])
  })

  it('is said of each term these give a kept value by, but where an operand is not one', () => {
    const missed = Object.values(coreOps).flatMap(op => {
      const plain = termsOf(op).filter(
        node =>
          answers(node) === 'kept' &&
          Node.$is('Call')(node) &&
          node.args.every(arg => saysLogical(arg)),
      )
      return plain.every(saysLogical) ? [] : [op.id]
    })
    expect(missed).toEqual([])
  })

  it('is told apart from one that gives an Option or a set', () => {
    expect(
      Object.fromEntries(
        Object.entries(built).map(([name, term]) => {
          const node = Path.nodeOf(term)
          return [name, `${answers(node)}, ${saysLogical(node) ? 'said kept' : 'not said'}`]
        }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "a branch of plain values": "kept, said kept",
        "a branch to an Option in an Option": "kept, said kept",
        "a field of a row, found": "kept, said kept",
        "a literal list": "kept, said kept",
        "a literal that is an Option": "kept, said kept",
        "a record of a list of Options": "kept, said kept",
        "a record that stores an Option": "kept, said kept",
        "a record that stores none": "kept, said kept",
        "a row that holds an Option, found": "kept, said kept",
        "plain rows, kept": "kept, said kept",
        "rows that hold an Option, kept": "kept, said kept",
      }
    `)
  })
})
