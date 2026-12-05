/** The members of `when`: Conditions to store, `Composition.when.eq('audience', 'member')`. */
import type { Condition } from './condition.js'

export const eq = (key: string, value: string | number | boolean): Condition => ({
  eq: [key, value],
})
export const isNull = (key: string): Condition => ({ isNull: key })
export const isNotNull = (key: string): Condition => ({ isNotNull: key })
export const contains = (key: string, text: string): Condition => ({ contains: [key, text] })
