/**
 * Where a Schema's AST declares a list held other than as an array: a keyed
 * list (`Arr.keyed`) or a set (`Sets.of`), read off the declaration's own
 * annotations. Every reader of a path asks it (`pathSchema.ts`), and so does
 * a step's check of the list, so it calls only built-ins captured at load.
 */
import { Option, SchemaAST } from 'effect'
import { append, create, facts, isInteger, protoOf } from './platform.js'
import { declaredSetInfoOf, keyedInfoOf, ownValue, type SetListInfo } from './collectionOrigin.js'
export {
  isKeyedCheckId,
  KEYED_ANNOTATION_KEY,
  SET_ANNOTATION_KEY,
  ownValue,
  type SetListInfo,
} from './collectionOrigin.js'

const assign = Object.assign // at load

const withDeclaredChecks = /* @__PURE__ */ facts<SchemaAST.AST, SchemaAST.Arrays>() // state: one list AST per declaration, which readers compare by identity

/**
 * The list of a declaration made by `Arr.keyed` with the checks the declaration
 * itself carries (`Arr.keyed(Row, key).check(Schema.isMaxLength(8))`) appended, so a
 * reader of the list reads its length bound as it reads an array's.
 */
const listWithChecks = (declaration: SchemaAST.Declaration, list: SchemaAST.Arrays) => {
  const own = declaration.checks
  if (own === undefined) return list
  const known = withDeclaredChecks.get(declaration)
  if (known !== undefined) return known
  // cast: a copy of the list node with more checks. Built from the node's own prototype, not
  // `new SchemaAST.Arrays`, which every page that reads a path would carry (4.5 kB).
  const checks: Array<NonNullable<SchemaAST.Arrays['checks']>[number]> = []
  const before = list.checks ?? []
  for (let at = 0; at < before.length; at++) append(checks, before[at]!)
  for (let at = 0; at < own.length; at++) append(checks, own[at]!)
  const made: SchemaAST.Arrays = assign(create(protoOf(list)), list, { checks })
  withDeclaredChecks.set(declaration, made)
  return made
}

/** The key and list of an Arr.keyed declaration, including checks attached to the declaration. */
export const keyedListOf = (
  ast: SchemaAST.AST,
): Option.Option<{
  readonly field: string
  readonly list: SchemaAST.Arrays
  readonly selected: boolean
}> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const info = keyedInfoOf(ast)
  if (info === undefined) return Option.none()
  return Option.some({
    field: info.field,
    list: listWithChecks(ast, info.list),
    selected: info.structured !== undefined,
  })
}

const declarations = /* @__PURE__ */ facts<SchemaAST.AST, SchemaAST.AST>() // state: the declaration each list a reader reads stands for; it dies with the list
const readLists = /* @__PURE__ */ facts<SchemaAST.AST, SchemaAST.Arrays>() // state: one list AST per declaration, as above

/**
 * What a reader reads at a set or a keyed list: a list of its elements that
 * still knows how the value is held (`heldAs`). A node of its own, so a list
 * a program writes is never taken for one.
 */
export const readAsList = (declaration: SchemaAST.AST): SchemaAST.Arrays | undefined => {
  const known = readLists.get(declaration)
  if (known !== undefined) return known
  const keyed = keyedListOf(declaration)
  const list = Option.isSome(keyed) ? keyed.value.list : setInfoOf(declaration)?.list
  if (list === undefined) return undefined
  // cast: as in `listWithChecks`
  const made: SchemaAST.Arrays = assign(create(protoOf(list)), list)
  readLists.set(declaration, made)
  declarations.set(made, declaration)
  return made
}

/** The declaration of the value read as the list `ast`; `ast` where it is held as it is read. */
export const heldAs = (ast: SchemaAST.AST): SchemaAST.AST => declarations.get(ast) ?? ast

export const REFINEMENT_ANNOTATION_KEY = 'metakit/expr' as const

export const setInfoOf = (ast: SchemaAST.AST): SetListInfo | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const made = declaredSetInfoOf(ast)
  if (made !== undefined) return made
  const ann = ast.annotations

  const id = ownValue(ownValue(ann, 'representation'), 'id')
  if (id === 'effect/schema/ReadonlySet' || id === 'effect/schema/HashSet') {
    throw new Error(
      `[metakit] Schema.${id === 'effect/schema/ReadonlySet' ? 'ReadonlySet' : 'HashSet'}: use Sets.of`,
    )
  }
  return undefined
}

/**
 * The set descriptor attached by `Sets.of(Element)`; none for any other AST.
 * Refuses a raw `Schema.ReadonlySet` or `Schema.HashSet` by name so there is one way to declare a set.
 */
export const setListOf = (ast: SchemaAST.AST): Option.Option<SetListInfo> => {
  const set = setInfoOf(ast)
  return set === undefined ? Option.none() : Option.some(set)
}
