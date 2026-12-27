/**
 * How a Schema place reads for a hold plan (`writeHoldsOf.ts`): its tagged
 * union's members and tags, the inner of its `Option`, the members that are
 * not absence, and the plans of its undeclared keys. The plan's own questions,
 * asked of the Schema alone.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner, membersDroppingChecks } from './absenceShape.js'
import { declaredKeys } from './holdPlanParts.js'
import { unwrapSuspend } from './schemaAdmits.js'
import { declaredAt, indexKeys } from './indexSignatures.js'
import { absenceKinds, type AbsenceForms, type AbsentWrite, writtenForm } from './absenceWrite.js'
import { agreedHoldPlan, HoldPlan, type KeyTest, type RestPlans } from './writeHolds.js'

/** The inner AST where `ast` declares an `Option` (directly, via `optionalKey`, `optional`, or `NullOr`). */
export const optionTargetInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (!SchemaAST.isUnion(current)) return optionInner(current)
  const members = nonNullMembers(current)
  return members.length === 1 ? optionInner(members[0]!) : Option.none()
}

/** Non-nullish members of `ast` without unwrapping `Option` declarations. */
export const nonNullMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(nonNullMembers)
  return membersDroppingChecks(current).length > 0 ? [current] : []
}

/** The keys of `ast` as text, in the words of a template literal, and whether a check on them is left out of it. */
const keyText = (ast: SchemaAST.AST): { readonly text: string; readonly checked: boolean } => {
  const parts = (each: ReadonlyArray<SchemaAST.AST>, between: string) => {
    const read = each.map(keyText)
    return {
      text: read.map(({ text }) => text).join(between),
      checked: ast.checks !== undefined || read.some(({ checked }) => checked),
    }
  }
  if (SchemaAST.isLiteral(ast)) {
    return { text: String(ast.literal).replace(/[\\`$]/g, '\\$&'), checked: false }
  }
  if (SchemaAST.isTemplateLiteral(ast)) return parts(ast.parts, '')
  if (SchemaAST.isUnion(ast)) {
    const { text, checked } = parts(ast.types, ' | ')
    return { text: `(${text})`, checked }
  }
  const known = SchemaAST.isString(ast) || SchemaAST.isNumber(ast) || SchemaAST.isBigInt(ast)
  return {
    text: `\${${ast._tag.toLowerCase()}}`,
    checked: ast.checks !== undefined || !known,
  }
}

/** Every string key needs no test. A symbol always requires a matching declaration. */
const keysOf = ({ parameter }: SchemaAST.IndexSignature): Option.Option<KeyTest> => {
  const ast = SchemaAST.toEncoded(unwrapSuspend(parameter))
  if (SchemaAST.isString(ast) && ast.checks === undefined) return Option.none()
  const { text, checked } = keyText(ast)
  return Option.some({
    name: text,
    takes: key => indexKeys({ [key]: true }, parameter).length > 0,
    checked: checked ? Option.some(ast) : Option.none(),
  })
}

/** Whether `key` falls under a signature of `keys`: every text one where it has no test. */
const takesKey = (keys: Option.Option<KeyTest>, key: string | symbol): boolean =>
  Option.isNone(keys) ? typeof key === 'string' : keys.value.takes(key)

/** The text every key of `parameter` starts with, or ends with where `last`. */
const edgeOf = (parameter: SchemaAST.AST, last: boolean): string => {
  const ast = SchemaAST.toEncoded(unwrapSuspend(parameter))
  if (!SchemaAST.isTemplateLiteral(ast)) return ''
  const parts = last ? [...ast.parts].reverse() : ast.parts
  let edge = ''
  for (const part of parts) {
    if (!SchemaAST.isLiteral(part)) break
    edge = last ? `${part.literal}${edge}` : `${edge}${part.literal}`
  }
  return edge
}

/** Whether a key may fall under both: said unless their keys cannot start, or cannot end, alike. */
const mayShareKey = (one: SchemaAST.AST, other: SchemaAST.AST): boolean => {
  const [start, otherStart] = [edgeOf(one, false), edgeOf(other, false)]
  const [end, otherEnd] = [edgeOf(one, true), edgeOf(other, true)]
  return (
    (start.startsWith(otherStart) || otherStart.startsWith(start)) &&
    (end.endsWith(otherEnd) || otherEnd.endsWith(end))
  )
}

interface Said {
  readonly write: AbsentWrite
  readonly forms: AbsenceForms
}

/** What a `null` stores where `plan` says so itself; none where the plan leaves the `null` as it is. */
const absenceIn = (plan: HoldPlan): Option.Option<Said> =>
  HoldPlan.$is('Absence')(plan)
    ? Option.some(plan)
    : HoldPlan.$is('Option')(plan) && plan.onlyIfOption !== true
      ? Option.some({
          write: 'none',
          forms: { none: true, null: false, omitted: false, undefined: false },
        })
      : Option.none()

export const insideOf = (plan: HoldPlan): Option.Option<HoldPlan> =>
  HoldPlan.$is('Absence')(plan) ? plan.inner : Option.some(plan)

/**
 * A closed writer projects onto the keys its declaration knows. When two
 * declarations apply, only a key neither knows can be dropped. Conversions
 * at shared fields must themselves agree, including the rule for omission.
 */
const heldInside = (one: HoldPlan, other: HoldPlan): Option.Option<HoldPlan> =>
  heldSettled(byShapeOf(one), byShapeOf(other))

/** `plan`, or for a union that asks the read, what the shape of a value alone settles: two declarations have no one read to ask. */
const byShapeOf = (plan: HoldPlan): HoldPlan =>
  HoldPlan.$is('Union')(plan) && plan.choice !== undefined && Option.isSome(plan.choice.byShape)
    ? plan.choice.byShape.value
    : plan

const heldSettled = (one: HoldPlan, other: HoldPlan): Option.Option<HoldPlan> => {
  const common = agreedHoldPlan([Option.some(one), Option.some(other)])
  if (Option.isSome(common)) return common
  if (
    !HoldPlan.$is('Fields')(one) ||
    !HoldPlan.$is('Fields')(other) ||
    !one.closed ||
    !other.closed ||
    one.rest.signatures.length > 0 ||
    other.rest.signatures.length > 0
  )
    return Option.none()
  const known = declaredKeys([
    ...one.known.names,
    ...other.known.names,
    ...one.known.symbols,
    ...other.known.symbols,
  ])
  const left = new Map(one.fields)
  const right = new Map(other.fields)
  const fields: Array<readonly [string, HoldPlan]> = []
  for (const name of known.names) {
    const a = left.get(name)
    const b = right.get(name)
    if (a !== undefined && b !== undefined) {
      const held = heldToBoth(a, b, 'field')
      if (Option.isNone(held)) return Option.none()
      fields.push([name, held.value])
    } else {
      const plan = a ?? b
      if (plan === undefined) continue
      // A known key with no plan is left as written, not a licence to wrap it.
      if (one.known.has(name) && other.known.has(name) && Option.isSome(insideOf(plan)))
        return Option.none()
      fields.push([name, plan])
    }
  }
  return Option.some(HoldPlan.Fields({ fields, rest: noRest, known, closed: true }))
}

type Intersection = 'key' | 'field'

/**
 * The plan of a value held to both `one` and `other`, as a record's value is
 * to every declaration its key falls under: the forms of absence both admit,
 * and the form inside of whichever has one. None where no form serves both.
 * An index signature never asks for its key, so a key a field may leave out
 * may be left out still.
 */
const heldToBoth = (one: HoldPlan, other: HoldPlan, at: Intersection): Option.Option<HoldPlan> => {
  const common = agreedHoldPlan([Option.some(one), Option.some(other)])
  if (Option.isSome(common)) return common
  const [first, second] = [insideOf(one), insideOf(other)]
  const inner =
    Option.isSome(first) && Option.isSome(second)
      ? heldInside(first.value, second.value)
      : Option.orElse(first, () => second)
  if (Option.isSome(first) && Option.isNone(inner)) return Option.none()
  const [said, alsoSaid] = [absenceIn(one), absenceIn(other)]
  if (Option.isNone(said) || Option.isNone(alsoSaid)) {
    return Option.match(
      Option.orElse(said, () => alsoSaid),
      {
        onNone: () => inner,
        onSome: ({ write, forms }) => Option.some(withAbsence(write, forms, inner)),
      },
    )
  }
  const [a, b] = [said.value, alsoSaid.value]
  const forms = {
    none: a.forms.none && b.forms.none,
    null: a.forms.null && b.forms.null,
    omitted: at === 'key' ? a.forms.omitted || b.forms.omitted : a.forms.omitted && b.forms.omitted,
    undefined: a.forms.undefined && b.forms.undefined,
  }
  if (at === 'field' && Option.isSome(first) !== Option.isSome(second) && !forms.null)
    return Option.none()
  const write =
    forms.none && (a.write === 'unsaid' || b.write === 'unsaid') ? 'unsaid' : writtenForm(forms)
  if (write !== undefined) return Option.some(withAbsence(write, forms, inner))
  // Two explicit fields can agree on a present value without admitting any
  // common absence. This also holds when only a third field rules absence out.
  return at === 'field' || a.write === 'refused' || b.write === 'refused'
    ? Option.some(withAbsence('refused', forms, inner))
    : Option.none()
}

/** `inner` under what a `null` stores, or alone where it says the same itself. */
const withAbsence = (
  write: AbsentWrite,
  forms: AbsenceForms,
  inner: Option.Option<HoldPlan>,
): HoldPlan =>
  Option.isSome(inner) &&
  Option.exists(
    absenceIn(inner.value),
    said => said.write === write && absenceKinds.every(kind => said.forms[kind] === forms[kind]),
  )
    ? inner.value
    : HoldPlan.Absence({ write, forms, inner })

const inTwoForms = (keys: string, others: string): Error =>
  new Error(
    `[metakit] ${keys} of a record may also fall under its keys ${others}, and the two hold a value in different forms; declare one form for both, or keys that cannot meet`,
  )

/** Whether `type` takes any value, so it says nothing of the form of one another declaration takes too. */
const takesAny = (type: SchemaAST.AST): boolean => {
  const ast = unwrapSuspend(type)
  return SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)
}

/** Those of a key's declarations that say how its value is held: one that takes any value only where all do. */
const sayingHow = <A extends { readonly type: SchemaAST.AST }>(
  declared: ReadonlyArray<A>,
): ReadonlyArray<A> => {
  const saying = declared.filter(({ type }) => !takesAny(type))
  return saying.length > 0 ? saying : declared
}

/** The one plan of `key`, held to every declaration it falls under (`plans`, one for each that has a plan). */
const heldToAll = (
  key: string | symbol,
  plans: ReadonlyArray<Option.Option<HoldPlan>>,
  at: Intersection,
): Option.Option<HoldPlan> => {
  let held = Option.none<HoldPlan>()
  for (const plan of plans) {
    if (Option.isNone(plan)) continue
    if (Option.isNone(held)) held = plan
    else {
      held = heldToBoth(held.value, plan.value, at)
      if (Option.isNone(held)) throw inTwoForms(`the key "${String(key)}"`, 'of an index signature')
    }
  }
  return held
}

/** The plan of `key` in `member`: its value is held to every declaration the key falls under. */
export const planOfKey = (
  member: SchemaAST.Objects,
  key: string,
  planOf: PlanField,
  at: Intersection = 'key',
): Option.Option<HoldPlan> => {
  const declarations = sayingHow(declaredAt(member, key))
  return heldToAll(
    key,
    declarations.map(({ type }) => planOf(type, declarations.length > 1)),
    at,
  )
}

/** The plans of the keys `member` declares no field for, by the index signatures each falls under. */
export const restOf = (
  member: SchemaAST.Objects,
  planOf: PlanField,
  closes: boolean,
): RestPlans => {
  const signatures = member.indexSignatures.flatMap(signature => {
    const plan = planOf(
      signature.type,
      member.indexSignatures.some(
        other => other !== signature && mayShareKey(signature.parameter, other.parameter),
      ),
    )
    if (!closes && Option.isNone(plan)) return []
    return [{ keys: keysOf(signature), plan, parameter: signature.parameter, type: signature.type }]
  })
  const named = (keys: Option.Option<KeyTest>) =>
    `\`${Option.match(keys, { onNone: () => '${string}', onSome: ({ name }) => name })}\``
  for (const [at, one] of signatures.entries()) {
    for (const other of signatures.slice(at + 1)) {
      if (
        takesAny(one.type) === takesAny(other.type) &&
        mayShareKey(one.parameter, other.parameter) &&
        Option.isSome(one.plan) &&
        Option.isSome(other.plan) &&
        Option.isNone(heldToBoth(one.plan.value, other.plan.value, 'key'))
      ) {
        throw inTwoForms(`a key ${named(one.keys)}`, named(other.keys))
      }
    }
  }
  return {
    signatures: signatures.map(({ keys, plan }) => ({ keys, plan })),
    at: key => {
      const matched = signatures.filter(({ keys }) => takesKey(keys, key))
      if (matched.length === 0) return undefined
      return heldToAll(
        key,
        sayingHow(matched).map(({ plan }) => plan),
        'key',
      )
    },
  }
}

/** The plans of a record with no index signature of its own to read. */
export const noRest: RestPlans = { signatures: [], at: () => undefined }

type PlanField = (type: SchemaAST.AST, intersection: boolean) => Option.Option<HoldPlan>

/**
 * A writer projects onto the named fields and every matching signature.
 * Held-form readers require only the conversions.
 */
export const fieldsPlanOf = (
  member: SchemaAST.Objects,
  planOf: PlanField,
  closes: boolean,
): Option.Option<HoldPlan> => {
  const fields = member.propertySignatures.flatMap(({ name }) =>
    typeof name === 'string'
      ? Option.toArray(Option.map(planOfKey(member, name, planOf), inner => [name, inner] as const))
      : [],
  )
  const rest = restOf(member, planOf, closes)
  if (fields.length === 0 && rest.signatures.length === 0 && !closes) return Option.none()
  const known = declaredKeys(member.propertySignatures.map(property => property.name))
  return Option.some(HoldPlan.Fields({ fields, rest, known, closed: closes }))
}

/**
 * The keys any of `structs` declares by an index signature, each held as it is
 * written: no tag says whose value it is, so none of them says its form.
 */
const anyRestOf = (structs: ReadonlyArray<SchemaAST.Objects>): RestPlans => {
  const signatures = structs.flatMap(({ indexSignatures }) =>
    indexSignatures.map(signature => ({ keys: keysOf(signature), plan: Option.none<HoldPlan>() })),
  )
  return {
    signatures,
    at: key => (signatures.some(({ keys }) => takesKey(keys, key)) ? Option.none() : undefined),
  }
}

/** An untagged writer retains fields agreed on by their declaring branches. */
export const mergedFieldsOf = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  planOf: PlanField,
  closes: boolean,
): Option.Option<HoldPlan> => {
  const fields: Array<readonly [string, HoldPlan]> = []
  const known = declaredKeys(structs.flatMap(s => s.propertySignatures.map(prop => prop.name)))
  for (const name of known.names) {
    const plans = structs
      .filter(s => declaredAt(s, name).length > 0)
      .map(s => planOfKey(s, name, planOf))
    const inner = agreedHoldPlan(plans)
    if (Option.isSome(inner)) fields.push([name, inner.value])
  }
  const closed = closes
  // An untagged record can select only an identical rest in every arm.
  const common = structs.every(member => member.indexSignatures.length === 0)
    ? Option.none()
    : agreedHoldPlan(
        structs.map(member =>
          Option.some(
            HoldPlan.Fields({ fields: [], rest: restOf(member, planOf, closes), known, closed }),
          ),
        ),
      )
  const rest =
    Option.isSome(common) && HoldPlan.$is('Fields')(common.value)
      ? common.value.rest
      : closed
        ? anyRestOf(structs)
        : noRest
  if (fields.length > 0 || closed || rest.signatures.length > 0) {
    return Option.some(HoldPlan.Fields({ fields, rest, known, closed }))
  }
  return Option.none()
}

/** One plan of the parts a value may be, each of another shape. */
export const together = (parts: ReadonlyArray<HoldPlan>): Option.Option<HoldPlan> =>
  parts.length === 0
    ? Option.none()
    : Option.some(parts.length === 1 ? parts[0]! : HoldPlan.Union({ members: parts }))

/** `plan` with each choice among variants that all store a null alike made the one step they agree on. */
export const alikeAsOne = (plan: HoldPlan): HoldPlan => {
  if (!HoldPlan.$is('ByVariant')(plan)) return plan
  const members = plan.members.map(([tag, inner]) => [tag, alikeAsOne(inner)] as const)
  return Option.getOrElse(agreedHoldPlan(members.map(([, inner]) => Option.some(inner))), () =>
    HoldPlan.ByVariant({ ...plan, members }),
  )
}
