/**
 * An implementation of a custom operation, as a table holds it: the author's
 * function beside the one way a call runs it (`call`), which checks the
 * operation, the arguments and the answer. Only a page that implements an
 * operation imports this module: a reader runs the entry it finds.
 */
import { Option } from 'effect'
import { isEffectOption } from '../effectValue.js'
import { noteFault, type ForeignFault } from '../implementationTable.js'
import { toLogicalValue, wellFormed } from '../logicalDomain.js'
import { type Authentic, made } from '../made.js'
import * as Node from '../node.js'
import { isHeldList } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { descriptorOf, hasOwn, isArray, ownKeys } from '../platform.js'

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

/** Whether `value` is one `op` says it answers with: by its result Schema, or by its kind where it has none. One that throws when it is read is not. */
const declares = (op: Node.ForeignOp, value: unknown): boolean => {
  try {
    return op.checkResult === undefined
      ? kindOfValue(value) === op.returns
      : op.checkResult.is(value)
  } catch {
    return false
  }
}

/**
 * What a call of `op` over argument values gives through `entry`, which is
 * bound to it: refused where it throws (`failed`), and where it answers with
 * a value not of the kind it declares, a number that is not finite, or a NUL.
 * What is the implementation's fault and no answer of the operation's is
 * noted (`noteFault`); a refusal the implementation returns is its answer.
 */
const answer = (
  entry: Node.ForeignImplementation,
  op: Authentic<Node.ForeignOp>,
  args: ReadonlyArray<unknown>,
  implementations: Node.ForeignImplementations,
): unknown => {
  const name = Node.foreignName(op)
  const faulty = (fault: ForeignFault['fault'], refusal: Node.Refusal): Node.Refusal => {
    noteFault(implementations, op, fault)
    return refusal
  }
  /** The refusal of an answer no term may hold: the operation's own where its declaration admits the answer, and else a fault. */
  const unfit = (gave: unknown, refusal: Node.Refusal): Node.Refusal =>
    declares(op, gave) ? refusal : faulty('ill-typed', refusal)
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
    let gave: Option.Option<unknown> = Option.none()
    try {
      // The table it is evaluated with, which a derived operation runs its own body against.
      let result: unknown = entry.run(values, implementations)
      gave = Option.some(result)
      if (result === null || result === undefined) return null
      if (Node.isRefusal(result)) return result
      if (op.result === undefined) {
        result = toLogicalValue(result, op.id)
        if (Node.isRefusal(result)) return faulty('ill-typed', result)
        if (result === null) return result
      }
      if (kindOfValue(result) !== op.returns) {
        return unfit(result, Node.illTyped(op.id, `a ${op.returns}`, result))
      }
      const notFinite = (number: number) =>
        unfit(
          result,
          new Node.Refusal({ reason: 'non-finite', at: op.id, detail: `gave ${number}` }),
        )
      if (typeof result === 'number' && !Number.isFinite(result)) return notFinite(result)
      if (op.returns === 'object') {
        const bad = firstNonFinite(result, new Set())
        if (bad !== undefined) return notFinite(bad)
      }
      if (op.checkResult !== undefined && !op.checkResult.is(result)) {
        return faulty(
          'ill-typed',
          new Node.Refusal({
            reason: 'ill-typed',
            at: op.id,
            detail: `${name}: the implementation gave ${String(result)}, outside its result Schema (${op.checkResult.issue(result)})`,
          }),
        )
      }
      if (typeof result === 'string') result = wellFormed(result)
      return Node.holdsNul([result]) ? Node.unportable(op.id) : Object.is(result, -0) ? 0 : result
    } catch (error) {
      const refusal = Node.failed(op, error)
      return Option.isSome(gave) ? unfit(gave.value, refusal) : faulty('threw', refusal)
    }
  })
}

/** The entry that runs `run` for calls of the operation `mismatch` finds no difference from, frozen and recorded as one this copy made. */
export const implementationOf = (
  run: Node.ForeignImplementation['run'],
  mismatch: Node.ForeignImplementation['mismatch'],
): Node.ForeignImplementation => {
  // cast: this is the one place an entry is made, and the record says so.
  const entry: Node.ForeignImplementation = made('implementation', {
    run,
    mismatch,
    misbound: (op: Node.ForeignOp, table: Node.ForeignImplementations) => {
      const other = entry.mismatch(op)
      if (Option.isNone(other)) return undefined
      noteFault(table, op, 'missing')
      return Node.unsupported(
        op,
        `the implementation given under this name was bound to another operation of it (${other.value})`,
      )
    },
    call: (
      op: Authentic<Node.ForeignOp>,
      args: ReadonlyArray<unknown>,
      table: Authentic<Node.ForeignImplementations>,
    ) => answer(entry, op, args, table),
  } as Node.ForeignImplementation)
  return entry
}
