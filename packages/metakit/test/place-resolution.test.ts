import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Facts } from '../src/build.js'

const Row = Schema.Struct({ id: Schema.Int })
const Rows = Schema.Record(Schema.String, Row)
const Numbers = Schema.Record(Schema.String, Schema.Int)
const Maybe = Schema.NullOr(Schema.Int)
const Held = Schema.Option(Schema.Int)
const Optional = Schema.optionalKey(Schema.Int)
class Entry extends Schema.Class<Entry>('PlaceEntry')({ optional: Optional }) {}
const Fields = Schema.Struct({
  nullable: Maybe,
  held: Held,
  optional: Optional,
  parent: Schema.NullOr(Row),
  optionParent: Schema.Option(Row),
  optionalParent: Schema.optionalKey(Row),
})
const Variant = Schema.Union([
  Schema.Struct({ tag: Schema.Literal('row'), row: Row }),
  Schema.Struct({ tag: Schema.Literal('empty') }),
])
const Tuple = Schema.TupleWithRest(Schema.Tuple([Row]), [Schema.String])
const Same = Schema.StructWithRest(Schema.Struct({ n: Schema.Int }), [Numbers])

describe('what a Schema declares at a place', () => {
  it.each([
    ['root', Row, [], Row, 'exact', false],
    ['record root', Rows, [], Rows, 'value', false],
    ['required nullable leaf', Fields, ['nullable'], Maybe, 'exact', false],
    ['required Option leaf', Fields, ['held'], Held, 'option', false],
    ['optional class field', Entry, ['optional'], Optional, 'exact', true],
    ['optional field', Fields, ['optional'], Optional, 'exact', true],
    ['under null', Fields, ['parent', 'id'], Schema.Int, 'exact', true],
    ['under None', Fields, ['optionParent', 'id'], Schema.Int, 'exact', true],
    ['under an omitted key', Fields, ['optionalParent', 'id'], Schema.Int, 'exact', true],
    [
      'template key',
      Schema.Record(Schema.TemplateLiteral(['n_', Schema.String]), Row),
      ['n_a'],
      Row,
      'exact',
      true,
    ],
    ['record entry', Rows, ['__proto__'], Row, 'exact', true],
    ['numeric-looking text key', Numbers, ['01'], Schema.Int, 'exact', true],
    ['under a record entry', Rows, ['constructor', 'id'], Schema.Int, 'exact', true],
    ['field and signature agree', Same, ['n'], Schema.Int, 'exact', false],
    ['signature alone', Same, ['other'], Schema.Int, 'exact', true],
    ['first array entry', Schema.Array(Held), ['0'], Held, 'option', true],
    ['under an array entry', Schema.Array(Row), ['12', 'id'], Schema.Int, 'exact', true],
    ['fixed tuple head', Tuple, ['0', 'id'], Schema.Int, 'exact', false],
    ['variable tuple position', Tuple, ['1'], Schema.String, 'exact', true],
    ['field of one variant', Variant, ['row'], Row, 'exact', true],
    ['under one variant', Variant, ['row', 'id'], Schema.Int, 'exact', true],
  ] as const)(
    '%s keeps the stored type separate from a missing path',
    (_, root, path, leaf, form, mayMiss) => {
      const result = Facts.resolvePlace(root.ast, path)
      expect(result).toMatchObject({ kind: 'described', form, mayMiss })
      if (result.kind === 'described') expect(result.raw).toBe(leaf.ast)
    },
  )

  it.each(['', '00', '01', '-0', '-1', '+1', '1.0', '1e2', ' 1', 'length'])(
    'does not declare %j as an array position',
    key => {
      expect(Facts.resolvePlace(Schema.Array(Row).ast, [key]).kind).toBe('undeclared')
    },
  )

  it.each([
    ['past a fixed tuple', Schema.Tuple([Row]), ['1']],
    ['in no variant', Variant, ['other']],
    ['under a scalar', Numbers, ['n', 'value']],
    ['an inherited name', Row, ['constructor']],
  ] as const)('finds no declaration %s', (_, root, path) => {
    expect(Facts.resolvePlace(root.ast, path).kind).toBe('undeclared')
  })

  it.each([
    [
      'template',
      Schema.Record(
        Schema.TemplateLiteral(['n_', Schema.Number]).check(Schema.makeFilter(() => true)),
        Row,
      ),
      'n_1',
    ],
    ['after', Schema.TupleWithRest(Schema.Tuple([]), [Row, Schema.String]), '0'],
    [
      'overlap',
      Schema.StructWithRest(Schema.Struct({ n: Schema.Number.check(Schema.isLessThan(9)) }), [
        Schema.Record(Schema.String, Schema.Number.check(Schema.isGreaterThan(0))),
      ]),
      'n',
    ],
  ] as const)('names an unsupported layout containing %s', (detail, root, key) => {
    expect(Facts.resolvePlace(root.ast, [key])).toMatchObject({
      kind: 'unsupported',
      detail: expect.stringContaining(detail),
    })
  })

  it.each(['n', 'other'])('does not execute a key check to resolve %s', key => {
    let calls = 0
    const Checked = Schema.String.check(
      Schema.makeFilter(name => {
        calls++
        return name.startsWith('n')
      }),
    )
    const Record = Schema.StructWithRest(Schema.Struct({ n: Schema.Int }), [
      Numbers,
      Schema.Record(Checked, Schema.Int.check(Schema.isGreaterThan(0))),
    ])
    expect(Facts.resolvePlace(Record.ast, [key])).toMatchObject({
      kind: 'unsupported',
      detail: expect.stringContaining('checked'),
    })
    expect(calls).toBe(0)
  })
})
