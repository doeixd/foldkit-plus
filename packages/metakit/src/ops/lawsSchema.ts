/** Whether a source Schema's values are all within a target's: the check a foreign claim's rewrite makes of an operand. */
import { Match, Option, SchemaAST } from 'effect'
import { optionInner } from '../path.js'
import { present } from './kind.js'

export const flatChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check =>
    Match.valueTags(check, {
      FilterGroup: group => flatChecks(group.checks),
      Filter: filter => [filter],
    }),
  )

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

const admitsNull = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  Option.isSome(optionInner(ast)) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsNull))

export const astWithin = (
  source: SchemaAST.AST,
  target: SchemaAST.AST,
  checkArg: (value: unknown) => boolean,
  allowNull: boolean,
): boolean => {
  if (!allowNull && admitsNull(source)) return false
  if (source === target) return true
  const members = present(source)
  if (members.length === 0) return false
  return members.every(member => memberWithin(member, target, checkArg))
}
