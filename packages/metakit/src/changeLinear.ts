/**
 * Integer terms as linear forms: `a - x + b + x` and `a + b` are both
 * `1·a + 1·b + 0`, so a transfer between two fields leaves their total as it
 * was. A form is evidence a reader recomputes; it says nothing of a term
 * whose intermediate may leave the safe range, which the caller proves apart.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import * as Path from './path.js'

/** `constant + Σ coefficient · read`, each read an environment path, ordered by its text. */
export interface LinearForm {
  readonly constant: number
  readonly terms: ReadonlyArray<readonly [read: ReadonlyArray<string>, coefficient: number]>
}

const join = (
  a: Map<string, readonly [ReadonlyArray<string>, number]>,
  b: Map<string, readonly [ReadonlyArray<string>, number]>,
  scale: number,
) => {
  const out = new Map(a)
  for (const [key, [read, coefficient]] of b) {
    const sum = (out.get(key)?.[1] ?? 0) + scale * coefficient
    if (!Number.isSafeInteger(sum)) return undefined
    if (sum === 0) out.delete(key)
    else out.set(key, [read, sum])
  }
  return out
}

interface Open {
  readonly constant: number
  readonly terms: Map<string, readonly [ReadonlyArray<string>, number]>
}

const scaled = (form: Open, by: number): Open | undefined => {
  const constant = form.constant * by
  const terms = join(new Map(), form.terms, by)
  return Number.isSafeInteger(constant) && terms !== undefined ? { constant, terms } : undefined
}

const added = (a: Open, b: Open, sign: 1 | -1): Open | undefined => {
  const constant = a.constant + sign * b.constant
  const terms = join(a.terms, b.terms, sign)
  return Number.isSafeInteger(constant) && terms !== undefined ? { constant, terms } : undefined
}

const formOf = (node: Node.Node): Open | undefined => {
  if (Node.$is('Lit')(node))
    return typeof node.value === 'number' && Number.isSafeInteger(node.value)
      ? { constant: node.value === 0 ? 0 : node.value, terms: new Map() }
      : undefined
  if (Node.$is('Path')(node))
    return node.bound === undefined
      ? {
          constant: 0,
          terms: new Map([[JSON.stringify(node.segments), [node.segments, 1] as const]]),
        }
      : undefined
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return undefined
  const [left, right] = node.args.map(formOf)
  switch (node.op.id) {
    case 'num.add':
      return left && right && added(left, right, 1)
    case 'num.sub':
      return left && right && added(left, right, -1)
    case 'num.neg':
      return left && scaled(left, -1)
    case 'num.mul':
      // Linear only where one side is a constant.
      if (left !== undefined && left.terms.size === 0 && right !== undefined)
        return scaled(right, left.constant)
      if (right !== undefined && right.terms.size === 0 && left !== undefined)
        return scaled(left, right.constant)
      return undefined
    default:
      return undefined
  }
}

/** The linear form of an integer term over the environment's paths, or none where it is not one. */
export const linearForm = (node: Node.Node): Option.Option<LinearForm> =>
  Option.map(Option.fromUndefinedOr(formOf(node)), ({ constant, terms }) => ({
    constant,
    terms: Array.from(terms.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, term]) => term),
  }))

/** Whether two forms are one: the same constant and the same coefficient for each read. */
export const sameForm = (a: LinearForm, b: LinearForm): boolean =>
  a.constant === b.constant &&
  a.terms.length === b.terms.length &&
  a.terms.every(
    ([read, coefficient], at) =>
      coefficient === b.terms[at]![1] && Path.format(read) === Path.format(b.terms[at]![0]),
  )
