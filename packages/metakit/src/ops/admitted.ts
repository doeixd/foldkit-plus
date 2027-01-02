/** The values no operation refuses for themselves, and the Schemas that admit only such values. */
import { SchemaAST } from 'effect'
import * as Node from '../node.js'
import { isHeldList, openedInTerm } from '../pathStore.js'
import { isPlainObject } from '../platform.js'
import { hasNul } from '../portable.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isText } from '../schemaAdmits.js'

/** A number within ±(2^53−1), past which arithmetic refuses an operand. */
export const isSafeNumber = (value: unknown): boolean =>
  typeof value === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER

/** A literal `isPortableRead` takes: not a refusal, no text holding a NUL, and not NaN. */
export const isPortableValue = (value: unknown): boolean =>
  !Node.isRefusal(value) && Node.refusedLiteral('eq.is', value) === undefined

const admittedInner = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !hasNul(value)
  if (value === null || value === undefined || typeof value !== 'object') return true
  if (Node.isRefusal(value)) return false
  if (seen.has(value)) return true
  seen.add(value)
  const unwrapped = openedInTerm(value)
  if (unwrapped !== value) return admittedInner(unwrapped, seen)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!admittedInner(value[i], seen)) return false
    }
    return true
  }
  if (isHeldList(value)) return value.toArray().every(item => admittedInner(item, seen))
  if (value instanceof Set) {
    for (const item of value) {
      if (!admittedInner(item, seen)) return false
    }
    return true
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (!admittedInner(value[key], seen)) return false
    }
    return true
  }
  return !Node.holdsNul([value])
}

/** A value no operation refuses for itself: not a refusal, no text holding a NUL, no NaN or infinity. */
export const admitted = (value: unknown): boolean => {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !hasNul(value)
  if (value === null || value === undefined || typeof value !== 'object') return true
  return admittedInner(value, new Set())
}

/** Every value of `ast`, null aside, is one `admitted` takes. */
export const admitsNoRefusable = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).every(
    member =>
      isFiniteNumber(member) ||
      SchemaAST.isBoolean(member) ||
      isText(member) ||
      (SchemaAST.isLiteral(member) && admitted(member.literal)),
  )
