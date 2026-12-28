import { Option, Schema } from 'effect'
import { shapes } from './shapes.js'

export const optionFields = shapes.optionField.schemas.map(o => {
  const some = [Option.some(0), Option.some({ x: 0 })].find(Schema.is(o))
  if (some === undefined) throw new Error('Add a present example for this Option Schema')
  return { o, some }
})
