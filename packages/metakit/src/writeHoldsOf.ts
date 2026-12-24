/** Compile one Schema into the hold plan shared by term construction and destination writes. */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { declaredKeys } from './holdPlanParts.js'
import { absenceKinds, optionBeside } from './absenceWrite.js'
import { mayHold } from './mayHold.js'
import { declaredAt } from './indexSignatures.js'
import * as Node from './node.js'
import { KEYED_ANNOTATION_KEY, keyedListOf, setListOf } from './pathSchema.js'
import { NothingStood } from './placeBefore.js'
import { unwrapSuspend } from './schemaAdmits.js'
import type { VariantTag } from './transitionShape.js'
import {
  agreedHoldPlan,
  containsKeyedOrSet,
  HoldPlan,
  makeWriteHolds,
  type WriteHolds,
} from './writeHolds.js'
import {
  planOfKey,
  noRest,
  nonNullMembers,
  optionTargetInner,
  restOf,
  taggedUnion,
} from './writeHoldsShape.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** A writer also decides what null stores. Overlapping declarations constrain descendants. */
type PlaceOf = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  intersection?: boolean,
) => Option.Option<HoldPlan>

const underIntersection =
  (planAt: PlaceOf): PlaceOf =>
  (ast, ancestors) =>
    planAt(ast, ancestors, true)

type Writer = 'field' | 'destination' | 'patch'

const keyedHoldOf = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  fallbackOnIllTyped?: boolean,
): Option.Option<HoldPlan> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (
    typeof keyed !== 'object' ||
    keyed === null ||
    !('rows' in keyed) ||
    !('field' in keyed) ||
    typeof keyed.field !== 'string'
  ) {
    return Option.none()
  }
  const listInfo = keyedListOf(ast)
  const rowAst = Option.flatMap(listInfo, ({ list }) =>
    list.rest.length === 1 ? Option.some(list.rest[0]!) : Option.none(),
  )
  const row = Option.flatMap(rowAst, r => planAt(r, ancestors))
  const structuredRef = 'structured' in keyed ? keyed.structured : undefined
  return Option.some(
    HoldPlan.Keyed({
      field: keyed.field,
      structured: structuredRef !== undefined,
      structuredRef,
      // cast: `Arr.keyed` stores its row-holding constructor under KEYED_ANNOTATION_KEY
      keyed: keyed.rows as (rows: ReadonlyArray<unknown>) => unknown,
      row,
      ...(fallbackOnIllTyped === true ? { fallbackOnIllTyped: true } : {}),
    }),
  )
}

// A lone nullable declaration needs no conversion. At an intersection its
// literal null still constrains an Option admitted by a second declaration.
const atIntersection = (type: SchemaAST.AST, plan: Option.Option<HoldPlan>) => {
  if (Option.exists(plan, HoldPlan.$is('Absence'))) return plan
  const { heldForms: forms, absentWrite: write } = mayHold(type)
  if (write !== 'null') return plan
  return Option.some(HoldPlan.Absence({ write, forms, inner: plan }))
}

const inRecord =
  (planAt: PlaceOf, ancestors: ReadonlySet<SchemaAST.AST>) =>
  (type: SchemaAST.AST, intersection: boolean) =>
    planAt(type, ancestors, intersection)

/**
 * The plan of a struct's fields. A writer's plan (`closes`) of a struct with
 * no index signature leaves out every key the struct does not declare, so a
 * write stores the declared fields alone; a held-form plan reads none.
 */
const fieldsPlanOf = (
  member: SchemaAST.Objects,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  closes: boolean,
): Option.Option<HoldPlan> => {
  const planOf = inRecord(planAt, ancestors)
  const fields = member.propertySignatures.flatMap(({ name }) =>
    typeof name === 'string'
      ? Option.toArray(Option.map(planOfKey(member, name, planOf), inner => [name, inner] as const))
      : [],
  )
  const rest = restOf(member, planOf)
  const closed = closes && member.indexSignatures.length === 0
  if (fields.length === 0 && rest.signatures.length === 0 && !closed) return Option.none()
  const known = declaredKeys(member.propertySignatures.map(property => property.name))
  return Option.some(HoldPlan.Fields({ fields, rest, known, closed }))
}

const arrayPlanOf = (
  arr: SchemaAST.Arrays,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  context: Writer | 'held',
): Option.Option<HoldPlan> => {
  const elements = arr.elements.map(el => planAt(el, ancestors))
  const rest = arr.rest.length === 1 ? planAt(arr.rest[0]!, ancestors) : Option.none<HoldPlan>()
  if (elements.every(Option.isNone) && Option.isNone(rest)) {
    // Only a destination needs to store a table's rows when no element needs a hold.
    if (context === 'held' || context === 'field') return Option.none()
    return Option.some(HoldPlan.Array({ elements: [], rest }))
  }
  return Option.some(HoldPlan.Array({ elements, rest }))
}

/**
 * `body`, the plan of a place of `ast`, under the `Absence` step that stores
 * a `null` in the form the place holds. `body` alone gives a `null` one form
 * whatever is held (a none where it is an `Option`'s plan, else the `null`
 * itself), so it stands alone only where that is the one form the place admits.
 */
const withAbsence = (
  ast: SchemaAST.AST,
  body: Option.Option<HoldPlan>,
  isOption: boolean,
): Option.Option<HoldPlan> => {
  const { heldForms: forms, absentWrite: write } = mayHold(ast)
  const given = isOption ? 'none' : 'null'
  return write === given && absenceKinds.every(kind => kind === given || !forms[kind])
    ? body
    : Option.some(HoldPlan.Absence({ write, forms, inner: body }))
}

/**
 * The held-form plan of a place of `ast`: where it holds an `Option`, a keyed
 * list or a set, and how a value is rebuilt into them. None where it holds
 * none, which every reader of `compileHoldPlan` takes to mean so.
 */
const heldAt: PlaceOf = (ast, ancestors) => {
  const current = unwrapSuspend(ast)
  return ancestors.has(current) ? Option.none() : valuePlanAt(current, ancestors, heldAt, 'held')
}

/** A writer closes structs and chooses how to store null at each place. */
const writtenAt = (context: Writer): PlaceOf => {
  // A signature can constrain a field several levels below its key. Carry
  // its implicit literal null through the same walk as an explicit hold.
  const planAt: PlaceOf = (ast, ancestors, intersection = false) => {
    const current = unwrapSuspend(ast)
    if (ancestors.has(current)) return Option.none()
    const body = valuePlanAt(current, ancestors, intersection ? shared : planAt, context)
    const plan =
      context === 'patch' && mayHold(ast).absentWrite === 'refused'
        ? body
        : withAbsence(ast, body, Option.isSome(optionTargetInner(current)))
    return intersection ? atIntersection(ast, plan) : plan
  }
  const shared = underIntersection(planAt)
  return planAt
}

/** The writer's `Absence` step alone, at every place, one whose body says as much among them (`withAbsence`). */
const nullAt: PlaceOf = ast => {
  const { heldForms: forms, absentWrite: write } = mayHold(ast)
  return Option.some(HoldPlan.Absence({ write, forms, inner: Option.none() }))
}

/** The plan of a value other than `null` written at a place of `current`; a writer's (`closes`) leaves out undeclared keys. */
const valuePlanAt = (
  current: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  context: Writer | 'held',
): Option.Option<HoldPlan> => {
  const closes = context !== 'held'
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(current)

  const opt = optionTargetInner(current)
  if (Option.isSome(opt)) {
    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))
  }

  const members = nonNullMembers(current)
  if (members.length === 0) return Option.none()

  const hasOpenMember = members.some(
    m => SchemaAST.isUnknown(m) || SchemaAST.isAny(m) || SchemaAST.isObjectKeyword(m),
  )
  const listLikeMembers: Array<HoldPlan> = []
  let arrayMemberCount = 0
  const structs: Array<SchemaAST.Objects> = []

  const insides = members.flatMap(member => Option.toArray(optionTargetInner(member)))
  const bares = members.filter(member => Option.isNone(optionTargetInner(member)))
  // Several `Option`s hold what one of a union of their insides holds.
  const inOption =
    insides.length === 0
      ? Option.none()
      : planAt(insides.length === 1 ? insides[0]! : new SchemaAST.Union(insides), nextAncestors)
  if (bares.length === 0) return Option.some(HoldPlan.Option({ inner: inOption }))
  for (const member of bares) {
    const keyed = keyedHoldOf(member, nextAncestors, planAt, hasOpenMember)
    if (Option.isSome(keyed)) {
      arrayMemberCount++
      listLikeMembers.push(keyed.value)
      continue
    }
    const set = setListOf(member)
    if (Option.isSome(set)) {
      arrayMemberCount++
      listLikeMembers.push(
        HoldPlan.Set({
          hold: set.value.hold,
          element: planAt(set.value.element, nextAncestors),
        }),
      )
      continue
    }
    if (SchemaAST.isArrays(member)) {
      arrayMemberCount++
      const arrPlan = arrayPlanOf(member, nextAncestors, planAt, context)
      if (Option.isSome(arrPlan)) listLikeMembers.push(arrPlan.value)
      continue
    }
    if (SchemaAST.isObjects(member)) {
      structs.push(member)
    }
  }

  const parts: Array<HoldPlan> = []
  if (insides.length > 0) {
    const beside = Option.getOrUndefined(optionBeside(current, insides, bares))
    parts.push(HoldPlan.Option({ inner: inOption, onlyIfOption: true, beside }))
  }
  if (arrayMemberCount === listLikeMembers.length) {
    const agreedList = agreedHoldPlan(listLikeMembers.map(Option.some))
    if (Option.isSome(agreedList)) parts.push(agreedList.value)
  }
  if (structs.length === 1) {
    const fields = fieldsPlanOf(structs[0]!, nextAncestors, planAt, closes)
    if (Option.isSome(fields)) parts.push(fields.value)
  } else if (structs.length > 1) {
    const variants = Option.flatMap(
      taggedUnion(structs),
      ({ members: variantMembers, tag, tags }) => {
        const held = variantMembers.flatMap((member, index) =>
          Option.toArray(
            Option.map(
              fieldsPlanOf(member, nextAncestors, planAt, closes),
              inner => [tags[index]!, inner] as const,
            ),
          ),
        )
        return held.length === 0
          ? Option.none()
          : Option.some(HoldPlan.Variants({ tag, members: held }))
      },
    )
    if (Option.isSome(variants)) {
      parts.push(variants.value)
    } else {
      // Untagged union of structs: rebuild any field whose HoldPlan is unambiguous across declaring
      // structs; a writer leaves out a key no member declares.
      const planOf = inRecord(planAt, nextAncestors)
      const fields: Array<readonly [string, HoldPlan]> = []
      const known = declaredKeys(structs.flatMap(s => s.propertySignatures.map(prop => prop.name)))
      for (const name of known.names) {
        const plans = structs
          .filter(s => declaredAt(s, name).length > 0)
          .map(s => planOfKey(s, name, planOf))
        const inner = agreedHoldPlan(plans)
        if (Option.isSome(inner)) fields.push([name, inner.value])
      }
      const closed = closes && structs.every(member => member.indexSignatures.length === 0)
      // An untagged record can select only an identical rest in every arm.
      const common = closed
        ? Option.none()
        : agreedHoldPlan(
            structs.map(member =>
              Option.some(
                HoldPlan.Fields({ fields: [], rest: restOf(member, planOf), known, closed }),
              ),
            ),
          )
      const rest =
        Option.isSome(common) && HoldPlan.$is('Fields')(common.value) ? common.value.rest : noRest
      if (fields.length > 0 || closed || rest.signatures.length > 0) {
        parts.push(HoldPlan.Fields({ fields, rest, known, closed }))
      }
    }
  }

  if (parts.length === 0) return Option.none()
  return parts.length === 1
    ? Option.some(parts[0]!)
    : Option.some(HoldPlan.Union({ members: parts }))
}

/** Walk `state` along `target` from `start`, building a `ByVariant` dispatch whenever a tagged union splits on a shared field with differing Schemas. */
const planForTarget = (
  ast: SchemaAST.AST,
  target: ReadonlyArray<string>,
  start: number,
  planAt: PlaceOf,
): Option.Option<HoldPlan> => {
  if (start >= target.length) return planAt(ast, new Set())
  if (Option.isSome(optionTargetInner(ast))) return Option.none()
  const field = target[start]!
  const members = nonNullMembers(ast)
  if (members.length === 0) return Option.none()
  const planIn = (member: SchemaAST.Objects) =>
    planOfKey(
      member,
      field,
      (type, intersection) =>
        planForTarget(type, target, start + 1, intersection ? underIntersection(planAt) : planAt),
      start + 1 === target.length ? 'key' : 'field',
    )

  if (members.length === 1) {
    const only = members[0]!
    if (SchemaAST.isObjects(only)) return planIn(only)
    if (SchemaAST.isArrays(only) && ARRAY_INDEX.test(field)) {
      const el = only.elements[Number(field)] ?? only.rest[0]
      return el === undefined ? Option.none() : planForTarget(el, target, start + 1, planAt)
    }
    const keyed = keyedListOf(only)
    if (Option.isSome(keyed) && ARRAY_INDEX.test(field)) {
      const el = keyed.value.list.rest[0]
      return el === undefined ? Option.none() : planForTarget(el, target, start + 1, planAt)
    }
    return Option.none()
  }

  const structs = members.filter(SchemaAST.isObjects)
  if (structs.length === 0) return Option.none()
  const declaring = structs.filter(member => declaredAt(member, field).length > 0)
  if (declaring.length === 0) return Option.none()
  const agreed = agreedHoldPlan(declaring.map(planIn))
  if (Option.isSome(agreed)) return agreed

  return Option.flatMap(taggedUnion(structs), ({ members: variants, tag, tags }) => {
    const at = target.slice(0, start)
    const branches: Array<readonly [VariantTag, HoldPlan]> = []
    for (const [n, variant] of variants.entries()) {
      if (declaredAt(variant, field).length === 0) continue
      const sub = planIn(variant)
      if (Option.isSome(sub)) branches.push([tags[n]!, sub.value])
    }
    return branches.length === 0
      ? Option.none()
      : Option.some(HoldPlan.ByVariant({ at, tag, members: branches }))
  })
}

export interface CompiledHold {
  readonly plan: HoldPlan
  readonly hasKeyedOrSet: boolean
  readonly writeHolds: WriteHolds
}

type Compiled = WeakMap<SchemaAST.AST, Map<string, Option.Option<CompiledHold>>>

/** The plan `planAt` reads for `target` of `state`, compiled once per Schema AST into `cache`. */
const compiledIn =
  (cache: Compiled, planAt: PlaceOf) =>
  (state: SchemaAST.AST, target: ReadonlyArray<string>): Option.Option<CompiledHold> => {
    let targets = cache.get(state)
    if (targets === undefined) {
      targets = new Map()
      cache.set(state, targets)
    }
    const key = JSON.stringify(target)
    const cached = targets.get(key)
    if (cached !== undefined) return cached
    const compiled = Option.map(planForTarget(state, target, 0, planAt), plan => ({
      plan,
      hasKeyedOrSet: containsKeyedOrSet(plan),
      writeHolds: makeWriteHolds(plan),
    }))
    targets.set(key, compiled)
    return compiled
  }

/**
 * The held-form plan for `target` of `state`: where the place holds an
 * `Option`, a keyed list or a set, and how a written value is rebuilt into
 * them; none where it holds none. Compiled once per Schema AST.
 */
export const compileHoldPlan: (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
) => Option.Option<CompiledHold> = compiledIn(new WeakMap(), heldAt) // state: immutable Schema ASTs share their plans across transition definitions

/**
 * The writer's plan for `target` of `state`: the held-form plan, plus what a
 * write of `null` stores at each place (`Absence`, through
 * `absenceShape.heldAbsence`). Only a writer runs it (a step's
 * write, `Arr.with`, `Path.set`, a migration's upcast value), so every writer
 * gives a null one meaning; a reader asking what a place holds reads
 * `compileHoldPlan`.
 */
export const writePlanOf: (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
) => Option.Option<CompiledHold> = compiledIn(new WeakMap(), writtenAt('destination')) // state: immutable Schema ASTs share their plans across transition definitions

/** A record constructor carries its field holds on the wire. A plan just to project a table belongs to the destination alone. */
export const fieldPlanOf = compiledIn(new WeakMap(), writtenAt('field')) // state: immutable Schema ASTs share their plans across record constructors

const nullPlans = compiledIn(new WeakMap(), nullAt) // state: immutable Schema ASTs share their plans across transition definitions

/** `plan` with each choice among variants that all store a null alike made the one step they agree on. */
const alikeAsOne = (plan: HoldPlan): HoldPlan => {
  if (!HoldPlan.$is('ByVariant')(plan)) return plan
  const members = plan.members.map(([tag, inner]) => [tag, alikeAsOne(inner)] as const)
  return Option.getOrElse(agreedHoldPlan(members.map(([, inner]) => Option.some(inner))), () =>
    HoldPlan.ByVariant({ ...plan, members }),
  )
}

/**
 * What a write of `null` to `target` of `state` stores, as the writer's plan
 * says it (`writePlanOf`, by the same walk): an `Absence` step with nothing
 * inside, or a `ByVariant` of them where the variant the state holds decides.
 * A variant that has no such place has no say: the write is refused there
 * before it stores anything. None where `state` has no such place. Two writes
 * whose plans here agree (`agreedHoldPlan`) store a null alike.
 */
export const nullPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<HoldPlan> => Option.map(nullPlans(state, target), ({ plan }) => alikeAsOne(plan))

/**
 * The plan of a field a patch of rows writes, at `target` of the row `state`:
 * the writer's plan, refusing nothing. A patch is a value, and the write of
 * the list it gives is what refuses a `null` its place holds no absence for,
 * so that `null` stays in the row for it.
 */
export const patchPlanOf: (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
) => Option.Option<CompiledHold> = compiledIn(new WeakMap(), writtenAt('patch')) // state: immutable Schema ASTs share their plans across transition definitions

/**
 * Whether `written` is a value of Schema `ast` with no key it does not declare
 * (`Schema.is` ignores such a key).
 */
export const takesExactly = (ast: SchemaAST.AST, written: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(Schema.make<Schema.Top>(ast)))(written, {
      onExcessProperty: 'error',
    }),
  )

/**
 * Whether a value written whole at a place of Schema `ast` is stored as one
 * `ast` takes exactly: asked of what the writer's plan stores, which leaves
 * out a key the place does not declare (`{ _tag: 'Closed', draft: 'x' }` is
 * stored as `{ _tag: 'Closed' }`), not of the value as written. A write
 * the plan refuses stores nothing, so it is not one.
 */
export const storesExactly = (ast: SchemaAST.AST, written: unknown): boolean => {
  const stored = Option.match(writePlanOf(ast, []), {
    onNone: () => written,
    onSome: ({ writeHolds }) => writeHolds.hold(written, NothingStood),
  })
  return !Node.isRefusal(stored) && takesExactly(ast, stored)
}

/** The writer's plan's runner alone (`writePlanOf`), for a writer that needs no more of it. */
export const holdPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds> =>
  Option.map(writePlanOf(state, target), compiled => compiled.writeHolds)
