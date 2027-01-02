import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { flatChecks } from './flatChecks.js'
import {
  keyedInfoOf,
  ownValue,
  KEYED_ANNOTATION_KEY,
  type KeyedListInfo,
} from './collectionOrigin.js'
import { facts } from './platform.js'

export type KeyDeclaration = Pick<KeyedListInfo, 'field' | 'structured'>

const selectors = /* @__PURE__ */ facts<object, KeyDeclaration>() // state: the key held by the array's own uniqueness filter

export const registerKeyCheck = (check: { readonly run: object }, key: KeyDeclaration): void => {
  selectors.set(check.run, key)
}

const keyOfCheck = (check: SchemaAST.Check<unknown>): KeyDeclaration | undefined => {
  if (check._tag !== 'Filter') return undefined
  const known = selectors.get(check.run)
  if (known === undefined) return undefined
  if (ownValue(check.annotations, KEYED_ANNOTATION_KEY) !== known)
    throw new Error('[metakit] the keyed check is not one Arr.keyed made')
  return known
}

/**
 * Read the key field declared by `Arr.keyed` on a `SchemaAST.AST`: the
 * Schema's own (a keyed declaration) or the list a path reads of it,
 * unwrapping `Option` and nullish unions.
 */
export const keyDeclarationOfAst = (ast: SchemaAST.AST): KeyDeclaration | undefined => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return keyDeclarationOfAst(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    )
    return present.length === 1 ? keyDeclarationOfAst(present[0]!) : undefined
  }
  if (SchemaAST.isDeclaration(ast)) return keyedInfoOf(ast)
  return flatChecks(ast.checks).map(keyOfCheck).reverse().find(Boolean)
}
