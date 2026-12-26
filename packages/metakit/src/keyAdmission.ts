/**
 * Whether a Schema is a key Schema: one whose values the reference never
 * refuses to compare or order, and whose encoding gives each value one text.
 * Admitted: text holding no NUL and no lone surrogate (`Text.wellFormed`,
 * `Id.make`), a safe integer, a boolean, a literal of these, a union of one
 * kind of these, a brand of any, and a fixed tuple or a struct of key Schemas.
 * Everything else is refused with the part and the reason, as a value, so
 * tooling can list every refusal of a Schema at once.
 */
import { Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { WELL_FORMED_ID } from './domain/annotation.js'
import { hasNul, holdsLoneSurrogate } from './portable.js'
import { isFiniteNumber, isInteger, isText } from './schemaAdmits.js'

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

const scalarKind = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): Kind | undefined => {
  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) return undefined
    return scalarKind(ast.thunk(), new Set([...seen, ast]))
  }
  if (SchemaAST.isUnion(ast)) {
    if (ast.types.length === 0) return undefined
    const kinds = new Set(ast.types.map(member => scalarKind(member, seen)))
    if (kinds.size !== 1 || kinds.has(undefined)) return undefined
    return [...kinds][0]
  }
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

const representationId = (annotated: SchemaAST.AST | SchemaAST.Check<unknown>): unknown => {
  const representation: unknown = annotated.annotations?.['representation']
  return typeof representation === 'object' && representation !== null && 'id' in representation
    ? representation.id
    : undefined
}

/** A check that refuses a lone surrogate, `Text.wellFormed`'s and `Id.make`'s, read by its representation. */
const refusesLoneSurrogate = (check: SchemaAST.Check<unknown>): boolean =>
  representationId(check) === WELL_FORMED_ID ||
  (check._tag === 'FilterGroup' && check.checks.some(refusesLoneSurrogate))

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
  if (absenceOf(ast).declaresAbsence || SchemaAST.isVoid(ast)) {
    return void refuse(
      'absent',
      'a value that may be absent (null, undefined, an Option or an optional key), which names no row',
    )
  }
  if (SchemaAST.isString(ast)) {
    if (!isText(ast)) refuse('nul', 'text that may hold a NUL; use Text.wellFormed or an Id')
    if (!(ast.checks ?? []).some(refusesLoneSurrogate)) {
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
    if (typeof literal === 'string' && hasNul(literal)) {
      return void refuse('nul', 'a literal holding a NUL')
    }
    if (typeof literal === 'string' && holdsLoneSurrogate(literal)) {
      return void refuse('lone-surrogate', 'a literal holding a lone surrogate')
    }
    return
  }
  if (SchemaAST.isUnion(ast)) {
    const kinds = new Set(ast.types.map(member => scalarKind(member)))
    if (ast.types.length === 0 || kinds.size !== 1 || kinds.has(undefined)) {
      return void refuse(
        'mixed-union',
        'a union of more than one kind of value, whose text segments could coincide (1 and "1")',
      )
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
      walk(prop.type, [...at, prop.name], seen, out)
    }
    return
  }
  if (SchemaAST.isArrays(ast)) {
    if (ast.rest.length > 0) {
      return void refuse('variable-length', 'a list of any length; a key is a tuple of fixed parts')
    }
    ast.elements.forEach((element, i) => walk(element, [...at, i], seen, out))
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
