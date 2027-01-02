// A page that declares its domain at start and judges only in a lazy route.
import { Schema } from 'effect'
import { Entity, Text } from '../../src/index.js'

export const Item = Entity.define(
  'Item',
  Schema.Struct({ id: Schema.String, name: Schema.String, rank: Schema.Number }),
)
export const named = Text.startsWith(Item.fields.name, 'a')

document.body.addEventListener('click', () => {
  void import('./route.js').then(route => route.run())
})
