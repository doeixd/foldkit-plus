/**
 * The readers of an operation's Schemas: `Operation.validate`, which refuses a
 * definition an operation cannot carry, and `describe` and `compare`, which
 * print one for a check across a boundary (`@doeixd/metakit/operation`). A page
 * that defines operations and calls them imports none of this (rule 28).
 */
import { Equal, Match, Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './build.js'
import * as Node from './node.js'
import { valueKind } from './operationDefine.js'
import { parameterOf } from './operationParameter.js'
import type { Top as OperationTop } from './operationTop.js'
import { readerAst } from './path.js'
import { NumericCheck, readNumericCheck } from './schemaNumericChecks.js'

const collectChecks = (check: SchemaAST.Check<unknown>, out: Array<string>): void => {
  const description = Option.flatMap(
    readNumericCheck(check),
    NumericCheck.$match({
      Kind: ({ kind }) => Option.some(kind === 'int' ? 'an integer' : 'a finite number'),
      Bound: ({ comparison, value }) => Option.some(`a value ${comparison} ${value}`),
      Between: ({ min, max }) => Option.some(`a value between ${min} and ${max}`),
      Refused: () => Option.none<string>(),
    }),
  )
  if (Option.isSome(description)) out.push(description.value)
  else
    Match.valueTags(check, {
      FilterGroup: group => {
        for (const inner of group.checks) collectChecks(inner, out)
      },
      Filter: () => {},
    })
}

const describeAst = (
  declared: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): string => {
  // A keyed list is described as the list of its rows, as a path to it reads it.
  const ast = readerAst(declared)
  if (seen.has(ast)) return '...'
  const next = new Set(seen)
  next.add(ast)
  if (SchemaAST.isUnion(ast)) return ast.types.map(t => describeAst(t, next)).join(' | ')
  const checks =
    'checks' in ast
      ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
      : undefined
  if (checks !== undefined) {
    const parts: Array<string> = []
    for (const check of checks) collectChecks(check, parts)
    if (parts.length > 0) return parts.join(', ')
  }
  if (SchemaAST.isNumber(ast)) return 'a number'
  if (SchemaAST.isBoolean(ast)) return 'a boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isNull(ast)) return 'null'
  if (SchemaAST.isUndefined(ast)) return 'undefined'
  if (SchemaAST.isAny(ast)) return 'any'
  if (SchemaAST.isUnknown(ast)) return 'unknown'
  if (SchemaAST.isLiteral(ast)) return JSON.stringify(ast.literal)
  const id = ast.annotations?.identifier
  if (typeof id === 'string') return `a ${id}`
  if (SchemaAST.isObjects(ast)) {
    if (ast.indexSignatures.length > 0) {
      return ast.indexSignatures
        .map(sig => `Record<${describeAst(sig.parameter, next)}, ${describeAst(sig.type, next)}>`)
        .join(' & ')
    }
    return `{ ${ast.propertySignatures.map(p => `${String(p.name)}: ${describeAst(p.type, next)}`).join(', ')} }`
  }
  if (SchemaAST.isArrays(ast)) {
    if (ast.elements.length === 0 && ast.rest.length === 1) {
      return `an array of ${describeAst(ast.rest[0]!, next)}`
    }
    return `[${[...ast.elements.map(e => describeAst(e, next)), ...ast.rest.map(r => `...${describeAst(r, next)}[]`)].join(', ')}]`
  }
  if (SchemaAST.isDeclaration(ast)) {
    const abs = absenceOf(ast)
    if (abs.isOption) return `Option<${describeAst(abs.inner, next)}>`
  }
  return ast._tag
}

export const describeSchema = (schema: Schema.Top): string => describeAst(schema.ast)

const encodingName = (ast: SchemaAST.AST): string | undefined => {
  if (ast.encoding === undefined) return undefined
  const id = ast.annotations?.identifier
  return typeof id === 'string' ? id : 'transformed'
}

const storedSchema = (schema: Schema.Top, id: string, label: string): SchemaAST.AST => {
  const encoded = encodingName(schema.ast)
  if (encoded !== undefined) {
    throw new Error(
      `[metakit] Operation.define: ${label} of "${id}" decodes from another form (${encoded}); declare the Schema of the value as stored, such as Schema.Number.`,
    )
  }
  return schema.ast
}

const unsupportedSchema = (schema: Schema.Top, id: string, label: string): never => {
  throw new Error(
    `[metakit] Operation.define: ${label} of "${id}" holds ${describeSchema(schema)}; an operation takes and gives numbers, booleans, text, structs, or tagged unions.`,
  )
}

const flattenUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(flattenUnion) : [ast]

const scalarOnly = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnion(ast)
    ? ast.types.some(member => !SchemaAST.isNull(member)) &&
      ast.types.every(member => SchemaAST.isNull(member) || scalarOnly(member))
    : valueKind(ast) !== undefined

const tagLiteralOf = (ast: SchemaAST.Objects): string | number | boolean | undefined => {
  for (const prop of ast.propertySignatures) {
    if (
      prop.name === '_tag' &&
      !SchemaAST.isOptional(prop.type) &&
      SchemaAST.isLiteral(prop.type) &&
      (typeof prop.type.literal === 'string' ||
        typeof prop.type.literal === 'number' ||
        typeof prop.type.literal === 'boolean')
    ) {
      return prop.type.literal
    }
  }
  return undefined
}

const admittedField = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): boolean => {
  if (seen.has(ast)) return false
  const next = new Set(seen)
  next.add(ast)
  const abs = absenceOf(ast)
  if (abs.isNestedOption || abs.isNullableOption) return false
  if (abs.isOption) return admittedField(abs.inner, next)
  if (abs.declaresAbsence && abs.inner !== ast) {
    if (encodingName(ast) !== undefined) return false
    return admittedField(abs.inner, next)
  }
  if (encodingName(ast) !== undefined) return false
  if (scalarOnly(ast) || recordAst(ast, seen)) return true
  if (SchemaAST.isArrays(ast)) {
    return (
      ast.elements.every(e => admittedField(e, next)) && ast.rest.every(r => admittedField(r, next))
    )
  }
  return false
}

const admittedStruct = (
  ast: SchemaAST.Objects,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): boolean => {
  if (seen.has(ast)) return false
  const next = new Set(seen)
  next.add(ast)
  return (
    encodingName(ast) === undefined &&
    ast.indexSignatures.length === 0 &&
    ast.propertySignatures.every(
      prop => typeof prop.name === 'string' && admittedField(prop.type, next),
    )
  )
}

const recordAst = (ast: SchemaAST.AST, seen: ReadonlySet<SchemaAST.AST> = new Set()): boolean => {
  if (SchemaAST.isObjects(ast)) return admittedStruct(ast, seen)
  if (SchemaAST.isUnion(ast)) {
    if (seen.has(ast)) return false
    const next = new Set(seen)
    next.add(ast)
    const nonNull = flattenUnion(ast).filter(member => !SchemaAST.isNull(member))
    if (nonNull.length === 0) return false
    if (!nonNull.every(member => SchemaAST.isObjects(member) && admittedStruct(member, next))) {
      return false
    }
    if (nonNull.length === 1) return true
    const tags = new Set<string | number | boolean>()
    for (const member of nonNull) {
      if (!SchemaAST.isObjects(member)) return false
      const tag = tagLiteralOf(member)
      if (tag === undefined || tags.has(tag)) return false
      tags.add(tag)
    }
    return true
  }
  return false
}

/** Refuse a claimed value a Schema does not admit, naming the claim, the Schema's place and what it admits. */
const admitted = (
  at: Node.ForeignSchemaCheck | undefined,
  value: unknown,
  what: string,
  id: string,
  place: string,
): void => {
  if (at !== undefined && !parameterOf(at).is(value)) {
    throw new Error(
      `[metakit] Operation.define: ${what} of "${id}" is ${JSON.stringify(value)}, which its ${place} Schema does not admit (${describeAst(at.ast)}).`,
    )
  }
}

/**
 * Throw for an operation this copy of MetaKit did not make, which every reader
 * refuses, then walk its Schemas and throw on a definition it cannot carry: an
 * argument or result Schema that decodes from another form or holds something
 * other than numbers, booleans, text, structs or tagged unions, and an
 * `identity` or `absorbing` claim whose value its Schemas do not admit. Returns
 * `op`, so a test or a language writes `Operation.validate(Operation.define({ … }))`.
 * `Language.make`, `Conformance.checkOperation` and the tooling manifest call it.
 */
export const validate = <O extends OperationTop>(op: O): O => {
  const { id, args, result, claims, checkArgs, checkResult } = op.descriptor
  const unmade = Node.unknownOp(op.descriptor)
  if (unmade !== undefined) throw new Error(`[metakit] ${unmade.detail}`)
  args.forEach((argument, index) => {
    const label = `argument ${index + 1}`
    const ast = storedSchema(argument, id, label)
    if (!scalarOnly(ast) && !recordAst(ast)) unsupportedSchema(argument, id, label)
  })
  const resultAst = storedSchema(result, id, 'result')
  if (valueKind(resultAst) === undefined && !recordAst(resultAst)) {
    unsupportedSchema(result, id, 'result')
  }
  const [first, second] = checkArgs ?? []
  if (claims.identity !== undefined) {
    const { value, side } = claims.identity
    if (side !== 'right') {
      admitted(first, value, 'the identity', id, 'first argument')
    }
    if (side !== 'left') {
      admitted(second, value, 'the identity', id, 'second argument')
    }
    if (side === 'both') admitted(checkResult, value, 'the identity', id, 'result')
  }
  if (claims.absorbing !== undefined) {
    const { value, result: absorbed, side } = claims.absorbing
    if (side !== 'right') {
      admitted(first, value, 'the absorbing value', id, 'first argument')
    }
    if (side !== 'left') {
      admitted(second, value, 'the absorbing value', id, 'second argument')
    }
    admitted(checkResult, absorbed, 'the absorbing result', id, 'result')
  }
  return op
}

/** Portable JSON-compatible description of a declared operation for cross-boundary comparison. */
export interface OperationDescription {
  readonly id: string
  readonly version: number
  readonly returns: Node.ForeignOp['returns']
  readonly nulls: 'strict' | 'own'
  readonly args: ReadonlyArray<string>
  readonly result: string
  readonly claims: {
    readonly identity?: { readonly value: unknown; readonly side: Node.ClaimSide }
    readonly absorbing?: {
      readonly value: unknown
      readonly result: unknown
      readonly side: Node.ClaimSide
    }
    readonly idempotent?: true
    readonly commutative?: true
    readonly associative?: true | { readonly unlessRefused: true }
    readonly invertible?: { readonly inverse: string }
    readonly retraction?: { readonly of: string }
    readonly monotone?: ReadonlyArray<Node.MonotoneDirection>
    readonly total?: true
  }
}

/** Build a serializable description of `op` for comparing client and server declarations. */
export const describe = (op: OperationTop): OperationDescription => {
  const { descriptor } = op
  const { claims } = descriptor
  return {
    id: descriptor.id,
    version: descriptor.version,
    returns: descriptor.returns,
    nulls: descriptor.nulls,
    args: descriptor.args.map(describeSchema),
    result: describeSchema(descriptor.result),
    claims: {
      ...(claims.identity !== undefined ? { identity: claims.identity } : {}),
      ...(claims.absorbing !== undefined ? { absorbing: claims.absorbing } : {}),
      ...(claims.idempotent === true ? { idempotent: true } : {}),
      ...(claims.commutative === true ? { commutative: true } : {}),
      ...(claims.associative !== undefined ? { associative: claims.associative } : {}),
      ...(claims.invertible !== undefined
        ? {
            invertible: {
              inverse:
                claims.invertible.inverse === 'self'
                  ? 'self'
                  : Node.foreignName(claims.invertible.inverse),
            },
          }
        : {}),
      ...(claims.retraction !== undefined
        ? { retraction: { of: Node.foreignName(claims.retraction.of) } }
        : {}),
      ...(claims.monotone !== undefined ? { monotone: claims.monotone } : {}),
      ...(claims.total === true ? { total: true } : {}),
    },
  }
}

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries: Array<string> = []
    for (const [k, field] of Object.entries(value).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (field !== undefined) entries.push(`${JSON.stringify(k)}:${canonicalJson(field)}`)
    }
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Compare two operation descriptions of one `id@version`. Returns `Option.none()`
 * when they match, or the first difference (`args`, `result`, `nulls`, `claims`).
 */
export const compare = (
  local: OperationDescription,
  remote: OperationDescription,
): Option.Option<string> => {
  if (local.id !== remote.id || local.version !== remote.version) {
    return Option.some(
      `operation identity differs (${local.id}@${local.version} vs ${remote.id}@${remote.version})`,
    )
  }
  if (local.nulls !== remote.nulls) return Option.some('null rules differ')
  if (local.returns !== remote.returns || local.result !== remote.result) {
    return Option.some('result Schema differs')
  }
  if (!Equal.equals(local.args, remote.args)) return Option.some('argument Schemas differ')
  if (canonicalJson(local.claims) !== canonicalJson(remote.claims)) {
    return Option.some('claims differ')
  }
  return Option.none()
}
