import { Formatter } from 'effect'
import { isPlainObject } from './platform.js'
import { sameBag, sameStored } from './storedSame.js'

export interface Outcome {
  readonly state: unknown
  readonly emitted: ReadonlyArray<unknown>
  readonly refused: ReadonlyArray<unknown>
}

export const show = (value: unknown): string => {
  const text = Object.is(value, -0) ? '-0' : Formatter.format(value)
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

const field = (state: object, key: PropertyKey) =>
  Object.hasOwn(state, key) ? show(Reflect.get(state, key)) : '<missing>'

export const differences = (forward: Outcome, backward: Outcome): string => {
  const [x, y] = [forward.state, backward.state]
  const fields: Array<string> = []
  if (isPlainObject(x) && isPlainObject(y)) {
    for (const key of new Set([...Reflect.ownKeys(x), ...Reflect.ownKeys(y)])) {
      if (
        !Object.hasOwn(x, key) ||
        !Object.hasOwn(y, key) ||
        !sameStored(Reflect.get(x, key), Reflect.get(y, key))
      ) {
        fields.push(`${String(key)} (${field(x, key)} or ${field(y, key)})`)
      }
    }
  } else if (!sameStored(x, y)) fields.push('the state')
  // Emissions and refused messages are unordered, with multiplicity: two steps leave a handful
  // of each, so pairwise matching is cheap.
  if (!sameBag(forward.emitted, backward.emitted)) fields.push('the records emitted')
  if (!sameBag(forward.refused, backward.refused)) fields.push('which step was refused')
  return fields.join(', ')
}
