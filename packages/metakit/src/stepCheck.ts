/**
 * The whole check a step runs on the value it leaves, reading only what
 * differs from parts known to pass, and answering as `checkerOf` does. It
 * never reads the caller's value but once: it copies the value
 * (`stateCopy.ts`), taking as they are the parts MetaKit made, checks the
 * copy, and gives the copy, which is the state. A part the copy holds is
 * trusted by a later step only where it can never change (`made`).
 */
import { Data, Option, Predicate, Result, type Schema, SchemaAST } from 'effect'
import { keyedDeclarations, type KeyedDeclared } from './keySelection.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import {
  every,
  facts,
  filter,
  hasOwn,
  isArray,
  map,
  type Marks,
  marks,
  max,
  same,
} from './platform.js'
import {
  type Admission,
  aliases,
  copying,
  type Copying,
  isObject,
  isPlainArray,
  isScalar,
  made,
  oursAt,
  isStop,
  Stop,
} from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import type { Segment } from './storedPath.js'
import { checkData, type Checked, isPlainObject, parse, stopped, walk } from './wholeCheck.js'
import { positionAst, unwrap } from './wholeCheckPath.js'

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
  Fields: { readonly fields: ReadonlyArray<Field> }
  Items: { readonly node: SchemaAST.Arrays }
  Rows: {
    readonly declared: KeyedDeclared
    /** The row as the declaration's parse reads it, which its walk reads too. */
    readonly row: SchemaAST.AST
  }
}>

const Plan = /* @__PURE__ */ Data.taggedEnum<Plan>()

/** A struct's declared field: the property key a value holds it at, and its type. */
interface Field {
  readonly name: PropertyKey
  readonly type: SchemaAST.AST
}

const plans = facts<SchemaAST.AST, Plan>() // state: one AST's plan, made the first time it is asked (an AST never changes); it dies with the AST

/**
 * Whether a node's parse gives back the value it reads: a scalar or a union
 * of them, checks allowed. No declaration: its callback chooses its output,
 * whatever its annotations say.
 */
const parsesToItself = (ast: SchemaAST.AST): boolean => {
  const node = unwrap(ast)
  if (SchemaAST.isUnion(node)) return every(node.types, parsesToItself)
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
 * number name is its text, as `Reflect.ownKeys` gives it), in declaration
 * order; two declarations of one key are both kept, so each is checked.
 */
const declaredFields = (node: SchemaAST.Objects): ReadonlyArray<Field> =>
  map(node.propertySignatures, property => ({
    name: typeof property.name === 'number' ? `${property.name}` : property.name,
    type: property.type,
  }))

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
      : Predicate.isObject(structured) && isArray(structured['fields'])
        ? structured['fields']
        : []
  const row = unwrap(node.typeParameters[0]!)
  const fields = SchemaAST.isObjects(row) ? declaredFields(row) : []
  const keyKept =
    reads.length > 0 &&
    every(reads, name => {
      const named = filter(fields, each => typeof name === 'string' && each.name === name)
      return named.length > 0 && every(named, each => parsesToItself(each.type))
    })
  return keyKept && list.elements.length === 0 && list.rest.length === 1
    ? Plan.Rows({ declared, row: node.typeParameters[0]! })
    : Plan.Whole({ type: node })
}

const planOf = (ast: SchemaAST.AST): Plan => {
  const known = plans.get(ast)
  if (known !== undefined) return known
  const node = unwrap(ast)
  const keyed = SchemaAST.isDeclaration(node) ? keyedListOf(node) : Option.none()
  const made =
    node.checks !== undefined
      ? Plan.Whole({ type: node })
      : SchemaAST.isObjects(node) && node.indexSignatures.length === 0
        ? Plan.Fields({ fields: declaredFields(node) })
        : SchemaAST.isArrays(node)
          ? Plan.Items({ node })
          : SchemaAST.isDeclaration(node) && Option.isSome(keyed)
            ? rowsPlan(node, keyed.value.list)
            : Plan.Whole({ type: node })
  plans.set(ast, made)
  return made
}

const passedUnder = facts<SchemaAST.AST, Marks>() // state: the values MetaKit made that passed the check of a type node, which a later step starts from; each dies with its value

/** The values known to pass the check of the type node `node`. */
const passedOf = (node: SchemaAST.AST): Marks => {
  const known = passedUnder.get(node)
  if (known !== undefined) return known
  const made = marks()
  passedUnder.set(node, made)
  return made
}

/** What a split node falls back to where its parts do not decide: the whole check, or (for `certified`) a failure. */
type Fallback = (node: SchemaAST.AST, value: object) => boolean

const wholePasses: Fallback = (node, value) => Result.isSuccess(checkData(node, value))

const unsure: Fallback = () => false

/**
 * Whether the copy `value` passes the whole check of `ast`, `earlier` the
 * value the place held before the step. A value known to pass passes; a
 * split node reads its parts, each the same way, and takes a scalar part as
 * passing where `earlier` (one MetaKit made, known to pass or shown so now)
 * holds the same scalar there. Every other node, and a split node whose
 * parts do not decide, falls back. A value that passes and can never change
 * is known to pass from then on.
 */
const passes = (
  ast: SchemaAST.AST,
  earlier: unknown,
  value: unknown,
  fallback: Fallback,
): boolean => {
  const node = unwrap(ast)
  if (!isObject(value)) return Result.isSuccess(checkData(node, value))
  const known = passedOf(node)
  if (known.has(value)) return true
  const was = (): object | undefined => trusted(ast, known, earlier, value)
  const shown = Plan.$match(planOf(ast), {
    Whole: () => wholePasses(node, value),
    Fields: ({ fields }) =>
      fieldsPass(fields, earlier, was(), value, fallback) ?? fallback(node, value),
    Items: ({ node: list }) =>
      itemsPass(list, earlier, was(), value, fallback) ?? fallback(node, value),
    Rows: plan => rowsPass(plan, node, was(), value) ?? fallback(node, value),
  })
  if (shown && made.has(value)) known.add(value)
  return shown
}

/** `earlier` where MetaKit made it and it passes the check of `ast`, shown now where it is not known; undefined otherwise. */
const trusted = (
  ast: SchemaAST.AST,
  known: Marks,
  earlier: unknown,
  value: object,
): object | undefined => {
  if (!isObject(earlier) || earlier === value || !made.has(earlier)) return undefined
  if (known.has(earlier)) return earlier
  passes(ast, undefined, earlier, wholePasses)
  return known.has(earlier) ? earlier : undefined
}

/**
 * A struct's whole check from its fields' (L1 of the design, with every
 * declared field present, so no rule for an absent one is read); undefined
 * where a field is absent or the value is no plain object.
 */
const fieldsPass = (
  fields: ReadonlyArray<Field>,
  earlier: unknown,
  was: object | undefined,
  value: object,
  fallback: Fallback,
): boolean | undefined => {
  if (!isPlainObject(value)) return undefined
  const record = value as Record<PropertyKey, unknown>
  const prior = was as Record<PropertyKey, unknown> | undefined
  for (let at = 0; at < fields.length; at++) {
    const { name, type } = fields[at]!
    if (!hasOwn(value, name)) return undefined
    const item = record[name]
    if (prior !== undefined && isScalar(item) && hasOwn(prior, name) && same(prior[name], item)) {
      continue
    }
    const before = prior === undefined ? oursAt(earlier, name) : prior[name]
    if (!passes(type, before, item, fallback)) return false
  }
  return true
}

/**
 * A list's whole check from its positions' (L2), where it holds each position
 * its AST requires, the elements after a rest included; undefined otherwise.
 */
const itemsPass = (
  list: SchemaAST.Arrays,
  earlier: unknown,
  was: object | undefined,
  value: object,
  fallback: Fallback,
): boolean | undefined => {
  if (!isPlainArray(value)) return undefined
  if (value.length < list.elements.length + max(0, list.rest.length - 1)) return undefined
  // A position's AST follows the length, so a scalar is taken as before only at one length.
  const prior = isPlainArray(was) && was.length === value.length ? was : undefined
  for (let index = 0; index < value.length; index++) {
    const item = value[index]
    if (prior !== undefined && isScalar(item) && same(prior[index], item)) continue
    const position = positionAst(list, index, value.length)
    if (Option.isNone(position)) return undefined
    const before = prior === undefined ? oursAt(was ?? earlier, `${index}`) : prior[index]
    if (!passes(position.value, before, item, fallback)) return false
  }
  return true
}

/**
 * A keyed list's whole check from its rows' (L3): the rows it holds that
 * `was` did not, read by the declaration's own module, never by a method the
 * value carries. Where nothing is known of the list before, it is checked
 * whole.
 */
const rowsPass = (
  plan: Extract<Plan, { readonly _tag: 'Rows' }>,
  node: SchemaAST.AST,
  was: object | undefined,
  value: object,
): boolean | undefined => {
  if (!isHeldList(value)) return undefined
  const { field, structured, rowsSince } = plan.declared
  if (!value.whole || value.keyField !== field || value.structured !== structured) return undefined
  if (was === undefined) return Result.isSuccess(checkData(node, value))
  const fresh = rowsSince(value, was)
  if (Option.isNone(fresh)) return undefined
  return every(
    fresh.value,
    row => Result.isSuccess(parse(plan.row, row)) && Result.isSuccess(walk(plan.row, row)),
  )
}

/**
 * Whether the plan of `schema` shows the copy of `after` passes its whole
 * check without falling back where a split node's parts do not decide: what
 * `stepCheckOf` decides by its plan, which the differential law counts so it
 * is not met by falling back. A value no copy can be made of shows nothing.
 */
export const certified = (
  schema: { readonly ast: SchemaAST.AST },
  before: unknown,
  after: unknown,
): boolean => {
  const type = SchemaAST.toType(schema.ast)
  const copy = copyUnder(type, after, before, copying())
  return !isStop(copy) && passes(type, before, copy, unsure)
}

/**
 * The whole check of `after`, the value a step leaves at an owner's place,
 * where `before` is the value there before the step: it answers as
 * `checkerOf`'s check of `after`, gives the copy it checked, and copies and
 * reads only what differs from parts MetaKit made and knows to pass. The
 * copies one step makes (`state`) are taken as they are by a later owner's
 * check of the same step.
 */
export type StepCheck = (before: unknown, after: unknown, state?: Copying) => Checked

/**
 * The copy a step makes of the value it is given at an owner's place, read
 * once and unchecked, so every later stage reads a value MetaKit made; the
 * `Stop` that refuses a value no copy can be made of. The copies one step
 * makes (`state`) are taken as they are by its later checks.
 */
export type StepCopy = (value: unknown, state: Copying, admission?: Admission) => unknown

/** `schema`'s copy of a step's given value, where the transition is assembled. */
export const stepCopyOf = (schema: Schema.Top): StepCopy => {
  const type = SchemaAST.toType(schema.ast)
  return (value, state, admission) =>
    copyUnder(type, value, undefined, state, aliases(state, admission))
}

/** `schema`'s whole check of a step's next value, where the transition is assembled (from the Schema `rebuilt` gives). */
export const stepCheckOf = (schema: Schema.Top): StepCheck => {
  const type = SchemaAST.toType(schema.ast)
  return (before, after, state = copying()) => {
    const copy = copyUnder(type, after, before, state)
    if (isStop<Segment>(copy)) return stopped(copy)
    if (passes(type, before, copy, wholePasses)) return Result.succeed(copy)
    // A failure's place is the whole check's.
    const whole = checkData(type, copy)
    return Result.isFailure(whole) ? whole : Result.succeed(copy)
  }
}
