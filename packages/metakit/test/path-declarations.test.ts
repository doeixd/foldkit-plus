import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { Arr, Eq, Expr, Path } from '../src/index.js'
import { evalNode } from '../src/ops/eval.js'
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

type Known =
  | { readonly phase: Artifact.ArtifactDecodeError['phase']; readonly detail: string }
  | { readonly at: string; readonly detail: RegExp }

const fixture = <S extends Schema.Top, R extends Schema.Top>(
  name: string,
  schema: S,
  result: R,
  term: Expr.Expr<NoInfer<S['Type']>, NoInfer<R['Type']>> | { readonly binding: Path.AnyPath },
  samples: ReadonlyArray<readonly [NoInfer<S['Type']>, NoInfer<R['Type']>]>,
  known?: Known,
) => ({
  name,
  run: async () => {
    for (const [input, expected] of samples) {
      expect(Schema.is(schema)(input)).toBe(true)
      expect(Schema.is(result)(expected)).toBe(true)
      expect(
        'binding' in term ? evalNode(term.binding.node, input) : Expr.evaluate(term, input),
      ).toEqual(expected)
    }
    const encoded = await Effect.runPromise(
      Artifact.encodeExpr('binding' in term ? term.binding : term),
    )
    const wire: unknown = JSON.parse(JSON.stringify(encoded))
    for (const allowUntypedReads of [false, true]) {
      const decoded = await Effect.runPromise(
        Effect.result(Artifact.decodeForSchema(wire, { schema, result, allowUntypedReads })),
      )
      if (Result.isSuccess(decoded)) {
        for (const [input, expected] of samples)
          expect(Expr.evaluate(decoded.success, input)).toEqual(expected)
        expect(known, 'Remove the stale known failure').toBeUndefined()
      } else {
        if (known === undefined) throw decoded.failure
        if ('phase' in known)
          expect(decoded.failure).toMatchObject({ _tag: 'ArtifactDecodeError', ...known })
        else
          expect(decoded.failure).toMatchObject({
            _tag: 'ArtifactClaimError',
            fact: 'read',
            at: known.at,
            detail: expect.stringMatching(known.detail),
          })
      }
    }
  },
})

it.each([
  fixture('fixed position', Fixed, Schema.Int, Path.forSchema(Fixed)[0].nested.id, [[[row], 7]]),
  fixture('nullable ancestor', Nullable, MaybeInt, Path.forSchema(Nullable).arg.nested.id, [
    [{ arg: row }, 7],
    [{ arg: null }, null],
  ]),
  fixture(
    'record key',
    Prices,
    MaybeInt,
    Path.forSchema(Prices).prices['apple']!,
    [
      [{ prices: { apple: 7 } }, 7],
      [{ prices: {} }, null],
    ],
    {
      phase: 'scope',
      detail: 'path "prices.apple" does not exist in the target environment Schema',
    },
  ),
  fixture(
    'variant-only binding',
    Variant,
    MaybeInt,
    { binding: variant },
    [
      [present, 7],
      [{ tag: 'N' }, null],
    ],
    {
      at: 'arg.nested.id',
      detail:
        /path "arg\.nested\.id" carries the form exact at position 0, where the receiver reads storage/,
    },
  ),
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
    {
      phase: 'scope',
      detail: 'path "apple.nested.id" is not a field of the element of the fold 0 out',
    },
  ),
  fixture('direct Option', Optional, MaybeInt, opt, options),
  fixture(
    'Option composed with a nullable root',
    Optional,
    MaybeInt,
    Path.compose(opt, Path.forSchema(MaybeInt)),
    options,
    {
      at: 'opt',
      detail:
        /carries the interface .*"Union".*receiver's Schema there gives .*"Declaration".*effect\/schema\/Option/,
    },
  ),
])('$name', ({ run }) => run())

it('a required integer at the end does not determine whether the way can miss', () => {
  for (const [schema, path, missing] of [
    [Fixed, Path.forSchema(Fixed)[0].nested.id, false],
    [Nullable, Path.forSchema(Nullable).arg.nested.id, true],
    [Variant, variant, true],
  ] as const) {
    expect(resolveRawSegments(schema.ast, path.segments)).toEqual(Option.some(Schema.Int.ast))
    expect(wayMayMiss(schema.ast, path.segments)).toBe(missing)
  }
})
