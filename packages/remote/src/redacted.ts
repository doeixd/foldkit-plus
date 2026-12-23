import { Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from '@doeixd/metakit/build'

/**
 * A plain encode keeps a `Redacted` value as it is, and `JSON.stringify` then
 * writes `"<redacted>"` (or `{}`), so a stored value would come back without
 * it. A Schema with a `Redacted` field is refused where it would be stored
 * (a durable write's input, a cache snapshot) rather than lose the field.
 */
export class RedactedNotStorableError extends Error {
  readonly _tag = 'RedactedNotStorableError'
  readonly fields: ReadonlyArray<string>
  constructor(where: string, fields: ReadonlyArray<string>) {
    super(
      `Remote: ${where} cannot be stored: ${fields.map(field => `"${field}"`).join(', ')} ` +
        `${fields.length === 1 ? 'is a' : 'are'} Schema.Redacted ` +
        `field${fields.length === 1 ? '' : 's'}, which a stored value would lose ("<redacted>" is what is written). ` +
        `Store a reference to the secret instead, or keep it in memory and do not make the write durable.`,
    )
    this.name = 'RedactedNotStorableError'
    this.fields = fields
  }
}

const isRedactedDeclaration = (ast: SchemaAST.AST): boolean => {
  const representation = ast.annotations?.['representation']
  return (
    SchemaAST.isDeclaration(ast) &&
    typeof representation === 'object' &&
    representation !== null &&
    'id' in representation &&
    representation.id === 'effect/schema/Redacted'
  )
}

const found = new WeakMap<SchemaAST.AST, ReadonlyArray<string>>()

/** The paths of every `Schema.Redacted` in `schema`, type side and encoded side, at any depth. */
export const redactedFields = (schema: Schema.Top): ReadonlyArray<string> => {
  const cached = found.get(schema.ast)
  if (cached !== undefined) return cached
  const out: string[] = []
  const seen = new Set<SchemaAST.AST>()
  const walk = (ast: SchemaAST.AST, path: string): void => {
    if (isRedactedDeclaration(ast)) {
      out.push(path === '' ? '(the value)' : path)
      return
    }
    if (seen.has(ast)) return
    seen.add(ast)
    for (const link of ast.encoding ?? []) walk(link.to, path)
    if (SchemaAST.isDeclaration(ast)) {
      for (const parameter of ast.typeParameters) walk(parameter, path)
    } else if (SchemaAST.isObjects(ast)) {
      for (const property of ast.propertySignatures) {
        walk(
          property.type,
          path === '' ? String(property.name) : `${path}.${String(property.name)}`,
        )
      }
      for (const index of ast.indexSignatures) walk(index.type, `${path}[]`)
    } else if (SchemaAST.isArrays(ast)) {
      for (const element of ast.elements) walk(element, `${path}[]`)
      for (const rest of ast.rest) walk(rest, `${path}[]`)
    } else if (SchemaAST.isUnion(ast)) {
      for (const member of ast.types) walk(member, path)
    } else if (SchemaAST.isSuspend(ast)) {
      walk(ast.thunk(), path)
    }
  }
  walk(schema.ast, '')
  const fields = [...new Set(out)]
  found.set(schema.ast, fields)
  return fields
}

/** Throws `RedactedNotStorableError` naming each `Redacted` field of `schema`. */
export const assertStorable = (where: string, schema: Schema.Top): void => {
  const fields = redactedFields(schema)
  if (fields.length > 0) throw new RedactedNotStorableError(where, fields)
}

/** The paths of every `Redacted` value held in `value`, for data whose Schema is not at hand. */
export const redactedValues = (value: unknown): ReadonlyArray<string> => {
  const out: string[] = []
  const seen = new Set<object>()
  const walk = (current: unknown, path: string): void => {
    if (isEffectRedacted(current)) {
      out.push(path === '' ? '(the value)' : path)
      return
    }
    if (typeof current !== 'object' || current === null || seen.has(current)) return
    seen.add(current)
    if (Array.isArray(current)) {
      current.forEach(item => walk(item, `${path}[]`))
      return
    }
    for (const [key, item] of Object.entries(current))
      walk(item, path === '' ? key : `${path}.${key}`)
  }
  walk(value, '')
  return [...new Set(out)]
}
