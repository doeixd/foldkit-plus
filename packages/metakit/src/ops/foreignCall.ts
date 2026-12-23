/**
 * An implementation of a custom operation, as a table holds it: the author's
 * function beside the one way a call runs it (`call`), which checks the
 * operation, the arguments and the answer. Only a page that implements an
 * operation imports this module: a reader runs the entry it finds.
 */
import { Option } from 'effect'
import { isEffectOption } from '../effectValue.js'
import { toLogicalValue, wellFormed } from '../logicalDomain.js'
import { type Authentic, made } from '../made.js'
import * as Node from '../node.js'
import { isHeldList } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { descriptorOf, freeze, hasOwn, isArray, ownKeys } from '../platform.js'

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

const readOwnData = (owner: object, key: PropertyKey): { readonly value: unknown } | undefined => {
  const desc = descriptorOf(owner, key)
  if (desc === undefined) return undefined
  if (!hasOwn(desc, 'value')) throw new TypeError('accessor property in foreign result')
  return { value: desc.value }
}

const firstNonFinite = (value: unknown, seen: Set<object>): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : value
  if (value === null || typeof value !== 'object') return undefined
  if (seen.has(value)) return undefined
  seen.add(value)
  if (isEffectOption(value)) {
    const held = readOwnData(value, 'value')
    return Option.isSome(value) && held !== undefined ? firstNonFinite(held.value, seen) : undefined
  }
  const items = isHeldList(value) ? value.toArray() : value
  if (isArray(items)) {
    for (let at = 0; at < items.length; at++) {
      const read = readOwnData(items, `${at}`)
      if (read === undefined) continue
      const bad = firstNonFinite(read.value, seen)
      if (bad !== undefined) return bad
    }
    return undefined
  }
  if (items instanceof Set) {
    for (const item of items) {
      const bad = firstNonFinite(item, seen)
      if (bad !== undefined) return bad
    }
    return undefined
  }
  if (isPlainObject(value)) {
    const keys = ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const read = readOwnData(value, keys[at]!)
      if (read === undefined) continue
      const bad = firstNonFinite(read.value, seen)
      if (bad !== undefined) return bad
    }
  }
  return undefined
}

/**
 * What a call of `op` over argument values gives through `entry`: refused
 * where the entry was bound to another operation of its id and version
 * (`unsupported`), where it throws (`failed`), and where it answers with a
 * value not of the kind it declares, a number that is not finite, or a NUL.
 */
const answer = (
  entry: Node.ForeignImplementation,
  op: Authentic<Node.ForeignOp>,
  args: ReadonlyArray<unknown>,
  implementations: Node.ForeignImplementations,
): unknown => {
  const name = Node.foreignName(op)
  const other = entry.mismatch(op)
  if (Option.isSome(other)) {
    return Node.unsupported(
      op,
      `the implementation given under this name was bound to another operation of it (${other.value})`,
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
    try {
      // The table it is evaluated with, which a derived operation runs its own body against.
      let result: unknown = entry.run(values, implementations)
      if (result === null || result === undefined) return null
      if (Node.isRefusal(result)) return result
      if (op.result === undefined) {
        result = toLogicalValue(result, op.id)
        if (result === null || Node.isRefusal(result)) return result
      }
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
      if (typeof result === 'string') result = wellFormed(result)
      return Node.holdsNul([result]) ? Node.unportable(op.id) : Object.is(result, -0) ? 0 : result
    } catch (error) {
      return Node.failed(op, error)
    }
  })
}

/** The entry that runs `run` for calls of the operation `mismatch` finds no difference from, frozen and recorded as one this copy made. */
export const implementationOf = (
  run: Node.ForeignImplementation['run'],
  mismatch: Node.ForeignImplementation['mismatch'],
): Node.ForeignImplementation => {
  // cast: this is the one place an entry is made, and the record says so.
  const entry: Node.ForeignImplementation = made(
    'implementation',
    freeze({
      run,
      mismatch,
      call: (
        op: Authentic<Node.ForeignOp>,
        args: ReadonlyArray<unknown>,
        table: Authentic<Node.ForeignImplementations>,
      ) => answer(entry, op, args, table),
    }) as Node.ForeignImplementation,
  )
  return entry
}
