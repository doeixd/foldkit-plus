/**
 * Which state paths a step changed (`Machine.stepObserved`).
 *
 * It lives apart from `transition.ts` because naming a write's way needs the
 * list, string and number evaluators. A page that only runs `Transition.step`
 * never reads the way of a write, so it must not load them.
 */
import { Option, Result } from 'effect'
import type * as Node from './node.js'
import * as Path from './path.js'
import {
  evaluateStep,
  type Refused,
  type StepResult,
  type SuppliedArgs,
  type Transition,
} from './transition.js'
import { Way, wayOf } from './transitionWay.js'

/** An observed change under a state path. A keyed field names the domain key, not a list index. */
export type ObservedWrite =
  | { readonly kind: 'path'; readonly path: ReadonlyArray<string> }
  | { readonly kind: 'membership'; readonly path: ReadonlyArray<string> }
  | {
      readonly kind: 'keyed-field'
      readonly path: ReadonlyArray<string>
      readonly key: { readonly field: string; readonly value: string | number | boolean }
      readonly field: string
    }

const readMember = (row: object, key: string): unknown =>
  Object.hasOwn(row, key) ? Path.readable((row as Record<string, unknown>)[key]) : undefined

/** A patch preserves element order, so each changed reference identifies the element it replaced. */
const observePatch = <State>(
  path: ReadonlyArray<string>,
  key: string,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  before: State,
  after: State,
): ReadonlyArray<ObservedWrite> => {
  const list = Path.make<State, unknown>(path)
  const previous = Path.readable(Option.getOrUndefined(Path.get(list, before)))
  const next = Path.readable(Option.getOrUndefined(Path.get(list, after)))
  const whole = [{ kind: 'path', path }] as const
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length)
    return whole
  const keys = new Set<string | number | boolean>()
  const changes: Array<ObservedWrite> = []
  for (let at = 0; at < previous.length; at++) {
    const prior: unknown = previous[at]
    const updated: unknown = next[at]
    if (Object.is(prior, updated)) continue
    if (
      typeof prior !== 'object' ||
      prior === null ||
      typeof updated !== 'object' ||
      updated === null
    )
      return whole
    const value = readMember(prior, key)
    if (
      (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') ||
      !Object.is(value, readMember(updated, key)) ||
      keys.has(value)
    )
      return whole
    keys.add(value)
    for (const [field] of fields) {
      if (
        Object.hasOwn(prior, field) !== Object.hasOwn(updated, field) ||
        !Object.is(readMember(prior, field), readMember(updated, field))
      ) {
        changes.push({ kind: 'keyed-field', path, key: { field: key, value }, field })
      }
    }
  }
  return changes.length === 0 ? whole : changes
}

const observeWrite = <State>(
  path: ReadonlyArray<string>,
  way: Way,
  before: State,
  after: State,
): ReadonlyArray<ObservedWrite> => {
  const subtree = (): ReadonlyArray<ObservedWrite> => [{ kind: 'path', path }]
  const membership = (): ReadonlyArray<ObservedWrite> => [{ kind: 'membership', path }]
  return Way.$match(way, {
    set: subtree,
    add: subtree,
    combine: subtree,
    append: membership,
    insert: membership,
    removeWhere: membership,
    patch: ({ key, set }) => observePatch(path, key, set, before, after),
    patchWhere: subtree,
    include: membership,
    exclude: membership,
    move: membership,
    replace: subtree,
    // One element changes, at a place the step computes: the list is the path written.
    setAt: subtree,
  })
}

/** Run one step and return the observed state writes when it succeeds. */
export const stepObserved = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<
  StepResult<State, Emit> & { readonly writes: ReadonlyArray<ObservedWrite> },
  Refused
> => {
  const writes: Array<ObservedWrite> = []
  return Result.map(
    evaluateStep(transition, state, input, args, (write, before, after) => {
      for (const change of observeWrite(write.target, wayOf(write), before, after))
        writes.push(change)
    }),
    result => ({ ...result, writes }),
  )
}
