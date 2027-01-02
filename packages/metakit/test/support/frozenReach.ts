/**
 * What must be frozen of a term or a Schema MetaKit took: every object it
 * reaches, but for what stays the program's. That is an annotation no reader
 * answers from (`FROZEN` holds the others) and the Effect behind a field's
 * default. Both are known by the class of Effect that holds them: a key of the
 * same name in a program's own data, as a check's payload, is data.
 */
import { SchemaAST } from 'effect'
import { FROZEN } from './annotationReads.js'

const ANNOTATED: ReadonlyArray<unknown> = [
  SchemaAST.Filter.prototype,
  SchemaAST.FilterGroup.prototype,
  SchemaAST.Context.prototype,
]

/** Each object `root` reaches that is not frozen, by the way to it. */
export const unfrozenIn = (root: unknown, at = 'root'): ReadonlyArray<string> => {
  const open: Array<string> = []
  const seen = new Set<unknown>()
  const visit = (value: unknown, at: string, keys?: ReadonlyArray<PropertyKey>): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    // Annotations are walked in part, so they may be met again as data.
    if (keys === undefined) seen.add(value)
    if (!Object.isFrozen(value)) open.push(at)
    const holder: unknown = Object.getPrototypeOf(value)
    const annotated = SchemaAST.isAST(value) || ANNOTATED.includes(holder)
    for (const key of keys ?? Reflect.ownKeys(value)) {
      if (key === 'constructorDefault' && holder === SchemaAST.Context.prototype) continue
      const held: unknown = Object.getOwnPropertyDescriptor(value, key)?.value
      const under = `${at}.${String(key)}`
      visit(held, under, annotated && key === 'annotations' ? FROZEN : undefined)
    }
    if (!SchemaAST.isAST(value)) return
    if (SchemaAST.isSuspend(value)) visit(value.thunk(), `${at}()`)
    visit(SchemaAST.toType(value), `${at}.toType`)
  }
  visit(root, at)
  return open
}
