/**
 * The codecs of the values a history and a journal store: a state, and what a
 * write puts at its place.
 *
 * It reaches no evaluator and no transition step, so a page that only replays a
 * journal can read one (`journalReplay.ts`).
 */
import { Effect, Result, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { matchingKeyedBranches, rowKeyMatchesBranch, writeValueAst } from './historyFlow.js'
import { buildHistoryValueCodec, getWriteValueCodec } from './historyRedact.js'
import { HistoryDecodeError, HistorySchemaError } from './historyTypes.js'
import { prepareObserved } from './transitionObservePrepare.js'
import { hasNonFinite, hasUndefined, type ObservedWrite } from './transitionObserveSchema.js'

const decodeWritePair = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
): Result.Result<{ readonly decoded: unknown; readonly observed: unknown }, HistoryDecodeError> => {
  if (targetAst === undefined) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'write place has no schema' }),
    )
  }
  const codec = getWriteValueCodec(targetAst)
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
  const built = buildHistoryValueCodec(schema, 'state')
  if (Result.isSuccess(built)) stateCodecCache.set(schema.ast, built.success)
  return built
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

/** A secret written whole at a key that may be left out: what is stored is that key left out. */
export const withoutSecret = (write: ObservedWrite): ObservedWrite => {
  if (!('value' in write) || !isEffectRedacted(write.value)) return write
  if (write.kind === 'path') return { kind: 'delete', path: write.path }
  return write.kind === 'keyed-field'
    ? { kind: 'keyed-field-delete', path: write.path, key: write.key, field: write.field }
    : write
}
