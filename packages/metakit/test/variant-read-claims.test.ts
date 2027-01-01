import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { resolvePlace } from '../src/pathSchema.js'
import { Arr, Eq, Expr, Path } from '../src/index.js'

const Wrapped = Schema.TaggedStruct('Wrapped', { v: Schema.Option(Schema.Int) })
const Plain = Schema.TaggedStruct('Some', { value: Schema.Int })
const Text = Schema.TaggedStruct('Text', { v: Schema.String })
const Control = Schema.Union([Wrapped, Text])
const Missing = Schema.Union([
  Schema.TaggedStruct('Present', { v: Schema.Int }),
  Schema.TaggedStruct('Absent', {}),
])
const excess = { _tag: 'Absent', v: 'bad' } as const
const present = { _tag: 'Present', v: 7 } as const

const wireOf = async <E, A>(term: Expr.Expr<E, A>): Promise<unknown> =>
  JSON.parse(JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))))

describe('a tag match on an optional field', () => {
  const Count = Schema.TaggedStruct('Count', { n: Schema.Int })
  const Shape = Schema.Union([Count, Schema.TaggedStruct('Empty', {})])
  const Writer = Schema.Struct({ shape: Schema.optionalKey(Shape) })
  const whole = () => Expr.matchTags(Path.forSchema(Writer).shape, { Count: value => value }, 0)
  const result = Schema.Union([Count, Schema.Number])

  it('proves the matched field itself is present in its case', async () => {
    const decoded = await Effect.runPromise(
      Artifact.decodeForSchema(await wireOf(whole()), { schema: Writer, result }),
    )
    const shape = { _tag: 'Count', n: 7 } as const
    expect(Expr.evaluate(decoded, { shape })).toEqual(shape)
    expect(Expr.evaluate(decoded, {})).toBe(0)
  })

  it('cannot prove the shape or its fields from the tag of an unconstrained extra', async () => {
    const schema = Schema.Union([
      Schema.TaggedStruct('Has', { shape: Shape }),
      Schema.TaggedStruct('Lacks', {}),
    ])
    const input = { _tag: 'Lacks', shape: { _tag: 'Count', n: 'bad' } } as const
    expect(Schema.is(schema)(input)).toBe(true)
    const child = Expr.matchTags(Path.forSchema(Writer).shape, { Count: value => value.n }, 0)
    for (const [wire, expected] of [
      [await wireOf(whole()), result],
      [await wireOf(child), Schema.Int],
    ] as const) {
      const failure = await Effect.runPromise(
        Effect.flip(Artifact.decodeForSchema(wire, { schema, result: expected })),
      )
      expect(failure).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    }
  })
})

describe('a read across variants', () => {
  it.each([
    ['Some', Plain, 'a union mixing Option with a struct tagged Some or None'],
    [
      'None',
      Schema.TaggedStruct('None', {}),
      'a union mixing Option with a struct tagged Some or None',
    ],
    ['Unknown', Schema.Unknown, 'a union mixing Option with Unknown or Any'],
    ['Any', Schema.Any, 'a union mixing Option with Unknown or Any'],
  ] as const)('refuses to open an Option in place of %s', (_, v, detail) => {
    const other = Schema.TaggedStruct('Record', { v })
    for (const schema of [Schema.Union([Wrapped, other]), Schema.Union([other, Wrapped])]) {
      expect(resolvePlace(schema.ast, ['v'])).toEqual({ kind: 'unsupported', detail, mixed: true })
      expect(() => Path.forSchema(schema).v).toThrow(detail)
    }
  })

  it('refuses the same ambiguous union at a root or an explicit field', () => {
    const direct = Schema.Union([Schema.Option(Schema.Int), Plain])
    const mixed = Schema.Struct({ v: direct })
    expect(resolvePlace(direct.ast, [])).toMatchObject({ kind: 'unsupported' })
    expect(() => Path.forSchema(direct)).toThrow(/union mixing Option/)
    expect(() => Path.forSchema(mixed).v).toThrow(/union mixing Option/)
  })

  it('allows a fold to ignore an ambiguous element but refuses a read of that element', () => {
    const mixed = Schema.Union([Schema.Option(Schema.Int), Plain])
    const items = Path.forSchema(Schema.Array(mixed))
    const input = [Option.some(7), { _tag: 'Some', value: 7 }] as const
    expect(
      Expr.evaluate(
        Arr.any(items, () => true),
        input,
      ),
    ).toBe(true)
    expect(() => Arr.any(items, item => Eq.is(item, 7))).toThrow(
      'a union mixing Option with a struct tagged Some or None',
    )
  })

  it('opens only the Option in an Option or text read', async () => {
    const path = Path.forSchema(Control).v
    const term = await Effect.runPromise(
      Artifact.decodeForSchema(await wireOf(path), {
        schema: Control,
        result: Schema.NullOr(Schema.Union([Schema.Int, Schema.String])),
      }),
    )
    for (const [input, expected] of [
      [{ _tag: 'Wrapped', v: Option.some(7) }, 7],
      [{ _tag: 'Wrapped', v: Option.none() }, null],
      [{ _tag: 'Text', v: 'seven' }, 'seven'],
    ] as const) {
      expect(Expr.evaluate(path, input)).toBe(expected)
      expect(Expr.evaluate(term, input)).toBe(expected)
    }
  })

  it('uses a declaration inside the case that supplies it', async () => {
    const term = Expr.matchTagsExhaustive(Path.forSchema(Missing), {
      Present: ({ v }) => v,
      Absent: () => 0,
    })
    const decoded = await Effect.runPromise(
      Artifact.decodeForSchema(await wireOf(term), {
        schema: Missing,
        result: Schema.Int,
      }),
    )
    expect(Expr.evaluate(decoded, present)).toBe(7)
    expect(Expr.evaluate(decoded, excess)).toBe(0)
  })
})

// Only a dynamic caller can name a field absent from one variant.
const dynamic = () => {
  const child: unknown = Reflect.get(Path.forSchema(Missing), 'v')
  if (!Path.isPath(child)) throw new Error('expected a dynamic path')
  return Expr.fromNode<typeof Missing.Type, unknown>(Path.nodeOf(child))
}

it.each([false, true])(
  'declines an open variant result claim with allowUntypedReads=%s',
  async allowUntypedReads => {
    expect(Schema.is(Missing)(excess)).toBe(true)
    expect(Schema.decodeUnknownSync(Missing)(excess)).toEqual({ _tag: 'Absent' })
    const wire = await wireOf(dynamic())
    const failure = await Effect.runPromise(
      Effect.flip(
        Artifact.decodeForSchema(wire, {
          schema: Missing,
          result: Schema.NullOr(Schema.Int),
          allowUntypedReads,
        }),
      ),
    )
    expect(failure).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
  },
)

it('checks the Boolean result of a comparison on the same dynamic path', async () => {
  const wire = await wireOf(Eq.is(dynamic(), 7))
  const term = await Effect.runPromise(
    Artifact.decodeForSchema(wire, { schema: Missing, result: Schema.Boolean }),
  )
  expect(Expr.evaluate(term, present)).toBe(true)
  expect(Expr.evaluate(term, excess)).toBe(false)
})
