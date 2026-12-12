/** Whether a source Schema's values are all within a target's: the check a foreign claim's rewrite makes of an operand. */
import { SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { flatChecks } from '../flatChecks.js'
import { present } from '../schemaAdmits.js'

const sameCheck = (have: SchemaAST.Check<unknown>, need: SchemaAST.Check<unknown>): boolean => {
  if (have === need) return true
  const h = have.annotations?.representation
  const n = need.annotations?.representation
  if (h?.id === undefined || n?.id === undefined || h.id !== n.id) return false
  return JSON.stringify(h.payload ?? null) === JSON.stringify(n.payload ?? null)
}

const memberWithin = (
  member: SchemaAST.AST,
  target: SchemaAST.AST,
  checkArg: (value: unknown) => boolean,
): boolean => {
  if (member === target) return true
  if (SchemaAST.isUnion(target)) return target.types.some(t => memberWithin(member, t, checkArg))
  if (SchemaAST.isLiteral(member)) return checkArg(member.literal)
  if (member._tag !== target._tag) return false
  if (SchemaAST.isNumber(member) || SchemaAST.isString(member) || SchemaAST.isBoolean(member)) {
    const have = flatChecks(member.checks)
    const need = flatChecks(target.checks)
    return need.every(req => have.some(candidate => sameCheck(candidate, req)))
  }
  return false
}

export const astWithin = (
  source: SchemaAST.AST,
  target: SchemaAST.AST,
  checkArg: (value: unknown) => boolean,
  allowNull: boolean,
): boolean => {
  if (!allowNull && absenceOf(source).mayBeAbsent) return false
  if (source === target) return true
  const members = present(source)
  if (members.length === 0) return false
  return members.every(member => memberWithin(member, target, checkArg))
}
