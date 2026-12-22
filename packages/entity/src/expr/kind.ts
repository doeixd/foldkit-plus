/** What a node comes to, read from its stored form or its operation: the checks made while building read it. */
import { Option, Schema, SchemaAST } from 'effect'
import { Node } from '@doeixd/metakit'
import { SchemaShape } from '../shape.js'
import { originTagged } from './operand.js'

/** What a value comes to, read from its stored form; `null` for a null literal. */
export type Kind = 'number' | 'text' | 'boolean' | 'null' | 'other'

const isNumberLiteral = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isLiteral(ast) && typeof ast.literal === 'number'

const isBooleanLiteral = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isLiteral(ast) && typeof ast.literal === 'boolean'

/** What values encoded by `ast` are, null aside: one kind, or `other`. */
export const kindOfAst = (ast: SchemaAST.AST): Kind => {
  const present = SchemaShape.present(ast)
  if (present.length === 0)
    return SchemaAST.isUnion(ast) || SchemaAST.isNull(ast) ? 'null' : 'other'
  if (present.every(member => SchemaAST.isNumber(member) || isNumberLiteral(member))) {
    return 'number'
  }
  if (present.every(SchemaShape.isText)) return 'text'
  if (present.every(member => SchemaAST.isBoolean(member) || isBooleanLiteral(member))) {
    return 'boolean'
  }
  return 'other'
}

/** What values encoded by `ast` are, for a message to say. */
export const formOf = (ast: SchemaAST.AST): string => {
  const kind = kindOfAst(ast)
  return kind === 'other' ? "its Schema's encoded side" : named[kind]
}

const named: { readonly [K in Exclude<Kind, 'other'>]: string } = {
  number: 'a number',
  text: 'text',
  boolean: 'a boolean',
  null: 'null',
}

/** What a constant is. */
const kindOfValue = (value: unknown): Kind => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'string') return 'text'
  if (typeof value === 'boolean') return 'boolean'
  return 'other'
}

/** What a node comes to: a constant's own kind, a read's stored form, an operation's result. */
export const kindOf = (node: Node.Node): Kind =>
  Node.$match(node, {
    Lit: ({ value }) => kindOfValue(value),
    Path: ({ ast }) => Option.match(ast, { onNone: (): Kind => 'other', onSome: kindOfAst }),
    Call: ({ op, args }): Kind =>
      Option.match(originTagged(node, 'Call'), {
        onSome: ({ operator }) => kindOfAst(Schema.toEncoded(operator.output).ast),
        onNone: () => {
          if (op.returns !== 'operand') return op.returns === 'object' ? 'other' : op.returns
          const [first] = args.map(kindOf).filter(kind => kind !== 'null')
          return first ?? 'null'
        },
      }),
    Rows: ({ fold: { id: fold } }): Kind =>
      fold === 'any' || fold === 'every'
        ? 'boolean'
        : fold === 'count' || fold === 'sum'
          ? 'number'
          : 'other',
    If: (): Kind => 'other',
    Match: (): Kind => 'other',
    Opaque: (): Kind => 'other',
  })

/**
 * Refuses two sides that no stored value makes equal, because their encoded
 * forms are of two kinds: a `Date` beside a field stored as text, above all.
 * It would match no row and look like an answer. A list literal is asked of
 * each value in it; a side whose kind is not known (`other`) is let be, unless
 * it is a literal.
 */
export const checkForms = (step: string, left: Node.Node, right: Node.Node): void => {
  const sides = [left, right].map(node => ({
    literal: Node.$is('Lit')(node),
    kinds:
      Node.$is('Lit')(node) && Array.isArray(node.value)
        ? node.value.map(kindOfValue)
        : [kindOf(node)],
  }))
  const [one, other] = sides as [(typeof sides)[0], (typeof sides)[0]]
  for (const [side, beside] of [
    [one, other],
    [other, one],
  ] as const) {
    const [stored] = beside.kinds
    if (beside.literal || stored === undefined || stored === 'other' || stored === 'null') continue
    const wrong = side.kinds.find(
      kind => kind !== 'null' && kind !== stored && (kind !== 'other' || side.literal),
    )
    if (wrong === undefined) continue
    throw new Error(
      `[foldkit-entity] Expr.${step}: one side is stored as ${named[stored]} and the other is ${
        wrong === 'other' ? 'neither text, a number nor a boolean' : named[wrong]
      }, so they are never equal; write a literal in its encoded form, as rows store it (a date stored as text is its ISO text, not a Date)`,
    )
  }
}
