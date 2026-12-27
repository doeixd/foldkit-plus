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
import { indexKeys } from './indexSignatures.js'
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
const inherited: ReadonlyArray<PropertyKey> = /* @__PURE__ */ concat<PropertyKey>(
  /* @__PURE__ */ ownKeys(objectProto),
  ['__proto__'],
) // at load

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

/** The kinds of node that may take a `null` or an `undefined`. */
type TakesAbsence =
  | SchemaAST.Declaration
  | SchemaAST.Null
  | SchemaAST.Undefined
  | SchemaAST.Unknown
  | SchemaAST.Any
  | SchemaAST.Union
  | SchemaAST.Suspend

/** The test of every other kind: text, a list, a struct, and a `Void`, which changes the value. */
type OtherKind = (ast: Exclude<SchemaAST.AST, TakesAbsence>, value: unknown) => boolean

type Run = (value: unknown, self: SchemaAST.Declaration, options: SchemaAST.ParseOptions) => unknown

const runs = /* @__PURE__ */ facts<SchemaAST.Declaration, Run>() // state: a declaration's parse, made once (an AST never changes); it dies with the AST

const unanswered = /* @__PURE__ */ marks() // state: the errors that say a parse has not answered, neither yes nor no, so that no reader takes one for either

/** A declaration's own parse of `value`, which answers synchronously with an `Exit`; one that does not throws, as `Schema.is` does. */
const declared = (ast: SchemaAST.Declaration, value: unknown): boolean => {
  let run = runs.get(ast)
  if (run === undefined) {
    run = ast.run(ast.typeParameters)
    runs.set(ast, run)
  }
  const result = run(value, ast, parseOptions)
  if (!Exit.isExit(result)) {
    const expected = ast.annotations?.['expected']
    const late = new Error(
      `[metakit] the parse of ${typeof expected === 'string' ? expected : 'a declaration'} returns an effect that has not run, so a value of it has no test here: build it with the eager functions of Effect (\`Effect.flatMapEager\`), as the declarations of Effect are`,
    )
    unanswered.add(late)
    throw late
  }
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
    } else if (!admits(place, value[at], otherAdmits)) return false
  }
  return true
}

const structAdmits = (ast: SchemaAST.Objects, value: unknown): boolean => {
  if (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0)
    return value !== null && value !== undefined
  if (typeof value !== 'object' || value === null || isArray(value)) return false
  return (
    !some(ast.propertySignatures, property =>
      holds(value, property.name)
        ? !admits(
            property.type,
            (value as Record<PropertyKey, unknown>)[property.name],
            otherAdmits,
          )
        : !SchemaAST.isOptional(property.type),
    ) &&
    !some(ast.indexSignatures, ({ parameter, type }) =>
      some(
        indexKeys(value, parameter),
        key => !admits(type, (value as Record<PropertyKey, unknown>)[key], otherAdmits),
      ),
    )
  )
}

/**
 * Whether `ast`'s node admits `value`, before its own checks. The kinds that
 * may take an absence are tested here and every other by `other`, so a page
 * that asks only of an absence (`takes`) keeps no test of a list or a struct.
 */
const nodeAdmits = (ast: SchemaAST.AST, value: unknown, other: OtherKind): boolean => {
  switch (ast._tag) {
    case 'Declaration':
      return declared(ast, value)
    case 'Null':
      return value === null
    case 'Undefined':
      return value === undefined
    case 'Unknown':
    case 'Any':
      return true
    case 'Union': {
      // The first member that admits settles it, the second under `oneOf`, as in Effect's parser.
      const enough = ast.options?.mode === 'oneOf' ? 2 : 1
      let admitted = 0
      some(ast.types, member => admits(member, value, other) && ++admitted === enough)
      return admitted === 1
    }
    case 'Suspend':
      return admits(ast.thunk(), value, other)
    case 'Never':
    case 'Void':
    case 'String':
    case 'Number':
    case 'Boolean':
    case 'BigInt':
    case 'Symbol':
    case 'Literal':
    case 'UniqueSymbol':
    case 'ObjectKeyword':
    case 'Enum':
    case 'TemplateLiteral':
    case 'Arrays':
    case 'Objects':
      return other(ast, value)
  }
}

const otherAdmits: OtherKind = (ast, value) => {
  switch (ast._tag) {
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
    case 'TemplateLiteral':
      // As the parser matches the keys of an index signature, which no Schema is read for.
      return typeof value === 'string' && indexKeys({ [value]: true }, ast).length === 1
    case 'Never':
      return false
    // Effect's parser takes any value for a `Void`, and hands on an undefined.
    case 'Void':
      return true
  }
}

const unread = (what: string): never => {
  throw new Error(`[metakit] ${what} has no test outside Effect's parser`)
}

const admits = (ast: SchemaAST.AST, value: unknown, other: OtherKind): boolean =>
  nodeAdmits(ast, value, other) && (ast.checks === undefined || checksPass(ast.checks, ast, value))

/**
 * Whether a Schema takes an absence. `unknown` claims neither: a check of it
 * throws or answers later, and a union around the place may never ask it.
 */
export type Takes = 'fits' | 'refused' | 'unknown'

/** Of an absence: no other kind takes one but a `Void`, and the checks around that are asked of what it hands on, which this walk does not follow. */
const noOther: OtherKind = ast => ast._tag === 'Void' && unread('a Void')

/**
 * Whether `ast`'s type side takes `absence`: a null, an undefined, or the none
 * an `Option` stores. Its own checks are asked, so `Unknown`, `Json` and a
 * declaration are no special case.
 */
export const takes = (ast: SchemaAST.AST, absence: unknown): Takes => {
  try {
    return admits(SchemaAST.toType(ast), absence, noOther) ? 'fits' : 'refused'
  } catch {
    return 'unknown'
  }
}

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
 * Whether `value` is one the type side of `ast` admits, a template literal and
 * an index signature read as Effect's parser reads them. A check that throws admits
 * nothing, as a parse of it fails; a parse that has not answered throws, named.
 */
export const admitsType = (ast: SchemaAST.AST, value: unknown): boolean => {
  try {
    return admits(SchemaAST.toType(ast), value, otherAdmits)
  } catch (thrown) {
    if (typeof thrown === 'object' && thrown !== null && unanswered.has(thrown)) throw thrown
    return false
  }
}

/**
 * The test of what `ast`'s type side admits, as `Schema.is` makes it; throws
 * where `ast` holds a template literal or an index signature.
 */
export const typeAdmits = (ast: SchemaAST.AST): ((value: unknown) => boolean) => {
  const type = SchemaAST.toType(ast)
  readable(type, marks())
  return value => admits(type, value, otherAdmits)
}
