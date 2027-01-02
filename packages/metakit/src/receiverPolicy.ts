/** A receiver can rebuild a term only where structure alone determines storage. */
import { Option, SchemaAST } from 'effect'
import { keyedDeclarations } from './keySelection.js'
import { absenceOf } from './absence.js'
import { absentWriteOf } from './absenceWrite.js'
import { flatUnion } from './schemaUnion.js'
import { isPlainStringIndex, plainTemplate } from './indexSignatures.js'
import { decodedProblem } from './wholeCheckWalkable.js'
import * as Node from './node.js'
import { HoldPlan, agreedHoldPlan } from './writeHolds.js'
import { optionTargetInner } from './writeHoldsShape.js'

type ReceiverLinks = Map<SchemaAST.AST, HoldPlan | undefined>

const unsupported = (detail: string): never => {
  throw new Node.Refusal({ reason: 'unsupported', at: 'receiver', detail })
}

/** The receiver has no prior row and no authority to probe a caller's checks. */
const absence = (ast: SchemaAST.AST) => {
  const info = absenceOf(ast)
  const { forms, declaresNull, declaresUndefined } = info
  const members = flatUnion(ast)
  const heldForms = {
    ...forms,
    null: declaresNull || members.some(m => SchemaAST.isUnknown(m) || SchemaAST.isAny(m)),
    undefined: declaresUndefined || members.some(SchemaAST.isVoid),
  }
  return { heldForms, absentWrite: absentWriteOf(ast, heldForms, heldForms, info) }
}

// A union's selector must not call user checks before validation.
const plainArm = (ast: SchemaAST.AST): boolean =>
  !ast.checks?.length &&
  !ast.encoding &&
  (SchemaAST.isNumber(ast) ||
    SchemaAST.isString(ast) ||
    SchemaAST.isBoolean(ast) ||
    SchemaAST.isLiteral(ast) ||
    SchemaAST.isBigInt(ast))

const optionBeside = (
  insides: ReadonlyArray<SchemaAST.AST>,
  bares: ReadonlyArray<SchemaAST.AST>,
) => {
  if (!(insides.every(plainArm) && bares.every(plainArm)))
    unsupported('ambiguous Option beside another declaration')
}

/** Reuse a declaration only across a structural edge that descends in the snapshot. */
const bodyAt = (
  context: ReceiverLinks,
  current: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  intersection: boolean,
  build: () => Option.Option<HoldPlan>,
): Option.Option<HoldPlan> => {
  if (flatUnion(current).some(SchemaAST.isSuspend))
    unsupported('non-productive recursive declaration')
  if (ancestors.has(current)) {
    context.set(current, undefined)
    const path = Array.from(ancestors)
    const guarded = path.slice(path.indexOf(current)).some(node => {
      const members = flatUnion(node)
      return (
        members.some(member => SchemaAST.isObjects(member) || SchemaAST.isArrays(member)) &&
        members.every(member => Option.isNone(optionTargetInner(member)))
      )
    })
    if (intersection || !guarded)
      unsupported('recursive declaration without an unambiguous structural target')
    return Option.some(HoldPlan.Recur({ of: current }))
  }
  const body = build()
  if (context.has(current)) {
    if (Option.isNone(body)) return unsupported('a recursive body without a common plan')
    context.set(current, body.value)
  }
  return body
}

// After collections and Options are accounted for, a declaration has no
// structural test. Effect's Void and empty struct both accept lists and records.
const opaque = (member: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(member) ||
  SchemaAST.isVoid(member) ||
  (SchemaAST.isObjects(member) &&
    member.propertySignatures.length === 0 &&
    member.indexSignatures.length === 0)

const memberOf = (member: SchemaAST.AST, keyed: Option.Option<HoldPlan>) => {
  if (
    Option.isSome(keyed) &&
    (!SchemaAST.isDeclaration(member) || keyedDeclarations.get(member.run) === undefined)
  )
    throw new Error('[metakit] receiver: untrusted keyed selector')
  if (SchemaAST.isArrays(member) && member.rest.length > 1)
    unsupported('tuple with trailing elements')
}

/** The snapshot can reach fields under opaque declarations, even when no hold converts them. */
const checkKeys = (type: SchemaAST.AST) => {
  const problem = decodedProblem(type, member => {
    if (!SchemaAST.isObjects(member)) return Option.none()
    for (const index of member.indexSignatures) {
      const key = index.parameter
      if (isPlainStringIndex(index)) continue
      if (SchemaAST.isSymbol(key) && !key.checks?.length && !key.encoding) continue
      if (SchemaAST.isTemplateLiteral(key) && plainTemplate(key)) continue
      return Option.some('non-structural key')
    }
    return Option.none()
  })
  if (Option.isSome(problem)) unsupported(problem.value)
}

// An undeclared key is an extra. Agreement among just the arms declaring the key is insufficient.
const record = (plans: ReadonlyArray<Option.Option<HoldPlan>>): Option.Option<HoldPlan> => {
  const common = agreedHoldPlan(plans)
  if (Option.isNone(common) && plans.some(Option.isSome)) unsupported('ambiguous receiving record')
  return common
}

/** The checks of a value received, which the shared walk asks beside a writer's own. */
export interface ReceiverPolicy {
  readonly links: Map<SchemaAST.AST, HoldPlan | undefined>
  readonly absence: typeof absence
  readonly bodyAt: typeof bodyAt
  readonly memberOf: typeof memberOf
  readonly opaque: typeof opaque
  readonly optionBeside: typeof optionBeside
  readonly record: typeof record
  readonly unsupported: typeof unsupported
}

/** Supply receiver-only checks to the shared walk without retaining them in a writer. */
export const receiverPolicy = (ast: SchemaAST.AST): ReceiverPolicy => {
  checkKeys(ast)
  return {
    links: new Map<SchemaAST.AST, HoldPlan | undefined>(),
    absence,
    bodyAt,
    memberOf,
    opaque,
    optionBeside,
    record,
    unsupported,
  }
}
