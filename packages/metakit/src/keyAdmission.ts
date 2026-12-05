/**
 * Whether a Schema is a key Schema: one whose values the reference never
 * refuses to compare or order, and whose encoding gives each value one text.
 * Admitted: text holding no NUL and no lone surrogate (`Text.wellFormed`,
 * `Id.make`), a safe integer, a boolean, a literal of these, a union of one
 * kind of these, a brand of any, and a fixed tuple or a struct of key Schemas.
 * Everything else is refused with the part and the reason, as a value, so
 * tooling can list every refusal of a Schema at once.
 */
import { Result, Schema, SchemaAST, String as Str } from 'effect'
import { isFiniteNumber, isInteger, isText, isWellFormedText } from './schemaAdmits.js'

/** Why a part of a Schema is not a key. */
export const reasons = [
  'nan',
  'not-safe-integer',
  'nul',
  'lone-surrogate',
  'bigint',
  'absent',
  'redacted',
  'variable-length',
  'index-signature',
  'mixed-union',
  'transformation',
  'unsupported',
] as const

export type Reason = (typeof reasons)[number]

/** One refused part: where it is (field names and tuple positions from the Schema's root) and why. */
export const Refusal = Schema.Struct({
  at: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
  reason: Schema.Literals(reasons),
  detail: Schema.String,
})
export type Refusal = typeof Refusal.Type

/** A Schema refused as a key, with every part refused and why. */
export class NotAKey extends Schema.TaggedError<NotAKey>()('NotAKey', {
  refusals: Schema.Array(Refusal),
}) {
  override get message(): string {
    return `[metakit] not a key Schema: ${this.refusals
      .map(({ at, detail }) => `${at.length === 0 ? 'the key' : at.join('.')}: ${detail}`)
      .join('; ')}`
  }
}

type Kind = 'text' | 'number' | 'boolean'

const scalarKind = (ast: SchemaAST.AST): Kind | undefined => {
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isNumber(ast)) return 'number'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  if (SchemaAST.isLiteral(ast)) {
    const { literal } = ast
    if (typeof literal === 'string') return 'text'
    if (typeof literal === 'number') return 'number'
    if (typeof literal === 'boolean') return 'boolean'
  }
  return undefined
}

const representationId = (ast: SchemaAST.AST): unknown => {
  const representation: unknown = ast.annotations?.['representation']
  return typeof representation === 'object' && representation !== null && 'id' in representation
    ? representation.id
    : undefined
}

const walk = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string | number>,
  seen: ReadonlySet<SchemaAST.AST>,
  out: Array<Refusal>,
): void => {
  const refuse = (reason: Reason, detail: string) => out.push({ at, reason, detail })
  if (ast.encoding !== undefined) {
    refuse(
      'transformation',
      'a transformation, whose encoded form two keys could share; the key is the decoded value',
    )
    return
  }
  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) return void refuse('unsupported', 'a Schema that holds itself')
    walk(ast.thunk(), at, new Set([...seen, ast]), out)
    return
  }
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) || SchemaAST.isVoid(ast)) {
    return void refuse('absent', 'a value that is absent (null or undefined) names no row')
  }
  if (SchemaAST.isString(ast)) {
    if (!isText(ast)) refuse('nul', 'text that may hold a NUL; use Text.wellFormed or an Id')
    if (!isWellFormedText(ast)) {
      refuse(
        'lone-surrogate',
        'text that may hold a lone surrogate, which the reference reads as U+FFFD; use Text.wellFormed or an Id',
      )
    }
    return
  }
  if (SchemaAST.isNumber(ast)) {
    if (!isFiniteNumber(ast)) {
      return void refuse('nan', 'a number that may be NaN or infinite; use Schema.Int')
    }
    if (!isInteger(ast)) {
      refuse(
        'not-safe-integer',
        'a number that may be a fraction or past the safe range; use Schema.Int',
      )
    }
    return
  }
  if (SchemaAST.isBoolean(ast)) return
  if (SchemaAST.isBigInt(ast)) {
    return void refuse('bigint', 'a bigint, which the canonical form does not write')
  }
  if (SchemaAST.isLiteral(ast)) {
    const { literal } = ast
    if (typeof literal === 'bigint') {
      return void refuse('bigint', 'a bigint literal, which the canonical form does not write')
    }
    if (typeof literal === 'number' && !Number.isSafeInteger(literal)) {
      return void refuse('not-safe-integer', `the literal ${literal} is not a safe integer`)
    }
    if (typeof literal === 'string' && literal.includes('\u0000')) {
      return void refuse('nul', 'a literal holding a NUL')
    }
    if (typeof literal === 'string' && !Str.isWellFormed(literal)) {
      return void refuse('lone-surrogate', 'a literal holding a lone surrogate')
    }
    return
  }
  if (SchemaAST.isUnion(ast)) {
    const kinds = new Set(ast.types.map(scalarKind))
    if (ast.types.length === 0 || kinds.size !== 1 || kinds.has(undefined)) {
      const absent = ast.types.some(
        member => SchemaAST.isNull(member) || SchemaAST.isUndefined(member),
      )
      return void (absent
        ? refuse('absent', 'a union holding null or undefined, which names no row')
        : refuse(
            'mixed-union',
            'a union of more than one kind of value, whose text segments could coincide (1 and "1")',
          ))
    }
    ast.types.forEach(member => walk(member, at, seen, out))
    return
  }
  if (SchemaAST.isDeclaration(ast)) {
    const id = representationId(ast)
    if (id === 'effect/schema/Redacted') {
      return void refuse(
        'redacted',
        'Redacted: a key appears in every address, journal entry and URL, so it is never secret',
      )
    }
    if (id === 'effect/schema/Option') {
      return void refuse('absent', 'an Option, which may hold no value and then names no row')
    }
    return void refuse('unsupported', `a declaration (${String(id ?? 'with no representation')})`)
  }
  if (SchemaAST.isObjects(ast)) {
    if (ast.indexSignatures.length > 0) {
      refuse('index-signature', 'a record of any keys, whose parts are not fixed by the Schema')
    }
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') {
        refuse('unsupported', 'a field named by a symbol or a number')
        continue
      }
      if (prop.type.context?.isOptional === true) {
        out.push({ at: [...at, prop.name], reason: 'absent', detail: 'an optional field' })
        continue
      }
      walk(prop.type, [...at, prop.name], seen, out)
    }
    return
  }
  if (SchemaAST.isArrays(ast)) {
    if (ast.rest.length > 0) {
      return void refuse('variable-length', 'a list of any length; a key is a tuple of fixed parts')
    }
    ast.elements.forEach((element, i) => {
      if (element.context?.isOptional === true) {
        out.push({ at: [...at, i], reason: 'absent', detail: 'an optional element' })
      } else walk(element, [...at, i], seen, out)
    })
    return
  }
  refuse('unsupported', `a ${ast._tag} Schema`)
}

/** Every refused part of `schema`, empty where it is a key Schema. */
export const refusalsOf = (schema: Schema.Top): ReadonlyArray<Refusal> => {
  const out: Array<Refusal> = []
  walk(schema.ast, [], new Set(), out)
  return out
}

/**
 * Whether `schema` is a key Schema: it back, or `NotAKey` with every part
 * refused and why. A key's functions (`Key.equivalence`, `Key.encode` …)
 * throw this `NotAKey` where they are derived.
 */
export const admit = <S extends Schema.Top>(schema: S): Result.Result<S, NotAKey> => {
  const refusals = refusalsOf(schema)
  return refusals.length === 0 ? Result.succeed(schema) : Result.fail(new NotAKey({ refusals }))
}
