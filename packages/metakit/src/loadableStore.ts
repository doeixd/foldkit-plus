/**
 * Store bridging, callable deferred `Compile.*` wrappers, and store-backed
 * definition writing for `loadables()` (`vite.ts`). Keeps `vite.ts` focused on
 * Vite's plugin lifecycle while bridging the host plugin's `EvidenceStore`
 * across Vite's SSR evaluator boundary without importing MetaKit at runtime.
 */
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context, Effect, ManagedRuntime, Option, type Layer } from 'effect'
import type { KeyValueStore } from 'effect/persistence'
import type { EvidenceKey, EvidenceStore, OutputDigest, StoreTrust } from './artifact.js'
import {
  definitionModule,
  operatorEntry,
  operatorImport,
  type OperatorImport,
} from './loadableWrite.js'
import { EVALUATION_VERSION } from './evaluationVersion.js'
import { PACKAGE_VERSION } from './packageVersion.js'

/** Kind of export written by `loadables()`. */
export type LoadableKind = 'transition' | 'machine' | 'machineClient' | 'expr' | 'loadable'

/** Event emitted for each export resolved by `loadables()`. */
export interface LoadableEvent {
  readonly file: string
  readonly name: string
  readonly kind: LoadableKind
  readonly key: EvidenceKey
  readonly outputHash: OutputDigest
  readonly reused: boolean
}

/** Options for `loadables()` (`@doeixd/metakit/vite`). */
export interface LoadablesOptions {
  /**
   * Store for kept outputs:
   * - `string`: filesystem directory (hardened Windows-safe files, matching `EvidenceStore.layerFileSystem`)
   * - `Layer.Layer<EvidenceStore>`: caller-provided store (e.g. `EvidenceStore.layerMemory`)
   * - `false`: in-memory only for this plugin instance (no disk persistence)
   * - omitted: `join(resolvedConfig.cacheDir, 'metakit-evidence')` on disk
   */
  readonly store?: string | Layer.Layer<EvidenceStore> | false
  /** `'trust'` (default for local cache) or `'verify'` (re-lower and compare every hit). */
  readonly trust?: StoreTrust
  /** Optional per-export hook for build instrumentation and counted tests. */
  readonly onWrite?: (event: LoadableEvent) => void
}

/** One export of a `*.loadable.ts` module, as the page loads it. */
export interface Written {
  readonly name: string
  /** The definition's executable hash (`metakit/transition@7`, `metakit/machine@4` or `metakit/expr@4`). */
  readonly hash: Option.Option<string>
  /** The module that loads it (`definitionModule`), or the lowered step's ES module source. */
  readonly module: string
  /** `metakit/output@1` digest of `module` for early-cutoff invalidation. */
  readonly outputHash: OutputDigest
}

/** Plain async host-to-SSR store bridge avoiding cross-instance `Context.Service` mismatches. */
export interface StoreBridge {
  readonly get: (key: string) => Promise<string | undefined>
  readonly set: (key: string, value: string) => Promise<void>
  readonly dispose: () => Promise<void>
}

export type Load = (specifier: string) => Promise<Record<string, unknown>>

const EVIDENCE_KEY_RE = /^ev:sha256:([0-9a-f]{64})$/
const MAX_ENTRY_BYTES = 16 * 1024 * 1024
/**
 * Who writes a definition's module, in the key it is kept under. The release is part of it and
 * the codec version is: the module holds an encoded bundle and names the entry of each operator,
 * and either may move while the definition's hash stands still. So is the version of evaluation: what a
 * slot may hold and how a write stores an absence are read by its modules.
 */
const loadableWriter = (codecVersion: number) => ({
  id: '@doeixd/metakit/vite/loadable',
  version: `${PACKAGE_VERSION}+loadable@7+codec@${codecVersion}+evaluation@${EVALUATION_VERSION}`,
})
const deferredCompileKey = '@doeixd/metakit/DeferredCompile'
const deferredCompileId: unique symbol = Symbol.for(deferredCompileKey)

let tmpCounter = 0 // state: monotonic suffix so concurrent atomic writes in one tick never collide

const nextTmpSuffix = (): string => {
  tmpCounter = (tmpCounter + 1) % 1_000_000
  const pid = typeof process === 'object' && process !== null ? process.pid : 0
  return `${pid}.${tmpCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as NodeJS.ErrnoException).code === 'ENOENT'

const fileNameForKey = (key: string): string => {
  const match = EVIDENCE_KEY_RE.exec(key)
  if (match === null) {
    throw new Error(`invalid evidence key: expected ev:sha256:<64 lowercase hex> (got ${key})`)
  }
  return `ev-sha256-${match[1]!}.json`
}

const checkRegularFile = async (filePath: string): Promise<number | undefined> => {
  try {
    const info = await lstat(filePath)
    if (info.isSymbolicLink()) {
      throw new Error(`refusing symbolic link in evidence store: ${filePath}`)
    }
    if (!info.isFile()) {
      throw new Error(`refusing non-file entry in evidence store: ${filePath}`)
    }
    return info.size
  } catch (error) {
    if (isNotFound(error)) return undefined
    throw error
  }
}

const makeMemoryBridge = (): StoreBridge => {
  const map = new Map<string, string>()
  return {
    get: async key => map.get(key),
    set: async (key, value) => {
      map.set(key, value)
    },
    dispose: async () => {},
  }
}

const makeFileSystemBridge = (directory: string): StoreBridge => {
  let ensured: Promise<void> | undefined
  const ensureDir = (): Promise<void> =>
    (ensured ??= mkdir(directory, { recursive: true }).then(() => undefined))

  return {
    get: async key => {
      const filePath = join(directory, fileNameForKey(key))
      const size = await checkRegularFile(filePath)
      if (size === undefined) return undefined
      if (size > MAX_ENTRY_BYTES) {
        throw new Error(`evidence entry exceeds ${MAX_ENTRY_BYTES} byte limit: ${key}`)
      }
      try {
        return await readFile(filePath, 'utf8')
      } catch (error) {
        if (isNotFound(error)) return undefined
        throw error
      }
    },
    set: async (key, value) => {
      const name = fileNameForKey(key)
      if (Buffer.byteLength(value, 'utf8') > MAX_ENTRY_BYTES) {
        throw new Error(`evidence entry exceeds ${MAX_ENTRY_BYTES} byte limit: ${key}`)
      }
      await ensureDir()
      const filePath = join(directory, name)
      await checkRegularFile(filePath)
      const tmpPath = join(directory, `${name}.${nextTmpSuffix()}.tmp`)
      try {
        await writeFile(tmpPath, value, { encoding: 'utf8', flag: 'wx' })
        await rename(tmpPath, filePath)
      } catch (error) {
        await unlink(tmpPath).catch(() => undefined)
        throw error
      }
    },
    dispose: async () => {},
  }
}

/** Local tag matching `Artifact.EvidenceStore` by its global Effect service id without importing MetaKit. */
class HostEvidenceStore extends Context.Service<HostEvidenceStore, KeyValueStore.KeyValueStore>()(
  '@doeixd/metakit/EvidenceStore',
) {}

const makeLayerBridge = (layer: Layer.Layer<EvidenceStore>): StoreBridge => {
  // cast: `HostEvidenceStore` shares `@doeixd/metakit/EvidenceStore` with `Artifact.EvidenceStore`.
  const runtime = ManagedRuntime.make(layer as unknown as Layer.Layer<HostEvidenceStore>)
  return {
    get: key =>
      runtime.runPromise(
        Effect.flatMap(Effect.service(HostEvidenceStore), store => store.get(key)),
      ),
    set: (key, value) =>
      runtime.runPromise(
        Effect.flatMap(Effect.service(HostEvidenceStore), store => store.set(key, value)),
      ),
    dispose: () => runtime.dispose(),
  }
}

/** Resolve `LoadablesOptions.store` once in the host plugin into a plain async bridge. */
export const openStoreBridge = (
  store: LoadablesOptions['store'],
  defaultDir: string,
): StoreBridge => {
  if (store === false) return makeMemoryBridge()
  if (store === undefined) return makeFileSystemBridge(defaultDir)
  if (typeof store === 'string') return makeFileSystemBridge(store)
  return makeLayerBridge(store)
}

/**
 * Virtual wrapper for `@doeixd/metakit/compile` inside Vite's SSR evaluator:
 * defers lowering of `transition`, `machine`, `machineClient` and `expr` so
 * store hits lower nothing, while returning callable functions that realize on
 * demand if invoked or passed to `Compile.isCompiled` / `Compile.source`.
 */
export const compileWrapperSource = (target: string): string =>
  [
    `import * as __compile from ${JSON.stringify(target)}`,
    `export * from ${JSON.stringify(target)}`,
    `const __deferredKey = Symbol.for(${JSON.stringify(deferredCompileKey)})`,
    `const __realize = (fn) => {`,
    `  const desc = fn[__deferredKey]`,
    `  if (desc.realized === undefined) desc.realized = __compile[desc.kind](desc.definition, desc.options)`,
    `  return desc.realized`,
    `}`,
    `const __defer = (kind) => (definition, options) => {`,
    `  const desc = { kind, definition, options, realized: undefined }`,
    `  const wrapper = (...args) => __realize(wrapper)(...args)`,
    `  return Object.assign(wrapper, { [__deferredKey]: desc })`,
    `}`,
    `export const transition = __defer('transition')`,
    `export const machine = __defer('machine')`,
    `export const machineClient = __defer('machineClient')`,
    `export const expr = __defer('expr')`,
    `export const isCompiled = (value) => (typeof value === 'function' && __deferredKey in value) || __compile.isCompiled(value)`,
    `export const source = (value) => __compile.source(typeof value === 'function' && __deferredKey in value ? __realize(value) : value)`,
    '',
  ].join('\n')

type CompiledKind = 'transition' | 'machine' | 'machineClient' | 'expr'

interface DeferredCompile {
  readonly kind: CompiledKind
  readonly definition: unknown
  readonly options: { readonly front?: unknown } | undefined
}

const isDeferredCompile = (value: unknown): value is DeferredCompile =>
  typeof value === 'object' &&
  value !== null &&
  'kind' in value &&
  'definition' in value &&
  (value.kind === 'transition' ||
    value.kind === 'machine' ||
    value.kind === 'machineClient' ||
    value.kind === 'expr')

/**
 * Evaluate `file` inside Vite's SSR server and resolve every export through the
 * bridged `EvidenceStore`, lowering only on store misses.
 */
export const writeDefinitions = async (params: {
  readonly file: string
  readonly shown: string
  readonly load: Load
  readonly bridge: StoreBridge
  readonly trust?: StoreTrust | undefined
  readonly onWrite?: ((event: LoadableEvent) => void) | undefined
}): Promise<ReadonlyArray<Written>> => {
  const { file, shown, load, bridge, trust, onWrite } = params
  // cast: modules loaded through Vite's SSR server are untyped; each is the published entry named.
  const { Effect, Layer, Result, Schema } = (await load('effect')) as typeof import('effect')
  const { KeyValueStore } = (await load(
    'effect/persistence',
  )) as typeof import('effect/persistence')
  const Artifact = (await load('@doeixd/metakit/artifact')) as typeof import('./artifact.js')
  const Language = (await load('@doeixd/metakit/language')) as typeof import('./language.js')
  const Transition = (await load('@doeixd/metakit/transition')) as typeof import('./transition.js')
  const Compile = (await load('@doeixd/metakit/compile')) as typeof import('./compile.js')
  const CompileStored = (await load(
    '@doeixd/metakit/compile/stored',
  )) as typeof import('./compileStored.js')

  const storeError = (method: string, key: string, cause: unknown) =>
    new KeyValueStore.KeyValueStoreError({
      method,
      key,
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    })

  const evaluatorStore = Layer.succeed(
    Artifact.EvidenceStore,
    KeyValueStore.makeStringOnly({
      get: key =>
        Effect.tryPromise({
          try: () => bridge.get(key),
          catch: cause => storeError('get', key, cause),
        }),
      set: (key, value) =>
        Effect.tryPromise({
          try: () => bridge.set(key, value),
          catch: cause => storeError('set', key, cause),
        }),
      remove: () => Effect.void,
      clear: Effect.void,
      size: Effect.succeed(0),
      keys: Effect.succeed([]),
    }),
  )

  const definitions = await load(file)
  const entries = new Map<string, Promise<Record<string, unknown>>>()
  const importOf = async (id: string): Promise<OperatorImport> => {
    const found = await Option.match(operatorEntry(id), {
      onNone: async () => Option.none<OperatorImport>(),
      onSome: async from => {
        const entry = entries.get(from) ?? load(from)
        entries.set(from, entry)
        return operatorImport(id, from, await entry)
      },
    })
    return Option.getOrThrowWith(
      found,
      () =>
        new Error(
          `${shown}: a definition calls ${id}, which no operator entry of MetaKit exports; a page loads MetaKit's own operators only`,
        ),
    )
  }

  const written: Array<Written> = []
  for (const [name, value] of Object.entries(definitions)) {
    const deferred: unknown =
      typeof value === 'function' ? Reflect.get(value, deferredCompileId) : undefined
    if (isDeferredCompile(deferred)) {
      const storedOptions = {
        ...(deferred.options ?? {}),
        ...(trust !== undefined ? { trust } : {}),
      }
      const resolved = await Effect.runPromise(
        Effect.result(
          Effect.gen(function* () {
            switch (deferred.kind) {
              case 'transition': {
                // cast: `Compile.transition` accepted this definition as a `Transition`.
                const def = deferred.definition as never
                const { executable } = yield* Artifact.transitionHashes(def)
                const kept = yield* CompileStored.transition(def, storedOptions as never)
                return { hash: String(executable), kept }
              }
              case 'machine': {
                // cast: `Compile.machine` accepted this definition as a `Machine`.
                const def = deferred.definition as never
                const { executable } = yield* Artifact.machineHashes(def)
                const kept = yield* CompileStored.machine(def, storedOptions as never)
                return { hash: String(executable), kept }
              }
              case 'machineClient': {
                // cast: `Compile.machineClient` accepted this definition as a `Machine`.
                const def = deferred.definition as never
                const { executable } = yield* Artifact.machineHashes(def)
                const kept = yield* CompileStored.machineClient(def, storedOptions as never)
                return { hash: String(executable), kept }
              }
              case 'expr': {
                // cast: `Compile.expr` accepted this definition as an `Expr`.
                const def = deferred.definition as never
                const digest = yield* Artifact.fingerprint(def)
                const kept = yield* CompileStored.expr(def, storedOptions as never)
                return { hash: String(digest), kept }
              }
            }
          }).pipe(Effect.provide(evaluatorStore)),
        ),
      )
      if (Result.isFailure(resolved)) {
        const error = resolved.failure
        if (error instanceof Artifact.EvidenceMismatchError) throw error
        throw new Error(`${shown}: ${name} could not be lowered (${error._tag}: ${error.message})`)
      }
      const { hash, kept } = resolved.success
      onWrite?.({
        file,
        name,
        kind: deferred.kind,
        key: kept.key,
        outputHash: kept.outputHash,
        reused: kept.reused,
      })
      written.push({
        name,
        hash: Option.some(hash),
        module: kept.value,
        outputHash: kept.outputHash,
      })
      continue
    }

    if (Compile.isCompiled(value)) {
      const mod = Compile.source(value)
      const outputHash = await Effect.runPromise(Artifact.outputDigest(Schema.String, mod))
      written.push({ name, hash: Option.none(), module: mod, outputHash })
      continue
    }

    if (!Transition.isTransition(value)) {
      throw new Error(
        `${shown}: ${name} is neither a transition nor a step Compile made. A .loadable module exports those only, since a page gets each in its place; move the rest to a module of its own`,
      )
    }

    const resolved = await Effect.runPromise(
      Effect.result(
        Effect.gen(function* () {
          const { executable } = yield* Artifact.transitionHashes(value)
          const key = Option.getOrThrow(
            yield* Artifact.evidenceKey({
              fingerprint: executable,
              reader: loadableWriter(Artifact.CODEC_VERSION),
              profile: Language.safeIntK3.id,
            }),
          )
          const kept = yield* Artifact.resolveKept({
            key,
            schema: Schema.String,
            ...(trust !== undefined ? { trust } : {}),
            compute: Effect.gen(function* () {
              const loadable = yield* Artifact.encodeLoadable(value, {
                profile: Language.safeIntK3,
              })
              const operators = yield* Effect.promise(async () => {
                const list: Array<OperatorImport> = []
                for (const id of Artifact.requiredOperators(loadable.bundle)) {
                  list.push(await importOf(id))
                }
                return list
              })
              return definitionModule(loadable, operators)
            }),
          })
          return { hash: String(executable), kept }
        }).pipe(Effect.provide(evaluatorStore)),
      ),
    )
    if (Result.isFailure(resolved)) {
      const error = resolved.failure
      if (error instanceof Artifact.EvidenceMismatchError) throw error
      const why =
        error instanceof Artifact.BundleRefusedError
          ? error.refusals.map(({ at, detail }) => `${at}: ${detail}`).join('; ')
          : `${error._tag}: ${error.message}`
      throw new Error(
        `${shown}: ${name} cannot be loaded on a page, since it is outside the bundle profile ${Language.safeIntK3.id} (${why})`,
      )
    }
    const { hash, kept } = resolved.success
    onWrite?.({
      file,
      name,
      kind: 'loadable',
      key: kept.key,
      outputHash: kept.outputHash,
      reused: kept.reused,
    })
    written.push({
      name,
      hash: Option.some(hash),
      module: kept.value,
      outputHash: kept.outputHash,
    })
  }
  return written
}
