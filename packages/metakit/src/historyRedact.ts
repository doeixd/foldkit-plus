/**
 * Schema redaction rewrite and `metakit/` envelope escaping for MetaKit histories.
 *
 * Redaction lives inside the rewritten Schemas so every encoding path—this
 * module's own encoder or a caller's `Schema.toCodecJson(History.schema(M))`—
 * writes `{ "_id": "metakit/Redacted" }` and never a secret's plain text.
 */
import { Option, Redacted, Result, Schema, SchemaAST, SchemaGetter } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './build.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { create, protoOf } from './platform.js'
import { classFields, mapOf, redactedInner, representationOf } from './wholeCheckForms.js'
import { HistorySchemaError } from './historyTypes.js'

import {
  childElementAst,
  childFieldAst,
  escapeWireValue,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  REDACTED_MARKER,
  unescapeWireValue,
  WIRE_REDACTED_ID,
} from './historyEscape.js'

export {
  childElementAst,
  childFieldAst,
  escapeWireValue,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  REDACTED_MARKER,
  unescapeWireValue,
  WIRE_REDACTED_ID,
}

const BUILTIN_DECLARATIONS = new Set([
  'effect/schema/Option',
  'effect/schema/Redacted',
  'effect/schema/ReadonlyMap',
  'effect/schema/ReadonlySet',
  'effect/schema/Date',
  'effect/schema/BigDecimal',
  'effect/schema/URL',
])

/** Whether `ast` contains a `Schema.Redacted` node anywhere inside it. */
export const containsRedacted = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (isRedactedAst(ast)) return true
  if (SchemaAST.isSuspend(ast)) return containsRedacted(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return ast.types.some(t => containsRedacted(t, seen))
  if (SchemaAST.isObjects(ast)) {
    return (
      ast.propertySignatures.some(p => containsRedacted(p.type, seen)) ||
      ast.indexSignatures.some(
        s => containsRedacted(s.parameter, seen) || containsRedacted(s.type, seen),
      )
    )
  }
  if (SchemaAST.isArrays(ast)) {
    return (
      ast.elements.some(e => containsRedacted(e, seen)) ||
      ast.rest.some(r => containsRedacted(r, seen))
    )
  }
  if (SchemaAST.isDeclaration(ast)) {
    return ast.typeParameters.some(tp => containsRedacted(tp, seen))
  }
  return false
}

const isSetDeclaration = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isDeclaration(ast) || ast.typeParameters.length !== 1) return Option.none()
  return representationOf(ast) === 'effect/schema/ReadonlySet'
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()
}

const hasCustomCodecAnnotation = (ast: SchemaAST.Declaration): boolean => {
  const ann = ast.annotations
  if (ann === undefined) return false
  return Object.hasOwn(ann, 'toCodecJson') || Object.hasOwn(ann, 'toCodec')
}

export const failSchema = (
  reason: HistorySchemaError['reason'],
  place: ReadonlyArray<string>,
  detail: string,
): Result.Result<never, HistorySchemaError> =>
  Result.fail(new HistorySchemaError({ reason, place, detail }))

const validateAst = (
  ast: SchemaAST.AST,
  place: ReadonlyArray<string>,
  allowRedactedHere: boolean,
  visiting: Set<SchemaAST.AST>,
): Result.Result<void, HistorySchemaError> => {
  if (visiting.has(ast)) return Result.void
  visiting.add(ast)
  try {
    return validateAstInner(ast, place, allowRedactedHere, visiting)
  } finally {
    visiting.delete(ast)
  }
}

const validateAstInner = (
  ast: SchemaAST.AST,
  place: ReadonlyArray<string>,
  allowRedactedHere: boolean,
  seen: Set<SchemaAST.AST>,
): Result.Result<void, HistorySchemaError> => {
  if (SchemaAST.isSuspend(ast)) {
    return validateAst(ast.thunk(), place, allowRedactedHere, seen)
  }

  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast)) {
    return failSchema(
      'unguarded-dynamic',
      place,
      `dynamic schema (${ast._tag}) cannot be walked for redaction`,
    )
  }

  if (isRedactedAst(ast)) {
    if (!allowRedactedHere) {
      return failSchema(
        'unwrapped-redacted',
        place,
        'a Schema.Redacted node must be wrapped in Option, NullOr, or optionalKey so replay can install absence',
      )
    }
    const inner = redactedInner(ast)
    return Option.isSome(inner) ? validateAst(inner.value, place, true, seen) : Result.void
  }

  if (isOptionOfRedacted(ast)) {
    const inner = optionInner(ast)
    return Option.isSome(inner) ? validateAst(inner.value, place, true, seen) : Result.void
  }

  const nullOrRed = isNullOrRedacted(ast)
  if (Option.isSome(nullOrRed)) {
    return validateAst(nullOrRed.value, place, true, seen)
  }

  if (SchemaAST.isUnion(ast)) {
    for (const member of ast.types) {
      const checked = validateAst(member, place, false, seen)
      if (Result.isFailure(checked)) return checked
    }
    return Result.void
  }

  if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures) {
      const keyName = typeof prop.name === 'string' ? prop.name : String(prop.name)
      const isOptional = absenceOf(prop.type).forms.omitted
      const checked = validateAst(prop.type, [...place, keyName], isOptional, seen)
      if (Result.isFailure(checked)) return checked
    }
    for (const sig of ast.indexSignatures) {
      if (containsRedacted(sig.parameter)) {
        return failSchema('redacted-key', place, 'a record key cannot contain Schema.Redacted')
      }
      const checked = validateAst(sig.type, [...place, '*'], false, seen)
      if (Result.isFailure(checked)) return checked
    }
    return Result.void
  }

  if (SchemaAST.isArrays(ast)) {
    for (let i = 0; i < ast.elements.length; i++) {
      const checked = validateAst(ast.elements[i]!, [...place, String(i)], false, seen)
      if (Result.isFailure(checked)) return checked
    }
    for (const rest of ast.rest) {
      const checked = validateAst(rest, [...place, '*'], false, seen)
      if (Result.isFailure(checked)) return checked
    }
    return Result.void
  }

  if (SchemaAST.isDeclaration(ast)) {
    const map = mapOf(ast)
    if (Option.isSome(map)) {
      if (containsRedacted(map.value.key)) {
        return failSchema('redacted-key', place, 'a ReadonlyMap key cannot contain Schema.Redacted')
      }
      return validateAst(map.value.value, [...place, '*'], false, seen)
    }

    const setEl = isSetDeclaration(ast)
    if (Option.isSome(setEl)) {
      if (containsRedacted(setEl.value)) {
        return failSchema(
          'redacted-key',
          place,
          'a ReadonlySet member cannot contain Schema.Redacted',
        )
      }
      return validateAst(setEl.value, [...place, '*'], false, seen)
    }

    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      const row = keyed.value.list.rest[0]
      return row === undefined ? Result.void : validateAst(row, [...place, '*'], false, seen)
    }

    const setList = setListOf(ast)
    if (Option.isSome(setList)) {
      if (containsRedacted(setList.value.element)) {
        return failSchema(
          'redacted-key',
          place,
          'a declared Set member cannot contain Schema.Redacted',
        )
      }
      return validateAst(setList.value.element, [...place, '*'], false, seen)
    }

    const cls = classFields(ast)
    if (Option.isSome(cls)) {
      if (hasCustomCodecAnnotation(ast)) {
        return failSchema(
          'custom-codec',
          place,
          'a Schema.Class with a custom toCodecJson or toCodec annotation is refused because it may write redacted fields in clear',
        )
      }
      return validateAst(cls.value, place, false, seen)
    }

    const repId = representationOf(ast)
    if (typeof repId === 'string' && BUILTIN_DECLARATIONS.has(repId)) {
      for (const tp of ast.typeParameters) {
        const checked = validateAst(tp, place, false, seen)
        if (Result.isFailure(checked)) return checked
      }
      return Result.void
    }

    if (hasCustomCodecAnnotation(ast)) {
      return failSchema(
        'custom-codec',
        place,
        'a declaration carrying a custom codec annotation is refused',
      )
    }

    return failSchema(
      'unsupported-declaration',
      place,
      `declaration "${typeof repId === 'string' ? repId : 'anonymous'}" is not on the history allowlist`,
    )
  }

  return Result.void
}

const RedactedMarkerSchema = Schema.Struct({ _id: Schema.Literal(WIRE_REDACTED_ID) })

const optionRedactedWire = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal('None') }),
  Schema.Struct({ _tag: Schema.Literal('Some'), value: RedactedMarkerSchema }),
])

const optionRedactedLink = Schema.link<Option.Option<Redacted.Redacted<unknown>>>()(
  optionRedactedWire,
  {
    decode: SchemaGetter.transform(() => Option.none()),
    encode: SchemaGetter.transform(opt =>
      Option.isSome(opt)
        ? ({ _tag: 'Some', value: REDACTED_MARKER } as const)
        : ({ _tag: 'None' } as const),
    ),
  },
)

const nullRedactedLink = Schema.link<Redacted.Redacted<unknown> | null>()(
  Schema.Union([Schema.Null, RedactedMarkerSchema]),
  {
    decode: SchemaGetter.transform(() => null),
    encode: SchemaGetter.transform(val => (val === null ? null : REDACTED_MARKER)),
  },
)

const optionalRedactedLink = Schema.link<Redacted.Redacted<unknown> | undefined>()(
  Schema.Union([Schema.Undefined, RedactedMarkerSchema]),
  {
    decode: SchemaGetter.transform(() => undefined),
    encode: SchemaGetter.transform(val => (val === undefined ? undefined : REDACTED_MARKER)),
  },
)

interface Recurs {
  readonly recur: (recur: (ast: SchemaAST.AST) => SchemaAST.AST) => SchemaAST.AST
}

const rewriteAst = (
  ast: SchemaAST.AST,
  memo = new Map<SchemaAST.AST, SchemaAST.AST>(),
): SchemaAST.AST => {
  const known = memo.get(ast)
  if (known !== undefined) return known

  if (isOptionOfRedacted(ast)) {
    const made: SchemaAST.AST = Object.assign(create(protoOf(ast)), ast, {
      annotations: { ...ast.annotations, toCodecJson: () => optionRedactedLink },
    })
    memo.set(ast, made)
    return made
  }

  if (Option.isSome(isNullOrRedacted(ast))) {
    const made = Schema.declare(
      (u): u is Redacted.Redacted<unknown> | null => u === null || Redacted.isRedacted(u),
      { toCodecJson: () => nullRedactedLink },
    ).ast
    memo.set(ast, made)
    return made
  }

  if (isRedactedAst(ast)) {
    const made: SchemaAST.AST = Object.assign(create(protoOf(ast)), ast, {
      annotations: { ...ast.annotations, toCodecJson: () => optionalRedactedLink },
    })
    memo.set(ast, made)
    return made
  }

  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed) && SchemaAST.isDeclaration(ast)) {
    const row = keyed.value.list.rest[0]
    const rowAst = row === undefined ? SchemaAST.unknown : rewriteAst(row, memo)
    const rowSchema = Schema.make<Schema.Codec<unknown>>(rowAst)
    const arrLink = Schema.link<unknown>()(Schema.Array(rowSchema), {
      decode: SchemaGetter.transform(rows => rows),
      encode: SchemaGetter.transform((val): ReadonlyArray<unknown> => {
        if (Array.isArray(val)) return val
        if (
          typeof val === 'object' &&
          val !== null &&
          'toArray' in val &&
          typeof val.toArray === 'function'
        ) {
          return (val as { readonly toArray: () => ReadonlyArray<unknown> }).toArray()
        }
        return []
      }),
    })
    const made: SchemaAST.AST = Object.assign(create(protoOf(ast)), ast, {
      annotations: { ...ast.annotations, toCodecJson: () => arrLink },
    })
    memo.set(ast, made)
    return made
  }

  if ('recur' in ast) {
    // cast: Effect AST nodes expose `recur` at runtime; Suspend's recur is lazy.
    const made = (ast as unknown as Recurs).recur(child => rewriteAst(child, memo))
    memo.set(ast, made)
    return made
  }

  memo.set(ast, ast)
  return ast
}

/** Build the redacted JSON codec for `schema`, validating all redaction rules first. */
export const buildHistoryValueCodec = (
  schema: Schema.Top,
  rootName: string,
): Result.Result<Schema.Codec<unknown, unknown>, HistorySchemaError> => {
  const typeAst = SchemaAST.toType(schema.ast)
  const validated = validateAst(typeAst, rootName === '' ? [] : [rootName], false, new Set())
  if (Result.isFailure(validated)) return Result.fail(validated.failure)
  const rewritten = rewriteAst(typeAst)
  const baseCodec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(rewritten))
  return Result.succeed(baseCodec as Schema.Codec<unknown, unknown>)
}
