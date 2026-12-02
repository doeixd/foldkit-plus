import { Option, type Schema, SchemaAST } from 'effect'
import { CheckMeaning, readCheck } from './build.js'
import * as Node from './node.js'
import type { AnyOperation } from './operationDefine.js'

const SELF = Node.Path({ segments: [], ast: Option.none() })

const boundLiteral = (node: Node.Node): string | undefined =>
  Node.$is('Call')(node) &&
  (node.op.id === 'ord.gt' ||
    node.op.id === 'ord.gte' ||
    node.op.id === 'ord.lt' ||
    node.op.id === 'ord.lte') &&
  node.args.length === 2 &&
  node.args[0] === SELF &&
  Node.$is('Lit')(node.args[1]!)
    ? String(node.args[1]!.value)
    : undefined

const describeTerm = (expr: Node.Node): string | undefined => {
  if (!Node.$is('Call')(expr)) return undefined
  if (expr.op.id === 'bool.and' && expr.args.length === 2) {
    const lo = boundLiteral(expr.args[0]!)
    const hi = boundLiteral(expr.args[1]!)
    return lo !== undefined && hi !== undefined ? `a value between ${lo} and ${hi}` : undefined
  }
  const bound = boundLiteral(expr)
  if (bound === undefined) return undefined
  switch (expr.op.id) {
    case 'ord.gte':
      return `a value >= ${bound}`
    case 'ord.gt':
      return `a value > ${bound}`
    case 'ord.lte':
      return `a value <= ${bound}`
    case 'ord.lt':
      return `a value < ${bound}`
    default:
      return undefined
  }
}

const collectChecks = (
  check: SchemaAST.Check<unknown>,
  ast: SchemaAST.AST,
  out: Array<string>,
): void => {
  const handled = CheckMeaning.$match(readCheck(check, SELF, ast), {
    Kind: ({ kind }) => {
      if (kind === 'int') {
        out.push('an integer')
        return true
      }
      if (kind === 'finite') {
        out.push('a finite number')
        return true
      }
      return false
    },
    Term: ({ expr }) => {
      const description = describeTerm(expr)
      if (description === undefined) return false
      out.push(description)
      return true
    },
    Refused: () => false,
  })
  if (!handled && check._tag === 'FilterGroup') {
    for (const inner of check.checks) collectChecks(inner, ast, out)
  }
}

const describeAst = (ast: SchemaAST.AST): string => {
  if (SchemaAST.isUnion(ast)) return ast.types.map(describeAst).join(' | ')
  const checks =
    'checks' in ast
      ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
      : undefined
  if (checks !== undefined) {
    const parts: Array<string> = []
    for (const check of checks) collectChecks(check, ast, parts)
    if (parts.length > 0) return parts.join(', ')
  }
  if (SchemaAST.isNumber(ast)) return 'a number'
  if (SchemaAST.isBoolean(ast)) return 'a boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isNull(ast)) return 'null'
  const id = ast.annotations?.identifier
  if (typeof id === 'string') return `a ${id}`
  return ast._tag
}

export const describeSchema = (schema: Schema.Top): string => describeAst(schema.ast)

const encodingName = (ast: SchemaAST.AST): string | undefined => {
  if (ast.encoding === undefined) return undefined
  const id = ast.annotations?.identifier
  return typeof id === 'string' ? id : 'transformed'
}

const scalarKindOf = (ast: SchemaAST.AST): Node.ValueKind | undefined => {
  if (SchemaAST.isNumber(ast)) return 'number'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isLiteral(ast)) {
    if (typeof ast.literal === 'number') return 'number'
    if (typeof ast.literal === 'boolean') return 'boolean'
    if (typeof ast.literal === 'string') return 'text'
  }
  if (SchemaAST.isUnion(ast) && ast.types.length > 0) {
    const nonNull = ast.types.filter(member => !SchemaAST.isNull(member))
    if (nonNull.length === 0) return undefined
    const first = scalarKindOf(nonNull[0]!)
    if (first !== undefined && nonNull.every(member => scalarKindOf(member) === first)) {
      return first
    }
  }
  return undefined
}

export const storedSchema = (schema: Schema.Top, id: string, label: string): SchemaAST.AST => {
  const encoded = encodingName(schema.ast)
  if (encoded !== undefined) {
    throw new Error(
      `[metakit] Operation.define: ${label} of "${id}" decodes from another form (${encoded}); declare the Schema of the value as stored, such as Schema.Number.`,
    )
  }
  return schema.ast
}

export const unsupportedSchema = (schema: Schema.Top, id: string, label: string): never => {
  throw new Error(
    `[metakit] Operation.define: ${label} of "${id}" holds ${describeSchema(schema)}; an operation takes and gives numbers, booleans and text.`,
  )
}

export const scalarArgument = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnion(ast)
    ? ast.types.some(member => !SchemaAST.isNull(member)) &&
      ast.types.every(member => SchemaAST.isNull(member) || scalarArgument(member))
    : scalarKindOf(ast) !== undefined

export const resultKind = (schema: Schema.Top, id: string): Node.ValueKind => {
  const kind = scalarKindOf(storedSchema(schema, id, 'result'))
  if (kind === undefined) {
    return unsupportedSchema(schema, id, 'result')
  }
  return kind
}

const freezeClaimValue = <T>(value: T): T => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map(freezeClaimValue)) as T
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    copy[key] = freezeClaimValue((value as Record<string, unknown>)[key])
  }
  return Object.freeze(copy) as T
}

export const toForeignClaims = (raw: Record<string, unknown> | undefined): Node.ForeignClaims => {
  if (raw === undefined) return Object.freeze({})
  const out: {
    identity?: { readonly value: unknown; readonly side: Node.ClaimSide }
    absorbing?: { readonly value: unknown; readonly result: unknown; readonly side: Node.ClaimSide }
    idempotent?: true
    commutative?: true
    associative?: true | { readonly unlessRefused: true }
    invertible?: { readonly inverse: Node.ForeignOp | 'self' }
    monotone?: ReadonlyArray<Node.MonotoneDirection>
    total?: true
  } = {}
  if (raw['identity'] !== undefined) {
    const id = raw['identity'] as { readonly value: unknown; readonly side: Node.ClaimSide }
    out.identity = Object.freeze({ value: freezeClaimValue(id.value), side: id.side })
  }
  if (raw['absorbing'] !== undefined) {
    const abs = raw['absorbing'] as {
      readonly value: unknown
      readonly result: unknown
      readonly side: Node.ClaimSide
    }
    out.absorbing = Object.freeze({
      value: freezeClaimValue(abs.value),
      result: freezeClaimValue(abs.result),
      side: abs.side,
    })
  }
  if (raw['idempotent'] === true) out.idempotent = true
  if (raw['commutative'] === true) out.commutative = true
  if (raw['associative'] !== undefined) {
    const assoc = raw['associative'] as true | { readonly unlessRefused: true }
    out.associative =
      typeof assoc === 'object' ? Object.freeze({ unlessRefused: assoc.unlessRefused }) : assoc
  }
  if (raw['invertible'] !== undefined) {
    const inv = (raw['invertible'] as { readonly inverse: 'self' | AnyOperation }).inverse
    out.invertible = Object.freeze({ inverse: inv === 'self' ? 'self' : inv.descriptor })
  }
  if (raw['monotone'] !== undefined) {
    out.monotone = Object.freeze([...(raw['monotone'] as ReadonlyArray<Node.MonotoneDirection>)])
  }
  if (raw['total'] === true) out.total = true
  return Object.freeze(out)
}
