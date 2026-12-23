/**
 * The state a journal's operations work on: folded from a segment, admitted
 * by the whole check, and remembered only where nothing can change it. And
 * how a state is written as a segment's start, which nothing is until it has
 * been read back.
 */
import { Effect, Option, Result, Schema, type SchemaAST } from 'effect'
import { canonical, digest, domains, type Hashable } from './hash.js'
import { encodeState } from './historyEntryEncode.js'
import { relatedRowsIn } from './historyRelated.js'
import { HistoryEncodeError, UnrecordableError, type HistorySchemaError } from './historyTypes.js'
import { decodeState } from './historyValueCodec.js'
import { logData, type LogData } from './journalData.js'
import { foldSegment, type StateSchema } from './journalFold.js'
import { withoutSecrets } from './journalRedactNormalize.js'
import { liveDifference } from './journalSame.js'
import { JournalFoldError, type JournalSegment } from './journalTypes.js'
import { isWireEscape } from './loweredObservedTable.js'
import { facts, hasOwn } from './platform.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { schemaFingerprint } from './schemaInterface.js'
import { rebuilt } from './schemaRebuild.js'
import { isObject, isPlainRecord, settled } from './stateCopyMarks.js'
import { Segment } from './storedPath.js'
import { applyObserved } from './transitionObserve.js'
import { checkerOf, WholeFailure, type WholeCheck } from './wholeCheck.js'

const checks = facts<SchemaAST.AST, WholeCheck>() // state: each state Schema's whole check, built once; it dies with the Schema

/** Where a state failed its check, stopping at a secret and at a key that is no name. */
export const placeOf = (ast: SchemaAST.AST, failure: WholeFailure): ReadonlyArray<Segment> =>
  WholeFailure.$match(failure, {
    Invalid: ({ at }) => stopSegmentsAtRedacted(ast, at),
    Unreadable: ({ at }) => stopSegmentsAtRedacted(ast, at),
    Unavailable: () => [],
  })

/** A place as its keys' texts. */
export const placeText = (segments: ReadonlyArray<Segment>): ReadonlyArray<string> =>
  segments.map(segment =>
    Segment.$match(segment, {
      Field: ({ name }) =>
        typeof name === 'symbol' ? (Symbol.keyFor(name) ?? name.description ?? '') : name,
      Index: ({ index }) => String(index),
      Key: ({ key }) => String(key),
    }),
  )

/** `state` as its Schema's whole check admits it, or where it does not. */
export const admit = <S>(
  schema: StateSchema<S>,
  state: S,
): Result.Result<S, ReadonlyArray<Segment>> => {
  let check = checks.get(schema.ast)
  if (check === undefined) {
    check = checkerOf(rebuilt(schema))
    checks.set(schema.ast, check)
  }
  const checked = check(state)
  return Result.isFailure(checked)
    ? Result.fail(placeOf(schema.ast, checked.failure))
    : // cast: the check vouches for its copy as a value of the Schema
      Result.succeed(checked.success as S)
}

interface Head {
  readonly ast: SchemaAST.AST
  readonly state: unknown
}

const heads = facts<JournalSegment, Head>() // state: what a segment was found to give under a Schema, kept only where neither can change, so clearing it changes no answer; it dies with the segment

/** Remember that `segment` gives `state`, where nothing can change it. */
export const rememberHead = <S>(
  segment: JournalSegment,
  schema: StateSchema<S>,
  state: S,
): void => {
  if (settled(state)) heads.set(segment, { ast: schema.ast, state })
}

/** The admitted state `segment` gives. */
export const headOf = <S>(
  segment: JournalSegment,
  schema: StateSchema<S>,
): Effect.Effect<S, JournalFoldError | HistorySchemaError> => {
  const known = heads.get(segment)
  // cast: it was found under this very Schema
  if (known !== undefined && known.ast === schema.ast) return Effect.succeed(known.state as S)
  return Effect.flatMap(foldSegment(segment, schema, applyObserved), folded => {
    const admitted = admit(schema, folded)
    if (Result.isFailure(admitted)) {
      return Effect.fail(
        new JournalFoldError({
          segmentIndex: segment.index,
          entry:
            segment.entries.length === 0 ? Option.none() : Option.some(segment.entries.length - 1),
          reason: 'invalid-state',
          at: placeText(admitted.failure),
        }),
      )
    }
    rememberHead(segment, schema, admitted.success)
    return Effect.succeed(admitted.success)
  })
}

/** `value`, which the recorder made, as the log holds it. */
export const toLog = (
  value: unknown,
  place: ReadonlyArray<string>,
): Effect.Effect<LogData, UnrecordableError> =>
  Result.match(logData(value), {
    onFailure: ({ at }) =>
      Effect.fail(new UnrecordableError({ reason: 'unencodable', at: [...place, ...at] })),
    onSuccess: Effect.succeed,
  })

/** Refuses a value the log would give back as another one. */
export const readsBack = (
  ran: unknown,
  read: unknown,
  place: ReadonlyArray<string>,
): Effect.Effect<void, UnrecordableError> =>
  Option.match(liveDifference(ran, read), {
    onNone: () => Effect.void,
    onSome: at =>
      Effect.fail(
        new UnrecordableError({ reason: 'reads-back-differently', at: [...place, ...at] }),
      ),
  })

/** `value` of `ast`'s type with its secrets absent; refused where a union leaves two readings of it. */
export const secretsAbsent = <A>(
  value: A,
  ast: SchemaAST.AST,
  place: ReadonlyArray<string>,
): Effect.Effect<A, UnrecordableError | HistoryEncodeError> => {
  // A write can lose its relation slots during encoding. Check the value the
  // step actually used before either redaction or replay can erase them.
  const rows = Result.try(() => relatedRowsIn(value, ast))
  if (Result.isFailure(rows)) {
    return Effect.fail(new UnrecordableError({ reason: 'unencodable', at: place }))
  }
  if (Option.isSome(rows.success)) {
    const { at, relation } = rows.success.value
    const path = at.length === 0 ? 'the value' : at.join('.')
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'schema',
        detail: `${path} holds the rows of "${relation}" that Relation.withRows gave it; they are not recorded, so a replay could decide otherwise. Give the row without them`,
      }),
    )
  }
  return Result.match(withoutSecrets(value, ast), {
    onFailure: () => Effect.fail(new UnrecordableError({ reason: 'unencodable', at: place })),
    onSuccess: Effect.succeed,
  })
}

const unrecordableAt =
  (reason: UnrecordableError['reason']) =>
  (at: ReadonlyArray<Segment>): UnrecordableError =>
    new UnrecordableError({ reason, at: placeText(at) })

/** An admitted state with its secrets absent, admitted again where that changed it. */
export const settledState = <S>(
  schema: StateSchema<S>,
  state: S,
): Effect.Effect<S, UnrecordableError | HistoryEncodeError> =>
  Effect.flatMap(secretsAbsent(state, schema.ast, []), absent =>
    Object.is(absent, state)
      ? Effect.succeed(state)
      : Effect.fromResult(Result.mapError(admit(schema, absent), unrecordableAt('unencodable'))),
  )

/** What a segment starts from: the data, and the state read back from it. */
export interface WrittenStart<S> {
  readonly data: LogData
  readonly state: S
}

/** `state`, admitted, as a segment's start: encoded, read back, admitted again, and found the same. */
export const writeStart = <S>(
  schema: StateSchema<S>,
  state: S,
): Effect.Effect<WrittenStart<S>, UnrecordableError | HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const absent = yield* settledState(schema, state)
    const data = yield* toLog(yield* encodeState(schema, absent), [])
    const decoded = yield* decodeState(schema, data).pipe(
      Effect.catchTag('HistoryDecodeError', () =>
        Effect.fail(new UnrecordableError({ reason: 'reads-back-differently', at: [] })),
      ),
    )
    const read = yield* Effect.fromResult(
      Result.mapError(admit(schema, decoded), unrecordableAt('reads-back-differently')),
    )
    yield* readsBack(absent, read, [])
    return { data, state: read }
  })

/**
 * `state` for code of the caller's to run on: a copy read back from its data
 * where something in it can change (a `Date`, a `Set`), so that what that code
 * does to it reaches nothing the log is written from or compared with.
 */
export const lent = <S>(
  schema: StateSchema<S>,
  state: S,
): Effect.Effect<S, UnrecordableError | HistoryEncodeError | HistorySchemaError> =>
  settled(state)
    ? Effect.succeed(state)
    : Effect.map(writeStart(schema, state), written => written.state)

/** Where two recorded values differ: nowhere, where the log holds them as one. */
export type Parted = ReadonlyArray<ReadonlyArray<string>>

const textOf = (encoded: Hashable): Option.Option<string> => Result.getSuccess(canonical(encoded))

type Fields = Readonly<Record<string, Hashable>>

/** `encoded` as fields to name a difference by; none where it is no record. */
const fieldsOf = (encoded: Hashable): Option.Option<Fields> => {
  if (!isObject(encoded) || !isPlainRecord(encoded)) return Option.none()
  // cast: a plain record that is encoded holds encoded values
  const record = encoded as Fields
  // cast: an escape's `value` is the record it escapes, of encoded values
  return Option.some(isWireEscape(record) ? (record.value as Fields) : record)
}

/**
 * The one answer to whether two recorded values are the same, both as the log
 * encodes them, and where they are not: the fields that differ, or the whole
 * where either is no record. None where one has no canonical text, so that
 * nothing says.
 */
export const recordedDifference = (a: Hashable, b: Hashable): Option.Option<Parted> =>
  Option.map(Option.all([textOf(a), textOf(b)]), ([left, right]) => {
    if (left === right) return []
    const fields = Option.all([fieldsOf(a), fieldsOf(b)])
    if (Option.isNone(fields)) return [[]]
    const [one, other] = fields.value
    const held = (from: typeof one, name: string) =>
      hasOwn(from, name) ? Option.getOrUndefined(textOf(from[name]!)) : undefined
    const names = [...new Set([...Object.keys(one), ...Object.keys(other)])]
      .sort()
      .filter(name => held(one, name) !== held(other, name))
    // Only equal texts are one: a record and its escape differ, and in no field.
    return names.length === 0 ? [[]] : names.map(name => [name])
  })

/** Where two states differ as `schema` records them (`recordedDifference`); none where one cannot be encoded. */
export const stateDifference = <S>(
  schema: StateSchema<S>,
  a: S,
  b: S,
): Effect.Effect<Option.Option<Parted>, HistorySchemaError> => {
  if (Object.is(a, b) && settled(a)) return Effect.succeed(Option.some([]))
  return Effect.zipWith(encodeState(schema, a), encodeState(schema, b), recordedDifference).pipe(
    Effect.catchTag('HistoryEncodeError', () => Effect.succeed(Option.none<Parted>())),
  )
}

const hashes = facts<JournalSegment, string>() // state: each segment's hash; a segment never changes, and the hash dies with it

/** The hash the segment after `segment` names it by: of all of it, its place and boundary included. */
export const segmentHash = (segment: JournalSegment): Effect.Effect<string, HistoryEncodeError> => {
  const known = hashes.get(segment)
  if (known !== undefined) return Effect.succeed(known)
  // cast: a segment is JSON data (`logData`), whose type names its fields
  return digest(domains.journalSegment, segment as never).pipe(
    Effect.tap(hash => Effect.sync(() => hashes.set(segment, hash))),
    Effect.mapError(({ detail }) => new HistoryEncodeError({ phase: 'hash', detail })),
  )
}

/** The hash a segment's pins name `schema` by. */
export const schemaHash = (schema: Schema.Top): Effect.Effect<string, HistoryEncodeError> =>
  Effect.mapError(
    schemaFingerprint(schema),
    error => new HistoryEncodeError({ phase: 'hash', detail: String(error) }),
  )
