/**
 * `EvidenceStore`: where a proof or compiled output is kept under its
 * evidence key, so a later run with the same definition, reader and
 * assumptions takes it instead of doing the work again (W4 C6).
 */
import { Context, Effect, Layer, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import type { EvidenceKey } from './artifactEvidence.js'

/**
 * The package's version, which the identity of each reader that keeps
 * evidence holds, so an upgrade never serves what an older release wrote.
 * `c6-compile-cache.test.ts` holds it to `package.json`.
 */
export const PACKAGE_VERSION = '0.1.0'

/**
 * A key-value store of evidence. `Prove.machine` and `Prove.fn` read it where
 * it is provided and prove as before where it is not;
 * `@doeixd/metakit/sql/stored` needs it. A key is
 * an `EvidenceKey`, which covers the definition's hash and the reader's
 * identity, so an entry is never served for a changed definition or reader.
 * `layerMemory` keeps it for a process, `layerFileSystem(directory)` across
 * runs (it needs Effect's `FileSystem` and `Path`), and `layer` over any
 * `KeyValueStore`. A store that fails to read or write is a defect, not a
 * miss; a value that does not decode is a miss and is written again.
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
  /** One file per key in `directory`, which it must not share with anything else. */
  static readonly layerFileSystem = (directory: string) =>
    Layer.provide(EvidenceStore.layer, KeyValueStore.layerFileSystem(directory))
}

const codecs = new WeakMap<Schema.Top, Schema.Codec<unknown, string>>() // state: one JSON codec per Schema a reader stores; keyed by the Schema's identity, so nothing collides

const jsonOf = <A>(schema: Schema.Codec<A, unknown>): Schema.Codec<A, string> => {
  let codec = codecs.get(schema)
  if (codec === undefined) {
    // cast: a stored Schema's decoded and encoded sides need no services.
    codec = Schema.fromJsonString(Schema.toCodecJson(schema)) as Schema.Codec<unknown, string>
    codecs.set(schema, codec)
  }
  // cast: the codec was built from `schema`, whose type is `A`.
  return codec as Schema.Codec<A, string>
}

/** What `store` holds under `key`, read as `schema`; a value that does not decode is not there. */
export const recall = <A>(
  store: KeyValueStore.KeyValueStore,
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
): Effect.Effect<Option.Option<A>> =>
  store.get(key).pipe(
    Effect.orDie,
    Effect.map(text =>
      text === undefined
        ? Option.none()
        : Option.getSuccess(Schema.decodeUnknownResult(jsonOf(schema))(text)),
    ),
  )

/** Keep `value` under `key`. */
export const keep = <A>(
  store: KeyValueStore.KeyValueStore,
  key: EvidenceKey,
  schema: Schema.Codec<A, unknown>,
  value: A,
): Effect.Effect<void> =>
  Schema.encodeEffect(jsonOf(schema))(value).pipe(
    Effect.orDie,
    Effect.flatMap(text => store.set(key, text)),
    Effect.orDie,
  )
