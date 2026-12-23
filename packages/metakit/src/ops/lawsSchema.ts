/** Whether a source Schema's values are all within a target's: the check a foreign claim's rewrite makes of an operand. */
import { SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { membersDroppingChecks, membersOf } from '../absenceShape.js'
import { holdsChecks } from '../checksHeld.js'

const memberWithin = (member: SchemaAST.AST, target: SchemaAST.AST): boolean => {
  if (member === target) return true
  if (member._tag !== target._tag) return false
  if (SchemaAST.isNumber(member) || SchemaAST.isString(member) || SchemaAST.isBoolean(member)) {
    return holdsChecks(member, target)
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
  const members = membersDroppingChecks(source)
  if (members.length === 0) return false
  const { members: targets, checks } = membersOf(target)
  return members.every(member =>
    SchemaAST.isLiteral(member)
      ? checkArg(member.literal)
      : checks.length === 0 && targets.some(each => memberWithin(member, each)),
  )
}
