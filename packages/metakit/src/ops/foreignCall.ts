/**
 * An implementation of a custom operation, as a table holds it: the author's
 * function beside the one way a call runs it (`call`), which checks the
 * operation, the arguments and the answer. Only a page that implements an
 * operation imports this module: a reader runs the entry it finds.
 */
import { parameterOf, validate } from '../operationParameter.js'
import { reading } from '../copyWalk.js'
import { type CallFrame, atRead, isFrame, readOf, runAdmitted } from '../foreignFrame.js'
import { Option, Result } from 'effect'
import { isEffectOption } from '../effectValue.js'
import { noteFault, type ForeignFault } from '../implementationTable.js'
import { toLogicalValue, wellFormed } from '../logicalDomain.js'
import { type Authentic, made } from '../made.js'
import * as Node from '../node.js'
import { isHeldList } from '../pathStore.js'
import { readBy, readWhole } from '../readBySchema.js'
import { openedFor } from '../openedFor.js'

import { listOf, descriptorOf, hasOwn, isArray, isPlainObject, ownKeys } from '../platform.js'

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
      : Result.isSuccess(validate(op.checkResult, value))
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
  frame?: CallFrame,
  asHeld = false,
): unknown => {
  const name = Node.foreignName(op)
  if (frame !== undefined && !isFrame(frame)) return Node.unmadePart(name, 'the call frame')
  if (op.args !== undefined && args.length !== op.args.length)
    return new Node.Refusal({
      at: op.id,
      reason: 'ill-typed',
      detail: `${name} expects ${op.args.length} arguments, got ${args.length}`,
    })
  const faulty = (fault: ForeignFault['fault'], refusal: Node.Refusal): Node.Refusal => {
    noteFault(implementations, op, fault)
    return refusal
  }
  /** The refusal of an answer no term may hold: the operation's own where its declaration admits the answer, and else a fault. */
  const unfit = (gave: unknown, refusal: Node.Refusal): Node.Refusal =>
    declares(op, gave) ? refusal : faulty('ill-typed', refusal)
  return Node.applying(op, args, values => {
    let prepared = values
    if (op.checkArgs !== undefined) {
      const shared = frame ?? atRead(reading())
      const args = listOf(values)
      for (let index = 0; index < op.checkArgs.length; index++) {
        const value = values[index]
        if (value === null) continue
        const checked = Result.flatMap(parameterOf(op.checkArgs[index]!).prepare, prepare =>
          prepare(value, shared),
        )
        if (Result.isFailure(checked)) {
          const error = checked.failure
          const printed =
            typeof value === 'object' || typeof value === 'function'
              ? ''
              : ' is ' + String(value) + ','
          return new Node.Refusal({
            reason: typeof error === 'string' ? 'ill-typed' : error.reason,
            at: op.id,
            detail: `${name}: argument ${index + 1}${printed} outside its Schema (${typeof error === 'string' ? error : error.detail})`,
          })
        }
        args[index] = checked.success
      }
      prepared = args
    }
    const invoke = () => {
      let gave: Option.Option<unknown> = Option.none()
      try {
        // The table it is evaluated with, which a derived operation runs its own body against.
        let result: unknown = entry.run(prepared, implementations)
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
        let validation: Result.Result<void, string> | undefined
        try {
          validation = op.checkResult === undefined ? undefined : validate(op.checkResult, result)
        } catch (error) {
          // unfit would ask the throwing result guard a second time.
          return faulty('ill-typed', Node.failed(op, error))
        }
        if (validation !== undefined && Result.isFailure(validation)) {
          return faulty(
            'ill-typed',
            new Node.Refusal({
              reason: 'ill-typed',
              at: op.id,
              detail: `${name}: the implementation gave ${String(result)}, outside its result Schema (${validation.failure})`,
            }),
          )
        }
        if (typeof result === 'string') result = wellFormed(result)
        if (op.result !== undefined && kindOfValue(result) === 'object') {
          // Equality tracks declared symbols on the reader's snapshot, including nested results.
          const shape = frame === undefined ? undefined : readOf(frame)?.reads?.shape
          const held = readBy(op.result.ast, result, shape)
          const read = openedFor(held)
          if (Node.isRefusal(read)) return unfit(result, read)
          if (Node.holdsNul([read])) return Node.unportable(op.id)
          return asHeld ? held : read
        }
        return Node.holdsNul([result]) ? Node.unportable(op.id) : Object.is(result, -0) ? 0 : result
      } catch (error) {
        const refusal = Node.failed(op, error)
        return Option.isSome(gave) ? unfit(gave.value, refusal) : faulty('threw', refusal)
      }
    }
    return runAdmitted(frame, invoke)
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
      frame?: CallFrame,
      asHeld?: boolean,
    ) => answer(entry, op, args, table, frame, asHeld),
    none: (op: Node.ForeignOp) => {
      const identity = op.claims?.identity?.value
      if (op.checkResult === undefined || identity === null) return identity
      return Result.getOrElse(
        Result.map(
          Result.flatMap(parameterOf(op.checkResult).prepare, prepare => prepare(identity)),
          held => (op.result === undefined ? held : readWhole(op.result.ast, held)),
        ),
        why =>
          Node.isRefusal(why)
            ? why
            : new Node.Refusal({
                reason: 'ill-typed',
                at: op.id,
                detail: `${Node.foreignName(op)}: its identity is outside its result Schema (${why})`,
              }),
      )
    },
  } as Node.ForeignImplementation)
  return entry
}
