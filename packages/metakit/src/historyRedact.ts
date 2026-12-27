/**
 * The codec of a value of a history: which Schemas have one, and how each node
 * of one is written. A secret is declared where it stands (`historyHidden.ts`),
 * so every encoding path, this module's own or a caller's
 * `Schema.toCodecJson(History.schema(M))`, writes `{ "_id": "metakit/Redacted" }`
 * and never a secret's plain text.
 */
import {
  Effect,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
} from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './absence.js'
import { heldOption } from './heldOption.js'
import { isRefusal } from './nodeOps.js'
import { historySetOf, mapChildren, keyedInfoOf } from './collectionOrigin.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { flatUnion } from './schemaUnion.js'
import { isHeldList } from './pathStore.js'
import { create, facts, protoOf } from './platform.js'
import { mapOf, redactedInner, representationOf } from './wholeCheckForms.js'
import { classFields } from './classFields.js'
import { mayReadApart, sayingMember } from './historyMember.js'
import { recordedInOrder } from './historyOrder.js'
import {
  closedCodec,
  lostNullish,
  secretLinks,
  takingNoSecret,
  type SecretsRead,
} from './historyHidden.js'
import { HistorySchemaError } from './historyTypes.js'
import { withContextAndChecks } from './historyBudget.js'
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
  wireLeaf,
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

/** The declarations of Effect's a value of a history may hold. */
export const BUILTIN_DECLARATIONS = new Set([
  'effect/schema/Option',
  'effect/schema/Redacted',
  'effect/schema/ReadonlyMap',
  'effect/schema/ReadonlySet',
  'effect/schema/Date',
  'effect/schema/BigDecimal',
  'effect/schema/URL',
])

/** Whether `ast` contains a `Schema.Redacted` node anywhere inside it. */
const containsRedacted = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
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

const isSetDeclaration = (ast: SchemaAST.AST) => Option.fromUndefinedOr(historySetOf(ast)?.element)

const hasCustomCodecAnnotation = (ast: SchemaAST.Declaration): boolean => {
  const ann = ast.annotations
  if (ann === undefined) return false
  return Object.hasOwn(ann, 'toCodecJson') || Object.hasOwn(ann, 'toCodec')
}

/** Whether a `Schema.Class` declaration carries a custom codec beyond Effect's default class transformation. */
const hasCustomClassCodec = (ast: SchemaAST.Declaration): boolean => {
  const ann = ast.annotations
  if (ann === undefined) return false
  if (Object.hasOwn(ann, 'toCodecJson')) return true
  if (!Object.hasOwn(ann, 'toCodec')) return false
  const toCodec: unknown = ann.toCodec
  if (
    typeof toCodec !== 'function' ||
    ast.encoding === undefined ||
    ast.encoding.length !== 1 ||
    ast.typeParameters.length !== 1
  ) {
    return true
  }
  try {
    const link: unknown = toCodec([Schema.make(ast.typeParameters[0]!)])
    return !(
      typeof link === 'object' &&
      link !== null &&
      (link as { readonly to?: unknown }).to === ast.typeParameters[0] &&
      (link as { readonly transformation?: unknown }).transformation ===
        ast.encoding[0]!.transformation
    )
  } catch {
    return true
  }
}

export const failSchema = (
  reason: HistorySchemaError['reason'],
  place: ReadonlyArray<string>,
  detail: string,
): Result.Result<never, HistorySchemaError> =>
  Result.fail(new HistorySchemaError({ reason, place, detail }))

/** JSON has no symbol key: written as a text, one would be taken for the field of that text, and read back as it. */
const symbolKey = (place: ReadonlyArray<string>) =>
  failSchema('symbol-key', place, 'a symbol key has no form in JSON of its own')

const takesSymbols = (key: SchemaAST.AST): boolean =>
  SchemaAST.isSymbol(key) ||
  SchemaAST.isUniqueSymbol(key) ||
  (SchemaAST.isUnion(key) && key.types.some(takesSymbols))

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
      if (typeof prop.name === 'symbol') return symbolKey(place)
      const keyName = String(prop.name)
      const isOptional = absenceOf(prop.type).forms.omitted
      const checked = validateAst(prop.type, [...place, keyName], isOptional, seen)
      if (Result.isFailure(checked)) return checked
    }
    for (const sig of ast.indexSignatures) {
      if (takesSymbols(sig.parameter)) return symbolKey(place)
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
      const key = validateAst(map.value.key, [...place, '*'], false, seen)
      if (Result.isFailure(key)) return key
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
      if (hasCustomClassCodec(ast)) {
        return failSchema(
          'custom-codec',
          place,
          'a Schema.Class with a custom toCodecJson or toCodec annotation is refused because it may write redacted fields in clear',
        )
      }
      return validateAst(ast.typeParameters[0]!, place, false, seen)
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

const LegacyNonFiniteString = Schema.Literals(['NaN', 'Infinity', '-Infinity'])

/** A number as it is: the escaping writes the ones JSON has no form for (`historyEscape.ts`). */
const HistoryNumber = wireLeaf((u): u is number => typeof u === 'number')

/** A number outside a union with a text, read from the text version 1 wrote for a non-finite one too. */
const legacyHistoryNumberLink = Schema.link<number>()(
  Schema.Union([HistoryNumber, LegacyNonFiniteString]),
  {
    // `Number` reads each of the three texts as the number it names.
    decode: SchemaGetter.transform(Number),
    encode: SchemaGetter.transform((held: number) => held),
  },
)

const unionAllowsString = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isString(cur) || SchemaAST.isTemplateLiteral(cur)) return true
  if (SchemaAST.isLiteral(cur)) return typeof cur.literal === 'string'
  if (SchemaAST.isEnum(cur)) return cur.enums.some(([, v]) => typeof v === 'string')
  if (SchemaAST.isUnion(cur)) return cur.types.some(t => unionAllowsString(t, seen))
  return false
}

const isNullable = (u: unknown): u is Redacted.Redacted<unknown> | null =>
  u === null || isEffectRedacted(u)
const isOptional = (u: unknown): u is Option.Option<Redacted.Redacted<unknown>> =>
  Option.exists(heldOption(u), held => Option.isNone(held) || isEffectRedacted(held.value))
const isSecret = (u: unknown): u is Redacted.Redacted<unknown> => isEffectRedacted(u)

/** Each form a secret is declared in, with the codec that reads it back as `read`. */
const secretsRead = (read: SecretsRead) => {
  const { option, nullable, key } = secretLinks(read)
  return {
    option: Schema.declare(isOptional, { toCodecJson: () => option }).ast,
    nullable: Schema.declare(isNullable, { toCodecJson: () => nullable }).ast,
    key: Schema.declare(isSecret, { toCodecJson: () => key }).ast,
  }
}
const SECRETS = { absent: secretsRead('absent'), 'stand-in': secretsRead('stand-in') }

/** `ast`, what a write puts at a place, with each secret that may be the whole of it declared as one. */
const asWritten = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  if (seen.has(ast)) return ast
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) return asWritten(ast.thunk(), seen)
  if (isRedactedAst(ast)) return SECRETS['stand-in'].key
  return SchemaAST.isUnion(ast) && Option.isNone(isNullOrRedacted(ast))
    ? mapChildren(ast, member => asWritten(member, seen))
    : ast
}

/** A node a secret beside it in a union could be taken by. */
const takesAnything = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(ast) ||
  SchemaAST.isUnknown(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isObjectKeyword(ast)

/** What the unions a node is in say of it. */
interface Within {
  /** One of them takes a text. */
  readonly text: boolean
  /** One of them says which form of absence a `null` is, so no union inside it does. */
  readonly nullish: boolean
}
const ALONE: Within = { text: false, nullish: false }

/** One rewriting of a Schema: how it reads a secret back, and what it made of each node, by `Within`. */
interface Rewriting {
  readonly read: SecretsRead
  readonly memos: ReadonlyArray<Map<SchemaAST.AST, SchemaAST.AST>>
}

/** Whether `ast` takes a null and an `undefined`, which JSON writes as one. */
const takesBothNullish = (ast: SchemaAST.AST): boolean => {
  const { declaresNull, declaresUndefined } = absenceOf(ast)
  return declaresNull && (declaresUndefined || flatUnion(ast).some(SchemaAST.isVoid))
}

/**
 * `ast` with a codec of ours at each secret. It is a type side, down to the row
 * of a keyed list (`collectionOrigin.ts`): a node that kept an encoding would be
 * written by it, and by no codec put on the node.
 */
const rewriteAst = (
  ast: SchemaAST.AST,
  rewriting: Rewriting,
  within: Within = ALONE,
): SchemaAST.AST => {
  const memo = rewriting.memos[(within.text ? 1 : 0) + (within.nullish ? 2 : 0)]!
  const known = memo.get(ast)
  if (known !== undefined) return known

  if (SchemaAST.isNumber(ast)) {
    const made = withContextAndChecks(
      within.text
        ? HistoryNumber.ast
        : Schema.declare((u): u is number => typeof u === 'number', {
            toCodecJson: () => legacyHistoryNumberLink,
            expected: 'number',
          }).ast,
      ast,
    )
    memo.set(ast, made)
    return made
  }

  const secrets = SECRETS[rewriting.read]
  const secret = isOptionOfRedacted(ast)
    ? secrets.option
    : Option.isSome(isNullOrRedacted(ast))
      ? secrets.nullable
      : isRedactedAst(ast)
        ? secrets.key
        : undefined
  if (secret !== undefined) {
    const made = withContextAndChecks(secret, ast)
    memo.set(ast, made)
    return made
  }

  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed) && SchemaAST.isDeclaration(ast)) {
    const rebuilt = mapChildren(ast, child => rewriteAst(child, rewriting))
    if (!SchemaAST.isDeclaration(rebuilt))
      throw new Error('[metakit] history: invalid keyed declaration')
    const rowAst = rebuilt.typeParameters[0]!
    const rowSchema = Schema.make<Schema.Codec<unknown>>(rowAst)
    const buildRows = keyedInfoOf(ast)?.rows
    const arrLink = Schema.link<unknown>()(Schema.Array(rowSchema), {
      decode: SchemaGetter.transformEffect((rows: ReadonlyArray<unknown>) => {
        if (buildRows === undefined) {
          return Effect.fail(
            new SchemaIssue.InvalidValue({ message: 'missing keyed list builder' }),
          )
        }
        const built = buildRows(rows)
        return isRefusal(built)
          ? Effect.fail(new SchemaIssue.InvalidValue({ message: built.detail }))
          : Effect.succeed(built)
      }),
      encode: SchemaGetter.transformEffect((val: unknown) =>
        isHeldList(val)
          ? Effect.succeed(val.toArray())
          : Effect.fail(new SchemaIssue.InvalidValue({ message: 'expected a keyed list' })),
      ),
    })
    // The declaration's own check of a row reads its parameter, so that is the rewritten row too.
    const made: SchemaAST.AST = Object.assign(create(protoOf(rebuilt)), rebuilt, {
      annotations: { ...ast.annotations, toCodecJson: () => arrLink },
    })
    memo.set(ast, made)
    return made
  }

  const nullish = SchemaAST.isUnion(ast) && !within.nullish && takesBothNullish(ast)
  const inside: Within = SchemaAST.isUnion(ast)
    ? { text: within.text || unionAllowsString(ast), nullish: within.nullish || nullish }
    : { text: false, nullish: SchemaAST.isSuspend(ast) && within.nullish }
  const children = recordedInOrder(mapChildren(ast, child => rewriteAst(child, rewriting, inside)))
  const recurred =
    nullish && SchemaAST.isUnion(children)
      ? withContextAndChecks(
          new SchemaAST.Union([
            ...lostNullish(children),
            // Of a `oneOf` the two that take a null would both match, so it stays one member.
            ...(children.options === undefined ? children.types : [children]),
          ]),
          children,
        )
      : children
  const said =
    SchemaAST.isUnion(ast) && SchemaAST.isUnion(children) && mayReadApart(ast)
      ? sayingMember(recurred, children.types)
      : recurred
  const made = takesAnything(ast) ? takingNoSecret(said) : said
  memo.set(ast, made)
  return made
}

const rewritten = (ast: SchemaAST.AST, read: SecretsRead): SchemaAST.AST =>
  rewriteAst(ast, { read, memos: [new Map(), new Map(), new Map(), new Map()] })

const writeValueCodecs = {
  absent: facts<SchemaAST.AST, Schema.Codec<unknown, unknown>>(), // state: each codec dies with its Schema
  'stand-in': facts<SchemaAST.AST, Schema.Codec<unknown, unknown>>(), // state: each codec dies with its Schema
}

/**
 * The JSON codec of what a write puts at a place of a validated state: it takes the stand-in of a
 * secret too, and reads a secret back as `read`.
 */
export const getWriteValueCodec = (
  ast: SchemaAST.AST,
  read: SecretsRead,
): Schema.Codec<unknown, unknown> => {
  const typeAst = SchemaAST.toType(ast)
  const known = writeValueCodecs[read].get(typeAst)
  if (known !== undefined) return known
  const codec = closedCodec(typeAst, rewritten(asWritten(typeAst), read), true)
  writeValueCodecs[read].set(typeAst, codec)
  return codec
}

/** The JSON codec of a value of `schema`, or why the Schema has none: `History.schema`'s rules on where a secret may be. */
export const buildHistoryValueCodec = (
  schema: Schema.Top,
  rootName: string,
): Result.Result<Schema.Codec<unknown, unknown>, HistorySchemaError> => {
  const typeAst = SchemaAST.toType(schema.ast)
  const validated = validateAst(schema.ast, rootName === '' ? [] : [rootName], false, new Set())
  if (Result.isFailure(validated)) return Result.fail(validated.failure)
  return Result.succeed(closedCodec(typeAst, rewritten(typeAst, 'absent'), false))
}
