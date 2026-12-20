/**
 * Single Schema-driven hold-plan compiler: reads a state Schema AST once at
 * definition time into a `HoldPlan` (`writeHolds.ts`) covering `Option`,
 * `optionalKey(Option)`, `Arr.keyed` / `Key.by`, `Sets.of`, tuples, arrays,
 * structs, tagged unions, and shared union fields with differing Schemas.
 * Imports neither keyed-list, key-codec, nor set modules; each declaration
 * carries its own constructor on its annotation.
 */
import { Equal, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { optionBeside } from './absenceWrite.js'
import * as Node from './node.js'
import { KEYED_ANNOTATION_KEY, keyedListOf, setListOf, type SetListInfo } from './pathSchema.js'
import { readable } from './pathStore.js'
import { present, propertyOf, unwrapSuspend } from './schemaAdmits.js'
import type { VariantTag } from './transitionShape.js'
import {
  agreedHoldPlan,
  containsKeyedOrSet,
  HoldPlan,
  keyedPlacesPlan,
  makeWriteHolds,
  type Holds,
  type WriteHolds,
} from './writeHolds.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const literalTagOf = (ast: SchemaAST.AST): Option.Option<VariantTag> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isOptional(current) || !SchemaAST.isLiteral(current)) return Option.none()
  const v = current.literal
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? Option.some(v)
    : Option.none()
}

const taggedUnion = (
  structs: ReadonlyArray<SchemaAST.Objects>,
): Option.Option<{
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  readonly tags: ReadonlyArray<VariantTag>
}> => {
  const [first] = structs
  if (
    first === undefined ||
    structs.length < 2 ||
    structs.some(member => member.indexSignatures.length > 0)
  ) {
    return Option.none()
  }
  const names = first.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )
  const ordered = names.includes('_tag') ? ['_tag', ...names.filter(n => n !== '_tag')] : names
  for (const tag of ordered) {
    const tags = structs.flatMap(member =>
      Option.toArray(Option.flatMap(propertyOf(member, tag), prop => literalTagOf(prop.type))),
    )
    if (tags.length === structs.length && new Set(tags).size === tags.length) {
      return Option.some({ members: structs, tag, tags })
    }
  }
  return Option.none()
}

/** The inner AST where `ast` declares an `Option` (directly, via `optionalKey`, `optional`, or `NullOr`). */
const optionTargetInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  const direct = optionInner(current)
  if (Option.isSome(direct)) return direct
  if (SchemaAST.isUnion(current)) {
    const nonEmpty = current.types.filter(member => present(member).length > 0)
    if (nonEmpty.length === 1) return optionTargetInner(nonEmpty[0]!)
  }
  return Option.none()
}

/** Non-nullish members of `ast` without unwrapping `Option` declarations. */
const nonNullMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(nonNullMembers)
  return present(current).length > 0 ? [current] : []
}

const holdSetWith =
  (set: SetListInfo) =>
  (value: unknown, previous?: unknown): unknown => {
    const prev = readable(previous)
    if (Array.isArray(value)) {
      const next = set.fromArray(value)
      return prev instanceof Set &&
        next instanceof Set &&
        Equal.equals(set.read(prev), set.read(next))
        ? prev
        : next
    }
    return value instanceof Set &&
      prev instanceof Set &&
      Equal.equals(set.read(prev), set.read(value))
      ? prev
      : value
  }

/**
 * The plan of a place of a Schema, under its `ancestors`: `heldAt` (a held
 * form's plan) or `writtenAt` (a writer's, which also says what a `null`
 * stores). The walk below reads every place through the one it is given.
 */
type PlaceOf = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
) => Option.Option<HoldPlan>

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

const indexRestType = (member: SchemaAST.Objects): Option.Option<SchemaAST.AST> => {
  const types = member.indexSignatures
    .filter(sig => !SchemaAST.isSymbol(unwrapSuspend(sig.parameter)))
    .map(sig => sig.type)
  if (types.length === 0) return Option.none()
  return Option.some(types.length === 1 ? types[0]! : new SchemaAST.Union(types))
}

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
  const fields = member.propertySignatures.flatMap(property =>
    typeof property.name === 'string'
      ? Option.toArray(
          Option.map(
            planAt(property.type, ancestors),
            inner => [property.name as string, inner] as const,
          ),
        )
      : [],
  )
  const rest = Option.flatMap(indexRestType(member), type => planAt(type, ancestors))
  const closed = closes && member.indexSignatures.length === 0
  if (fields.length === 0 && Option.isNone(rest) && !closed) return Option.none()
  const known = new Set(
    member.propertySignatures.flatMap(property =>
      typeof property.name === 'string' ? [property.name] : [],
    ),
  )
  return Option.some(HoldPlan.Fields({ fields, rest, known, closed }))
}

const arrayPlanOf = (
  arr: SchemaAST.Arrays,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
): Option.Option<HoldPlan> => {
  const elements = arr.elements.map(el => planAt(el, ancestors))
  const rest = arr.rest.length === 1 ? planAt(arr.rest[0]!, ancestors) : Option.none<HoldPlan>()
  return elements.every(Option.isNone) && Option.isNone(rest)
    ? Option.none()
    : Option.some(HoldPlan.Array({ elements, rest }))
}

/**
 * The held-form plan of a place of `ast`: where it holds an `Option`, a keyed
 * list or a set, and how a value is rebuilt into them. None where it holds
 * none, which every reader of `compileHoldPlan` takes to mean so.
 */
const heldAt: PlaceOf = (ast, ancestors) => {
  const current = unwrapSuspend(ast)
  return ancestors.has(current) ? Option.none() : valuePlanAt(current, ancestors, heldAt, false)
}

/**
 * The writer's plan of a place of `ast`: what a write of `null` stores there
 * (`Absence`, from `absenceOf`'s `absentWrite`) around the plan of any other
 * value, whose structs store their declared fields alone (`fieldsPlanOf`). A
 * place that holds an `Option` writes `null` as a none (`HoldPlan.Option`),
 * and one whose only absence is `null` stores it as it is, so neither takes
 * an `Absence` step.
 */
const writtenAt: PlaceOf = (ast, ancestors) => {
  const current = unwrapSuspend(ast)
  if (ancestors.has(current)) return Option.none()
  const body = valuePlanAt(current, ancestors, writtenAt, true)
  const { forms, absentWrite: write } = absenceOf(ast)
  // An Option place writes null as a none (`HoldPlan.Option`); one whose key may be left out keeps it left out.
  if (Option.isSome(optionTargetInner(current)) && !forms.omitted) return body
  return write === 'null' && !forms.undefined && !forms.omitted
    ? body
    : Option.some(HoldPlan.Absence({ write, forms, inner: body }))
}

/** The plan of a value other than `null` written at a place of `current`; a writer's (`closes`) leaves out undeclared keys. */
const valuePlanAt = (
  current: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  planAt: PlaceOf,
  closes: boolean,
): Option.Option<HoldPlan> => {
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
  const optionMembers: Array<HoldPlan> = []
  const listLikeMembers: Array<HoldPlan> = []
  let arrayMemberCount = 0
  const structs: Array<SchemaAST.Objects> = []

  const insides = members.flatMap(member => Option.toArray(optionTargetInner(member)))
  const beside = Option.getOrUndefined(
    optionBeside(
      current,
      insides,
      members.filter(member => Option.isNone(optionTargetInner(member))),
    ),
  )
  for (const member of members) {
    const innerOpt = optionTargetInner(member)
    if (Option.isSome(innerOpt)) {
      optionMembers.push(
        HoldPlan.Option({
          inner: planAt(innerOpt.value, nextAncestors),
          onlyIfOption: true,
          beside,
        }),
      )
      continue
    }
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
          hold: holdSetWith(set.value),
          element: planAt(set.value.element, nextAncestors),
        }),
      )
      continue
    }
    if (SchemaAST.isArrays(member)) {
      arrayMemberCount++
      const arrPlan = arrayPlanOf(member, nextAncestors, planAt)
      if (Option.isSome(arrPlan)) listLikeMembers.push(arrPlan.value)
      continue
    }
    if (SchemaAST.isObjects(member)) {
      structs.push(member)
    }
  }

  const parts: Array<HoldPlan> = []
  const agreedOpt = agreedHoldPlan(optionMembers.map(Option.some))
  if (Option.isSome(agreedOpt)) parts.push(agreedOpt.value)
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
      const byName = new Map<string, Array<SchemaAST.AST>>()
      for (const s of structs) {
        for (const prop of s.propertySignatures) {
          if (typeof prop.name !== 'string') continue
          const types = byName.get(prop.name) ?? []
          types.push(prop.type)
          byName.set(prop.name, types)
        }
      }
      const fields: Array<readonly [string, HoldPlan]> = []
      const known = new Set<string>(byName.keys())
      for (const [name, types] of byName) {
        const inner = agreedHoldPlan(types.map(type => planAt(type, nextAncestors)))
        if (Option.isSome(inner)) fields.push([name, inner.value])
      }
      const closed = closes && structs.every(member => member.indexSignatures.length === 0)
      if (fields.length > 0 || closed) {
        parts.push(HoldPlan.Fields({ fields, rest: Option.none(), known, closed }))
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

  if (members.length === 1) {
    const only = members[0]!
    if (SchemaAST.isObjects(only)) {
      const prop = propertyOf(only, field)
      if (Option.isSome(prop)) return planForTarget(prop.value.type, target, start + 1, planAt)
      const restType = indexRestType(only)
      if (Option.isSome(restType)) {
        return planForTarget(restType.value, target, start + 1, planAt)
      }
      return Option.none()
    }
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
  const declaring = structs.flatMap(member => Option.toArray(propertyOf(member, field)))
  if (declaring.length === 0) return Option.none()
  const agreed = agreedHoldPlan(
    declaring.map(prop => planForTarget(prop.type, target, start + 1, planAt)),
  )
  if (Option.isSome(agreed)) return agreed

  return Option.flatMap(taggedUnion(structs), ({ members: variants, tag, tags }) => {
    const at = target.slice(0, start)
    const branches: Array<readonly [VariantTag, HoldPlan]> = []
    for (const [n, variant] of variants.entries()) {
      const prop = propertyOf(variant, field)
      if (Option.isNone(prop)) continue
      const sub = planForTarget(prop.value.type, target, start + 1, planAt)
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
 * `absenceShape.heldAbsence`). Only a writer runs it (`rec.make`, a step's
 * write, `Arr.with`, `Path.set`, a migration's upcast value), so every writer
 * gives a null one meaning; a reader asking what a place holds reads
 * `compileHoldPlan`.
 */
export const writePlanOf: (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
) => Option.Option<CompiledHold> = compiledIn(new WeakMap(), writtenAt) // state: immutable Schema ASTs share their plans across transition definitions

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
    onSome: ({ writeHolds }) => writeHolds.hold(written),
  })
  return !Node.isRefusal(stored) && takesExactly(ast, stored)
}

/** The writer's plan's runner alone (`writePlanOf`), for a writer that needs no more of it. */
export const holdPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds> =>
  Option.map(writePlanOf(state, target), compiled => compiled.writeHolds)

/**
 * The lowerable keyed-list plan (`Holds`) at `target` of `state`, extracted
 * from the single Schema-driven hold plan (for `Compile`'s whole-state
 * `keyedPlaces` and `mayBeKeyed` queries).
 */
export const holdsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds & { readonly plan: Holds }> =>
  Option.flatMap(compileHoldPlan(state, target), compiled => {
    const plan = keyedPlacesPlan(compiled.plan)
    return plan === undefined
      ? Option.none()
      : Option.some({
          plan,
          held: compiled.plan,
          holdsOption: compiled.writeHolds.holdsOption,
          hold: compiled.writeHolds.hold,
        })
  })
