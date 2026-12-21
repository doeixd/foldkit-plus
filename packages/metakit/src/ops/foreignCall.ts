/**
 * What a call of a custom operation answers for argument values, as
 * `Node.applying` says for a core one: every reader that meets one (the
 * evaluator, the judge, partial evaluation, the `reduce` fold, the claim
 * attester) applies it through this, so they agree on its refusals. The
 * implementation is passed in, never imported.
 */
import { Option } from 'effect'
import { foreignEntry } from '../copyWalk.js'
import * as Node from '../node.js'
import { isHeldList } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { descriptorOf, hasOwn } from '../platform.js'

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
  const items = isHeldList(value) ? value.toArray() : value
  if (items instanceof Set || Array.isArray(items)) {
    for (const item of items) {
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

const plainBindings = new WeakMap<Node.ForeignImplementation, Node.ForeignOp>() // state: each unbound plain-record entry's first operation, so a second operation of the same id@version is refused; dies with the entry.

const descriptorDifference = (bound: Node.ForeignOp, op: Node.ForeignOp): Option.Option<string> => {
  if (op === bound) return Option.none()
  if (op.id !== bound.id || op.version !== bound.version) {
    return Option.some(`it is ${Node.foreignName(op)}, not ${Node.foreignName(bound)}`)
  }
  if (bound.args === undefined || bound.result === undefined) {
    return op.args === undefined &&
      op.result === undefined &&
      op.returns === bound.returns &&
      op.nulls === bound.nulls &&
      op.definition === bound.definition
      ? Option.none()
      : Option.some('its signature differs')
  }
  if (op.args === undefined || op.result === undefined) {
    return Option.some('it declares no Schemas')
  }
  if (op.args.length !== bound.args.length) {
    return Option.some(`it takes ${op.args.length} arguments, not ${bound.args.length}`)
  }
  const arg = op.args.findIndex((s, i) => s !== bound.args![i] && s.ast !== bound.args![i]!.ast)
  if (arg !== -1) return Option.some(`argument ${arg + 1} is another Schema`)
  if (op.result !== bound.result && op.result.ast !== bound.result.ast) {
    return Option.some('its result is another Schema')
  }
  if (op.nulls !== bound.nulls) return Option.some('its null rule differs')
  if (op.definition !== bound.definition) return Option.some('its definition differs')
  return Option.none()
}

const plainMismatch = (
  implementation: Node.ForeignImplementation,
  op: Node.ForeignOp,
): Option.Option<string> => {
  const bound = plainBindings.get(implementation)
  if (bound === undefined) {
    plainBindings.set(implementation, op)
    return Option.none()
  }
  return descriptorDifference(bound, op)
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
  // Refusals always propagate before implementation lookup and argument Schema checks, even for `nulls: 'own'`.
  const refused = args.find(Node.isRefusal)
  if (refused !== undefined) return refused
  const name = Node.foreignName(op)
  const implementation = foreignEntry(implementations, name)
  if (implementation === undefined) return Node.unsupported(op)
  let mismatchDescriptor: PropertyDescriptor | undefined
  try {
    mismatchDescriptor = descriptorOf(implementation, 'mismatch')
  } catch {
    return Node.unsupported(op)
  }
  let mismatchFn: ((op: Node.ForeignOp) => Option.Option<string>) | undefined
  if (mismatchDescriptor !== undefined) {
    if (!hasOwn(mismatchDescriptor, 'value')) return Node.unsupported(op)
    if (mismatchDescriptor.value !== undefined) {
      if (typeof mismatchDescriptor.value !== 'function') return Node.unsupported(op)
      mismatchFn = mismatchDescriptor.value as (op: Node.ForeignOp) => Option.Option<string>
    }
  }
  const mismatch = mismatchFn !== undefined ? mismatchFn(op) : plainMismatch(implementation, op)
  if (Option.isSome(mismatch)) {
    return Node.unsupported(
      op,
      `the implementation given under this name was bound to another operation of it (${mismatch.value})`,
    )
  }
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
    return Node.holdsNul([result]) ? Node.unportable(op.id) : Object.is(result, -0) ? 0 : result
  })
}
