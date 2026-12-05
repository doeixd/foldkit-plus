/**
 * Concrete evaluation of a `Node` against a complete environment.
 *
 * Null-strict, as SQL is: an absent key reads as null, an operator over a null
 * operand gives null unless it says otherwise (`Node.Op.nulls`), and a
 * condition that is null chooses neither branch. The result is a value, null,
 * or a `Node.Refusal`. Uses each `Call`'s embedded `op.evaluate` directly, so
 * evaluating an expression never pulls unused operators into a bundle.
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { readable } from '../path.js'
import { isHeldList, rowAtSegment } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { formatValue } from './format.js'

export const normalizeRead = (value: unknown): unknown => (Object.is(value, -0) ? 0 : value)

/** The value at `segments`: null where a step is absent, and an `Option` read as its value or null. */
export const readSegments = (env: unknown, segments: ReadonlyArray<string>): unknown => {
  let current: unknown = env
  for (const segment of segments) {
    current = readable(current)
    if (isHeldList(current)) {
      current = Option.getOrNull(rowAtSegment(current, segment))
      continue
    }
    if (
      current === null ||
      current === undefined ||
      typeof current !== 'object' ||
      !Object.hasOwn(current, segment)
    ) {
      return null
    }
    current = (current as Record<string, unknown>)[segment]
  }
  current = readable(current)
  return current === undefined ? null : normalizeRead(current)
}

/** Keep the NUL screen for arrays whose elements refer back to them. */
const matchHoldsNul = (target: unknown): boolean => {
  if (!Array.isArray(target)) return Node.holdsNul([target])
  const pending: Array<unknown> = [target]
  const seen = new Set<ReadonlyArray<unknown>>()
  while (pending.length > 0) {
    const value = pending.pop()
    if (!Array.isArray(value)) {
      if (Node.holdsNul([value])) return true
      continue
    }
    if (seen.has(value)) continue
    seen.add(value)
    for (const item of value) pending.push(item)
  }
  return false
}

/**
 * The branch of `match` that `target` takes: null where there is no fallback
 * and the target is null, a refusal where the target is text holding a NUL
 * or no case names it.
 */
export const matchArm = (
  match: Node.Match,
  target: unknown,
): { readonly arm: Node.Node } | { readonly value: null | Node.Refusal } => {
  if (Node.isRefusal(target)) return { value: target }
  if (matchHoldsNul(target)) return { value: Node.unportable('match') }
  const held = Node.textIdentity(target)
  for (const [value, arm] of match.cases) {
    if (held === Node.wellFormed(value)) return { arm }
  }
  if (Option.isSome(match.otherwise)) return { arm: match.otherwise.value }
  if (target === null) return { value: null }
  return {
    value: new Node.Refusal({
      reason: 'unmatched',
      at: 'match',
      detail: `no case names ${formatValue(target)}`,
    }),
  }
}

/** The branch of `node` a condition's value takes, as `matchArm` gives a match's. */
export const ifArm = (
  node: Node.If,
  cond: unknown,
): { readonly arm: Node.Node } | { readonly value: null | Node.Refusal } => {
  if (cond === true) return { arm: node.then }
  if (cond === false) return { arm: node.otherwise }
  if (cond === null || Node.isRefusal(cond)) return { value: cond }
  return { value: Node.illTyped('if', 'a boolean', cond) }
}

export type { ForeignImplementation, ForeignImplementations } from '../node.js'

const none: Node.ForeignImplementations = {}

const kindOfValue = (value: unknown): Node.ForeignOp['returns'] | 'other' =>
  typeof value === 'number'
    ? 'number'
    : typeof value === 'boolean'
      ? 'boolean'
      : typeof value === 'string'
        ? 'text'
        : isPlainObject(value)
          ? 'object'
          : 'other'

const firstNonFinite = (value: unknown, seen: Set<object>): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : value
  if (value === null || typeof value !== 'object') return undefined
  if (seen.has(value)) return undefined
  seen.add(value)
  if (Option.isOption(value))
    return Option.isSome(value) ? firstNonFinite(value.value, seen) : undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const bad = firstNonFinite(item, seen)
      if (bad !== undefined) return bad
    }
    return undefined
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const bad = firstNonFinite(value[key], seen)
      if (bad !== undefined) return bad
    }
  }
  return undefined
}

/**
 * A foreign call over argument values: refused where no implementation of
 * its id and version is given (`unsupported`), where the one given throws
 * (`failed`), and where it answers with a value not of the kind it declares,
 * a number that is not finite, or a NUL.
 */
export const applyForeign = (
  op: Node.ForeignOp,
  args: ReadonlyArray<unknown>,
  implementations: Node.ForeignImplementations,
): unknown => {
  const name = Node.foreignName(op)
  const implementation = Object.hasOwn(implementations, name) ? implementations[name] : undefined
  if (implementation === undefined) return Node.unsupported(op)
  // Refusals always propagate before argument Schema checks, even for `nulls: 'own'`.
  const refused = args.find(Node.isRefusal)
  if (refused !== undefined) return refused
  return Node.applying(op, args, values => {
    if (op.checkArgs !== undefined) {
      for (let index = 0; index < op.checkArgs.length; index++) {
        const value = values[index]
        const guard = op.checkArgs[index]!
        if (value === null) continue
        if (!guard.is(value)) {
          return new Node.Refusal({
            reason: 'ill-typed',
            at: op.id,
            detail: `${name}: argument ${index + 1} is ${String(value)}, outside its Schema (${guard.issue(value)})`,
          })
        }
      }
    }
    let result: unknown
    try {
      // The table it is evaluated with, which a derived operation runs its own body against.
      result = implementation.run(values, implementations)
    } catch (error) {
      return Node.failed(op, error)
    }
    if (result === null || result === undefined) return null
    if (Node.isRefusal(result)) return result
    if (kindOfValue(result) !== op.returns) return Node.illTyped(op.id, `a ${op.returns}`, result)
    if (typeof result === 'number' && !Number.isFinite(result)) {
      return new Node.Refusal({ reason: 'non-finite', at: op.id, detail: `gave ${result}` })
    }
    if (op.returns === 'object') {
      const bad = firstNonFinite(result, new Set())
      if (bad !== undefined) {
        return new Node.Refusal({ reason: 'non-finite', at: op.id, detail: `gave ${bad}` })
      }
    }
    if (op.checkResult !== undefined && !op.checkResult.is(result)) {
      return new Node.Refusal({
        reason: 'ill-typed',
        at: op.id,
        detail: `${name}: the implementation gave ${String(result)}, outside its result Schema (${op.checkResult.issue(result)})`,
      })
    }
    return Node.holdsNul([result]) ? Node.unportable(op.id) : result
  })
}

/**
 * Evaluate `node` against a concrete `env`: a value, null, or a
 * `Node.Refusal`. A foreign call runs the implementation `foreign` gives.
 */
export const evalNode = (
  node: Node.Node,
  env: unknown,
  foreign: Node.ForeignImplementations = none,
): unknown =>
  Node.$match(node, {
    Lit: ({ value }) => (value === undefined ? null : value),
    Path: ({ segments, bound }) =>
      readSegments(bound === undefined ? env : Node.element(env, bound), segments),
    Call: ({ op, args }) => {
      const values = args.map(arg => evalNode(arg, env, foreign))
      return Node.isForeign(op) ? applyForeign(op, values, foreign) : Node.apply(op, values)
    },
    If: node => {
      const taken = ifArm(node, evalNode(node.cond, env, foreign))
      return 'arm' in taken ? evalNode(taken.arm, env, foreign) : taken.value
    },
    Match: node => {
      const taken = matchArm(node, evalNode(node.on, env, foreign))
      return 'arm' in taken ? evalNode(taken.arm, env, foreign) : taken.value
    },
    Opaque: ({ run }) => {
      const value = run(env, foreign)
      return value === undefined ? null : value
    },
    Rows: rows =>
      rows.fold.evaluate(
        rows,
        evalNode(Node.rowsSource(rows.over), env, foreign),
        env,
        (node, each) => evalNode(node, each, foreign),
        foreign,
      ),
  })
