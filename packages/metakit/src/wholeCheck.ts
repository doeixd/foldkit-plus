/**
 * The whole-check oracle (row 225 A): whether a value is a value of a Schema,
 * by Effect's own parser, and held in decoded form under the interpretation
 * that parser accepted. A step runs it on every occurrence of its contract
 * after its writes; an entry runs it on what it installs.
 *
 * The verdict and the first issue come from one type-side parse
 * (`SchemaParser.decodeUnknownExit` with default options), read through its
 * `Cause`: an issue is `Invalid`, a check that could not finish synchronously
 * is `Unavailable`, and any other defect is rethrown. Decoded form is then
 * walked on the stored value: a union under the member Effect chose (a
 * representation failure never tries the next member), a `Schema.Class`
 * instance under its field struct as well as its instance test, a keyed list,
 * a declared set and an `Option` through what they hold.
 */
import {
  Cause,
  Data,
  Exit,
  Option,
  Result,
  Schema,
  SchemaAST,
  type SchemaIssue,
  SchemaParser,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { Segment } from './storedPath.js'

/** Why a value failed an owner's whole check, `at` from the place the check ran. */
export type WholeFailure = Data.TaggedEnum<{
  Invalid: { readonly at: ReadonlyArray<Segment> }
  Unavailable: {}
}>

export const WholeFailure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()

type Outcome = Result.Result<void, WholeFailure>

const passed: Outcome = Result.void

const invalid = (at: ReadonlyArray<Segment>): Outcome => Result.fail(WholeFailure.Invalid({ at }))

type Parse = (value: unknown) => Exit.Exit<unknown, SchemaIssue.Issue>

const parsers = new WeakMap<SchemaAST.AST, Parse>() // state: one type-side AST's parser, made once (an AST never changes); it dies with the AST

const parserOf = (ast: SchemaAST.AST): Parse => {
  const known = parsers.get(ast)
  if (known !== undefined) return known
  // cast: a state's type side asks no service; one that does fails its parse, read below as a defect
  const schema = Schema.make(ast) as Schema.ConstraintDecoder<unknown, never>
  const made = SchemaParser.decodeUnknownExit(schema)
  parsers.set(ast, made)
  return made
}

/** The one parse of `value` under the type-side `ast`, its issue translated to a stored path from `place`. */
const parseAt = (ast: SchemaAST.AST, value: unknown, place: ReadonlyArray<Segment>): Outcome => {
  const exit = parserOf(ast)(value)
  if (Exit.isSuccess(exit)) return passed
  const reasons = exit.cause.reasons
  if (reasons.some(reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))) {
    return Result.fail(WholeFailure.Unavailable())
  }
  const failed = reasons.find(Cause.isFailReason)
  if (failed === undefined) throw Cause.squash(exit.cause)
  return invalid([...place, ...storedPathOf(ast, value, failed.error)])
}

/**
 * `ast`'s type side, past any suspension. A held form's annotation keeps its
 * list as declared, encoding included, so each node is projected where it is
 * reached (Effect caches the projection).
 */
const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = SchemaAST.toType(ast)
  while (SchemaAST.isSuspend(current)) current = SchemaAST.toType(current.thunk())
  return current
}

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ast.annotations?.['~constructor'] !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()

const keyOfRow = (row: unknown, field: string): unknown =>
  typeof row === 'object' && row !== null ? (row as Record<string, unknown>)[field] : undefined

/** The AST of position `index` of a list or tuple of `length` items, as Effect's parser places it. */
const positionAst = (
  ast: SchemaAST.Arrays,
  index: number,
  length: number,
): Option.Option<SchemaAST.AST> => {
  if (index < ast.elements.length) return Option.some(ast.elements[index]!)
  const [head, ...tail] = ast.rest
  if (head === undefined) return Option.none()
  const tailStart = Math.max(ast.elements.length, length - tail.length)
  return Option.some(index >= tailStart ? tail[index - tailStart]! : head)
}

/**
 * The keys of `input` Effect's parser reads under an index signature with
 * `parameter`: enumerable ones only. Effect 4.2 exports this at run time and
 * marks it internal; it is the parser's own choice (`SchemaAST.ts:2640`), so
 * the walk reads it rather than a copy.
 */
const indexKeys = (input: object, parameter: SchemaAST.AST): ReadonlyArray<PropertyKey> =>
  // cast: the run-time export the parser itself calls, absent from the published declarations
  (
    SchemaAST as unknown as {
      readonly getIndexSignatureKeys: (
        input: object,
        parameter: SchemaAST.AST,
      ) => ReadonlyArray<PropertyKey>
    }
  ).getIndexSignatureKeys(input, parameter)

const isIndex = (key: PropertyKey): key is number | string =>
  typeof key === 'number' || (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key))

/** The index signature of `ast` a key falls under, where one does. */
const indexSignatureOf = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
): Option.Option<SchemaAST.IndexSignature> =>
  Option.fromNullishOr(
    ast.indexSignatures.find(signature =>
      indexKeys({ [key]: true }, signature.parameter).includes(key),
    ),
  )

interface Step {
  readonly segment: Segment
  readonly ast: SchemaAST.AST
  readonly value: unknown
}

/**
 * One step of an issue's path into a stored place; none where the key is not
 * a stored step there. A union is never stepped into: an issue below one is
 * from a member that did not match (Effect wraps it in `AnyOf`), so it is the union's.
 */
const stepInto = (ast: SchemaAST.AST, value: unknown, key: PropertyKey): Option.Option<Step> => {
  if (SchemaAST.isDeclaration(ast)) {
    return Option.flatMap(keyedListOf(ast), ({ field, list }) => {
      if (!isHeldList(value) || !isIndex(key)) return Option.none()
      const index = Number(key)
      return Option.flatMap(value.at(index), row =>
        Option.map(positionAst(list, index, value.size), rowAst => ({
          segment: Segment.Key({ key: keyOfRow(row, field) }),
          ast: rowAst,
          value: row,
        })),
      )
    })
  }
  const child =
    typeof value === 'object' && value !== null
      ? (value as Record<PropertyKey, unknown>)[key]
      : undefined
  if (SchemaAST.isObjects(ast)) {
    const declared = ast.propertySignatures.find(property => property.name === key)
    if (declared !== undefined) {
      return Option.some({
        segment: Segment.Field({ name: key as string | symbol }),
        ast: declared.type,
        value: child,
      })
    }
    return Option.map(indexSignatureOf(ast, key), signature => ({
      segment: Segment.Key({ key }),
      ast: signature.type,
      value: child,
    }))
  }
  if (SchemaAST.isArrays(ast) && Array.isArray(value) && isIndex(key)) {
    const index = Number(key)
    return Option.map(positionAst(ast, index, value.length), position => ({
      segment: Segment.Index({ index }),
      ast: position,
      value: child,
    }))
  }
  return Option.none()
}

/**
 * Effect's first issue as a stored path: its path walked down from `ast`
 * until a step that is not stored (a synthetic `Option` or set segment, a
 * filter's own path, a union that matched no member), a row's position read
 * as that row's key.
 */
const storedPathOf = (
  root: SchemaAST.AST,
  rootValue: unknown,
  first: SchemaIssue.Issue,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let ast = unwrap(root)
  let value = rootValue
  let issue = first
  for (;;) {
    switch (issue._tag) {
      case 'Composite':
        issue = issue.issues[0]
        continue
      case 'Pointer': {
        for (const key of issue.path) {
          const step = stepInto(ast, value, key)
          if (Option.isNone(step)) return at
          at.push(step.value.segment)
          ast = unwrap(step.value.ast)
          value = step.value.value
        }
        issue = issue.issue
        continue
      }
      case 'Filter':
      case 'Encoding':
      case 'AnyOf':
      case 'OneOf':
      case 'InvalidType':
      case 'InvalidValue':
      case 'MissingKey':
      case 'UnexpectedKey':
      case 'Forbidden':
        return at
      default:
        return issue satisfies never
    }
  }
}

/** The member of `union` Effect's parser accepts `value` through: the first that parses, or for `oneOf` the only one. */
const acceptedMember = (
  union: SchemaAST.Union,
  value: unknown,
): Result.Result<Option.Option<SchemaAST.AST>, WholeFailure> => {
  const oneOf = union.options?.mode === 'oneOf'
  let chosen: Option.Option<SchemaAST.AST> = Option.none()
  for (const member of union.types) {
    const parsed = parseAt(member, value, [])
    if (Result.isFailure(parsed)) {
      if (parsed.failure._tag === 'Unavailable') return Result.fail(parsed.failure)
      continue
    }
    if (!oneOf) return Result.succeed(Option.some(member))
    if (Option.isSome(chosen)) return Result.succeed(Option.none())
    chosen = Option.some(member)
  }
  return Result.succeed(chosen)
}

const isPlainObject = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether `owner`'s own `key` is an enumerable data property, as a decoded value's present fields are. */
const isDataField = (owner: object, key: PropertyKey): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key)
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
}

/**
 * A struct's own keys in decoded form, then each field under its Schema:
 * declared fields in declaration order, then the keys each index signature
 * matches (every role of a key is walked). `plain` is false for a class's
 * fields, held on its instance.
 */
const walkObjects = (
  ast: SchemaAST.Objects,
  value: unknown,
  place: ReadonlyArray<Segment>,
  plain: boolean,
): Outcome => {
  if (plain ? !isPlainObject(value) : typeof value !== 'object' || value === null) {
    return invalid(place)
  }
  const record = value as Record<PropertyKey, unknown>
  const declared = new Set<PropertyKey>(ast.propertySignatures.map(property => property.name))
  const segmentOf = (key: PropertyKey): Segment =>
    declared.has(key) && typeof key !== 'number'
      ? Segment.Field({ name: key })
      : Segment.Key({ key })
  for (const property of ast.propertySignatures) {
    if (!Object.hasOwn(record, property.name)) continue
    const at = [...place, segmentOf(property.name)]
    if (!isDataField(record, property.name)) return invalid(at)
    const walked = walk(property.type, record[property.name], at)
    if (Result.isFailure(walked)) return walked
  }
  for (const signature of ast.indexSignatures) {
    for (const key of indexKeys(record, signature.parameter)) {
      const at = [...place, segmentOf(key)]
      if (!isDataField(record, key)) return invalid(at)
      const walked = walk(signature.type, record[key], at)
      if (Result.isFailure(walked)) return walked
    }
  }
  for (const key of Reflect.ownKeys(record)) {
    if (!isDataField(record, key)) return invalid([...place, segmentOf(key)])
  }
  return passed
}

/** Decoded form of `value` under the type-side `ast`, which Effect's parser has accepted it by. */
const walk = (ast: SchemaAST.AST, value: unknown, place: ReadonlyArray<Segment>): Outcome => {
  const node = unwrap(ast)
  if (SchemaAST.isDeclaration(node)) return walkDeclaration(node, value, place)
  if (SchemaAST.isObjects(node)) return walkObjects(node, value, place, true)
  if (SchemaAST.isArrays(node)) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
      return invalid(place)
    }
    for (let index = 0; index < value.length; index++) {
      const at = [...place, Segment.Index({ index })]
      if (!isDataField(value, String(index))) return invalid(at)
      const position = positionAst(node, index, value.length)
      if (Option.isNone(position)) return invalid(at)
      const walked = walk(position.value, value[index], at)
      if (Result.isFailure(walked)) return walked
    }
    return passed
  }
  if (SchemaAST.isUnion(node)) {
    const member = acceptedMember(node, value)
    if (Result.isFailure(member)) return Result.fail(member.failure)
    return Option.match(member.success, {
      onNone: () => invalid(place),
      onSome: chosen => walk(chosen, value, place),
    })
  }
  return passed
}

const walkDeclaration = (
  ast: SchemaAST.Declaration,
  value: unknown,
  place: ReadonlyArray<Segment>,
): Outcome => {
  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed)) {
    const { field, list } = keyed.value
    if (!isHeldList(value) || !value.whole) return invalid(place)
    const rows = value.toArray()
    for (const [index, row] of rows.entries()) {
      const position = positionAst(list, index, rows.length)
      const at = [...place, Segment.Key({ key: keyOfRow(row, field) })]
      if (Option.isNone(position)) return invalid(at)
      const walked = walk(position.value, row, at)
      if (Result.isFailure(walked)) return walked
    }
    return passed
  }
  const set = setListOf(ast)
  if (Option.isSome(set)) {
    if (!(value instanceof Set)) return invalid(place)
    let index = 0
    for (const element of value) {
      const walked = walk(set.value.element, element, [...place, Segment.Index({ index })])
      if (Result.isFailure(walked)) return walked
      index++
    }
    return passed
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    return Option.isOption(value) && Option.isSome(value)
      ? walk(inner.value, value.value, place)
      : passed
  }
  const fields = classFields(ast)
  if (Option.isSome(fields)) {
    // Effect's check of a class tests the instance alone; its fields owe their struct too.
    const parsed = parseAt(fields.value, value, place)
    if (Result.isFailure(parsed)) return parsed
    const struct = unwrap(fields.value)
    return SchemaAST.isObjects(struct)
      ? walkObjects(struct, value, place, false)
      : walk(struct, value, place)
  }
  return passed
}

/**
 * The whole check of `value` against the Schema whose AST is `ast`: Effect's
 * type-side parse, then decoded form under the interpretation it accepted.
 * A failure's `at` is a stored path from `value`.
 */
export const wholeCheck = (ast: SchemaAST.AST, value: unknown): Outcome => {
  const type = SchemaAST.toType(ast)
  const parsed = parseAt(type, value, [])
  return Result.isFailure(parsed) ? parsed : walk(type, value, [])
}

/**
 * Why the whole check cannot walk `ast`, where it cannot: a declaration with
 * type parameters other than MetaKit's held forms, an `Option` or a
 * `Schema.Class`, since a retained Schema node cannot show what its callback
 * validated. A Schema that holds one is declined where it is bound.
 */
export const unwalkable = (ast: SchemaAST.AST): Option.Option<string> => {
  const seen = new Set<SchemaAST.AST>()
  const visit = (node: SchemaAST.AST): Option.Option<string> => {
    if (seen.has(node)) return Option.none()
    seen.add(node)
    if (SchemaAST.isSuspend(node)) return visit(node.thunk())
    if (SchemaAST.isDeclaration(node)) {
      const keyed = keyedListOf(node)
      if (Option.isSome(keyed)) return visit(keyed.value.list)
      const set = setListOf(node)
      if (Option.isSome(set)) return visit(set.value.element)
      const inner = optionInner(node)
      if (Option.isSome(inner)) return visit(inner.value)
      const fields = classFields(node)
      if (Option.isSome(fields)) return visit(fields.value)
      if (node.typeParameters.length === 0) return Option.none()
      const name = node.annotations?.identifier
      return Option.some(
        `holds a declaration${typeof name === 'string' ? ` (${name})` : ''} whose parameters the whole check cannot walk`,
      )
    }
    const children: ReadonlyArray<SchemaAST.AST> = SchemaAST.isObjects(node)
      ? [...node.propertySignatures.map(p => p.type), ...node.indexSignatures.map(s => s.type)]
      : SchemaAST.isArrays(node)
        ? [...node.elements, ...node.rest]
        : SchemaAST.isUnion(node)
          ? node.types
          : []
    for (const child of children) {
      const found = visit(child)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  return visit(SchemaAST.toType(ast))
}
