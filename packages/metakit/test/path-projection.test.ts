import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import { Arr, Eq, Expr, Node, Path } from '@doeixd/metakit'
import { substituteRoot } from '../src/migrationAst.js'

const Row = Schema.Struct({ score: Schema.Option(Schema.Int) })
const Bag = Schema.Struct({
  catalog: Schema.Record(Schema.String, Schema.Option(Row)),
  rows: Schema.Array(Schema.Option(Row)),
})
const Source = Schema.Struct({ bag: Bag })
const List = Schema.Struct({ items: Schema.Array(Source) })
const Score = Schema.NullOr(Schema.Int)
const extract = Migration.make({ from: Source, to: Bag, transform: ({ from }) => from.bag })
const sample = (row: Option.Option<typeof Row.Type>) => ({
  bag: { catalog: { blue: row }, rows: [row] },
})
const seven = sample(Option.some({ score: Option.some(7) }))
const none = sample(Option.none())
const empty = sample(Option.some({ score: Option.none() }))

// A variable position has no typed accessor. Supply only its segments so
// the declaration must come from the argument being substituted.
const first = Path.make<typeof Bag.Type.rows, number | null>(['0', 'score'])
const cases = [
  {
    name: 'record',
    segments: ['catalog', 'blue', 'score'],
    form: 'value',
    select: <Env>(bag: Path.PathAccessor<Env, typeof Bag.Type>) => bag.catalog['blue']!.score,
  },
  {
    name: 'array',
    segments: ['rows', '0', 'score'],
    form: 'exact',
    select: <Env>(bag: Path.PathAccessor<Env, typeof Bag.Type>) => Path.compose(bag.rows, first),
  },
]

it.each(cases)(
  'projects a $name lookup through both Option positions',
  async ({ select, segments, form }) => {
    const read = Fn.make({ bag: Bag }, ({ bag }) => select(bag))
    const call = read.bare({ bag: Path.forSchema(Source).bag })
    const step = Migration.make({ from: Bag, to: Score, transform: ({ from }) => select(from) })
    const composed = Migration.compose(extract, step)
    const forms = ['exact', 'exact', form, 'option', 'option']
    const at = ['bag', ...segments]
    const callNode = Path.nodeOf(call)
    expect(callNode).toMatchObject({
      segments: at,
      forms: { positions: forms, terminal: 'declared' },
      root: { at: [] },
    })
    const composedNode = Path.nodeOf(composed.transform)
    expect(composedNode).toMatchObject({
      segments: ['from', ...at],
      forms: { positions: ['storage', ...forms], terminal: 'declared' },
      root: { at: ['from'] },
    })
    const extractNode = Path.nodeOf(extract.transform)
    if (
      !Node.$is('Path')(extractNode) ||
      !Node.$is('Path')(callNode) ||
      !Node.$is('Path')(composedNode)
    )
      throw new Error('expected projected paths')
    expect(callNode.root?.ast).toBe(Source.ast)
    expect(Option.getOrThrow(callNode.ast)).toBe(Row.fields.score.ast)
    expect(composedNode.root?.ast).toBe(extractNode.root?.ast)
    for (const [input, expected] of [
      [seven, 7],
      [none, null],
      [empty, null],
    ] as const) {
      expect(Expr.evaluate(call, input)).toBe(expected)
      expect(Result.getOrThrow(Migration.run(composed, input))).toBe(expected)
    }
    const items = Path.forSchema(List).items
    const calls = Arr.any(items, row => Eq.is(read.bare({ bag: row.bag }), 7))
    // The migration prover also substitutes under binders. Use the same
    // second hop with the actual row as its source.
    const substitutions = Arr.any(items, row =>
      Eq.is(
        Expr.fromNode<unknown, number | null>(
          substituteRoot(Path.nodeOf(step.transform), 'from', Path.nodeOf(row.bag), why => {
            throw new Error(why)
          }),
        ),
        7,
      ),
    )
    for (const expr of [calls, substitutions]) {
      expect(Expr.reads(expr)).toEqual(Option.some([['items', '*', ...at]]))
      const wire: unknown = JSON.parse(
        JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(expr))),
      )
      const decoded = await Effect.runPromise(
        Artifact.decodeForSchema(wire, { schema: List, result: Schema.Boolean }),
      )
      for (const term of [expr, decoded]) {
        expect(Expr.evaluate(term, { items: [none, seven] })).toBe(true)
        expect(Expr.evaluate(term, { items: [none, empty] })).toBe(false)
      }
    }
  },
)

it('each substitution names the unsupported projected key and layout', () => {
  const RecordSchema = Schema.Record(
    Schema.TemplateLiteral(['n_', Schema.Number]).check(Schema.makeFilter(() => true)),
    Schema.Int,
  )
  const Container = Schema.Struct({ record: RecordSchema })
  const place = Path.make<typeof RecordSchema.Type, number | null>(['n_7'])
  const read = Fn.make({ record: RecordSchema }, ({ record }) => Path.compose(record, place))
  const one = Migration.make({
    from: Container,
    to: RecordSchema,
    transform: ({ from }) => from.record,
  })
  const two = Migration.make({
    from: RecordSchema,
    to: Score,
    transform: ({ from }) => Path.compose(from, place),
  })
  const reason = /n_7.*template record keys/
  expect(() => read.bare({ record: Path.forSchema(Container).record })).toThrow(reason)
  expect(() => Migration.compose(one, two)).toThrow(reason)
})
