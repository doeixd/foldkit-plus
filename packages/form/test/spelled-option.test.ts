/** A JSON value that spells an `Option` is shown as the object it is, never as what it says it holds. */
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Form, Input } from '../src/index.js'

const Text = Input.kind<{ readonly prefix: string }>('Text', {
  draft: 'text',
  parse: draft => draft,
  format: (value, data) => `${data.prefix}${JSON.stringify(value)}`,
})
const inputs = { data: Text.of({ prefix: 'json ' }) }
const Body = Schema.Struct({ data: Schema.Json })
const decode = Schema.decodeUnknownSync(Body)
const Plain = Form.make('Plain', Form.input(Body), { inputs })
const mark = { '~effect/Option': '~effect/Option' }

it.each([{ ...mark, _tag: 'Some', value: 'inner' }, { ...mark, _tag: 'None' }, mark])(
  'fills the draft with the whole object: %j',
  data => {
    const filled = Plain.fill(Plain.initial, decode({ data })).model
    expect(filled.fields.data.value).toBe(`json ${JSON.stringify(data)}`)
  },
)

it('shows what an Option of the input holds', () => {
  const Maybe = Form.make(
    'Maybe',
    Form.input(Schema.Struct({ data: Schema.Option(Schema.Json) })),
    {
      inputs,
    },
  )
  const shown = (data: Option.Option<Schema.Json>) =>
    Maybe.fill(Maybe.initial, { data }).model.fields.data.value
  expect(shown(Option.some('x'))).toBe('json "x"')
  expect(shown(Option.none())).toBe('')
})
