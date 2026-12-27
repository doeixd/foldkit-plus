/** Compile one Schema into the hold plan shared by term construction and destination writes. */
import { Option, Schema, SchemaAST } from 'effect'
import { declaresNothing } from './declaresNothing.js'
import { tagsOfStructs } from './variantTags.js'
import { facts } from './platform.js'
import { absenceKinds, optionBeside } from './absenceWrite.js'
import { type ReceiverPolicy, receiverPolicy } from './receiverPolicy.js'
import { resultMayHold } from './collapsedAbsence.js'
import { mayHold } from './mayHold.js'
import { declaredAt } from './indexSignatures.js'
import * as Node from './node.js'
import { keyedListOf, resolvePlace, setListOf } from './pathSchema.js'
import { keyedInfoOf } from './collectionOrigin.js'
import { NothingStood } from './placeBefore.js'
import { readTextOf, SCALARS } from './readText.js'
import { unwrapSuspend } from './schemaAdmits.js'
import { storeChosen } from './writeHoldsChoice.js'
import type { VariantTag } from './transitionShape.js'
import {
  agreedHoldPlan,
  applyHoldPlan,
  containsKeyedOrSet,
  HoldPlan,
  makeWriteHolds,
  type WriteHolds,
} from './writeHolds.js'
import {
  planOfKey,
  fieldsPlanOf,
  nonNullMembers,
  optionTargetInner,
  mergedFieldsOf,
  alikeAsOne,
  together,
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

type Writer = 'destination' | 'result' | 'patch' | ReceiverPolicy

const absenceAt = (context: Writer, ast: SchemaAST.AST) =>
  typeof context !== 'string'
    ? context.absence(ast)
    : context === 'result'
      ? resultMayHold(ast)
      : mayHold(ast)

const keyedHoldOf = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  fallbackOnIllTyped?: boolean,
): Option.Option<HoldPlan> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed = keyedInfoOf(ast)
  if (keyed === undefined) return Option.none()
  const row =
    keyed.list.rest.length === 1 ? planAt(keyed.list.rest[0]!, ancestors) : Option.none<HoldPlan>()
  const structuredRef = keyed.structured
  return Option.some(
    HoldPlan.Keyed({
      field: keyed.field,
      structured: structuredRef !== undefined,
      structuredRef,
      keyed: keyed.rows,
      row,
      ...(fallbackOnIllTyped === true ? { fallbackOnIllTyped: true } : {}),
    }),
  )
}

// A lone nullable declaration needs no conversion. At an intersection its
// literal null still constrains an Option admitted by a second declaration.
const atIntersection = (type: SchemaAST.AST, plan: Option.Option<HoldPlan>, context: Writer) => {
  if (Option.exists(plan, HoldPlan.$is('Absence'))) return plan
  const { heldForms: forms, absentWrite: write } = absenceAt(context, type)
  if (write !== 'null') return plan
  return Option.some(HoldPlan.Absence({ write, forms, inner: plan }))
}

const inRecord =
  (planAt: PlaceOf, ancestors: ReadonlySet<SchemaAST.AST>) =>
  (type: SchemaAST.AST, intersection: boolean) =>
    planAt(type, ancestors, intersection)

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
    if (context === 'held') return Option.none()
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
  context: Writer,
): Option.Option<HoldPlan> => {
  const { heldForms: forms, absentWrite: write } = absenceAt(context, ast)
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
    const build = () =>
      typeof context === 'string' && ancestors.has(current)
        ? Option.some(HoldPlan.Recur({ of: current, body: () => bodyOf(current) }))
        : valuePlanAt(current, ancestors, intersection ? shared : planAt, context)
    const body =
      typeof context === 'string'
        ? build()
        : context.bodyAt(context.links, current, ancestors, intersection, build)
    const plan =
      context === 'patch' && mayHold(ast).absentWrite === 'refused'
        ? body
        : withAbsence(ast, body, Option.isSome(optionTargetInner(current)), context)
    return intersection ? atIntersection(ast, plan, context) : plan
  }
  const bodies = facts<SchemaAST.AST, Option.Option<HoldPlan>>() // state: the plan a recursive Schema goes back to, made once for its immutable AST
  const bodyOf = (current: SchemaAST.AST): Option.Option<HoldPlan> => {
    const known = bodies.get(current)
    if (known !== undefined) return known
    const body = valuePlanAt(current, new Set(), planAt, context)
    bodies.set(current, body)
    return body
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
  const closes = context !== 'held' && typeof context === 'string'
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(current)

  const opt = optionTargetInner(current)
  if (Option.isSome(opt)) {
    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))
  }

  const members = nonNullMembers(current)
  if (members.length === 0) return Option.none()

  const hasOpenMember = members.some(declaresNothing)
  let opaque = hasOpenMember
  const lists = new Map<SchemaAST.AST, Option.Option<HoldPlan>>()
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
    if (typeof context !== 'string') context.memberOf(member, keyed)
    if (Option.isSome(keyed)) {
      lists.set(member, keyed)
      continue
    }
    const set = setListOf(member)
    if (Option.isSome(set)) {
      lists.set(
        member,
        Option.some(
          HoldPlan.Set({
            hold: set.value.hold,
            element: planAt(set.value.element, nextAncestors),
          }),
        ),
      )
      continue
    }
    if (SchemaAST.isArrays(member)) {
      lists.set(member, arrayPlanOf(member, nextAncestors, planAt, context))
      continue
    }
    if (typeof context !== 'string' && context.opaque(member)) opaque = true
    if (SchemaAST.isObjects(member)) {
      structs.push(member)
    }
  }

  const parts: Array<HoldPlan> = []
  if (insides.length > 0) {
    if (typeof context !== 'string') context.optionBeside(insides, bares)
    const beside = Option.getOrUndefined(optionBeside(current, insides, bares))
    parts.push(HoldPlan.Option({ inner: inOption, onlyIfOption: true, beside }))
  }
  const planOf = inRecord(planAt, nextAncestors)
  const agreedList = agreedHoldPlan([...lists.values()])
  const listsApart = Option.isNone(agreedList) && [...lists.values()].some(Option.isSome)
  const recordsApart = structs.length > 1 && Option.isNone(tagsOfStructs(structs))
  const options = parts.length
  if (Option.isSome(agreedList)) parts.push(agreedList.value)
  else if (typeof context !== 'string' && listsApart)
    context.unsupported('ambiguous receiving list')
  if (structs.length === 1) {
    const fields = fieldsPlanOf(structs[0]!, planOf, closes)
    if (Option.isSome(fields)) parts.push(fields.value)
  } else if (structs.length > 1) {
    const variants = Option.flatMap(
      tagsOfStructs(structs),
      ({ members: variantMembers, tag, tags }) => {
        const held = variantMembers.flatMap((member, index) =>
          Option.toArray(
            Option.map(
              fieldsPlanOf(member, planOf, closes),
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
    } else if (typeof context !== 'string') {
      const common = context.record(structs.map(member => fieldsPlanOf(member, planOf, closes)))
      if (Option.isSome(common)) parts.push(common.value)
    } else {
      const merged = mergedFieldsOf(structs, planOf, closes)
      if (Option.isSome(merged)) parts.push(merged.value)
    }
  }

  // The value's shape says which alternative it is, but between two lists, two records no tag
  // tells apart, or anything beside a member that takes any value.
  if (
    typeof context === 'string' &&
    (listsApart || recordsApart || (hasOpenMember && lists.size + structs.length > 0))
  ) {
    const byShape = parts.splice(options)
    const plans = bares.map(member =>
      SchemaAST.isObjects(member)
        ? fieldsPlanOf(member, planOf, closes)
        : (lists.get(member) ?? Option.none<HoldPlan>()),
    )
    const chosen = plans.flatMap(Option.toArray)
    if (chosen.length > 0)
      parts.push(
        HoldPlan.Union({
          members: chosen,
          choice: {
            of: current,
            plans,
            byShape: together(byShape),
            alternatives: bares,
            ...storeChosen(bares),
          },
        }),
      )
  }
  if (parts.length === 0) return Option.none()
  if (typeof context !== 'string' && opaque) context.unsupported('opaque receiving alternative')
  return together(parts)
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

  return Option.flatMap(tagsOfStructs(structs), ({ members: variants, tag, tags }) => {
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

/** The Schema of the place `target` of `state`; none where it has no such place, or one no reader can tell. */
const placeAst = (state: SchemaAST.AST, target: ReadonlyArray<string>) => {
  const place = resolvePlace(state, target)
  return place.kind === 'described' ? Option.some(place.raw) : Option.none()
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
      writeHolds: makeWriteHolds(plan, placeAst(state, target)),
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

const resultPlans = compiledIn(new WeakMap(), writtenAt('result')) // state: immutable Schema ASTs share their plans across functions

/**
 * What a transition's write holds by: the writer's plan, and at a place of lists or records that
 * needs none, one that changes nothing. A write with no plan could not tell what a value read from
 * such a place is stored as.
 */
export const destinationPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
  plans = writePlanOf,
): Option.Option<CompiledHold> =>
  Option.orElse(plans(state, target), () =>
    Option.map(
      Option.filter(placeAst(state, target), ast => readTextOf(ast) !== SCALARS),
      ast => {
        const plan = HoldPlan.Union({ members: [] })
        return { plan, hasKeyedOrSet: false, writeHolds: makeWriteHolds(plan, Option.some(ast)) }
      },
    ),
  )

/** What a result `ast` declares is held by: as a write is, but for a `null` (`resultMayHold`). */
export const resultPlanOf = (ast: SchemaAST.AST): Option.Option<CompiledHold> =>
  destinationPlanOf(ast, [], resultPlans)

/** Each entry references the body only. The incoming edge decides omission and null. */
export const receiverPlanOf = (ast: SchemaAST.AST): Option.Option<(value: unknown) => unknown> => {
  const context = receiverPolicy(ast)
  const { links } = context
  const plan = writtenAt(context)(ast, new Set())
  return Option.map(
    plan,
    root => value => applyHoldPlan(value, root, NothingStood, undefined, { links, held: facts() }),
  )
}

const nullPlans = compiledIn(new WeakMap(), nullAt) // state: immutable Schema ASTs share their plans across transition definitions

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

/** The writer's plan's runner alone (`writePlanOf`), for a writer that needs no more of it. */
export const holdPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds> =>
  Option.map(writePlanOf(state, target), compiled => compiled.writeHolds)
