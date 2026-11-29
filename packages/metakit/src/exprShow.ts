/**
 * Readable text of an expression (`Expr.show`), for diagnostics and the
 * errors the builders throw.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'

const infixSymbols: Readonly<Partial<Record<string, string>>> = {
  'bool.and': '&&',
  'bool.or': '||',
  'eq.is': '==',
  'ord.lt': '<',
  'ord.lte': '<=',
  'ord.gt': '>',
  'ord.gte': '>=',
  'num.add': '+',
  'num.sub': '-',
  'num.mul': '*',
}

export const showNode = (node: Node.Node): string =>
  Node.$match(node, {
    Lit: ({ value }) => (typeof value === 'bigint' ? `${value}n` : JSON.stringify(value)),
    Path: ({ segments, bound }) =>
      bound === undefined ? Path.format(segments) : ['element', ...segments].join('.'),
    Call: ({ op, args }) => {
      if (op.id === 'bool.not' && args.length === 1) return `!${showNode(args[0]!)}`
      if (op.id === 'num.neg' && args.length === 1) return `-${showNode(args[0]!)}`
      // A foreign id is the application's: `constructor` names no symbol here.
      const sym = Object.hasOwn(infixSymbols, op.id) ? infixSymbols[op.id] : undefined
      if (sym !== undefined && args.length === 2) {
        return `(${showNode(args[0]!)} ${sym} ${showNode(args[1]!)})`
      }
      return `${op.id}(${args.map(showNode).join(', ')})`
    },
    If: ({ cond, then, otherwise }) =>
      `(if ${showNode(cond)} then ${showNode(then)} else ${showNode(otherwise)})`,
    Match: ({ on, cases, otherwise }) => {
      const arms = cases.map(([v, b]) => `${JSON.stringify(v)} => ${showNode(b)}`)
      if (Option.isSome(otherwise)) arms.push(`_ => ${showNode(otherwise.value)}`)
      return `match ${showNode(on)} { ${arms.join(', ')} }`
    },
    Opaque: ({ name }) => `<opaque:${name}>`,
    Rows: rows => {
      const source = Node.RowsOver.$match(rows.over, {
        List: ({ list }) => showNode(list),
        Related: ({ of, relation }) => `${showNode(of)}.${Node.relatedSegment(relation)}`,
      })
      const parts = [
        source,
        ...Option.toArray(Option.map(rows.where, where => `where ${showNode(where)}`)),
        ...Option.toArray(Option.map(rows.value, value => `of ${showNode(value)}`)),
        ...(rows.set.length === 0
          ? []
          : [
              `set { ${rows.set.map(([field, value]) => `${field}: ${showNode(value)}`).join(', ')} }`,
            ]),
      ]
      return `${rows.fold.id}(${parts.join(' ')})`
    },
  })

/** Format an `Expr` into a readable string for debugging, logs, and diagnostics. */
export const show = <Env, A>(expr: ExprType<Env, A>): string => showNode(expr.node)
