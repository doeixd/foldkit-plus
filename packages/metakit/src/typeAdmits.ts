/**
 * Whether a value is one a Schema's type side admits, read off its AST with
 * no parser: each node's own test, a filter's `run` and a declaration's
 * `run`, as Effect's parser calls them, so a page that asks keeps none of
 * `Schema` or `SchemaParser`. `typeAdmits(ast)(v)` answers as
 * `Schema.is(Schema.make(ast))(v)`, held to it by `test/type-admits.test.ts`.
 * A template literal and an index signature, which only the parser reads,
 * are refused by name when the test is made.
 */
import { Exit, SchemaAST } from 'effect'
import {
  asText,
  concat,
  create,
  facts,
  freeze,
  hasOwn,
  includes,
  isArray,
  map,
  type Marks,
  marks,
  max,
  objectProto,
  ownKeys,
  protoOf,
  some,
} from './platform.js'

/** Effect's default parse options with no prototype, so no key on `Object.prototype` is read as one. */
const parseOptions: SchemaAST.ParseOptions = freeze(create(null)) // at load

/** Names `Object.prototype` holds, which a struct's field must hold as its own, as Effect's parser asks. */
const inherited: ReadonlyArray<PropertyKey> = concat<PropertyKey>(ownKeys(objectProto), [
  '__proto__',
]) // at load

/** Whether `name` is on `record` or its prototype chain, as `in` asks, read by own keys. */
const inChain = (record: object, name: PropertyKey): boolean => {
  for (let at: object | null = record; at !== null; at = protoOf(at))
    if (hasOwn(at, name)) return true
  return false
}

const holds = (record: object, name: PropertyKey): boolean =>
  hasOwn(record, name) ||
  (inChain(record, name) && !includes(inherited, typeof name === 'number' ? asText(name) : name))

const checksPass = (checks: SchemaAST.Checks, ast: SchemaAST.AST, value: unknown): boolean =>
  !some(checks, check => {
    switch (check._tag) {
      case 'FilterGroup':
        return !checksPass(check.checks, ast, value)
      case 'Filter':
        return check.run(value, ast, parseOptions) !== undefined
    }
  })

type Run = (value: unknown, self: SchemaAST.Declaration, options: SchemaAST.ParseOptions) => unknown

const runs = /* @__PURE__ */ facts<SchemaAST.Declaration, Run>() // state: a declaration's parse, made once (an AST never changes); it dies with the AST

/** A declaration's own parse of `value`, which answers synchronously with an `Exit`; one that does not throws, as `Schema.is` does. */
const declared = (ast: SchemaAST.Declaration, value: unknown): boolean => {
  let run = runs.get(ast)
  if (run === undefined) {
    run = ast.run(ast.typeParameters)
    runs.set(ast, run)
  }
  const result = run(value, ast, parseOptions)
  if (!Exit.isExit(result))
    throw new Error('[metakit] a declaration that parses asynchronously has no synchronous test')
  return Exit.isSuccess(result)
}

const listAdmits = (ast: SchemaAST.Arrays, value: unknown): boolean => {
  if (!isArray(value)) return false
  const length = value.length
  const leading = ast.elements.length
  const tail = max(0, ast.rest.length - 1)
  if (ast.rest.length === 0 && length > leading) return false
  // The positions Effect's parser reads: the leading elements, the rest, then the tail after it.
  const tailFrom = max(leading, length - tail)
  const end = ast.rest.length === 0 ? leading : max(length, leading + tail)
  const placeAt = (at: number): SchemaAST.AST => {
    if (at < leading) return ast.elements[at]!
    if (at >= tailFrom) return ast.rest[at - tailFrom + 1]!
    return ast.rest[0]!
  }
  for (let at = 0; at < end; at++) {
    const place = placeAt(at)
    if (at >= length) {
      if (!SchemaAST.isOptional(place)) return false
    } else if (!admits(place, value[at])) return false
  }
  return true
}

const structAdmits = (ast: SchemaAST.Objects, value: unknown): boolean => {
  if (ast.propertySignatures.length === 0) return value !== null && value !== undefined
  if (typeof value !== 'object' || value === null || isArray(value)) return false
  return !some(ast.propertySignatures, property =>
    holds(value, property.name)
      ? !admits(property.type, (value as Record<PropertyKey, unknown>)[property.name])
      : !SchemaAST.isOptional(property.type),
  )
}

/** Whether `ast`'s node admits `value`, before its own checks. */
const nodeAdmits = (ast: SchemaAST.AST, value: unknown): boolean => {
  switch (ast._tag) {
    case 'Declaration':
      return declared(ast, value)
    case 'Null':
      return value === null
    case 'Undefined':
    case 'Void':
      return value === undefined
    case 'Never':
      return false
    case 'Unknown':
    case 'Any':
      return true
    case 'ObjectKeyword':
      return (typeof value === 'object' && value !== null) || typeof value === 'function'
    case 'String':
      return typeof value === 'string'
    case 'Number':
      return typeof value === 'number'
    case 'Boolean':
      return typeof value === 'boolean'
    case 'Symbol':
      return typeof value === 'symbol'
    case 'BigInt':
      return typeof value === 'bigint'
    case 'Literal':
      return value === ast.literal
    case 'UniqueSymbol':
      return value === ast.symbol
    case 'Enum':
      return some(ast.enums, each => each[1] === value)
    case 'Arrays':
      return listAdmits(ast, value)
    case 'Objects':
      return structAdmits(ast, value)
    case 'Union': {
      let admitted = 0
      some(ast.types, member => admits(member, value) && ++admitted > 1)
      return ast.options?.mode === 'oneOf' ? admitted === 1 : admitted > 0
    }
    case 'Suspend':
      return admits(ast.thunk(), value)
    case 'TemplateLiteral':
      return unread('a template literal')
  }
}

const unread = (what: string): never => {
  throw new Error(`[metakit] ${what} has no test outside Effect's parser`)
}

const admits = (ast: SchemaAST.AST, value: unknown): boolean =>
  nodeAdmits(ast, value) && (ast.checks === undefined || checksPass(ast.checks, ast, value))

/** Refuses, naming it, a part of `ast` only the parser reads; a recursive Schema is read once. */
const readable = (ast: SchemaAST.AST, met: Marks): boolean => {
  if (met.has(ast)) return true
  met.add(ast)
  const each = (asts: ReadonlyArray<SchemaAST.AST>) => !some(asts, part => !readable(part, met))
  if (SchemaAST.isTemplateLiteral(ast)) return unread('a template literal')
  if (SchemaAST.isSuspend(ast)) return readable(ast.thunk(), met)
  if (SchemaAST.isUnion(ast)) return each(ast.types)
  if (SchemaAST.isArrays(ast)) return each(ast.elements) && each(ast.rest)
  if (!SchemaAST.isObjects(ast)) return true
  if (ast.indexSignatures.length > 0) unread('an index signature')
  return each(map(ast.propertySignatures, property => property.type))
}

/**
 * The test of what `ast`'s type side admits, as `Schema.is` makes it; throws
 * where `ast` holds a template literal or an index signature.
 */
export const typeAdmits = (ast: SchemaAST.AST): ((value: unknown) => boolean) => {
  const type = SchemaAST.toType(ast)
  readable(type, marks())
  return value => admits(type, value)
}
