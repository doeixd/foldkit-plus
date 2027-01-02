/** A rewrite may change a literal or a path into any expression. Its readers follow the new node. */
import { Equal, Hash, Inspectable, type Schema } from 'effect'
import * as Node from './node.js'
import { literalKey, termKey } from './nodeKey.js'
import type { Expr } from './path.js'
import { create, descriptorOf, freeze, hasOwn, isPlainObject, ownKeys, put } from './platform.js'
import { type Authentic, made } from './made.js'
import { ownNode } from './nodeTree.js'
import { ExprTypeId, NodeKey, PathTypeId, isExpr, nodeOf } from './term.js'

const prototypeFor = (key: typeof Node.key, identity: typeof Node.key) => {
  function shown(this: Expr<never, unknown>): string {
    return `Expr(${key(nodeOf(this))})`
  }

  return freeze({
    [Symbol.toPrimitive]: shown,
    [Equal.symbol](this: Expr<never, unknown>, that: unknown): boolean {
      if (!isExpr(that)) return false
      const left = nodeOf(this)
      const id = identity(left)
      const right = nodeOf(that)
      return left._tag === right._tag && id === identity(right)
    },
    [Hash.symbol](this: Expr<never, unknown>): number {
      return Hash.string(termKey(nodeOf(this)))
    },
    [Inspectable.NodeInspectSymbol]: shown,
  })
}

const general = /* @__PURE__ */ prototypeFor(Node.key, termKey)
export const asLiteral = /* @__PURE__ */ prototypeFor(literalKey, literalKey)

const finish = <Env, A, Own extends object>(
  term: Own,
  node: Authentic<Node.Node> | Node.Lit,
): Expr<Env, A> & Own => {
  put(term, ExprTypeId, undefined)
  put(term, NodeKey, node)
  // cast: the methods are inherited and the data fields are installed before the term escapes.
  return made('term', term as Expr<Env, A> & Own)
}

export const wrapped = <Env, A>(
  exprProto: object,
  node: Authentic<Node.Node> | Node.Lit,
): Expr<Env, A> => finish(create(exprProto), node)

/**
 * The record Schemas an expression knows for nodes inside it, by node identity, until a node
 * carries its type. They ride on the expression, never on the node: one node can sit in two
 * expressions that know it by different Schemas, and a Schema written onto the node would let
 * the later overwrite the earlier.
 */
export const RecordSchemasKey: unique symbol = Symbol.for('metakit/Rec.schemas')

/** A node inside an expression and the record Schema the expression knows it by. */
export type CarriedRecord = readonly [node: Node.Node, schema: Schema.Struct<Schema.Struct.Fields>]

export const wrapNode = <Env, A>(
  node: Node.Node,
  records?: ReadonlyArray<CarriedRecord>,
): Expr<Env, A> => {
  const checked = ownNode(node)
  const term = create(general)
  if (records !== undefined) put(term, RecordSchemasKey, freeze(records))
  return finish(term, checked)
}

/** Wrap a node made by this copy of MetaKit as a frozen expression. Extensions must be plain
 * data records. A field may not replace a term slot or install a protocol method. */
export const wrap = <Env, A, Own extends object = {}>(
  node: Node.Node,
  own?: Own,
): Expr<Env, A> & Own => {
  const checked = ownNode(node)
  const term: Own = create(general)
  if (own !== undefined) {
    if (!isPlainObject(own)) throw new TypeError('An extension must be a plain record')
    // Inspect each descriptor once. A second read could install a different method.
    const keys = ownKeys(own)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const field = descriptorOf(own, key)
      if (!field?.enumerable || !hasOwn(field, 'value'))
        throw new TypeError('An extension must contain enumerable data fields')
      if (
        key === NodeKey ||
        key === ExprTypeId ||
        key === PathTypeId ||
        key === RecordSchemasKey ||
        hasOwn(general, key) ||
        ((key === 'then' || key === 'toJSON') && typeof field.value === 'function')
      )
        throw new TypeError('An extension cannot replace an expression field')
      put(term, key, field.value)
    }
  }
  return finish(term, checked)
}
