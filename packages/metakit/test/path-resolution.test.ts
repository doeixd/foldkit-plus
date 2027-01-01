import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as History from '../src/history.js'
import { Arr, Eq, Expr, Path } from '../src/index.js'
import * as Machine from '../src/machine.js'

const Row = Schema.Struct({ nested: Schema.Struct({ id: Schema.Int }) })
const row = { nested: { id: 7 } }
const Catalog = Schema.Record(Schema.String, Row)
const Held = Schema.Option(Row)
const Variant = Schema.Union([
  Schema.Struct({ tag: Schema.Literal('Y'), arg: Row }),
  Schema.Struct({ tag: Schema.Literal('N') }),
])

const layout = <A>(
  name: string,
  item: Schema.Schema<A>,
  key: string,
  present: NoInfer<A>,
  ...missing: ReadonlyArray<NoInfer<A>>
) => {
  const state = Schema.Struct({ one: item, items: Schema.Array(item) })
  const root = Path.forSchema(state)
  // Runtime binding also covers variable positions and variant-only keys, which
  // the typed accessor excludes. Preserve the root environment and no result claim.
  const isSeven = <Env>(start: Path.Path<Env, unknown>) => {
    const path = [key, 'nested', 'id'].reduce<Path.AnyPath>((parent, segment) => {
      const child: unknown = Reflect.get(parent, segment)
      if (!Path.isPath(child)) throw new Error('No path at ' + segment)
      return child
    }, start)
    return Eq.is(Expr.fromNode<Env, unknown>(Path.nodeOf(path)), 7)
  }
  const samples = [present, ...missing].map((one, index) => ({
    input: { one, items: [one] },
    expected: index === 0,
  }))
  const check = (scope: string, term: Expr.Expr<typeof state.Type, boolean>) => ({
    name: name + ' at ' + scope,
    artifact: async () => {
      for (const { input, expected } of samples) {
        expect(Schema.is(state)(input)).toBe(true)
        expect(Expr.evaluate(term, input)).toBe(expected)
      }
      const encoded = await Effect.runPromise(Artifact.encodeExpr(term))
      const wire: unknown = JSON.parse(JSON.stringify(encoded))
      const decoded = await Effect.runPromise(
        Artifact.decodeForSchema(wire, { schema: state, result: Schema.Boolean }),
      )
      for (const { input, expected } of samples) {
        expect(Expr.evaluate(decoded, input)).toBe(expected)
      }
    },
    history: async () => {
      const machine = Machine.make({ state, transitions: {} })
      for (const { input, expected } of samples) {
        const authored = History.author(machine, input)
          .invariant(() => term)
          .done()
        const wire = await Effect.runPromise(History.encode(machine, authored))
        const decoded = await Effect.runPromise(
          History.decode(machine, wire, { maxBytes: 100_000, maxDepth: 64 }),
        )
        const report = await Effect.runPromise(History.verify(machine, decoded, History.runner))
        if (expected) expect(History.passed(report)).toBe(true)
        else
          expect(report.run).toMatchObject({
            _tag: 'Differs',
            entry: 'start',
            fields: [{ _tag: 'Invariant' }],
          })
      }
    },
  })
  return [check('root', isSeven(root.one)), check('fold', Arr.any(root.items, isSeven))]
}

describe.each([
  ...layout('record key', Catalog, 'apple', { apple: row }, {}),
  ...layout(
    'struct rest',
    Schema.StructWithRest(Schema.Struct({ base: Row }), [Catalog]),
    'apple',
    { base: row, apple: row },
    { base: row },
  ),
  ...layout('array position', Schema.Array(Row), '0', [row], []),
  ...layout(
    'tuple rest',
    Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Row]),
    '1',
    ['a', row],
    ['a'],
  ),
  ...layout('fixed position', Schema.Tuple([Row]), '0', [row]),
  ...layout('variant field', Variant, 'arg', { tag: 'Y', arg: row }, { tag: 'N' }),
  ...layout(
    'optional field',
    Schema.Struct({ arg: Schema.optionalKey(Row) }),
    'arg',
    { arg: row },
    {},
  ),
  ...layout(
    'nullable field',
    Schema.Struct({ arg: Schema.NullOr(Row) }),
    'arg',
    { arg: row },
    { arg: null },
  ),
  ...layout(
    'Option field',
    Schema.Struct({ arg: Held }),
    'arg',
    { arg: Option.some(row) },
    { arg: Option.none() },
  ),
  ...layout(
    'Option in a record',
    Schema.Record(Schema.String, Held),
    'apple',
    { apple: Option.some(row) },
    { apple: Option.none() },
    {},
  ),
  ...layout('Option in an array', Schema.Array(Held), '0', [Option.some(row)], [Option.none()], []),
])('$name', ({ artifact, history }) => {
  it('reads the same path after an artifact round trip', artifact)
  it('checks the same invariant after a history round trip', history)
})
