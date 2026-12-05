/** The members of `Region`: where other Blocks are placed. */
import type { Content } from './content.js'
import type { Region } from './region.js'

const check = (accepted: ReadonlyArray<Content>): ReadonlyArray<Content> => {
  if (accepted.length === 0)
    throw new Error('Region: `accepts` names no Content, so nothing could be placed in it')
  return Object.freeze([...accepted])
}

const count = (value: number, what: string): number => {
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`Region.many: \`${what}\` must be a whole number of children, not ${value}`)
  return value
}

/** Exactly one child, or at most one when `optional`. */
export const one = (config: {
  readonly accepts: ReadonlyArray<Content>
  readonly optional?: boolean
}): Region =>
  Object.freeze({
    _tag: 'Region',
    cardinality: 'one',
    accepts: check(config.accepts),
    min: config.optional === true ? 0 : 1,
    max: 1,
  })

/** Any number of children, from `min` (default 0) to `max` (default no limit). */
export const many = (config: {
  readonly accepts: ReadonlyArray<Content>
  readonly min?: number
  readonly max?: number
}): Region => {
  const min = count(config.min ?? 0, 'min')
  const max = config.max === undefined ? Infinity : count(config.max, 'max')
  if (max < min) throw new Error(`Region.many: \`max\` (${max}) is below \`min\` (${min})`)
  return Object.freeze({
    _tag: 'Region',
    cardinality: 'many',
    accepts: check(config.accepts),
    min,
    max,
  })
}
