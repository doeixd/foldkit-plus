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
import { keyedDeclarations, type KeyedDeclared } from './keySelection.js'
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

type Outcome = Result.Result<void, WholeFailure>

const passed: Outcome = Result.void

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
const parse = (ast: SchemaAST.AST, value: unknown): Outcome => {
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
const walk = (ast: SchemaAST.AST, value: unknown): Outcome => {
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

const checkOfType = (type: SchemaAST.AST, value: unknown): Outcome => {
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
 * How a node's whole check splits over its parts, so a step checks only the
 * parts it changed (the design in
 * `docs/design/metakit/probes/design-225b-incremental-2026-12-13.md`):
 * - `Fields`, a struct with no checks of its own and no index signatures,
 *   passes where each declared field present passes, with its own keys and
 *   prototype as decoded form needs them;
 * - `Items`, a list or tuple with no checks of its own, passes where each
 *   position passes under the AST its index and the length choose;
 * - `Rows`, a keyed list with no checks of its own whose key every row's
 *   parse keeps, passes where each row passes, its keys distinct by the
 *   list's own making;
 * - `Whole`, every other node, is checked whole.
 */
type Plan = Data.TaggedEnum<{
  Whole: { readonly type: SchemaAST.AST }
  Fields: { readonly fields: ReadonlyMap<PropertyKey, SchemaAST.AST> }
  Items: { readonly node: SchemaAST.Arrays }
  Rows: {
    readonly declared: KeyedDeclared
    readonly parsed: SchemaAST.AST
    readonly walked: SchemaAST.AST
  }
}>

const Plan = /* @__PURE__ */ Data.taggedEnum<Plan>()

const plans = new WeakMap<SchemaAST.AST, Plan>() // state: one AST's plan, made the first time it is asked (an AST never changes); it dies with the AST

/**
 * Whether a node's parse gives back the value it reads: a scalar or a union
 * of them, checks allowed. No declaration: its callback chooses its output,
 * whatever its annotations say.
 */
const parsesToItself = (ast: SchemaAST.AST): boolean => {
  const node = unwrap(ast)
  if (SchemaAST.isUnion(node)) return node.types.every(parsesToItself)
  return (
    SchemaAST.isString(node) ||
    SchemaAST.isNumber(node) ||
    SchemaAST.isBoolean(node) ||
    SchemaAST.isLiteral(node) ||
    SchemaAST.isTemplateLiteral(node) ||
    SchemaAST.isEnum(node) ||
    SchemaAST.isNull(node) ||
    SchemaAST.isUndefined(node)
  )
}

/**
 * A struct's declared fields by the property key a value holds each at (a
 * number name is its text, as `Reflect.ownKeys` gives it); none where two
 * declarations name one key, whose obligations a map would merge.
 */
const declaredFields = (
  node: SchemaAST.Objects,
): Option.Option<ReadonlyMap<PropertyKey, SchemaAST.AST>> => {
  const fields = new Map<PropertyKey, SchemaAST.AST>()
  // By index, as Effect's parser reads them: an AST's arrays may iterate otherwise.
  for (let at = 0; at < node.propertySignatures.length; at++) {
    const property = node.propertySignatures[at]!
    const name = typeof property.name === 'number' ? String(property.name) : property.name
    if (fields.has(name)) return Option.none()
    fields.set(name, property.type)
  }
  return Option.some(fields)
}

/**
 * A keyed list's plan: `Rows` where `Arr.keyed` made the declaration (found
 * by its parser, which an annotation copied onto another declaration cannot
 * claim) and every field its key reads is a declared field of the row that
 * parses to itself.
 */
const rowsPlan = (node: SchemaAST.Declaration, list: SchemaAST.Arrays): Plan => {
  const declared = keyedDeclarations.get(node.run)
  if (declared === undefined) return Plan.Whole({ type: node })
  const { structured } = declared
  const reads: ReadonlyArray<unknown> =
    structured === undefined
      ? [declared.field]
      : Predicate.isObject(structured) && Array.isArray(structured['fields'])
        ? structured['fields']
        : []
  const row = unwrap(node.typeParameters[0]!)
  const fields = SchemaAST.isObjects(row) ? declaredFields(row) : Option.none()
  const keyKept =
    reads.length > 0 &&
    Option.isSome(fields) &&
    reads.every(name => {
      const type = typeof name === 'string' ? fields.value.get(name) : undefined
      return type !== undefined && parsesToItself(type)
    })
  return keyKept && list.elements.length === 0 && list.rest.length === 1
    ? Plan.Rows({ declared, parsed: node.typeParameters[0]!, walked: list.rest[0]! })
    : Plan.Whole({ type: node })
}

const planOf = (ast: SchemaAST.AST): Plan => {
  const known = plans.get(ast)
  if (known !== undefined) return known
  const node = unwrap(ast)
  const keyed = SchemaAST.isDeclaration(node) ? keyedListOf(node) : Option.none()
  const fields =
    SchemaAST.isObjects(node) && node.indexSignatures.length === 0
      ? declaredFields(node)
      : Option.none()
  const made =
    node.checks !== undefined
      ? Plan.Whole({ type: node })
      : Option.isSome(fields)
        ? Plan.Fields({ fields: fields.value })
        : SchemaAST.isArrays(node)
          ? Plan.Items({ node })
          : SchemaAST.isDeclaration(node) && Option.isSome(keyed)
            ? rowsPlan(node, keyed.value.list)
            : Plan.Whole({ type: node })
  plans.set(ast, made)
  return made
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/**
 * Whether `after` passes the whole check of `ast`, given that `before` passes
 * it: true only where that is shown by checking what differs (false is
 * "unsure", never a refusal). A value that is the same object, or the same
 * scalar, passes as it did; a split node passes where its changed parts do.
 */
const certifies = (ast: SchemaAST.AST, before: unknown, after: unknown): boolean =>
  Object.is(before, after) ||
  Plan.$match(planOf(ast), {
    Whole: ({ type }) => Result.isSuccess(checkOfType(type, after)),
    Fields: ({ fields }) => fieldsCertify(fields, before, after),
    Items: ({ node }) => itemsCertify(node, before, after),
    Rows: plan => rowsCertify(plan, before, after),
  })

const fieldsCertify = (
  fields: ReadonlyMap<PropertyKey, SchemaAST.AST>,
  before: unknown,
  after: unknown,
): boolean => {
  if (!isObject(before) || !isPlainObject(after)) return false
  const was = before as Record<PropertyKey, unknown>
  const now = after as Record<PropertyKey, unknown>
  // The walk reads of every own key that it is a data property; neither check reads more of a key
  // the struct does not declare.
  for (const key of Reflect.ownKeys(after)) if (!isDataField(after, key)) return false
  // The parse reads a declared field's presence by `in` (by own presence for a name
  // `Object.prototype` holds), the walk by own presence, then a data property: each read of both,
  // whatever the own keys listed.
  for (const [name, type] of fields) {
    const present = name in after
    const own = Object.hasOwn(after, name)
    if (present !== name in before || own !== Object.hasOwn(before, name)) return false
    if (own && !isDataField(after, name)) return false
    if ((present || own) && !certifies(type, was[name], now[name])) return false
  }
  return true
}

const itemsCertify = (node: SchemaAST.Arrays, before: unknown, after: unknown): boolean => {
  if (!Array.isArray(before) || !Array.isArray(after)) return false
  if (Object.getPrototypeOf(after) !== Array.prototype || after.length !== before.length) {
    return false
  }
  for (let index = 0; index < after.length; index++) {
    if (!isDataField(after, String(index))) return false
    if (Object.is(before[index], after[index])) continue
    const position = positionAst(node, index, after.length)
    if (Option.isNone(position) || !certifies(position.value, before[index], after[index])) {
      return false
    }
  }
  return true
}

const rowsCertify = (
  plan: Extract<Plan, { readonly _tag: 'Rows' }>,
  before: unknown,
  after: unknown,
): boolean => {
  if (!isHeldList(after)) return false
  const { field, structured, rowsSince } = plan.declared
  if (!after.whole || after.keyField !== field || after.structured !== structured) return false
  // Read by the declaration's own module, never by a method the value carries.
  const fresh = rowsSince(after, before)
  return (
    Option.isSome(fresh) &&
    fresh.value.every(row => {
      const parsed = parse(plan.parsed, row)
      return Result.isSuccess(parsed) && Result.isSuccess(walk(plan.walked, row))
    })
  )
}

/**
 * Whether the plan of `schema` shows `after` passes its whole check, given
 * that `before` does, without the whole check: what `stepCheckOf` decides
 * by itself, which the differential law counts so it is not met by falling back.
 */
export const certified = (
  schema: { readonly ast: SchemaAST.AST },
  before: unknown,
  after: unknown,
): boolean => certifies(SchemaAST.toType(schema.ast), before, after)

const passedUnder = new WeakMap<SchemaAST.AST, WeakSet<object>>() // state: the objects the whole check of a type node has passed, which a later step's certifier starts from; each dies with its value

/** The objects known to pass the whole check of the type node `node`. */
const passedOf = (node: SchemaAST.AST): WeakSet<object> => {
  const known = passedUnder.get(node)
  if (known !== undefined) return known
  const made = new WeakSet<object>()
  passedUnder.set(node, made)
  return made
}

/**
 * Whether `value` passes the whole check of `ast`, read from what is known
 * to pass where it can: an object the check passed before, or a split node
 * whose parts pass, each part read the same way. A node that does not split,
 * or one whose parts are not all there (an absent field, a missing position),
 * is checked whole. Each object shown to pass is remembered.
 */
const passes = (ast: SchemaAST.AST, value: unknown): boolean => {
  const node = unwrap(ast)
  if (!isObject(value)) return Result.isSuccess(checkOfType(node, value))
  const known = passedOf(node)
  if (known.has(value)) return true
  const shown = Plan.$match(planOf(ast), {
    Whole: () => Result.isSuccess(checkOfType(node, value)),
    Fields: ({ fields }) => fieldsPass(fields, value) ?? Result.isSuccess(checkOfType(node, value)),
    Items: ({ node: list }) => itemsPass(list, value) ?? Result.isSuccess(checkOfType(node, value)),
    Rows: () => Result.isSuccess(checkOfType(node, value)),
  })
  if (shown) known.add(value)
  return shown
}

/**
 * A struct's whole check from its fields' (L1 of the design, with every
 * declared field present both ways, so no rule for an absent one is read);
 * undefined where a field is absent either way, or the value is no plain object.
 */
const fieldsPass = (
  fields: ReadonlyMap<PropertyKey, SchemaAST.AST>,
  value: object,
): boolean | undefined => {
  if (!isPlainObject(value)) return undefined
  for (const key of Reflect.ownKeys(value)) if (!isDataField(value, key)) return false
  const record = value as Record<PropertyKey, unknown>
  for (const [name, type] of fields) {
    if (!(name in value) || !Object.hasOwn(value, name)) return undefined
    if (!isDataField(value, name) || !passes(type, record[name])) return false
  }
  return true
}

/** A list's whole check from its positions' (L2), where it holds each position its AST requires; undefined otherwise. */
const itemsPass = (node: SchemaAST.Arrays, value: object): boolean | undefined => {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return undefined
  if (value.length < node.elements.length) return undefined
  for (let index = 0; index < value.length; index++) {
    const position = positionAst(node, index, value.length)
    if (Option.isNone(position)) return undefined
    if (!isDataField(value, String(index)) || !passes(position.value, value[index])) return false
  }
  return true
}

/**
 * The whole check of `after`, the value a step leaves at an owner's place,
 * where `before` is the value there before the step: it answers as
 * `checkerOf`'s check of `after`, and checks only what differs where
 * `before` is known to pass (it passed before, or passes now).
 */
export type StepCheck = (before: unknown, after: unknown) => Outcome

/** `schema`'s whole check of a step's next value, its plan made here, where the transition is assembled. */
export const stepCheckOf = (schema: Schema.Top): StepCheck => {
  const type = SchemaAST.toType(schema.ast)
  const plan = planOf(type)
  if (plan._tag === 'Whole') return (_, after) => checkOfType(type, after)
  const known = passedOf(unwrap(type))
  // The checks of `before` and of the parts that differ are a shortcut the step need not take:
  // where one throws (a getter, a defect), the step answers as the whole check of `after` does.
  const shortcut = (before: object, after: object): boolean => {
    try {
      return passes(type, before) && certifies(type, before, after)
    } catch {
      return false
    }
  }
  return (before, after) => {
    if (!isObject(after)) return checkOfType(type, after)
    if (isObject(before) && shortcut(before, after)) {
      known.add(after)
      return passed
    }
    const outcome = checkOfType(type, after)
    if (Result.isSuccess(outcome)) known.add(after)
    return outcome
  }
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
