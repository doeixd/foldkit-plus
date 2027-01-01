import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { Arr, Eq, Expr, Node, Path, Sets } from '../src/index.js'
import { evalNode } from '../src/ops/eval.js'
import { rawAstOf } from '../src/pathRoot.js'
import { wayMayMiss } from '../src/pathSchema.js'
import { resolveRawSegments } from '../src/schemaAt.js'

const Row = Schema.Struct({ nested: Schema.Struct({ id: Schema.Int }) })
const row = { nested: { id: 7 } }
const Fixed = Schema.Tuple([Row])
const Nullable = Schema.Struct({ arg: Schema.NullOr(Row) })
const Prices = Schema.Struct({ prices: Schema.Record(Schema.String, Schema.Int) })
const Variant = Schema.Union([
  Schema.Struct({ tag: Schema.Literal('Y'), arg: Row }),
  Schema.Struct({ tag: Schema.Literal('N') }),
])
const Optional = Schema.Struct({ opt: Schema.Option(Schema.Int) })
const Parent = Schema.Struct({ arg: Schema.Option(Row) })
const Choices = Schema.Struct({ items: Schema.Array(Optional) })
const opt = Path.forSchema(Optional).opt
const MaybeInt = Schema.NullOr(Schema.Int)
const options = [
  [{ opt: Option.some(7) }, 7],
  [{ opt: Option.none() }, null],
] as const
const Catalogs = Schema.Struct({ items: Schema.Array(Schema.Record(Schema.String, Row)) })
const Rows = Schema.Struct({ items: Schema.Array(Nullable) })

// A variant-only field isn't on the typed accessor. Exercise its binding metadata
// through the JavaScript proxy without giving the resulting path an inferred type.
const binding = (root: Path.AnyPath, segments: readonly string[]) =>
  segments.reduce((path, key) => {
    const child: unknown = Reflect.get(path, key)
    if (!Path.isPath(child)) throw new Error(`No path at ${key}`)
    return child
  }, root)
const variant = binding(Path.forSchema(Variant), ['arg', 'nested', 'id'])
const present: typeof Variant.Type = { tag: 'Y', arg: row }

const fixture = <S extends Schema.Top, R extends Schema.Top>(
  name: string,
  schema: S,
  result: R,
  term: Expr.Expr<NoInfer<S['Type']>, NoInfer<R['Type']>>,
  samples: ReadonlyArray<readonly [NoInfer<S['Type']>, NoInfer<R['Type']>]>,
) => ({
  name,
  run: async () => {
    for (const [input, expected] of samples) {
      expect(Schema.is(schema)(input)).toBe(true)
      expect(Schema.is(result)(expected)).toBe(true)
      expect(Expr.evaluate(term, input)).toEqual(expected)
    }
    const encoded = await Effect.runPromise(Artifact.encodeExpr(term))
    const wire: unknown = JSON.parse(JSON.stringify(encoded))
    for (const allowUntypedReads of [false, true]) {
      const decoded = await Effect.runPromise(
        Artifact.decodeForSchema(wire, { schema, result, allowUntypedReads }),
      )
      for (const [input, expected] of samples)
        expect(Expr.evaluate(decoded, input)).toEqual(expected)
    }
  },
})

it('an extra field on another variant can reach the leaf with the wrong type', async () => {
  const other = { tag: 'N', arg: { nested: { id: 'extra' } } }
  expect(Schema.is(Variant)(other)).toBe(true)
  const variantNode = Path.nodeOf(variant)
  expect(evalNode(variantNode, present)).toBe(7)
  expect(evalNode(variantNode, { tag: 'N' })).toBeNull()
  expect(evalNode(variantNode, other)).toBe('extra')
  const wire: unknown = JSON.parse(
    JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(variant))),
  )
  for (const allowUntypedReads of [false, true]) {
    const error = await Effect.runPromise(
      Effect.flip(
        Artifact.decodeForSchema(wire, { schema: Variant, result: MaybeInt, allowUntypedReads }),
      ),
    )
    expect(error).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  }
})

it.each([
  fixture('fixed position', Fixed, Schema.Int, Path.forSchema(Fixed)[0].nested.id, [[[row], 7]]),
  fixture('nullable ancestor', Nullable, MaybeInt, Path.forSchema(Nullable).arg.nested.id, [
    [{ arg: row }, 7],
    [{ arg: null }, null],
  ]),
  fixture('record key', Prices, MaybeInt, Path.forSchema(Prices).prices['apple']!, [
    [{ prices: { apple: 7 } }, 7],
    [{ prices: {} }, null],
  ]),
  fixture(
    'nullable ancestor in a fold',
    Rows,
    Schema.Boolean,
    Arr.any(Path.forSchema(Rows).items, item => Eq.is(item.arg.nested.id, 7)),
    [
      [{ items: [{ arg: row }] }, true],
      [{ items: [{ arg: null }] }, false],
    ],
  ),
  fixture(
    'record key in a fold',
    Catalogs,
    Schema.Boolean,
    Arr.any(Path.forSchema(Catalogs).items, item => Eq.is(item['apple']!.nested.id, 7)),
    [
      [{ items: [{ apple: row }] }, true],
      [{ items: [{}] }, false],
    ],
  ),
  fixture('direct Option', Optional, MaybeInt, opt, options),
  fixture(
    'Option composed with a nullable root',
    Optional,
    MaybeInt,
    Path.compose(opt, Path.forSchema(MaybeInt)),
    options,
  ),
  fixture(
    'Option composed with a required child of a nullable root',
    Parent,
    MaybeInt,
    Path.compose(Path.forSchema(Parent).arg, Path.forSchema(Schema.NullOr(Row)).nested.id),
    [
      [{ arg: Option.some(row) }, 7],
      [{ arg: Option.none() }, null],
    ],
  ),
  fixture(
    'Option composed at the root of a bound read',
    Choices,
    Schema.Boolean,
    Arr.any(Path.forSchema(Choices).items, item =>
      Eq.is(Path.compose(item.opt, Path.forSchema(MaybeInt)), 7),
    ),
    [
      [{ items: [{ opt: Option.some(7) }] }, true],
      [{ items: [{ opt: Option.none() }] }, false],
    ],
  ),
])('$name', ({ run }) => run())

it('an empty suffix keeps the declared write form without a root Schema to recover it', () => {
  const place = Path.forEnv(Optional.fields).opt
  for (const inner of [Path.forSchema(MaybeInt), Path.root<number | null>()]) {
    const joined = Path.compose(place, inner)
    expect(Option.getOrThrow(rawAstOf(joined))).toBe(Optional.fields.opt.ast)
    expect(Path.underOption(joined)).toBe(false)
    const present = Path.set(joined, { opt: Option.none() }, 5)
    expect(present).toStrictEqual({ opt: Option.some(5) })
    expect(Path.set(joined, present, null)).toStrictEqual({ opt: Option.none() })
  }
  const items = Sets.of(Schema.Int)
  const joined = Path.compose(
    Path.forEnv({ items }).items,
    Path.forSchema(Schema.Array(Schema.Int)),
  )
  expect(Option.getOrThrow(rawAstOf(joined))).toBe(items.ast)
  expect(Path.set(joined, { items: new Set([0]) }, [1, 1, 2])).toStrictEqual({
    items: new Set([1, 2]),
  })
})

it('an untyped place can still take its first declaration from an empty suffix', () => {
  const joined = Path.compose(Path.root<typeof Optional.Type>(), Path.forSchema(Optional))
  expect(Option.getOrThrow(rawAstOf(joined))).toBe(Optional.ast)
  expect(Path.nodeOf(joined).forms).toEqual(Path.nodeOf(Path.forSchema(Optional)).forms)
})

it.each([
  ['declared', Path.forSchema(Choices).items],
  ['untyped', Path.of<typeof Choices.Type>().items],
] as const)('a %s source keeps derived paths within its fold', (_, items) => {
  const escaped: Array<Path.AnyPath> = []
  const term = Arr.any(items, item => {
    const joined = Path.compose(item.opt, Path.root<number | null>())
    escaped.push(
      item,
      joined,
      Path.compose(item, opt),
      Path.child(item, 'opt', Optional.fields.opt.ast),
      Path.reroot(item, Option.some(Optional.ast)),
    )
    return Eq.is(joined, 7)
  })
  expect(Expr.evaluate(term, { items: [{ opt: Option.some(7) }] })).toBe(true)
  for (const path of escaped) {
    for (const key of Object.getOwnPropertySymbols(path)) {
      if (Object.getOwnPropertyDescriptor(path, key)?.get !== undefined) {
        expect(() => Reflect.get(path, key)).toThrow(/element of a body that has returned/)
        continue
      }
      const value: unknown = Reflect.get(path, key)
      if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'open'))
        Reflect.set(value, 'open', () => true)
    }
  }
  for (const path of escaped)
    expect(() => Path.nodeOf(path)).toThrow(/element of a body that has returned/)
})

it('a bound suffix cannot be written through the outer place, even at the row root', () => {
  const root = Path.forSchema(Choices)
  const term = Arr.any(root.items, item => {
    const message = /Path.compose.*bound element.*Expr.lift/
    expect(() => Path.compose(root, item)).toThrow(message)
    expect(() => Path.compose(root, item.opt)).toThrow(message)
    return Eq.is(Expr.lift(root, item.opt), 7)
  })
  expect(Expr.evaluate(term, { items: [{ opt: Option.some(7) }] })).toBe(true)
})

it('a path takes its lifetime once without freezing the supplied element', () => {
  let active = true
  const source = { binder: Node.binder(), open: () => active, name: 'original' }
  const path = Path.accessor([], Option.some(Optional.ast), source)
  expect(Path.nodeOf(path).bound).toBe(source.binder)
  active = false
  source.open = () => true
  source.name = 'replacement'
  expect(() => Path.nodeOf(path)).toThrow(/original.*body that has returned/)
})

it('a required integer at the end does not determine whether the way can miss', () => {
  for (const [schema, path, missing] of [
    [Fixed, Path.forSchema(Fixed)[0].nested.id, false],
    [Nullable, Path.forSchema(Nullable).arg.nested.id, true],
    [Variant, variant, true],
  ] as const) {
    const segments = Path.segmentsOf(path)
    expect(resolveRawSegments(schema.ast, segments)).toEqual(Option.some(Schema.Int.ast))
    expect(wayMayMiss(schema.ast, segments)).toBe(missing)
  }
})
