/**
 * The whole-check oracle: whether a value is a value of a Schema,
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
 * a declared set, a map's keys and values, an `Option` and a
 * `Schema.Redacted` through what they hold.
 */
import {
  Cause,
  Data,
  Exit,
  Option,
  Predicate,
  Redacted,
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
import { indexKeys, keyOfRow, positionAst, storedPathOf, unwrap } from './wholeCheckPath.js'

/** Why a value failed an owner's whole check, `at` from the place the check ran. */
export type WholeFailure = Data.TaggedEnum<{
  Invalid: { readonly at: ReadonlyArray<Segment> }
  Unavailable: {}
}>

export const WholeFailure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()

export type Outcome = Result.Result<void, WholeFailure>

export const passed: Outcome = Result.void

const invalid = (at: ReadonlyArray<Segment>): Outcome => Result.fail(WholeFailure.Invalid({ at }))

/**
 * `outcome` of a check one `segment` below: a failure's `at` gains the
 * segment. The walk builds a stored path only as a failure returns, so a
 * passing check allocates none.
 */
const below = (segment: Segment, outcome: Outcome): Outcome =>
  Result.isSuccess(outcome)
    ? outcome
    : WholeFailure.$match(outcome.failure, {
        Invalid: ({ at }) => invalid([segment, ...at]),
        Unavailable: () => outcome,
      })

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

/** The one parse of `value` under the type-side `ast`, its issue translated to a stored path from `value`. */
export const parse = (ast: SchemaAST.AST, value: unknown): Outcome => {
  const exit = parserOf(ast)(value)
  if (Exit.isSuccess(exit)) return passed
  const reasons = exit.cause.reasons
  if (reasons.some(reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))) {
    return Result.fail(WholeFailure.Unavailable())
  }
  const failed = reasons.find(Cause.isFailReason)
  if (failed === undefined) throw Cause.squash(exit.cause)
  return invalid(storedPathOf(ast, value, failed.error))
}

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ast.annotations?.['~constructor'] !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()

/**
 * The Schema a `Schema.Redacted` declaration holds its value under; none for
 * any other AST. Effect's parse of a Redacted checks the value it hides, so
 * decoded form walks that value too: a Redacted is a known form, as an
 * `Option` is.
 */
const redactedInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  Predicate.isObject(ast.annotations?.representation) &&
  ast.annotations.representation['id'] === 'effect/schema/Redacted' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

/**
 * Effect's `HashMap.isHashMap`, read by the type id it tests (Effect 4.2's
 * `internal/hashMap`, which `HashMap` does not export): importing `HashMap`
 * would keep it in every page that steps, map or not. `test/whole-check.test.ts`
 * walks a `Schema.HashMap` through it, so a renamed id fails there.
 */
const isHashMap = (value: unknown): boolean => Predicate.hasProperty(value, '~effect/HashMap')

interface MapForm {
  readonly key: SchemaAST.AST
  readonly value: SchemaAST.AST
  /** The entries of a value the parse accepted, as the parse reads them; none where it is not of this form. */
  readonly entries: (value: unknown) => Option.Option<Iterable<readonly [unknown, unknown]>>
}

/**
 * The key and value Schemas of a `Schema.ReadonlyMap` or `Schema.HashMap`
 * declaration; none for any other AST. Effect's parse of either checks its
 * entries as a list of `[key, value]` pairs, so decoded form walks each key
 * and value too.
 */
const mapOf = (ast: SchemaAST.AST): Option.Option<MapForm> => {
  if (
    !SchemaAST.isDeclaration(ast) ||
    !Predicate.isObject(ast.annotations?.representation) ||
    ast.typeParameters.length !== 2
  ) {
    return Option.none()
  }
  const [key, value] = ast.typeParameters as readonly [SchemaAST.AST, SchemaAST.AST]
  switch (ast.annotations.representation['id']) {
    case 'effect/schema/ReadonlyMap':
      return Option.some({
        key,
        value,
        entries: held => (held instanceof Map ? Option.some(held.entries()) : Option.none()),
      })
    case 'effect/schema/HashMap':
      return Option.some({
        key,
        value,
        entries: held =>
          isHashMap(held) && Predicate.isIterable(held)
            ? Option.some(held as Iterable<readonly [unknown, unknown]>) // cast: a HashMap iterates its `[key, value]` entries
            : Option.none(),
      })
    default:
      return Option.none()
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
    const parsed = parse(member, value)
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

export const isPlainObject = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether `owner`'s own `key` is an enumerable data property, as a decoded value's present fields are. */
export const isDataField = (owner: object, key: PropertyKey): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key)
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
}

/**
 * A struct's own keys in decoded form, then each field under its Schema:
 * declared fields in declaration order, then the keys each index signature
 * matches (every role of a key is walked). `plain` is false for a class's
 * fields, held on its instance.
 */
const walkObjects = (ast: SchemaAST.Objects, value: unknown, plain: boolean): Outcome => {
  if (plain ? !isPlainObject(value) : typeof value !== 'object' || value === null) {
    return invalid([])
  }
  const record = value as Record<PropertyKey, unknown>
  // Built only for a failure's segment: a declared name is a field, any other key a runtime key.
  const segmentOf = (key: PropertyKey): Segment =>
    typeof key !== 'number' && ast.propertySignatures.some(property => property.name === key)
      ? Segment.Field({ name: key })
      : Segment.Key({ key })
  for (const property of ast.propertySignatures) {
    if (!Object.hasOwn(record, property.name)) continue
    const walked = isDataField(record, property.name)
      ? walk(property.type, record[property.name])
      : invalid([])
    if (Result.isFailure(walked)) return below(segmentOf(property.name), walked)
  }
  for (const signature of ast.indexSignatures) {
    for (const key of indexKeys(record, signature.parameter)) {
      const walked = isDataField(record, key) ? walk(signature.type, record[key]) : invalid([])
      if (Result.isFailure(walked)) return below(segmentOf(key), walked)
    }
  }
  for (const key of Reflect.ownKeys(record)) {
    if (!isDataField(record, key)) return invalid([segmentOf(key)])
  }
  return passed
}

/**
 * Decoded form of `value` under the type-side `ast`, which Effect's parser
 * has accepted it by. A failure's `at` is a stored path from `value`.
 */
export const walk = (ast: SchemaAST.AST, value: unknown): Outcome => {
  const node = unwrap(ast)
  if (SchemaAST.isDeclaration(node)) return walkDeclaration(node, value)
  if (SchemaAST.isObjects(node)) return walkObjects(node, value, true)
  if (SchemaAST.isArrays(node)) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
      return invalid([])
    }
    for (let index = 0; index < value.length; index++) {
      const position = positionAst(node, index, value.length)
      const walked =
        isDataField(value, String(index)) && Option.isSome(position)
          ? walk(position.value, value[index])
          : invalid([])
      if (Result.isFailure(walked)) return below(Segment.Index({ index }), walked)
    }
    return passed
  }
  if (SchemaAST.isUnion(node)) {
    const member = acceptedMember(node, value)
    if (Result.isFailure(member)) return Result.fail(member.failure)
    return Option.match(member.success, {
      onNone: () => invalid([]),
      onSome: chosen => walk(chosen, value),
    })
  }
  return passed
}

const walkDeclaration = (ast: SchemaAST.Declaration, value: unknown): Outcome => {
  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed)) {
    const { field, list } = keyed.value
    if (!isHeldList(value) || !value.whole) return invalid([])
    const rows = value.toArray()
    for (const [index, row] of rows.entries()) {
      const position = positionAst(list, index, rows.length)
      const walked = Option.isSome(position) ? walk(position.value, row) : invalid([])
      if (Result.isFailure(walked)) return below(Segment.Key({ key: keyOfRow(row, field) }), walked)
    }
    return passed
  }
  const set = setListOf(ast)
  if (Option.isSome(set)) {
    if (!(value instanceof Set)) return invalid([])
    let index = 0
    for (const element of value) {
      const walked = walk(set.value.element, element)
      if (Result.isFailure(walked)) return below(Segment.Index({ index }), walked)
      index++
    }
    return passed
  }
  const map = mapOf(ast)
  if (Option.isSome(map)) {
    const entries = map.value.entries(value)
    if (Option.isNone(entries)) return invalid([])
    // An entry is found by its key, whether its key or its value is out of form.
    for (const [key, held] of entries.value) {
      const walked = walk(map.value.key, key)
      const whole = Result.isFailure(walked) ? walked : walk(map.value.value, held)
      if (Result.isFailure(whole)) return below(Segment.Key({ key }), whole)
    }
    return passed
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    return Option.isOption(value) && Option.isSome(value) ? walk(inner.value, value.value) : passed
  }
  const hidden = redactedInner(ast)
  if (Option.isSome(hidden)) {
    // The parse accepted a Redacted; its place stands for the value it hides.
    return Redacted.isRedacted(value) ? walk(hidden.value, Redacted.value(value)) : invalid([])
  }
  const fields = classFields(ast)
  if (Option.isSome(fields)) {
    // Effect's check of a class tests the instance alone; its fields owe their struct too.
    const parsed = parse(fields.value, value)
    if (Result.isFailure(parsed)) return parsed
    const struct = unwrap(fields.value)
    return SchemaAST.isObjects(struct) ? walkObjects(struct, value, false) : walk(struct, value)
  }
  return passed
}

/**
 * The whole check of `value` against the Schema whose AST is `ast`: Effect's
 * type-side parse, then decoded form under the interpretation it accepted.
 * A failure's `at` is a stored path from `value`.
 */
export const wholeCheck = (ast: SchemaAST.AST, value: unknown): Outcome =>
  checkOfType(SchemaAST.toType(ast), value)

/** The whole check of `value` against an AST already on its type side. */
export const checkOfType = (type: SchemaAST.AST, value: unknown): Outcome => {
  const parsed = parse(type, value)
  return Result.isFailure(parsed) ? parsed : walk(type, value)
}

/** One Schema's whole check of a value, as a step holds it. */
export type WholeCheck = (value: unknown) => Outcome

/** `schema`'s whole check, its type side found once. */
export const checkerOf = (schema: Schema.Top): WholeCheck => {
  const type = SchemaAST.toType(schema.ast)
  return value => checkOfType(type, value)
}

/**
 * Why the whole check cannot walk `ast`, where it cannot: a declaration with
 * type parameters other than MetaKit's held forms, an `Option`, a
 * `Schema.Redacted`, a `Schema.ReadonlyMap` or `Schema.HashMap`, or a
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
      const map = mapOf(node)
      if (Option.isSome(map)) {
        return Option.orElse(visit(map.value.key), () => visit(map.value.value))
      }
      const inner = optionInner(node)
      if (Option.isSome(inner)) return visit(inner.value)
      const hidden = redactedInner(node)
      if (Option.isSome(hidden)) return visit(hidden.value)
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
