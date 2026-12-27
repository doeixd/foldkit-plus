/**
 * The copy of a row that is plain data all through: records and lists holding scalars, records and
 * lists, at places whose Schema declares no class or built-in. It makes what the walk
 * (`copyWalk.ts`) makes of such a row, without what the walk keeps to name a refusal or to take any
 * other value. Of everything else it says nothing: the walk is asked, and answers.
 */
import type { SchemaAST } from 'effect'
import { arrayLayout } from './arrayLayout.js'
import { dateTimeId, decimalId } from './stateCopyDecimal.js'
import { directShape } from './plainOption.js'
import {
  append,
  arrayProto,
  create,
  descriptorOf,
  freeze,
  hasOwn,
  isArray,
  objectProto,
  ownKeys,
  protoOf,
  put,
} from './platform.js'
import { fieldsAt, unownedAt } from './stateCopyFields.js'
import { elementAt } from './stateCopyForms.js'
import { isScalar, made, mark, priorAt } from './stateCopyMarks.js'
import { declarationsOf, type Nodes, rootOf } from './stateCopyNodes.js'

// A value deeper than this, or one that holds itself, is the walk's to answer.
const DEEP = 32

const frozen = <A extends object>(out: A): A => {
  freeze(out)
  mark(out, true)
  return out
}

const listCopy = (nodes: Nodes, value: object, depth: number): object | undefined => {
  if (!isArray(value)) return undefined
  const layout = arrayLayout(value, directShape)
  if (layout === undefined || layout.extra !== undefined) return undefined
  const { length } = layout
  const out: Array<unknown> = []
  for (let at = 0; at < length; at++) {
    const found = descriptorOf(value, at)
    if (found === undefined || !hasOwn(found, 'value') || found.enumerable !== true)
      return undefined
    let part: unknown = found.value
    if (!isScalar(part)) {
      part = visit(elementAt(nodes, at, length), part as object, depth + 1)
      if (part === undefined) return undefined
    }
    append(out, part)
  }
  return frozen(out)
}

const recordCopy = (
  nodes: Nodes,
  value: object,
  proto: object | null,
  depth: number,
): object | undefined => {
  const out: object = proto === null ? create(null) : {}
  const fieldOf = fieldsAt(nodes)
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const found = descriptorOf(value, key)
    if (found === undefined || !hasOwn(found, 'value') || found.enumerable !== true)
      return undefined
    let part: unknown = found.value
    if (!isScalar(part)) {
      part = visit(fieldOf(key).guide, part as object, depth + 1)
      if (part === undefined) return undefined
    }
    put(out, key, part)
  }
  return unownedAt(nodes, out) === undefined ? frozen(out) : undefined
}

const visit = (nodes: Nodes, value: object, depth: number): object | undefined => {
  if (made.has(value)) return value
  if (depth === DEEP || declarationsOf(nodes).length !== 0) return undefined
  const proto: object | null = protoOf(value)
  if (proto === arrayProto) return listCopy(nodes, value, depth)
  if ((proto !== objectProto && proto !== null) || isArray(value)) return undefined
  return recordCopy(nodes, value, proto, depth)
}

/** A prototype a caller has marked as a `BigDecimal`'s or a `DateTime`'s: the walk reads by it. */
const marked = (proto: object): boolean =>
  priorAt(proto, decimalId) !== undefined || priorAt(proto, dateTimeId) !== undefined

/** The copy of `value`, declared by `ast`, where it is plain data all through; undefined where the walk must be asked. */
export const plainCopy = (ast: SchemaAST.AST, value: object): object | undefined => {
  // A row of ours, the usual case in a program that hands our answers back, is taken as it is.
  if (made.has(value)) return value
  if (marked(objectProto) || marked(arrayProto)) return undefined
  try {
    return visit(rootOf(ast), value, 0)
  } catch {
    return undefined
  }
}
