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
  Redacted,
  Result,
  Schema,
  SchemaAST,
  type SchemaIssue,
  SchemaParser,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { isDataField } from './loweredRules.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { isTable, readerOf } from './loweredTable.js'
import { isHeldList } from './pathStore.js'
import {
  concat,
  descriptorOf,
  errorProto,
  facts,
  find,
  hasOwn,
  isOf,
  map,
  marks,
  objectProto,
  ownKeys,
  prepend,
  protoOf,
  setItems,
  setProto,
  some,
} from './platform.js'
import { watchEnd, watchStart } from './platformWatch.js'
import { copying, isPlainArray, isStop, Stop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { Segment } from './storedPath.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'
import { indexKeys, keyOfRow, positionAst, storedPathOf, unwrap } from './wholeCheckPath.js'

/** Why a value failed an owner's whole check, `at` from the place the check ran. */
export type WholeFailure = Data.TaggedEnum<{
  Invalid: { readonly at: ReadonlyArray<Segment> }
  /** The value holds, at `at`, `kind`: a value no copy can rebuild, which a state never holds. */
  Unreadable: { readonly at: ReadonlyArray<Segment>; readonly kind: string }
  Unavailable: {}
  /** The built-in `name` was replaced while the check ran. */
  PlatformChanged: { readonly name: string }
}>

export const WholeFailure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()

export type Outcome = Result.Result<void, WholeFailure>

export const passed: Outcome = Result.void

/** A whole check's answer: the copy it checked, which is the value, or why it failed. */
export type Checked = Result.Result<unknown, WholeFailure>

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
        Invalid: ({ at }) => invalid(prepend(segment, at)),
        Unreadable: ({ at, kind }) =>
          Result.fail(WholeFailure.Unreadable({ at: prepend(segment, at), kind })),
        Unavailable: () => outcome,
        PlatformChanged: () => outcome,
      })

type Parse = (value: unknown) => Exit.Exit<unknown, SchemaIssue.Issue>

const parsers = facts<SchemaAST.AST, Parse>() // state: one type-side AST's parser, made once (an AST never changes); it dies with the AST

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
  if (
    some(reasons, reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))
  ) {
    return Result.fail(WholeFailure.Unavailable())
  }
  const failed = find(reasons, Cause.isFailReason)
  if (failed === undefined) throw Cause.squash(exit.cause)
  return invalid(storedPathOf(ast, value, failed.error))
}

/** The member of `union` Effect's parser accepts `value` through: the first that parses, or for `oneOf` the only one. */
const acceptedMember = (
  union: SchemaAST.Union,
  value: unknown,
): Result.Result<Option.Option<SchemaAST.AST>, WholeFailure> => {
  const oneOf = union.options?.mode === 'oneOf'
  let chosen: Option.Option<SchemaAST.AST> = Option.none()
  for (let at = 0; at < union.types.length; at++) {
    const member = union.types[at]!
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
  const proto: unknown = protoOf(value)
  return proto === objectProto || proto === null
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
    typeof key !== 'number' && some(ast.propertySignatures, property => property.name === key)
      ? Segment.Field({ name: key })
      : Segment.Key({ key })
  // An `Error` class's own construction sets properties that are not enumerable (the platform's
  // `stack` accessor, Effect's arguments, a `message` or `cause` its fields declare or not). The
  // value checked is a copy, built by the class's own construction, so none of them is a caller's.
  const constructed = !plain && isError(record)
  const properties = ast.propertySignatures
  for (let at = 0; at < properties.length; at++) {
    const property = properties[at]!
    if (!hasOwn(record, property.name)) continue
    const walked =
      isDataField(record, property.name) || (constructed && isOwnData(record, property.name))
        ? walk(property.type, record[property.name])
        : invalid([])
    if (Result.isFailure(walked)) return below(segmentOf(property.name), walked)
  }
  const signatures = ast.indexSignatures
  for (let at = 0; at < signatures.length; at++) {
    const signature = signatures[at]!
    const keys = indexKeys(record, signature.parameter)
    for (let each = 0; each < keys.length; each++) {
      const key = keys[each]!
      const walked = isDataField(record, key) ? walk(signature.type, record[key]) : invalid([])
      if (Result.isFailure(walked)) return below(segmentOf(key), walked)
    }
  }
  // Those its fields do not declare are not state, so not read.
  const keys = ownKeys(record)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (isDataField(record, key)) continue
    if (constructed && descriptorOf(record, key)?.enumerable === false) continue
    return invalid([segmentOf(key)])
  }
  return passed
}

/** Whether `owner` holds `key` as an own data property, enumerable or not. */
const isOwnData = (owner: object, key: PropertyKey): boolean => {
  const descriptor = descriptorOf(owner, key)
  return descriptor !== undefined && hasOwn(descriptor, 'value')
}

/** Whether `value`'s prototype chain holds `Error.prototype` as it was at load. */
const isError = (value: object): boolean => {
  for (let at: unknown = protoOf(value); typeof at === 'object' && at !== null; at = protoOf(at))
    if (at === errorProto) return true
  return false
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
    if (!isPlainArray(value)) return invalid([])
    for (let index = 0; index < value.length; index++) {
      const position = positionAst(node, index, value.length)
      const walked =
        isDataField(value, `${index}`) && Option.isSome(position)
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
    // Read by the table module's own functions, never by a method the list's prototype holds.
    const reader = readerOf(value)
    if (reader === undefined || !isTable(value)) return invalid([])
    const rows = reader.rows(value)
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]
      const position = positionAst(list, index, rows.length)
      const walked = Option.isSome(position) ? walk(position.value, row) : invalid([])
      if (Result.isFailure(walked)) return below(Segment.Key({ key: keyOfRow(row, field) }), walked)
    }
    return passed
  }
  const set = setListOf(ast)
  if (Option.isSome(set)) {
    if (!isOf(value, setProto)) return invalid([])
    const elements = setItems(value)
    for (let index = 0; index < elements.length; index++) {
      const walked = walk(set.value.element, elements[index])
      if (Result.isFailure(walked)) return below(Segment.Index({ index }), walked)
    }
    return passed
  }
  const map = mapOf(ast)
  if (Option.isSome(map)) {
    const entries = map.value.entriesOf(value)
    if (Option.isNone(entries)) return invalid([])
    // An entry is found by its key, whether its key or its value is out of form.
    for (let at = 0; at < entries.value.length; at++) {
      const key = entries.value[at]![0]
      const held = entries.value[at]![1]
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
 * The whole check of `value` against the Schema whose AST is `ast`, made on
 * a copy of it (`checkOfType`): Effect's type-side parse, then decoded form
 * under the interpretation it accepted. A failure's `at` is a stored path
 * from `value`.
 */
export const wholeCheck = (ast: SchemaAST.AST, value: unknown): Checked =>
  checkOfType(SchemaAST.toType(ast), value)

/** Effect's parse of `value`, then its decoded form: the whole check of a copy a check made. */
export const checkData = (type: SchemaAST.AST, value: unknown): Outcome => {
  const parsed = parse(type, value)
  return Result.isFailure(parsed) ? parsed : walk(type, value)
}

/** The failure a copy's `Stop` gives: an accessor or a property that is not data is `Invalid`; a value no copy rebuilds is `Unreadable`. */
export const stopped = (stop: Stop<Segment>): Result.Result<never, WholeFailure> =>
  Result.fail(
    stop.kind === undefined
      ? WholeFailure.Invalid({ at: stop.at })
      : WholeFailure.Unreadable({ at: stop.at, kind: stop.kind }),
  )

/**
 * The whole check of `value` against an AST already on its type side, within
 * a check already watched (`watched`): a copy of it made by one read
 * (`stateCopy.ts`), then Effect's parse and decoded form of the copy, which
 * nothing else can reach. With the copy, which is the value the check
 * vouches for.
 */
const checkWithin = (type: SchemaAST.AST, value: unknown): Checked => {
  const copy = copyUnder(type, value, undefined, copying())
  if (isStop<Segment>(copy)) return stopped(copy)
  const checked = checkData(type, copy)
  return Result.isFailure(checked) ? checked : Result.succeed(copy)
}

/**
 * `check` run as one frame of `platformWatch.ts`: refused as
 * `PlatformChanged` where a built-in it may call was replaced while it ran.
 */
export const watched = (check: () => Checked): Checked => {
  const frame = watchStart()
  let checked: Checked
  let changed: string | undefined
  try {
    checked = check()
  } finally {
    changed = watchEnd(frame)
  }
  return changed === undefined
    ? checked
    : Result.fail(WholeFailure.PlatformChanged({ name: changed }))
}

/** `checkWithin`, watched: the oracle, and the check of a machine's start. */
export const checkOfType = (type: SchemaAST.AST, value: unknown): Checked =>
  watched(() => checkWithin(type, value))

/** One Schema's whole check of a value, as a step holds it: the copy it checked, or why it failed. */
export type WholeCheck = (value: unknown) => Checked

/** `schema`'s whole check, its type side found once. */
export const checkerOf = (schema: Schema.Top): WholeCheck => {
  const type = SchemaAST.toType(schema.ast)
  return value => checkOfType(type, value)
}

/** `checkerOf` within a step, which watches the platform itself: the check of its input and supplied values. */
export const checkerWithin = (schema: Schema.Top): WholeCheck => {
  const type = SchemaAST.toType(schema.ast)
  return value => checkWithin(type, value)
}

/**
 * Why the whole check cannot walk `ast`, where it cannot: a declaration with
 * type parameters other than MetaKit's held forms, an `Option`, a
 * `Schema.Redacted`, a `Schema.ReadonlyMap` or `Schema.HashMap`, or a
 * `Schema.Class`, since a retained Schema node cannot show what its callback
 * validated. A Schema that holds one is declined where it is bound.
 */
export const unwalkable = (ast: SchemaAST.AST): Option.Option<string> => {
  const seen = marks()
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
      ? concat(
          map(node.propertySignatures, p => p.type),
          map(node.indexSignatures, s => s.type),
        )
      : SchemaAST.isArrays(node)
        ? concat(node.elements, node.rest)
        : SchemaAST.isUnion(node)
          ? node.types
          : []
    for (let at = 0; at < children.length; at++) {
      const found = visit(children[at]!)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  return visit(SchemaAST.toType(ast))
}
