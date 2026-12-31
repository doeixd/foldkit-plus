import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { expr } from '@doeixd/metakit/compile'

const identified = Schema.Struct({ id: Schema.Int })
const indexed = Schema.StructWithRest(Schema.Struct({ y: Schema.Int }), [
  Schema.Record(Schema.TemplateLiteral(['x', Schema.String]), Schema.Option(Schema.Int)),
])

it.each([Schema.Union([identified, indexed]), Schema.Union([indexed, identified])])(
  'only the supplied keys matching the partial member’s index borrow its storage in order %#',
  row => {
    const path = Path.from(Schema.Struct({ row })).row
    const read = { id: 1, x1: 2, x2: null }
    expect(
      Path.get(path, { row: { id: 1, x1: Option.some(2), x2: Option.none(), extra: 3 } }),
    ).toStrictEqual(Option.some(read))
    const compiled = expr(path)
    const held = { id: 1, x1: { _tag: 'Some', value: 2 }, x2: { _tag: 'None' }, extra: 3 }
    expect(compiled({ row: held })).toStrictEqual({ ok: true, value: read })
    const wrong = { id: 1, x1: { _tag: 'Some', value: 'text' } }
    expect(compiled({ row: wrong })).toMatchObject({
      ok: false,
      refusal: { reason: 'unsupported' },
    })
  },
)
