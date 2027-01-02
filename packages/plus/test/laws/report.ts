import { Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Laws } from 'foldkit-entity/laws'

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, done: Schema.Boolean }))
const Open = Entity.refine(Item, 'Open', { done: false })
const Done = Entity.refine(Item, 'Done', { done: true })
const input = Entity.input(Item, Schema.Struct({ id: Schema.String, done: Schema.Literal(true) }))

export const report = Laws.check({
  writes: [{ name: 'Finish', write: Write.update(input, { id: 'id', from: Open, becomes: Done }) }],
})
