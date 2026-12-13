/**
 * The whole check a step runs on the value it leaves, reading only what
 * differs from parts known to pass, and answering as `checkerOf` does. A
 * state is a value, and the check holds it to that: each object it reads is
 * frozen before it is read where its kind allows, and remembered where not
 * (`seal.ts`); only a plain part frozen in depth is trusted by a later step,
 * a part of any other kind is checked wherever it occurs.
 */
import { Data, Option, Predicate, Result, type Schema, SchemaAST } from 'effect'
import { keyedDeclarations, type KeyedDeclared } from './keySelection.js'
import { isDataField } from './loweredRules.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import {
  Fails,
  frozen,
  isObject,
  isPlainArray,
  isScalar,
  least,
  Passes,
  priorAt,
  readOnce,
  seal,
  Sealed,
  type Verdict,
} from './seal.js'
import {
  checkData,
  checkOfType,
  isPlainObject,
  type Outcome,
  parse,
  passed,
  sealedCheck,
  walk,
  WholeFailure,
} from './wholeCheck.js'
import { accessorAt, formParts } from './wholeCheckForms.js'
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

const passedUnder = new WeakMap<SchemaAST.AST, WeakSet<object>>() // state: the sealed objects that passed the check of a type node, which a later step starts from; each dies with its value

/** The sealed objects known to pass the check of the type node `node`. */
const passedOf = (node: SchemaAST.AST): WeakSet<object> => {
  const known = passedUnder.get(node)
  if (known !== undefined) return known
  const made = new WeakSet<object>()
  passedUnder.set(node, made)
  return made
}

/** What a split node falls back to where its parts do not decide: the whole check, or (for `certified`) a failure. */
type Fallback = (node: SchemaAST.AST, value: object) => Verdict

/**
 * The seal of every one of `rows`, all of them before any is read, each of
 * type `row`: `Fails` where one holds an accessor, an inherited declared
 * field among them (looked for only where a row is not plain data).
 */
const sealAll = (row: SchemaAST.AST, rows: ReadonlyArray<unknown>): Verdict => {
  let shown: Verdict = Sealed
  for (const each of rows) shown = least(shown, seal(each, formParts))
  if (shown === Sealed) return shown
  return rows.some(each => Option.isSome(accessorAt(row, each))) ? Fails : shown
}

/** The whole check of `value`, sealed first so the parse and the walk read one value, and an accessor is refused before either. */
const wholeVerdict: Fallback = (node, value) => sealedCheck(node, value)[0]

const unsure: Fallback = () => Fails

/**
 * What the whole check of `ast` shows of `value`, `earlier` the value the
 * place held before the step. An object sealed and known to pass is taken as
 * passing; a split node reads its parts, each the same way, and takes a
 * scalar part as passing where `earlier` (sealed and passing, shown so now
 * where it is not known) holds the same scalar there. Every other node, and a
 * split node whose parts do not decide, falls back. `earlier` is read only
 * once it is sealed, so a value whose reads differ is never trusted.
 */
const verdict = (
  ast: SchemaAST.AST,
  earlier: unknown,
  value: unknown,
  fallback: Fallback,
): Verdict => {
  const node = unwrap(ast)
  if (!isObject(value)) {
    if (Result.isFailure(checkData(node, value))) return Fails
    return typeof value === 'function' ? Passes : Sealed
  }
  const known = passedOf(node)
  if (known.has(value)) return Sealed
  const was = (): object | undefined => trusted(ast, known, earlier, value)
  const shown = Plan.$match(planOf(ast), {
    Whole: () => wholeVerdict(node, value),
    Fields: ({ fields }) =>
      fieldsVerdict(fields, earlier, was(), value, fallback) ?? fallback(node, value),
    Items: ({ node: list }) =>
      itemsVerdict(list, earlier, was(), value, fallback) ?? fallback(node, value),
    Rows: plan => rowsVerdict(plan, node, was(), value) ?? fallback(node, value),
  })
  if (shown === Sealed) known.add(value)
  return shown
}

/** `earlier` where it is sealed and passes the check of `ast`, shown now where it is not known; undefined otherwise. */
const trusted = (
  ast: SchemaAST.AST,
  known: WeakSet<object>,
  earlier: unknown,
  value: object,
): object | undefined => {
  if (!isObject(earlier) || earlier === value) return undefined
  if (known.has(earlier)) return earlier
  // A value before the step whose reads throw is not trusted; the step reads `value` alone.
  try {
    return verdict(ast, undefined, earlier, wholeVerdict) === Sealed ? earlier : undefined
  } catch {
    return undefined
  }
}

/**
 * A struct's whole check from its fields' (L1 of the design, with every
 * declared field present, so no rule for an absent one is read); undefined
 * where a field is absent, or the value is no plain object or will not freeze.
 */
const fieldsVerdict = (
  fields: ReadonlyMap<PropertyKey, SchemaAST.AST>,
  earlier: unknown,
  was: object | undefined,
  value: object,
  fallback: Fallback,
): Verdict | undefined => {
  if (!isPlainObject(value) || !frozen(value)) return undefined
  for (const key of Reflect.ownKeys(value)) if (!isDataField(value, key)) return Fails
  const record = value as Record<PropertyKey, unknown>
  const prior = was as Record<PropertyKey, unknown> | undefined
  let shown: Verdict = Sealed
  for (const [name, type] of fields) {
    // Every own key is a data property: tested above, on a value frozen so its keys stay.
    if (!Object.hasOwn(value, name)) return undefined
    const item = record[name]
    if (
      prior !== undefined &&
      isScalar(item) &&
      Object.hasOwn(prior, name) &&
      Object.is(prior[name], item)
    ) {
      continue
    }
    const part = verdict(
      type,
      prior === undefined ? priorAt(earlier, name) : prior[name],
      item,
      fallback,
    )
    if (part === Fails) return Fails
    shown = least(shown, part)
  }
  return shown
}

/**
 * A list's whole check from its positions' (L2), where it holds each position
 * its AST requires, the elements after a rest included; undefined otherwise.
 */
const itemsVerdict = (
  list: SchemaAST.Arrays,
  earlier: unknown,
  was: object | undefined,
  value: object,
  fallback: Fallback,
): Verdict | undefined => {
  if (!isPlainArray(value)) return undefined
  if (value.length < list.elements.length + Math.max(0, list.rest.length - 1)) return undefined
  if (!frozen(value)) return undefined
  // A position's AST follows the length, so a scalar is taken as before only at one length.
  const prior = isPlainArray(was) && was.length === value.length ? was : undefined
  let shown: Verdict = Sealed
  for (let index = 0; index < value.length; index++) {
    if (!isDataField(value, String(index))) return Fails
    const item = value[index]
    if (prior !== undefined && isScalar(item) && Object.is(prior[index], item)) continue
    const position = positionAst(list, index, value.length)
    if (Option.isNone(position)) return undefined
    const before = prior === undefined ? priorAt(was ?? earlier, String(index)) : prior[index]
    const part = verdict(position.value, before, item, fallback)
    if (part === Fails) return Fails
    shown = least(shown, part)
  }
  return shown
}

/**
 * A keyed list's whole check from its rows' (L3): the rows it holds that
 * `was` did not, read by the declaration's own module, never by a method the
 * value carries. Where nothing is known of the list before, the list is
 * checked whole, and sealed where the module vouches for it (its tree is its
 * own and frozen) and every row seals.
 */
const rowsVerdict = (
  plan: Extract<Plan, { readonly _tag: 'Rows' }>,
  node: SchemaAST.AST,
  was: object | undefined,
  value: object,
): Verdict | undefined => {
  if (!isHeldList(value)) return undefined
  const { field, structured, rowsSince } = plan.declared
  if (!value.whole || value.keyField !== field || value.structured !== structured) return undefined
  if (was === undefined) {
    // A list the module vouches for holds no row a list compared with itself lacks.
    const sealed = sealAll(plan.parsed, value.toArray())
    if (sealed === Fails || Result.isFailure(checkData(node, value))) return Fails
    return sealed === Sealed && Option.isSome(rowsSince(value, value)) ? Sealed : Passes
  }
  const fresh = rowsSince(value, was)
  if (Option.isNone(fresh)) return undefined
  const shown = sealAll(plan.parsed, fresh.value)
  if (shown === Fails) return Fails
  for (const row of fresh.value) {
    if (Result.isFailure(parse(plan.parsed, row)) || Result.isFailure(walk(plan.walked, row))) {
      return Fails
    }
  }
  return shown
}

/**
 * Whether the plan of `schema` shows `after` passes its whole check without
 * falling back where a split node's parts do not decide: what `stepCheckOf`
 * decides by its plan, which the differential law counts so it is not met by
 * falling back. It seals what it reads, as a step does; a read that throws
 * shows nothing.
 */
export const certified = (
  schema: { readonly ast: SchemaAST.AST },
  before: unknown,
  after: unknown,
): boolean => {
  const [shown, changed] = readOnce(() => {
    try {
      return verdict(SchemaAST.toType(schema.ast), before, after, unsure)
    } catch {
      return Fails
    }
  })
  return shown !== Fails && !changed
}

/**
 * The whole check of `after`, the value a step leaves at an owner's place,
 * where `before` is the value there before the step: it answers as
 * `checkerOf`'s check of `after`, and reads only what differs from parts
 * sealed and known to pass. It freezes each plain object and array it reads,
 * so a state is a value: a part changed in place after a step is a
 * `TypeError` in strict code, never a state no check has read.
 */
export type StepCheck = (before: unknown, after: unknown) => Outcome

/** `schema`'s whole check of a step's next value, where the transition is assembled. */
export const stepCheckOf = (schema: Schema.Top): StepCheck => {
  const type = SchemaAST.toType(schema.ast)
  return (before, after) => {
    const [shown, changed] = readOnce(() => {
      // A read that throws (a revoked proxy) leaves the answer to the whole check of `after`.
      try {
        return verdict(type, before, after, wholeVerdict)
      } catch {
        return Fails
      }
    })
    if (shown !== Fails && !changed) return passed
    // A failure's place is the whole check's; a state whose Set or Map changed while it was read is refused whole where that passes.
    const whole = checkOfType(type, after)
    return Result.isFailure(whole) || !changed
      ? whole
      : Result.fail(WholeFailure.Invalid({ at: [] }))
  }
}
