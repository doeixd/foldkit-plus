/**
 * A Schema MetaKit is given is frozen when it takes it: every AST node its
 * AST reaches, their `checks` and each filter, annotations, encoding links
 * and their transformations and getters, contexts, property and index
 * signatures, and the plain objects and arrays they hold. A check trusts
 * what passed it, so the check must stay the one that passed it: code that
 * runs during a check (a proxy's trap) can no longer replace a filter's
 * `run` or a node's `checks`. Effect keeps an AST as an immutable value and
 * caches what it derives in `WeakMap`s keyed by the node, never on it, so
 * a frozen Schema decodes, encodes and is read as before
 * (`test/written-isolation-247.test.ts`). A function is neither frozen nor
 * walked: a class a declaration names stays the program's.
 */
import { Option, Pipeable, SchemaAST, SchemaTransformation } from 'effect'
import { isEffectAst } from './effectValue.js'
import {
  freeze,
  hasOwn,
  isArray,
  marks,
  objectProto,
  ownKeys,
  protoOf,
  descriptorOf,
} from './platform.js'
import type { Node } from './node.js'

/** The prototypes of the parts of a Schema or a term that are no AST node, each read at load. */
const parts: ReadonlyArray<unknown> = [
  objectProto,
  null,
  SchemaAST.Filter.prototype,
  SchemaAST.FilterGroup.prototype,
  SchemaAST.Link.prototype,
  SchemaAST.Context.prototype,
  SchemaAST.PropertySignature.prototype,
  SchemaAST.IndexSignature.prototype,
  SchemaTransformation.Middleware.prototype,
  SchemaTransformation.Transformation.prototype,
  // A getter is a plain record over this prototype.
  Pipeable.Prototype,
  // A term's node holds its Schema, and what it may leave out, in an `Option`.
  protoOf(Option.none()),
  protoOf(Option.some(null)),
]

const done = marks() // state: the objects frozen and walked, each once; each dies with its object

/** Whether `value` is a part of a Schema or a term this freezes. */
const isPart = (value: object): boolean => {
  if (isArray(value) || isEffectAst(value)) return true
  const proto: unknown = protoOf(value)
  for (let at = 0; at < parts.length; at++) if (parts[at] === proto) return true
  return false
}

const walk = (value: unknown): void => {
  if (typeof value !== 'object' || value === null || done.has(value) || !isPart(value)) return
  done.add(value)
  freeze(value)
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const descriptor = descriptorOf(value, keys[at]!)
    if (descriptor !== undefined && hasOwn(descriptor, 'value')) walk(descriptor.value)
  }
  // A suspended node's body is reached through its thunk, which Effect memoizes in a closure.
  if (isEffectAst(value)) {
    if (SchemaAST.isSuspend(value)) walk(value.thunk())
    walk(SchemaAST.toType(value))
  }
}

/**
 * `schema`, its AST graph frozen, and the type side a check reads
 * (`SchemaAST.toType`, which Effect derives once per node); given back so a
 * definition freezes where it reads.
 */
export const frozen = <S extends { readonly ast: SchemaAST.AST }>(schema: S): S => {
  walk(schema.ast)
  return schema
}

/**
 * `node`, frozen with all it reaches: the nodes, literals and operator
 * descriptors of its term, and the Schemas its paths carry. What was checked
 * of a term by its identity then stays what is evaluated.
 */
export const frozenTerm = <N extends Node>(node: N): N => {
  walk(node)
  return node
}
