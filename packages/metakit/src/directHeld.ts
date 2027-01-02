/** The flat records for which a whole read gives every key and a write keeps each field. */
import { Option, SchemaAST } from 'effect'
import { builtInInt } from './keptSchemas.js'
import { optionInner } from './absenceShape.js'
import type { Guide, GuideEntry } from './logicalGuide.js'
import { effectOption } from './loweredOption.js'
import type { OwnShape } from './plainOption.js'
import { append, descriptorOf, facts, hasOwn, isArray, map, some } from './platform.js'
import { wellFormed } from './portable.js'
import { keptOfMade, made } from './stateCopyMarks.js'
import { type Field, unopposed } from './unopposed.js'
import { admitsType } from './typeAdmits.js'
import { takesHeld } from './wholeWalk.js'

// A filter's metadata alone does not identify the code a Schema runs.
const scalar = (ast: SchemaAST.AST): boolean =>
  builtInInt.has(ast) ||
  (ast.checks === undefined && (SchemaAST.isNumber(ast) || SchemaAST.isString(ast)))

type ReadMember = (at: number, value: object, shape: OwnShape) => boolean

export const directHeld = (members: ReadonlyArray<SchemaAST.AST>, read?: ReadMember) => {
  const groups: Array<Array<Field>> = []
  for (let i = 0; i < members.length; i++) {
    const member = members[i]!
    if (
      !SchemaAST.isObjects(member) ||
      member.checks !== undefined ||
      member.indexSignatures.length
    )
      return undefined
    const fields: Array<Field> = []
    const keys = member.propertySignatures
    for (let j = 0; j < keys.length; j++) {
      const { name, type } = keys[j]!
      if (
        typeof name !== 'string' ||
        name === '_tag' ||
        wellFormed(name) !== name ||
        some(fields, field => field.name === name)
      )
        return undefined
      const option = !scalar(type)
      if (
        option &&
        (!SchemaAST.isDeclaration(type) ||
          type.checks !== undefined ||
          !Option.exists(optionInner(type), scalar))
      )
        return undefined
      append(fields, { name, optional: SchemaAST.isOptional(type), option })
    }
    append(groups, fields)
  }
  const choose = unopposed(groups)
  if (choose === undefined) return undefined
  const types = map(members, member => SchemaAST.toType(member))
  const admitted = keptOfMade<boolean>()
  return (value: object, shape?: OwnShape): boolean => {
    const at = choose(value)
    if (at < 0) return false
    const fields = groups[at]!
    let opens = false
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i]!
      if (!field.option || !hasOwn(value, field.name)) continue
      const option = effectOption(descriptorOf(value, field.name)!.value)
      if (option === undefined || option.read === 'accessor') return false
      if (
        option.read === 'some' &&
        typeof option.held !== 'number' &&
        typeof option.held !== 'string'
      )
        return false
      opens = true
    }
    // Only frozen copies with scalar Option contents reach here. The guide
    // asks its own question once. A destination asks its own declaration.
    const type = types[at]!
    if (opens)
      return admitted(value, () => {
        if (read !== undefined) return shape !== undefined && read(at, value, shape)
        return takesHeld(type, value)
      })
    // unopposed established a plain copy with every key declared. With
    // only scalars present there is no further structure for wholeWalk.
    return admitsType(type, value)
  }
}

/** One sufficient test per homogeneous list guide, kept only as long as the guide. */
const completeList = /* @__PURE__ */ facts<
  GuideEntry,
  (rows: ReadonlyArray<unknown>, shape: OwnShape) => boolean
>()

export const readsEveryRow = (entry: GuideEntry, rows: object, shape: OwnShape): boolean => {
  const complete = completeList.get(entry)
  return complete !== undefined && made.has(rows) && isArray(rows) && complete(rows, shape)
}

export const rememberList = (
  list: GuideEntry,
  row: GuideEntry,
  guide: Guide,
  read: ReadMember,
): void => {
  const ast = row.of
  if (ast === undefined || !SchemaAST.isUnion(ast) || row.cases?.length !== ast.types.length) return
  // An earlier, deeper path may have reached the guide's depth limit at one of these members.
  for (let i = 0; i < row.cases.length; i++) {
    const at = row.cases[i]!.at
    if (typeof at !== 'number' || guide[at]?.of !== ast.types[i] || !guide[at]?.child) return
  }
  const direct = directHeld(ast.types, read)
  if (direct === undefined) return
  // Fields resolve lazily. Check their actual references after construction
  // so this test cannot prime an Option while the guide is still descending.
  const complete = (): boolean => {
    for (let i = 0; i < ast.types.length; i++) {
      const member = ast.types[i]!
      const at = row.cases?.[i]?.at
      if (!SchemaAST.isObjects(member) || typeof at !== 'number') return false
      const keys = member.propertySignatures
      for (let j = 0; j < keys.length; j++) {
        const { name, type } = keys[j]!
        if (typeof name !== 'string') return false
        const child = guide[at]?.child
        if (child === undefined) return false
        const ref = child(name)
        if (scalar(type) ? ref !== null : typeof ref !== 'number' || guide[ref]?.option !== null)
          return false
      }
    }
    return true
  }
  completeList.set(list, (rows, shape) => {
    if (!complete()) return false
    for (let i = 0; i < rows.length; i++) {
      const value: unknown = rows[i]
      if (typeof value !== 'object' || value === null || !direct(value, shape)) return false
    }
    return true
  })
}
