/**
 * Decoded form: whether a value a parse accepted is held as its Schema's type
 * side declares, walked under the interpretation that parse accepted. What
 * accepts a value is given (`Accepts`): the whole check asks Effect's parser
 * (`wholeCheck.ts`), and a read that chooses a union's member asks the same of
 * the Schema's own tests (`typeAdmits.ts`), so its page keeps no parser.
 */
import { Data, Option, Redacted, Result, SchemaAST } from 'effect'
import { hashSetItems, isEffectHashSet, isEffectOption, isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { indexKeys } from './indexSignatures.js'
import { isDataField } from './loweredRules.js'
import { keyedListOf } from './pathSchemaLists.js'
import { setElementOf } from './setElement.js'
import { isTable, readerOf } from './loweredTable.js'
import { isHeldList } from './pathStore.js'
import { classFields } from './classFields.js'
import {
  descriptorOf,
  errorProto,
  hasOwn,
  isOf,
  isPlainObject,
  ownKeys,
  prepend,
  protoOf,
  setItems,
  setProto,
  some,
} from './platform.js'
import { isPlainArray } from './stateCopy.js'
import { Segment } from './storedPath.js'
import { admitsType } from './typeAdmits.js'
import { mapOf, redactedInner } from './wholeCheckForms.js'
import { precedes } from './storedOrder.js'
import { keyOfRow, positionAst, unwrap } from './wholeCheckPath.js'

/** Why a value failed an owner's whole check, `at` from the place the check ran. */
export type WholeFailure = Data.TaggedEnum<{
  Invalid: { readonly at: ReadonlyArray<Segment> }
  /** The value holds, at `at`, `kind`: a value no copy can rebuild, which a state never holds. */
  Unreadable: { readonly at: ReadonlyArray<Segment>; readonly kind: string }
  Unavailable: {}
}>

export const WholeFailure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()

export type Outcome = Result.Result<void, WholeFailure>

export const passed: Outcome = Result.void

/** Whether a parse accepts `value` as one of the type-side `ast`, or why not. */
export type Accepts = (ast: SchemaAST.AST, value: unknown) => Outcome

export const invalid = (at: ReadonlyArray<Segment>): Outcome =>
  Result.fail(WholeFailure.Invalid({ at }))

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
      })

/** What the walk asks of a place it does not go into (`Unknown`, `Any`, `object`, a scalar). */
export type Leaf = (value: unknown) => Outcome

const anyLeaf: Leaf = () => passed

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

/** The walk of decoded form by the parse `parse`. */
export const walkBy = (parse: Accepts) => {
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

  /**
   * A struct's own keys in decoded form, then each field under its Schema:
   * declared fields, the least failing one reported, then the keys each index signature
   * matches (every role of a key is walked). `plain` is false for a class's
   * fields, held on its instance.
   */
  const walkObjects = (
    ast: SchemaAST.Objects,
    value: unknown,
    plain: boolean,
    atLeaf: Leaf,
  ): Outcome => {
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
    // The least failing field (`precedes`), so the place does not follow the order of declaration.
    let failed: { readonly name: PropertyKey; readonly outcome: Outcome } | undefined
    const properties = ast.propertySignatures
    for (let at = 0; at < properties.length; at++) {
      const property = properties[at]!
      if (!hasOwn(record, property.name)) continue
      if (failed !== undefined && !precedes(property.name, failed.name)) continue
      const walked =
        isDataField(record, property.name) || (constructed && isOwnData(record, property.name))
          ? walk(property.type, record[property.name], atLeaf)
          : invalid([])
      if (Result.isFailure(walked)) failed = { name: property.name, outcome: walked }
    }
    if (failed !== undefined) return below(segmentOf(failed.name), failed.outcome)
    const signatures = ast.indexSignatures
    for (let at = 0; at < signatures.length; at++) {
      const signature = signatures[at]!
      const keys = indexKeys(record, signature.parameter)
      for (let each = 0; each < keys.length; each++) {
        const key = keys[each]!
        const walked = isDataField(record, key)
          ? walk(signature.type, record[key], atLeaf)
          : invalid([])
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

  /**
   * Decoded form of `value` under the type-side `ast`, which Effect's parser
   * has accepted it by. A failure's `at` is a stored path from `value`.
   * `atLeaf` is asked of each place it does not go into; a step's check passes them.
   */
  const walk = (ast: SchemaAST.AST, value: unknown, atLeaf: Leaf = anyLeaf): Outcome => {
    const node = unwrap(ast)
    if (SchemaAST.isDeclaration(node)) return walkDeclaration(node, value, atLeaf)
    if (SchemaAST.isObjects(node)) return walkObjects(node, value, true, atLeaf)
    if (SchemaAST.isArrays(node)) {
      if (!isPlainArray(value)) return invalid([])
      for (let index = 0; index < value.length; index++) {
        const position = positionAst(node, index, value.length)
        const walked =
          isDataField(value, `${index}`) && Option.isSome(position)
            ? walk(position.value, value[index], atLeaf)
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
        onSome: chosen => walk(chosen, value, atLeaf),
      })
    }
    return atLeaf(value)
  }

  const walkDeclaration = (ast: SchemaAST.Declaration, value: unknown, atLeaf: Leaf): Outcome => {
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      const { field } = keyed.value
      if (!isHeldList(value) || !value.whole) return invalid([])
      // Read by the table module's own functions, never by a method the list's prototype holds.
      const reader = readerOf(value)
      if (reader === undefined || !isTable(value)) return invalid([])
      const rows = reader.rows(value)
      // The row as the declaration's parse reads it (its type parameter), not the list its annotation keeps.
      const rowAst = ast.typeParameters[0]
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index]
        const walked = rowAst === undefined ? invalid([]) : walk(rowAst, row, atLeaf)
        if (Result.isFailure(walked))
          return below(Segment.Key({ key: keyOfRow(row, field) }), walked)
      }
      return passed
    }
    const element = setElementOf(ast)
    if (Option.isSome(element)) {
      const hashed = isEffectHashSet(value)
      if (!hashed && !isOf(value, setProto)) return invalid([])
      const elements = hashed ? hashSetItems(value) : setItems(value)
      for (let index = 0; index < elements.length; index++) {
        const walked = walk(element.value, elements[index], atLeaf)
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
        const walked = walk(map.value.key, key, atLeaf)
        const whole = Result.isFailure(walked) ? walked : walk(map.value.value, held, atLeaf)
        if (Result.isFailure(whole)) return below(Segment.Key({ key }), whole)
      }
      return passed
    }
    const inner = optionInner(ast)
    if (Option.isSome(inner)) {
      return isEffectOption(value) && Option.isSome(value)
        ? walk(inner.value, value.value, atLeaf)
        : passed
    }
    const hidden = redactedInner(ast)
    if (Option.isSome(hidden)) {
      // The parse accepted a Redacted; its place stands for the value it hides.
      return isEffectRedacted(value)
        ? walk(hidden.value, Redacted.value(value), atLeaf)
        : invalid([])
    }
    const fields = classFields(ast)
    if (Option.isSome(fields)) {
      // Effect's check of a class tests the instance alone; its fields owe their struct too.
      const parsed = parse(fields.value, value)
      if (Result.isFailure(parsed)) return parsed
      const struct = unwrap(fields.value)
      return SchemaAST.isObjects(struct)
        ? walkObjects(struct, value, false, atLeaf)
        : walk(struct, value, atLeaf)
    }
    return atLeaf(value)
  }

  return walk
}

const byTests = /* @__PURE__ */ walkBy((ast, value) =>
  admitsType(ast, value) ? passed : invalid([]),
)

/** Whether the type-side `type` takes `value`, held as it declares: what the whole check of it says, asked with no parser. */
export const takesHeld = (type: SchemaAST.AST, value: unknown): boolean =>
  admitsType(type, value) && Result.isSuccess(byTests(type, value))
