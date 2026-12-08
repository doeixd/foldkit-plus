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
import { readHeld } from '../nodeText.js'
import { readable } from '../path.js'
import { isHeldList, rowAtSegment } from '../pathStore.js'
import { applyForeign } from './foreignCall.js'
import { formatValue } from './format.js'

export const normalizeRead = (value: unknown): unknown => (Object.is(value, -0) ? 0 : value)

/** The value at `segments`: null where a step is absent, and held values (`Option`, `Set`) read through the single boundary. */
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
  return readHeld(current)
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

type CallAwareOp = Node.Op & {
  readonly evaluateCall?: (
    values: ReadonlyArray<unknown>,
    args: ReadonlyArray<Node.Node>,
  ) => unknown
}

/** Apply `op` to evaluated `values`, handing `args` nodes to Schema-aware list builders (`arr.with`, `arr.append`). */
export const applyCallOp = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
): unknown => {
  const withNodes = (op as CallAwareOp).evaluateCall
  return withNodes !== undefined
    ? Node.applying(op, values, checked => withNodes(checked, args))
    : Node.apply(op, values)
}

/**
 * The version of what `evalNode` gives for a term: bump it where a change to
 * evaluation could change an outcome (a value, a null or a refusal's reason),
 * so a stored proof about outcomes is not served for the new evaluator.
 */
export const EVALUATION_VERSION = 1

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
    Lit: ({ value }) => (value === undefined ? null : normalizeRead(value)),
    Path: ({ segments, bound }) =>
      readSegments(bound === undefined ? env : Node.element(env, bound), segments),
    Call: ({ op, args }) => {
      const values = args.map(arg => evalNode(arg, env, foreign))
      return Node.isForeign(op) ? applyForeign(op, values, foreign) : applyCallOp(op, values, args)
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
      const value = run(env, foreign, (body, at) => evalNode(body, at, foreign))
      return value === undefined ? null : normalizeRead(value)
    },
    Rows: rows => {
      const unknown = Node.unknownFold(rows)
      if (Option.isSome(unknown)) return unknown.value
      const result = rows.fold.evaluate(
        rows,
        evalNode(Node.rowsSource(rows.over), env, foreign),
        env,
        (node, each) => evalNode(node, each, foreign),
        foreign,
      )
      return rows.fold.id === 'find' && Option.isNone(rows.value) && !Node.isRefusal(result)
        ? readHeld(result)
        : result
    },
  })
