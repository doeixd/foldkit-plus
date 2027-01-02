import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { shapeOf } from '../src/prove/shape.js'

it.each([
  { payload: Schema.Int, sort: 'int' },
  { payload: Schema.Boolean, sort: 'bool' },
  { payload: Schema.String, sort: 'text' },
])('reserves the $sort sort for an Option with a single layer', ({ payload, sort }) => {
  const single = Schema.Option(payload)
  const state = Schema.Struct({ single, nested: Schema.Option(single) })
  const { paths } = shapeOf([[[], state]])

  expect(paths.get('single')?.sort).toBe(sort)
  // A single absence flag would conflate None with Some(None).
  expect(paths.get('nested')?.sort).toBe('other')
})
