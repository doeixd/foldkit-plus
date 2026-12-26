/**
 * Readable text of an expression (`Expr.show`), for diagnostics and the
 * errors the builders throw. A noted term (`notes` of `nodePaths.ts`) prints
 * as its note says: a term `For` built, as the iteration (`forOrigin.ts`).
 */
import { Option } from 'effect'
import * as Node from './node.js'
import { format, type Expr as ExprType } from './path.js'
import { isPosition } from './pathSegments.js'
import { nodeOf } from './term.js'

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

/** The subterms `showWith` prints, in the order it numbers them. */
const parts = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Opaque: () => [],
    Rows: rows => [
      Node.RowsOver.$match(rows.over, { List: ({ list }) => list, Related: ({ of }) => of }),
      ...Option.toArray(rows.where),
      ...Option.toArray(rows.value),
      ...rows.set.map(([, value]) => value),
    ],
  })

/**
 * A printer for one text. A fold's element is named by how many folds enclose
 * it, `element` in the outermost and `element2` in the one inside it, so an
 * inner body's reads of the outer element and of its own print apart. A read
 * of an element whose fold is not in the text prints as `element`.
 */
const printerOf = (): Node.NodePrinter => {
  const names = new Map<Node.Binder, string>()
  let depth = 0
  const showRead = (
    read: Node.PathNode,
    segment: (j: number) => string | undefined = () => undefined,
  ): string =>
    read.segments.reduce(
      (text, each, j) => {
        // A tuple's position prints as JavaScript indexes it: `board[4]`.
        const index = segment(j) ?? (isPosition(each) ? each : undefined)
        if (index !== undefined) return `${text === '' ? '$' : text}[${index}]`
        const name = format([each])
        return text === '' ? name : `${text}.${name}`
      },
      read.bound === undefined ? '' : (names.get(read.bound) ?? 'element'),
    ) || '$'
  const showWith = (node: Node.Node, part: (k: number) => string): string =>
    Node.$match(node, {
      Lit: ({ value }) =>
        typeof value === 'bigint'
          ? `${value}n`
          : value === undefined
            ? 'null'
            : JSON.stringify(value),
      Path: read => showRead(read),
      Call: ({ op, args }) => {
        if (op.id === 'bool.not' && args.length === 1) return `!${part(0)}`
        if (op.id === 'num.neg' && args.length === 1) return `-${part(0)}`
        // A foreign id is the application's: `constructor` names no symbol here.
        const sym = Object.hasOwn(infixSymbols, op.id) ? infixSymbols[op.id] : undefined
        if (sym !== undefined && args.length === 2) return `(${part(0)} ${sym} ${part(1)})`
        return `${op.id}(${args.map((_, k) => part(k)).join(', ')})`
      },
      If: () => `(if ${part(0)} then ${part(1)} else ${part(2)})`,
      Match: ({ cases, otherwise }) => {
        const arms = cases.map(([v], k) => `${JSON.stringify(v)} => ${part(k + 1)}`)
        if (Option.isSome(otherwise)) arms.push(`_ => ${part(cases.length + 1)}`)
        return `match ${part(0)} { ${arms.join(', ')} }`
      },
      Opaque: ({ name, gives }) =>
        `<${gives.kind === 'state' ? 'stored state' : 'opaque'}:${name}>`,
      Rows: rows => {
        const source = Node.RowsOver.$match(rows.over, {
          List: () => part(0),
          Related: ({ relation }) => `${part(0)}.${Node.relatedSegment(relation.name)}`,
        })
        // The list is read outside the fold; the body's parts inside it.
        depth++
        names.set(rows.binder, depth === 1 ? 'element' : `element${depth}`)
        let next = 1
        const where = Option.map(rows.where, () => `where ${part(next++)}`)
        const value = Option.map(rows.value, () => `of ${part(next++)}`)
        const set = rows.set.map(([field]) => `${field}: ${part(next++)}`)
        depth--
        const shown = [
          source,
          ...Option.toArray(where),
          ...Option.toArray(value),
          ...(set.length === 0 ? [] : [`set { ${set.join(', ')} }`]),
        ]
        return `${rows.fold.id}(${shown.join(' ')})`
      },
    })
  return { parts, showWith, showRead }
}

export const showNode = (node: Node.Node): string => {
  const printer = printerOf()
  const show = (current: Node.Node): string => {
    const note = Node.notes.get(current)
    if (note !== undefined) return note.show(current, printer)
    const shown = parts(current)
    return printer.showWith(current, k => show(shown[k]!))
  }
  return show(node)
}

/** Format an `Expr` into a readable string for debugging, logs, and diagnostics. */
export const show = <Env, A>(expr: ExprType<Env, A>): string => showNode(nodeOf(expr))
