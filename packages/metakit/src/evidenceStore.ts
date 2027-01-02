/**
 * `EvidenceStore`: where a proof or compiled output is kept under its
 * evidence key, so a later run with the same definition, reader and
 * assumptions takes it instead of doing the work again.
 */
import { Context, Effect, FileSystem, Layer, Option, Path, Result, Schema } from 'effect'
import type { PlatformError } from 'effect/PlatformError'
import { KeyValueStore } from 'effect/persistence'
import type { EvidenceKey } from './artifactEvidence.js'
import { canonical, domains, type Digest, type Hashable, type Unhashable } from './hash.js'
import { sha256Hex } from './hashSha256.js'
import { orderedJson } from './historyOrder.js'
import { KEPT_ENTRY_LIMITS } from './wireLimits.js'
import { describeRefusal, openTaken, takeWire } from './wireTake.js'

/** Content hash of a kept output (`sha256:<hex>`, domain `metakit/output@1`). */
export type OutputDigest = Digest<'output'>

/** What `EvidenceStore` stores under an `EvidenceKey`. */
export interface KeptOutput<A> {
  /** Self-binding copy of the key this entry was written under. */
  readonly key: EvidenceKey
  /** SHA-256 of canonical `[metakit/output@1, encodedValue]`. */
  readonly outputHash: OutputDigest
  /** The lowered or proved payload. */
  readonly value: A
}

/** Trust policy when reading from an `EvidenceStore`. */
export type StoreTrust = 'trust' | 'verify'

/** Result of resolving an output through `EvidenceStore`. */
export interface StoredResult<A> {
  readonly value: A
  readonly key: EvidenceKey
  readonly outputHash: OutputDigest
  /** True when a matching entry was found in the store (re-run and compared when `trust === 'verify'`). */
  readonly reused: boolean
  /** True when `trust: 'verify'` re-lowered and confirmed byte-equal output. */
  readonly verified: boolean
}

/** Failure raised when a stored entry fails integrity, key-binding, or re-lowering checks. */
export class EvidenceMismatchError extends Schema.TaggedError<EvidenceMismatchError>()(
  'EvidenceMismatchError',
  {
    key: Schema.String,
    reason: Schema.Literals([
      'corrupt-entry',
      'key-mismatch',
      'self-hash-mismatch',
      'relower-mismatch',
    ]),
    expectedHash: Schema.String,
    actualHash: Schema.String,
    detail: Schema.String,
  },
) {}

const EVIDENCE_KEY_RE = /^ev:sha256:([0-9a-f]{64})$/
const ENTRY_FILE_RE = /^ev-sha256-([0-9a-f]{64})\.json$/
const MAX_ENTRY_BYTES = 16 * 1024 * 1024
const MAX_ENTRY_BYTES_BIGINT = BigInt(MAX_ENTRY_BYTES)
const textEncoder = new TextEncoder()
let tmpCounter = 0 // state: monotonic suffix so concurrent atomic writes in one tick never collide

const processPid = (): number =>
  typeof process === 'object' && process !== null && typeof process.pid === 'number'
    ? process.pid
    : 0

const nextTmpSuffix = (): string => {
  tmpCounter = (tmpCounter + 1) % 1_000_000
  return `${processPid()}.${tmpCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const storeError = (
  method: string,
  message: string,
  key?: string,
  cause?: unknown,
): KeyValueStore.KeyValueStoreError =>
  new KeyValueStore.KeyValueStoreError({
    method,
    message,
    ...(key !== undefined ? { key } : {}),
    ...(cause !== undefined ? { cause } : {}),
  })

const isNotFound = (error: PlatformError): boolean => error.reason._tag === 'NotFound'

const fileNameForKey = (
  key: string,
  method: string,
): Effect.Effect<string, KeyValueStore.KeyValueStoreError> => {
  const match = EVIDENCE_KEY_RE.exec(key)
  if (match === null) {
    return Effect.fail(
      storeError(method, 'invalid evidence key: expected ev:sha256:<64 lowercase hex>', key),
    )
  }
  return Effect.succeed(`ev-sha256-${match[1]!}.json`)
}

const inspectEntry = (
  fs: FileSystem.FileSystem,
  filePath: string,
  method: string,
  key: string,
): Effect.Effect<Option.Option<FileSystem.File.Info>, KeyValueStore.KeyValueStoreError> =>
  fs.lstat(filePath).pipe(
    Effect.map(Option.some),
    Effect.catch((error: PlatformError) =>
      isNotFound(error)
        ? Effect.succeed(Option.none<FileSystem.File.Info>())
        : Effect.fail(storeError(method, error.message, key, error)),
    ),
    Effect.flatMap(
      (
        info,
      ): Effect.Effect<Option.Option<FileSystem.File.Info>, KeyValueStore.KeyValueStoreError> =>
        Option.match(info, {
          onNone: () => Effect.succeed(Option.none()),
          onSome: fileInfo => {
            if (fileInfo.type === 'SymbolicLink') {
              return Effect.fail(
                storeError(method, 'refusing symbolic link in evidence store', key),
              )
            }
            if (fileInfo.type !== 'File') {
              return Effect.fail(
                storeError(
                  method,
                  `refusing non-file entry (${fileInfo.type}) in evidence store`,
                  key,
                ),
              )
            }
            return Effect.succeed(Option.some(fileInfo))
          },
        }),
    ),
  )

const makeFileSystemStore = (
  directory: string,
): Effect.Effect<KeyValueStore.KeyValueStore, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(directory, { recursive: true })

    const readEntryNames = (method: string) =>
      fs.readDirectory(directory).pipe(
        Effect.mapError(error => storeError(method, error.message, undefined, error)),
        Effect.map(entries =>
          entries.flatMap(name => {
            const match = ENTRY_FILE_RE.exec(name)
            return match === null ? [] : [{ name, key: `ev:sha256:${match[1]!}` }]
          }),
        ),
      )

    const keys = readEntryNames('keys').pipe(Effect.map(entries => entries.map(e => e.key)))

    return KeyValueStore.makeStringOnly({
      get: key =>
        Effect.gen(function* () {
          const name = yield* fileNameForKey(key, 'get')
          const filePath = path.join(directory, name)
          const info = yield* inspectEntry(fs, filePath, 'get', key)
          if (Option.isNone(info)) return undefined
          if (info.value.size > MAX_ENTRY_BYTES_BIGINT) {
            return yield* Effect.fail(
              storeError('get', `evidence entry exceeds ${MAX_ENTRY_BYTES} byte limit`, key),
            )
          }
          return yield* fs
            .readFileString(filePath)
            .pipe(
              Effect.catch((error: PlatformError) =>
                isNotFound(error)
                  ? Effect.succeed(undefined)
                  : Effect.fail(storeError('get', error.message, key, error)),
              ),
            )
        }),

      set: (key, value) =>
        Effect.gen(function* () {
          const name = yield* fileNameForKey(key, 'set')
          if (textEncoder.encode(value).byteLength > MAX_ENTRY_BYTES) {
            return yield* Effect.fail(
              storeError('set', `evidence entry exceeds ${MAX_ENTRY_BYTES} byte limit`, key),
            )
          }
          const filePath = path.join(directory, name)
          yield* inspectEntry(fs, filePath, 'set', key)
          const tmpPath = path.join(directory, `${name}.${nextTmpSuffix()}.tmp`)
          yield* fs.writeFileString(tmpPath, value, { flag: 'wx' }).pipe(
            Effect.flatMap(() => fs.rename(tmpPath, filePath)),
            Effect.catch((error: PlatformError) =>
              fs.remove(tmpPath).pipe(
                Effect.ignore,
                Effect.flatMap(() => Effect.fail(storeError('set', error.message, key, error))),
              ),
            ),
          )
        }),

      remove: key =>
        Effect.gen(function* () {
          const name = yield* fileNameForKey(key, 'remove')
          const filePath = path.join(directory, name)
          const info = yield* inspectEntry(fs, filePath, 'remove', key)
          if (Option.isNone(info)) return
          yield* fs
            .remove(filePath)
            .pipe(
              Effect.catch((error: PlatformError) =>
                isNotFound(error)
                  ? Effect.void
                  : Effect.fail(storeError('remove', error.message, key, error)),
              ),
            )
        }),

      has: key =>
        Effect.gen(function* () {
          const name = yield* fileNameForKey(key, 'has')
          const filePath = path.join(directory, name)
          const info = yield* inspectEntry(fs, filePath, 'has', key)
          return Option.isSome(info)
        }),

      clear: Effect.gen(function* () {
        const entries = yield* readEntryNames('clear')
        for (const entry of entries) {
          yield* fs
            .remove(path.join(directory, entry.name))
            .pipe(
              Effect.catch((error: PlatformError) =>
                isNotFound(error)
                  ? Effect.void
                  : Effect.fail(storeError('clear', error.message, entry.key, error)),
              ),
            )
        }
      }),

      size: keys.pipe(Effect.map(list => list.length)),

      keys,
    })
  })

/**
 * A key-value store of evidence. `Prove.machine` and `Prove.fn` read it where
 * it is provided and prove as before where it is not;
 * `@doeixd/metakit/sql/stored` needs it. A key is
 * an `EvidenceKey`, which covers the definition's hash and the reader's
 * identity, so an entry is never served for a changed definition or reader.
 * `layerMemory` keeps it for a process, `layerFileSystem(directory)` across
 * runs (it needs Effect's `FileSystem` and `Path`), and `layer` over any
 * `KeyValueStore`. A store that fails to read or write is a defect, not a
 * miss; a value that does not decode is a miss in `'trust'` mode and fails
 * with `EvidenceMismatchError` in `'verify'` mode.
 */
export class EvidenceStore extends Context.Service<EvidenceStore, KeyValueStore.KeyValueStore>()(
  '@doeixd/metakit/EvidenceStore',
) {
  /** Over the `KeyValueStore` in context. */
  static readonly layer: Layer.Layer<EvidenceStore, never, KeyValueStore.KeyValueStore> =
    Layer.effect(EvidenceStore, Effect.service(KeyValueStore.KeyValueStore))
  /** Kept for the life of the layer. */
  static readonly layerMemory: Layer.Layer<EvidenceStore> = Layer.provide(
    EvidenceStore.layer,
    KeyValueStore.layerMemory,
  )
  /**
   * Hardened filesystem store: one Windows-safe file (`ev-sha256-<hex>.json`)
   * per valid `EvidenceKey` in `directory`, atomic temp-file writes, `lstat`
   * symlink refusal, and a 16 MiB entry cap.
   */
  static readonly layerFileSystem = (
    directory: string,
  ): Layer.Layer<EvidenceStore, PlatformError, FileSystem.FileSystem | Path.Path> =>
    Layer.effect(EvidenceStore, makeFileSystemStore(directory))
}

const digestCodecs = new WeakMap<Schema.Top, Schema.Codec<unknown, unknown>>() // state: one codec of the JSON that is hashed per stored Schema
const envelopeCodecs = new WeakMap<Schema.Top, Schema.Codec<unknown, unknown>>() // state: one KeptOutput JSON-value codec per stored Schema

/** The codec of the JSON that is hashed: equal values have one, so one digest. */
const digestCodecOf = <A>(schema: Schema.Codec<A, unknown>): Schema.Codec<A, unknown> => {
  let codec = digestCodecs.get(schema)
  if (codec === undefined) {
    // cast: held beside codecs of other Schemas
    codec = orderedJson(schema) as Schema.Codec<unknown, unknown>
    digestCodecs.set(schema, codec)
  }
  // cast: the codec was built from `schema`, whose type is `A`.
  return codec as Schema.Codec<A, unknown>
}

const envelopeOf = <A>(schema: Schema.Codec<A, unknown>): Schema.Codec<KeptOutput<A>, unknown> => {
  let codec = envelopeCodecs.get(schema)
  if (codec === undefined) {
    const envelope = Schema.Struct({
      key: Schema.String,
      outputHash: Schema.String,
      value: schema,
    })
    // cast: `envelope` encodes `{ key, outputHash, value }` to JSON with no services.
    codec = Schema.toCodecJson(envelope) as Schema.Codec<unknown, unknown>
    envelopeCodecs.set(schema, codec)
  }
  // cast: the codec was built from `schema`, whose payload type is `A` with branded string `key` and `outputHash`.
  return codec as unknown as Schema.Codec<KeptOutput<A>, unknown>
}

/**
 * Compute both the `metakit/output@1` digest and canonical JSON bytes of `value`
 * in a single canonicalization pass.
 */
export const outputDigestWithBytes = <A>(
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<{ readonly hash: OutputDigest; readonly bytes: string }, Unhashable> =>
  Schema.encodeEffect(digestCodecOf(schema))(value).pipe(
    Effect.orDie,
    Effect.flatMap(encoded =>
      Effect.fromResult(
        // cast: `encoded` is produced by `orderedJson(schema)` and validated leaf-by-leaf by `canonical`.
        Result.map(canonical([domains.output.tag, encoded as Hashable]), bytes => ({
          // cast: `bytes` is the canonical form of `[metakit/output@1, encoded]`.
          hash: `sha256:${sha256Hex(bytes)}` as OutputDigest,
          bytes,
        })),
      ),
    ),
  )

/** Compute the `metakit/output@1` content hash of `value` encoded through `schema`. */
export const outputDigest = <A>(
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<OutputDigest, Unhashable> =>
  outputDigestWithBytes(schema, value).pipe(Effect.map(({ hash }) => hash))

/** The text `value` is kept as under `key`, and its hash. */
const writeKept = <A>(
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<{ readonly outputHash: OutputDigest; readonly text: string }> =>
  Effect.gen(function* () {
    const { hash: outputHash } = yield* outputDigestWithBytes(schema, value)
    const encoded = yield* Schema.encodeEffect(envelopeOf(schema))({ key, outputHash, value })
    return { outputHash, text: JSON.stringify(encoded) }
  }).pipe(Effect.orDie)

/** What a kept entry's text holds, read once within its limits and decoded, or why it is not one. */
const parseKept = <A>(
  schema: Schema.Codec<A, unknown>,
  text: string,
): Result.Result<KeptOutput<A>, string> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return Result.fail(String(error))
  }
  const got = takeWire(parsed, KEPT_ENTRY_LIMITS)
  if ('refusal' in got) return Result.fail(describeRefusal(got.refusal))
  return Result.mapError(
    Schema.decodeUnknownResult(envelopeOf(schema))(openTaken(got.taken), {
      onExcessProperty: 'error',
    }),
    String,
  )
}

/**
 * The entry `text` kept under `key`: whole, under its own key, and holding
 * the value its hash is of. Every reader of the store asks this, so none
 * takes an entry another would refuse.
 */
const readKept = <A>(
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
  text: string,
): Effect.Effect<
  { readonly value: A; readonly outputHash: OutputDigest; readonly bytes: string },
  EvidenceMismatchError
> =>
  Effect.gen(function* () {
    const mismatch = (
      reason: EvidenceMismatchError['reason'],
      expectedHash: string,
      actualHash: string,
      detail: string,
    ) => new EvidenceMismatchError({ key, reason, expectedHash, actualHash, detail })
    const parsed = parseKept(schema, text)
    if (Result.isFailure(parsed)) return yield* mismatch('corrupt-entry', '', '', parsed.failure)
    const entry = parsed.success
    if (entry.key !== key) {
      return yield* mismatch(
        'key-mismatch',
        key,
        entry.key,
        `stored key ${entry.key} does not match requested key ${key}`,
      )
    }
    const { hash, bytes } = yield* outputDigestWithBytes(schema, entry.value).pipe(
      Effect.mapError(({ detail }) => mismatch('corrupt-entry', entry.outputHash, '', detail)),
    )
    if (hash !== entry.outputHash) {
      return yield* mismatch(
        'self-hash-mismatch',
        entry.outputHash,
        hash,
        `stored outputHash ${entry.outputHash} does not match content hash ${hash}`,
      )
    }
    return { value: entry.value, outputHash: hash, bytes }
  })

/**
 * Resolve a kept output from `EvidenceStore` under `key`, verifying self-binding
 * key and `outputHash` on every hit, and optionally re-computing and comparing
 * byte-for-byte when `trust === 'verify'`.
 */
export const resolveKept = <A, E, R>(options: {
  readonly key: EvidenceKey
  readonly schema: Schema.Codec<A, unknown>
  readonly compute: Effect.Effect<A, E, R>
  readonly trust?: StoreTrust
  /** Predicate deciding whether a freshly computed value should be stored. Default: always store. */
  readonly shouldKeep?: (value: A) => boolean
}): Effect.Effect<StoredResult<A>, E | EvidenceMismatchError, EvidenceStore | R> =>
  Effect.gen(function* () {
    const store = yield* EvidenceStore
    const trust = options.trust ?? 'trust'
    const shouldKeep = options.shouldKeep ?? (() => true)

    const computeAndKeep = Effect.gen(function* () {
      const value = yield* options.compute
      const { outputHash, text } = yield* writeKept(options.key, options.schema, value)
      if (shouldKeep(value)) yield* store.set(options.key, text).pipe(Effect.orDie)
      return { value, key: options.key, outputHash, reused: false, verified: false }
    })

    const raw = yield* store.get(options.key).pipe(Effect.orDie)
    if (raw === undefined) return yield* computeAndKeep

    const read = yield* Effect.result(readKept(options.key, options.schema, raw))
    if (Result.isFailure(read)) {
      return trust === 'trust' && read.failure.reason === 'corrupt-entry'
        ? yield* computeAndKeep
        : yield* read.failure
    }
    const entry = read.success

    if (trust === 'trust') {
      return {
        value: entry.value,
        key: options.key,
        outputHash: entry.outputHash,
        reused: true,
        verified: false,
      }
    }

    const fresh = yield* options.compute
    const freshDigest = yield* outputDigestWithBytes(options.schema, fresh).pipe(Effect.orDie)
    if (freshDigest.hash !== entry.outputHash || freshDigest.bytes !== entry.bytes) {
      return yield* Effect.fail(
        new EvidenceMismatchError({
          key: options.key,
          reason: 'relower-mismatch',
          expectedHash: freshDigest.hash,
          actualHash: entry.outputHash,
          detail: `re-computed output (${freshDigest.hash}) does not match stored output (${entry.outputHash})`,
        }),
      )
    }
    return {
      value: fresh,
      key: options.key,
      outputHash: freshDigest.hash,
      reused: true,
      verified: true,
    }
  })

/** What `store` holds under `key`, read as `schema`; an entry that is not whole (`readKept`) is not there. */
export const recall = <A>(
  store: KeyValueStore.KeyValueStore,
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
): Effect.Effect<Option.Option<A>> =>
  store.get(key).pipe(
    Effect.orDie,
    Effect.flatMap(text =>
      text === undefined
        ? Effect.succeed(Option.none())
        : readKept(key, schema, text).pipe(
            Effect.map(({ value }) => value),
            Effect.option,
          ),
    ),
  )

/** Keep `value` under `key`, as `resolveKept` keeps one. */
export const keep = <A>(
  store: KeyValueStore.KeyValueStore,
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<void> =>
  writeKept(key, schema, value).pipe(
    Effect.flatMap(({ text }) => store.set(key, text)),
    Effect.orDie,
  )
