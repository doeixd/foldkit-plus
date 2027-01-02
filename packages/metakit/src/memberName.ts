/** What a refusal calls a member of a union: the program's own name for it, else the fields it declares. */
import { Option, SchemaAST } from 'effect'
import { keyedListOf } from './pathSchemaLists.js'
import { asText, joined, map } from './platform.js'
import { setElementOf } from './setElement.js'

/** Whether a term reads a value of `member` as a list. */
const isReadAsList = (member: SchemaAST.AST): boolean =>
  SchemaAST.isArrays(member) ||
  Option.isSome(setElementOf(member)) ||
  Option.isSome(keyedListOf(member))

export const memberName = (member: SchemaAST.AST): string => {
  const named = SchemaAST.resolveIdentifier(member) ?? SchemaAST.resolveTitle(member)
  if (named !== undefined) return named
  if (!SchemaAST.isObjects(member)) return isReadAsList(member) ? 'a list' : 'any value'
  const fields = map(
    member.propertySignatures,
    ({ name, type }) => asText(name) + (SchemaAST.isOptional(type) ? '?' : ''),
  )
  return fields.length === 0 ? 'a dictionary' : `{ ${joined(fields, ', ')} }`
}
