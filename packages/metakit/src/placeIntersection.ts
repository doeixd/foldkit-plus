/** Stored membership at a key with several declarations. Which fields survive
 * parsing is a separate question: the parser may project an admitted value. */
import { Option, SchemaAST } from 'effect'
import { keyOmitted } from './absenceShape.js'
import { append, every, filter, hasOwn, put, some } from './platform.js'

const plain = (ast: SchemaAST.AST): boolean =>
  ast.encoding === undefined &&
  ast.annotations === undefined &&
  ast.context === undefined &&
  ast.checks === undefined

const unconstrained = (ast: SchemaAST.AST): boolean =>
  (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) && plain(ast)

interface Arm {
  readonly properties: ReadonlyArray<SchemaAST.PropertySignature>
  readonly byName: Readonly<Partial<Record<PropertyKey, SchemaAST.AST>>>
}

interface Candidate {
  readonly raw: SchemaAST.AST
  readonly arms: ReadonlyArray<Arm>
  readonly names: object
}

/** Only flat, open structs of scalar fields and ordinary unions of those.
 * In particular, neither a suspended Schema nor a check is run to compare two. */
const candidateOf = (raw: SchemaAST.AST): Candidate | undefined => {
  if (!plain(raw)) return undefined
  const members = SchemaAST.isUnion(raw) ? raw.types : [raw]
  if (members.length === 0 || (SchemaAST.isUnion(raw) && raw.options?.mode === 'oneOf'))
    return undefined
  const names = {}
  const arms: Array<Arm> = []
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    if (
      !SchemaAST.isObjects(member) ||
      !plain(member) ||
      member.indexSignatures.length !== 0 ||
      member.propertySignatures.length === 0
    )
      return undefined
    const byName: Arm['byName'] = {}
    for (let i = 0; i < member.propertySignatures.length; i++) {
      const { name, type } = member.propertySignatures[i]!
      if (
        typeof name !== 'string' ||
        hasOwn(byName, name) ||
        type.encoding !== undefined ||
        type.annotations !== undefined ||
        type.context?.constructorDefault !== undefined ||
        type.context?.annotations !== undefined ||
        type.context?.isMutable ||
        !(
          SchemaAST.isNumber(type) ||
          SchemaAST.isString(type) ||
          SchemaAST.isBoolean(type) ||
          SchemaAST.isBigInt(type)
        )
      )
        return undefined
      put(byName, name, type)
      put(names, name, true)
    }
    append(arms, { properties: member.propertySignatures, byName })
  }
  return { raw, arms, names }
}

const implies = (from: Arm, to: Arm): boolean => {
  for (let i = 0; i < to.properties.length; i++) {
    const { name, type: required } = to.properties[i]!
    if (!hasOwn(from.byName, name)) return false
    const actual = from.byName[name]!
    if (actual === required) continue
    // Effect passes the AST to a filter: even the same check can distinguish
    // an optional field from a required one. Only identity covers that case.
    if (
      actual.checks !== undefined ||
      required.checks !== undefined ||
      actual._tag !== required._tag ||
      (keyOmitted(actual) && !keyOmitted(required))
    )
      return false
  }
  return true
}

// Two unions may admit the same inputs through a shared arm yet disagree
// about a field only the other arms declare.
const sameArms = (from: Candidate, to: Candidate): boolean =>
  every(from.arms, arm =>
    some(
      to.arms,
      target =>
        arm.properties.length === target.properties.length &&
        every(
          arm.properties,
          p => hasOwn(target.byName, p.name) && target.byName[p.name] === p.type,
        ),
    ),
  )

/** Return an existing declaration that entails all the others and keeps every
 * declared descendant. No such witness means this overlap is unsupported. */
export const intersectDeclarations = (
  types: ReadonlyArray<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => {
  const active = filter(types, type => !unconstrained(type))
  if (active.length === 0) return Option.fromUndefinedOr(types[0])
  const first = active[0]!
  if (every(active, type => type === first)) return Option.some(first)
  const candidates: Array<Candidate> = []
  for (let at = 0; at < active.length; at++) {
    const candidate = candidateOf(active[at]!)
    if (candidate === undefined) return Option.none()
    append(candidates, candidate)
  }
  const witnesses = filter(candidates, from =>
    every(candidates, to => {
      if (!every(to.arms, arm => every(arm.properties, p => hasOwn(from.names, p.name))))
        return false
      return every(from.arms, arm => some(to.arms, target => implies(arm, target)))
    }),
  )
  const witness = witnesses[0]
  if (witness === undefined) return Option.none()
  for (let i = 1; i < witnesses.length; i++) {
    const other = witnesses[i]!
    if (other.raw !== witness.raw && !(sameArms(witness, other) && sameArms(other, witness)))
      return Option.none()
  }
  return Option.some(witness.raw)
}
