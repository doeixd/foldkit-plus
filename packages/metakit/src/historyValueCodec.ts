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
import type { SecretsRead } from './historyHidden.js'
import { refusedText } from './historyMember.js'
import { HistoryDecodeError, HistorySchemaError } from './historyTypes.js'
import { livePlanOf } from './transitionObservePlan.js'
import { prepareObserved } from './transitionObservePrepare.js'
import { hasNonFinite, hasUndefined, type ObservedWrite } from './transitionObserveSchema.js'

const decodeWritePair = (
  targetAst: SchemaAST.AST | undefined,
  raw: unknown,
  read: SecretsRead,
): Result.Result<{ readonly decoded: unknown; readonly observed: unknown }, HistoryDecodeError> => {
  if (targetAst === undefined) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'write place has no schema' }),
    )
  }
  const codec = getWriteValueCodec(targetAst, read)
  let decoded: unknown
  try {
    decoded = Schema.decodeUnknownSync(codec)(raw, { onExcessProperty: 'error' })
  } catch (error) {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: refusedText('write value does not match schema', error),
      }),
    )
  }
  const observed = prepareObserved(decoded, { plan: livePlanOf(Schema.make(targetAst)) })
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

/** Decode a `keyed-insert` write value and verify its decoded row key matches `w.key.value`. */
const decodeKeyedInsertWrite = (
  stateAst: SchemaAST.AST,
  w: Extract<ObservedWrite, { readonly kind: 'keyed-insert' }>,
  read: SecretsRead,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  const branches = matchingKeyedBranches(stateAst, w)
  if (branches.length === 0) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'write-place', detail: 'invalid keyed-insert target' }),
    )
  }
  let sawSchemaOk = false
  for (const branch of branches) {
    const pair = decodeWritePair(branch.rowAst, w.value, read)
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

const decodeWrite = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
  read: SecretsRead,
): Result.Result<ObservedWrite, HistoryDecodeError> => {
  if (w.kind === 'keyed-insert') return decodeKeyedInsertWrite(stateAst, w, read)
  if (w.kind === 'path' || w.kind === 'membership' || w.kind === 'keyed-field') {
    return Result.map(decodeWritePair(writeValueAst(stateAst, w), w.value, read), pair => ({
      ...w,
      value: pair.observed,
    }))
  }
  return Result.succeed(w)
}

/**
 * Decode the value a write holds, from its JSON, as the write of a history that was not written
 * yet holds it: a secret stands at its place, with its content gone.
 */
export const decodeWriteWire = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> => decodeWrite(stateAst, w, 'stand-in')

/** Decode a write from its JSON as it is applied to a state that holds no secret: each is absent. */
export const decodeAppliedWrite = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): Result.Result<ObservedWrite, HistoryDecodeError> =>
  Result.map(decodeWrite(stateAst, w, 'absent'), withoutSecret)

/** Decode a state of `schema` from its JSON, as a history's start holds it. */
export const decodeState = <S>(
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  raw: unknown,
): Effect.Effect<S, HistoryDecodeError | HistorySchemaError> =>
  Effect.flatMap(Effect.fromResult(stateCodecOf(schema)), codec =>
    Schema.decodeUnknownEffect(codec)(raw).pipe(
      Effect.mapBoth({
        onFailure: error =>
          new HistoryDecodeError({
            phase: 'schema',
            detail: refusedText('start does not match the state schema', error),
          }),
        // cast: decoded with the codec of `schema`
        onSuccess: state => state as S,
      }),
    ),
  )

/** A secret written whole at a key that may be left out: what is stored is that key left out. */
const withoutSecret = (write: ObservedWrite): ObservedWrite => {
  if (!('value' in write) || !isEffectRedacted(write.value)) return write
  if (write.kind === 'path') return { kind: 'delete', path: write.path }
  return write.kind === 'keyed-field'
    ? { kind: 'keyed-field-delete', path: write.path, key: write.key, field: write.field }
    : write
}
