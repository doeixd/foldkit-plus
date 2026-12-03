import { Option, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { discriminantOf, discriminantOfSchema } from '../src/unionDiscriminant.js'

const TaggedStructUnion = Schema.Union([
  Schema.TaggedStruct('Idle', {}),
  Schema.TaggedStruct('Running', { progress: Schema.Int }),
  Schema.TaggedStruct('Done', { result: Schema.String }),
])

const EffectTaggedUnion = Schema.TaggedUnion({
  Closed: {},
  Editing: { draft: Schema.String },
})

const KindUnion = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('a'), x: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal('b'), y: Schema.String }),
])

const BothTagAndKind = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('k1'), _tag: Schema.Literal('First'), v: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal('k2'), _tag: Schema.Literal('Second'), v: Schema.String }),
])

describe('discriminantOf / discriminantOfSchema', () => {
  it('finds _tag on Schema.Union of Schema.TaggedStruct', () => {
    const result = discriminantOfSchema(TaggedStructUnion)
    expect(Option.isSome(result)).toBe(true)
    if (Option.isSome(result)) {
      expect(result.value.discriminant).toBe('_tag')
      expect(result.value.variants.map(v => v.tag)).toEqual(['Idle', 'Running', 'Done'])
      expect(result.value.variants.every(v => SchemaAST.isObjects(v.ast))).toBe(true)
    }
  })

  it('finds _tag on Schema.TaggedUnion', () => {
    const result = discriminantOfSchema(EffectTaggedUnion)
    expect(Option.isSome(result)).toBe(true)
    if (Option.isSome(result)) {
      expect(result.value.discriminant).toBe('_tag')
      expect(result.value.variants.map(v => v.tag)).toEqual(['Closed', 'Editing'])
      expect(result.value.variants[1]!.ast.propertySignatures.some(p => p.name === 'draft')).toBe(
        true,
      )
    }
  })

  it('finds a custom discriminant key such as kind', () => {
    const result = discriminantOfSchema(KindUnion)
    expect(Option.isSome(result)).toBe(true)
    if (Option.isSome(result)) {
      expect(result.value.discriminant).toBe('kind')
      expect(result.value.variants.map(v => v.tag)).toEqual(['a', 'b'])
    }
  })

  it('prefers _tag when both _tag and another unique literal field exist', () => {
    const result = discriminantOfSchema(BothTagAndKind)
    expect(Option.isSome(result)).toBe(true)
    if (Option.isSome(result)) {
      expect(result.value.discriminant).toBe('_tag')
      expect(result.value.variants.map(v => v.tag)).toEqual(['First', 'Second'])
    }
  })

  it('unwraps Schema.NullOr, Schema.UndefinedOr, Schema.Option, and Schema.OptionFromNullOr', () => {
    for (const wrapped of [
      Schema.NullOr(KindUnion),
      Schema.UndefinedOr(KindUnion),
      Schema.Option(KindUnion),
      Schema.OptionFromNullOr(EffectTaggedUnion),
    ]) {
      const result = discriminantOfSchema(wrapped)
      expect(Option.isSome(result)).toBe(true)
    }
    const nullOr = discriminantOfSchema(Schema.NullOr(KindUnion))
    expect(Option.map(nullOr, d => [d.discriminant, d.variants.map(v => v.tag)])).toEqual(
      Option.some(['kind', ['a', 'b']]),
    )
    const opt = discriminantOfSchema(Schema.Option(EffectTaggedUnion))
    expect(Option.map(opt, d => [d.discriminant, d.variants.map(v => v.tag)])).toEqual(
      Option.some(['_tag', ['Closed', 'Editing']]),
    )
  })

  it('unwraps Schema.suspend around the union and around members, and flattens nested unions', () => {
    const suspended = Schema.suspend(() =>
      Schema.Union([
        Schema.suspend(() => Schema.TaggedStruct('A', { a: Schema.Int })),
        Schema.Union([
          Schema.TaggedStruct('B', { b: Schema.String }),
          Schema.TaggedStruct('C', {}),
        ]),
      ]),
    )
    const result = discriminantOfSchema(suspended)
    expect(Option.map(result, d => [d.discriminant, d.variants.map(v => v.tag)])).toEqual(
      Option.some(['_tag', ['A', 'B', 'C']]),
    )
  })

  it('handles cyclic Schema.suspend without infinite recursion', () => {
    const cyclicAst: SchemaAST.AST = new SchemaAST.Suspend(() => cyclicAst)
    expect(Option.isNone(discriminantOf(cyclicAst))).toBe(true)

    const cyclicMember: SchemaAST.AST = new SchemaAST.Suspend(() => cyclicMember)
    const unionWithCycle = new SchemaAST.Union([
      Schema.TaggedStruct('A', {}).ast,
      cyclicMember,
    ])
    expect(Option.isNone(discriminantOf(unionWithCycle))).toBe(true)
  })

  it.each([
    [
      'non-union struct',
      Schema.TaggedStruct('Only', { x: Schema.Int }),
    ],
    [
      'empty union',
      Schema.make(new SchemaAST.Union([])),
    ],
    [
      'single-member union',
      Schema.make(new SchemaAST.Union([Schema.TaggedStruct('Only', {}).ast])),
    ],
    [
      'union with duplicate tags',
      Schema.Union([
        Schema.Struct({ kind: Schema.Literal('dup'), a: Schema.Int }),
        Schema.Struct({ kind: Schema.Literal('dup'), b: Schema.String }),
      ]),
    ],
    [
      'union with optionalKey discriminant',
      Schema.Union([
        Schema.Struct({ kind: Schema.optionalKey(Schema.Literal('a')), x: Schema.Int }),
        Schema.Struct({ kind: Schema.Literal('b'), y: Schema.String }),
      ]),
    ],
    [
      'union with optional discriminant',
      Schema.Union([
        Schema.Struct({ kind: Schema.optional(Schema.Literal('a')), x: Schema.Int }),
        Schema.Struct({ kind: Schema.Literal('b'), y: Schema.String }),
      ]),
    ],
    [
      'union with non-string literal tag (number)',
      Schema.Union([
        Schema.Struct({ code: Schema.Literal(1), x: Schema.Int }),
        Schema.Struct({ code: Schema.Literal(2), y: Schema.String }),
      ]),
    ],
    [
      'union with non-string literal tag (boolean)',
      Schema.Union([
        Schema.Struct({ ok: Schema.Literal(true), x: Schema.Int }),
        Schema.Struct({ ok: Schema.Literal(false), y: Schema.String }),
      ]),
    ],
    [
      'union with ambiguous two non-_tag literal fields',
      Schema.Union([
        Schema.Struct({ kind: Schema.Literal('a'), type: Schema.Literal('x') }),
        Schema.Struct({ kind: Schema.Literal('b'), type: Schema.Literal('y') }),
      ]),
    ],
    [
      'union with non-struct member',
      Schema.Union([
        Schema.TaggedStruct('A', { x: Schema.Int }),
        Schema.String,
      ]),
    ],
    [
      'union with struct having an index signature',
      Schema.Union([
        Schema.StructWithRest(Schema.Struct({ _tag: Schema.Literal('A') }), [
          Schema.Record(Schema.String, Schema.Int),
        ]),
        Schema.TaggedStruct('B', {}),
      ]),
    ],
    [
      'union where discriminant is missing from one member',
      Schema.Union([
        Schema.Struct({ kind: Schema.Literal('a'), x: Schema.Int }),
        Schema.Struct({ other: Schema.Literal('b'), y: Schema.String }),
      ]),
    ],
    [
      'union where a member discriminant is Schema.Literals with multiple values',
      Schema.Union([
        Schema.Struct({ kind: Schema.Literals(['a', 'b']), x: Schema.Int }),
        Schema.Struct({ kind: Schema.Literal('c'), y: Schema.String }),
      ]),
    ],
  ] as const)('returns Option.none() for %s', (_label, schema) => {
    expect(Option.isNone(discriminantOfSchema(schema))).toBe(true)
  })
})
