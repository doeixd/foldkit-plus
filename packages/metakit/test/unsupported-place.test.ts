import { Effect, Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import * as Artifact from '@doeixd/metakit/artifact'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'

const predicate = vi.fn((name: string) => name.length > 0)
const checked = Schema.Record(Schema.String.check(Schema.makeFilter(predicate)), Schema.Int)
const trailing = Schema.TupleWithRest(Schema.Tuple([Schema.Boolean]), [Schema.Int, Schema.String])
const layouts = [
  {
    schema: Schema.Record(
      Schema.TemplateLiteral(['n_', Schema.Number]).check(
        Schema.makeFilter(name => predicate(name)),
      ),
      Schema.Int,
    ),
    key: 'n_7',
    detail: 'template record keys',
  },
  { schema: checked, key: 'other', detail: 'checked or non-string record keys' },
  {
    schema: Schema.StructWithRest(Schema.Struct({ amount: Schema.Finite }), [
      Schema.Record(checked.key, Schema.Finite.check(Schema.isGreaterThan(0))),
    ]),
    key: 'amount',
    detail: 'checked or non-string record keys',
  },
  { schema: trailing, key: '1', detail: 'tuple elements after a variable part' },
]

type Untyped = Readonly<Record<string, number>>
const resultOfRead = Schema.NullOr(Schema.Int)
const read = (key: string) => Path.of<Untyped>()[key]!
const fold = (key: string) =>
  Arr.any(Path.of<{ items: ReadonlyArray<Untyped> }>().items, item => Eq.is(item[key]!, 7))
const wireOf = async <Env, A>(expr: Expr.Expr<Env, A>): Promise<unknown> =>
  JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(expr))))

it.each(layouts)(
  'refuses $detail at $key without running key checks',
  async ({ schema, key, detail }) => {
    const root = Path.forSchema(schema)
    expect(() => Reflect.get(root, key)).toThrow(detail)
    for (const [wire, receiver, result] of [
      [await wireOf(read(key)), schema, resultOfRead],
      [await wireOf(fold(key)), Schema.Struct({ items: Schema.Array(schema) }), Schema.Boolean],
    ] as const) {
      const error = await Effect.runPromise(
        Effect.flip(
          Artifact.decodeForSchema(wire, { schema: receiver, result, allowUntypedReads: true }),
        ),
      )
      expect(error).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'scope', detail })
    }
    expect(predicate).not.toHaveBeenCalled()
  },
)

it('the same untyped artifacts resolve an ordinary record at the root and in a fold', async () => {
  const schema = Schema.Record(Schema.String, Schema.Int)
  const key = 'n_7'
  const row = { n_7: 7 }
  const direct = await Effect.runPromise(
    Artifact.decodeForSchema(await wireOf(read(key)), {
      schema,
      result: resultOfRead,
      allowUntypedReads: true,
    }),
  )
  const bound = await Effect.runPromise(
    Artifact.decodeForSchema(await wireOf(fold(key)), {
      schema: Schema.Struct({ items: Schema.Array(schema) }),
      result: Schema.Boolean,
      allowUntypedReads: true,
    }),
  )
  expect(Expr.evaluate(direct, row)).toBe(7)
  expect(Expr.evaluate(direct, {})).toBeNull()
  expect(Expr.evaluate(bound, { items: [row] })).toBe(true)
  expect(Expr.evaluate(bound, { items: [{ n_7: 3 }] })).toBe(false)
})

it('probing a checked record yields neither a promise nor an unchecked JSON hook', async () => {
  const root = Path.forSchema(checked)
  for (const name of ['then', 'toJSON']) {
    expect(Reflect.get(root, name)).toBeUndefined()
    expect(() => Path.at(root, name)).toThrow('checked or non-string record keys')
  }
  expect(JSON.stringify(root)).toBe('{}')
  expect(Reflect.get(root, 'toJSON')).toBeUndefined()
  expect(await Promise.resolve(root)).toBe(root)
  expect(predicate).not.toHaveBeenCalled()
})

it('implicit probes skip fields whose absences collapse but explicit reads still refuse them', async () => {
  const nested = Schema.Option(Schema.Option(Schema.Int))
  const row = Path.forSchema(Schema.Struct({ then: nested, toJSON: nested }))
  expect(JSON.stringify(row)).toBe('{}')
  expect(await Promise.resolve(row)).toBe(row)
  for (const name of ['then', 'toJSON'] as const)
    expect(() => Path.at(row, name)).toThrow('nested Option')
})

it('a string index preserves symbol printing and rejects coerced expression keys', async () => {
  const root = Path.forSchema(Schema.Record(Schema.String, Schema.Int))
  expect(String(root)).toBe('Path($)')
  expect(JSON.stringify(root)).toBe('{}')
  expect(await Promise.resolve(root)).toBe(root)
  const source = Path.forSchema(
    Schema.Struct({ cell: Schema.String, board: Schema.Array(Schema.Int) }),
  )
  for (const key of [source.cell, Arr.count(source.board)]) {
    const indexed = () => Reflect.apply(Reflect.get, undefined, [root, key])
    expect(indexed).toThrow(/indexed by the expression.*Arr.at/)
    const name = String(key)
    expect(Expr.evaluate(Path.at(root, name), { [name]: 7 })).toBe(7)
    expect(indexed).toThrow(/indexed by the expression.*Arr.at/)
  }
  for (const key of ['constructor', '__proto__', 'then', 'toJSON', 'pipe']) {
    const child = root[key]!
    expect(Option.getOrThrow(Path.astOf(child))).toBe(Schema.Int.ast)
    expect(Expr.evaluate(child, { [key]: 5 })).toBe(5)
    expect(Expr.evaluate(child, {})).toBeNull()
  }
})
