/** Copy only selected record fields. Preserve each held value as one unit of permission and replay. */
import { Option, type Schema } from 'effect'
import * as Path from '../path.js'
import { observedPlanOf, stepPlan } from '../transitionObservePlan.js'
import { isPlainRecord } from '../transitionObserveSchema.js'
import { minimizePaths } from './match.js'

export type Segments = ReadonlyArray<string>
export type Paths = ReadonlyArray<Segments>

/** Permission is literal. A star in a grant is a field name, never a wildcard. */
export const contains = (parent: Segments, child: Segments): boolean =>
  parent.length <= child.length && parent.every((part, i) => part === child[i])

export const storagePaths = (schema: Schema.Top, state: unknown) => {
  const root = observedPlanOf(schema)
  return (reads: Paths): Paths => {
    const paths: Array<Segments> = []
    for (const path of reads) {
      let value = state
      let plan = root
      let i = 0
      for (; i < path.length; i++) {
        const key = path[i]!
        if (key === Path.EVERY || Path.isHeldList(value) || !isPlainRecord(value)) break
        // The replay plan needs the discriminant even if only a member's field was read.
        if (plan?._tag === 'Variants') {
          if (plan.tag === Path.EVERY) break
          paths.push([...path.slice(0, i), plan.tag])
        }
        if (i === path.length - 1 || !Object.hasOwn(value, key)) {
          i = path.length
          break
        }
        plan = stepPlan(plan, value, key)
        value = value[key]
      }
      paths.push(path.slice(0, i))
    }
    return minimizePaths(paths)
  }
}

/** The caller has widened the paths to storage units and authorized every one. */
export const project = (state: unknown, paths: Paths): unknown => {
  if (paths.some(path => path.length === 0)) return state
  const children = new Map<string, Array<Segments>>()
  for (const path of paths) {
    const [field, ...tail] = path
    const rest = children.get(field!) ?? []
    rest.push(tail)
    children.set(field!, rest)
  }
  const fields: Array<readonly [string, unknown]> = []
  for (const [key, rest] of children) {
    if (isPlainRecord(state) && Object.hasOwn(state, key))
      fields.push([key, project(state[key], rest)])
  }
  return Object.fromEntries(fields)
}
