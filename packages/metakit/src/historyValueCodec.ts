/**
 * The codecs of the values a history and a journal store: a state, and what a
 * write puts at its place.
 *
 * It reaches no evaluator and no transition step, so a page that only replays a
 * journal can read one (`journalReplay.ts`).
 */
import { Effect, Option, Result, Schema, SchemaAST, SchemaGetter, SchemaIssue } from 'effect'
import { matchingKeyedBranches, rowKeyMatchesBranch, writeValueAst } from './historyFlow.js'
import {
  buildHistoryValueCodec,
  buildWriteValueCodec,
  escapeWireValue,
  unescapeWireValue,
} from './historyRedact.js'
import { wholeCheckAstFor } from './historyRedactedMarkers.js'
import { notHiddenIn } from './historySecretsWritten.js'
import { HistoryDecodeError, HistorySchemaError } from './historyTypes.js'
import { isRedactedAst } from './redactedFlow.js'
import { isRedactedMarker, REDACTED_MARKER } from './redactedMarker.js'
import { prepareObserved } from './transitionObservePrepare.js'
import { hasNonFinite, hasUndefined, type ObservedWrite } from './transitionObserveSchema.js'
import { checkOfType, holdsOnlyDeclared } from './wholeCheck.js'

/** Wrap a rewritten value codec with strict `metakit/` escaping and excess/undeclared-shape guards. */
export const withEscapes = (
  codec: Schema.Codec<unknown, unknown>,
  rawAst: SchemaAST.AST,
  allowMarkers = false,
): Schema.Codec<unknown, unknown> => {
  const decodeBase = Schema.decodeUnknownSync(codec)
  const encodeBase = Schema.encodeSync(codec)
  const checkAst = wholeCheckAstFor(rawAst, allowMarkers)
  return Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect((wire: unknown) => {
        try {
          const unescaped = unescapeWireValue(wire, rawAst)
          if (Result.isFailure(unescaped)) {
            return Effect.fail(new SchemaIssue.InvalidValue({ message: unescaped.failure.detail }))
          }
          return Effect.succeed(decodeBase(unescaped.success, { onExcessProperty: 'error' }))
        } catch {
          return Effect.fail(
            new SchemaIssue.InvalidValue({ message: 'value does not match schema' }),
          )
        }
      }),
      // A value the Schema refuses is a refusal, not a defect: `encodeBase` throws on it.
      encode: SchemaGetter.transformEffect((val: unknown) => {
        try {
          const checked = checkOfType(checkAst, val)
          if (Result.isFailure(checked)) {
            return Effect.fail(
              new SchemaIssue.InvalidValue({ message: 'value does not match schema' }),
            )
          }
          if (!holdsOnlyDeclared(checkAst, checked.success)) {
            return Effect.fail(
              new SchemaIssue.InvalidValue({ message: 'value has excess properties' }),
            )
          }
          return Effect.succeed(
            escapeWireValue(encodeBase(checked.success, { onExcessProperty: 'error' }), rawAst),
          )
        } catch (error) {
          return Effect.fail(
            new SchemaIssue.InvalidValue({
              message: Option.getOrElse(notHiddenIn(error), () => 'value does not match schema'),
            }),
          )
        }
      }),
    }),
  ) as Schema.Codec<unknown, unknown>
}

const escapedWriteCodecCache = new WeakMap<SchemaAST.AST, Schema.Codec<unknown, unknown>>()

/** Cached escaped codec for validating and encoding/decoding an `ObservedWrite` target AST. */
export const getWriteValueCodec = (ast: SchemaAST.AST): Schema.Codec<unknown, unknown> => {
  const typeAst = SchemaAST.toType(ast)
  const cached = escapedWriteCodecCache.get(typeAst)
  if (cached !== undefined) return cached
  const codec = withEscapes(buildWriteValueCodec(typeAst), typeAst, true)
  escapedWriteCodecCache.set(typeAst, codec)
  return codec
}

const decodeWritePair = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
): Result.Result<{ readonly decoded: unknown; readonly observed: unknown }, HistoryDecodeError> => {
  if (targetAst === undefined) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'write place has no schema' }),
    )
  }
  const typeAst = SchemaAST.toType(targetAst)
  // The whole value is a secret whose key may be left out: absence there is no value a codec can give.
  if (isRedactedMarker(raw) && isRedactedAst(typeAst)) {
    return Result.succeed({ decoded: undefined, observed: REDACTED_MARKER })
  }
  const codec = getWriteValueCodec(typeAst)
  let decoded: unknown
  try {
    decoded = Schema.decodeUnknownSync(codec)(raw, { onExcessProperty: 'error' })
  } catch {
    return Result.fail(
      new HistoryDecodeError({ phase: 'schema', detail: 'write value does not match schema' }),
    )
  }
  const observed = prepareObserved(decoded)
  if (hasUndefined(observed) || hasNonFinite(observed)) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: 'write value holds unencoded undefined or non-finite number',
      }),
    )
  }
  return Result.succeed({ decoded, observed })
}

/** Decode and observe-normalize a write target value against `targetAst`. */
export const decodeWriteTargetValue = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
): Result.Result<unknown, HistoryDecodeError> =>
  Result.map(decodeWritePair(targetAst, raw), pair => pair.observed)

/** Decode a `keyed-insert` write value and verify its decoded row key matches `w.key.value`. */
export const decodeKeyedInsertWrite = (
  stateAst: SchemaAST.AST,
  w: Extract<ObservedWrite, { readonly kind: 'keyed-insert' }>,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  const branches = matchingKeyedBranches(stateAst, w)
  if (branches.length === 0) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'invalid keyed-insert target' }),
    )
  }
  let sawSchemaOk = false
  for (const branch of branches) {
    const pair = decodeWritePair(branch.rowAst, w.value)
    if (Result.isFailure(pair)) continue
    sawSchemaOk = true
    if (rowKeyMatchesBranch(branch, pair.success.decoded, w.key.value)) {
      return Result.succeed({ ...w, value: pair.success.observed })
    }
  }
  return Result.fail(
    new HistoryDecodeError({
      phase: sawSchemaOk ? 'write-place' : 'schema',
      detail: sawSchemaOk
        ? 'keyed-insert row key does not match observed key'
        : 'write value does not match schema',
    }),
  )
}

const stateCodecCache = new WeakMap<SchemaAST.AST, Schema.Codec<unknown, unknown>>() // state: each state Schema's codec, built once; it dies with the Schema

/** The codec a history and a journal write a state of `schema` with. */
export const stateCodecOf = (
  schema: Schema.Top,
): Result.Result<Schema.Codec<unknown, unknown>, HistorySchemaError> => {
  const cached = stateCodecCache.get(schema.ast)
  if (cached !== undefined) return Result.succeed(cached)
  return Result.map(buildHistoryValueCodec(schema, 'state'), base => {
    const codec = withEscapes(base, SchemaAST.toType(schema.ast))
    stateCodecCache.set(schema.ast, codec)
    return codec
  })
}

/** Decode the value a write holds, from its JSON. */
export const decodeWriteWire = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  if (w.kind === 'keyed-insert') return decodeKeyedInsertWrite(stateAst, w)
  if (w.kind === 'path' || w.kind === 'membership' || w.kind === 'keyed-field') {
    return Result.map(decodeWriteTargetValue(writeValueAst(stateAst, w), w.value), value => ({
      ...w,
      value,
    }))
  }
  return Result.succeed(w)
}

/** Decode a state of `schema` from its JSON, as a history's start holds it. */
export const decodeState = <S>(
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  raw: unknown,
): Effect.Effect<S, HistoryDecodeError | HistorySchemaError> =>
  Effect.flatMap(Effect.fromResult(stateCodecOf(schema)), codec =>
    Schema.decodeUnknownEffect(codec)(raw).pipe(
      Effect.mapBoth({
        onFailure: () =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: 'start does not match the state schema',
          }),
        // cast: decoded with the codec of `schema`
        onSuccess: state => state as S,
      }),
    ),
  )
