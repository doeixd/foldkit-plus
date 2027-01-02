/**
 * Whether a Schema declares what stands at a place: the one question a reader and a writer ask
 * before they convert anything there. A guide's entry says the same of a value (`isUndeclared`,
 * `logicalGuide.ts`), from this answer.
 */
import { SchemaAST } from 'effect'
import { some } from './platform.js'
import { flatUnion } from './schemaUnion.js'

/**
 * Whether a place of `ast` takes any object and says nothing of it: `Unknown`, `Any`, `object`, or
 * a union with one of them. What stands there is kept as it is held, but for its text and numbers.
 * An `Option` that declares what it holds is no such place; ask of what it holds (`inOption`).
 */
export const declaresNothing = (ast: SchemaAST.AST): boolean =>
  some(
    flatUnion(ast),
    member =>
      SchemaAST.isUnknown(member) || SchemaAST.isAny(member) || SchemaAST.isObjectKeyword(member),
  )
