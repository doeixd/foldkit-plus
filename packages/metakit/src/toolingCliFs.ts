/**
 * Node-only filesystem, path-containment, hardened manifest decoding, module
 * loading, and zero-dependency `KeyValueStore` evidence-directory adapter for
 * the `metakit` CLI.
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Layer, Option } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { EvidenceStore } from './evidenceStore.js'
import { isRef } from './kitRef.js'
import { CliUsageError, validateRawPath } from './toolingCliParse.js'
import type { DefinitionEntry } from './toolingDefinitions.js'
import { decodeManifest, type ManifestDecodeError } from './toolingDiff.js'
import type { Manifest } from './toolingManifest.js'

/** Allowlisted entry module extensions that may be passed to dynamic `import()`. */
export const ALLOWED_ENTRY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
])

/** Maximum allowed manifest or evidence file size in bytes (16 MiB). */
export const MAX_FILE_BYTES = 16 * 1024 * 1024

/** Maximum allowed JSON nesting depth before `JSON.parse`. */
export const MAX_JSON_DEPTH = 64

const EVIDENCE_KEY_RE = /^ev:sha256:([0-9a-f]{64})$/
const ENTRY_FILE_RE = /^ev-sha256-([0-9a-f]{64})\.json$/
const FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

let tmpCounter = 0 // state: monotonic suffix so concurrent atomic writes in one tick never collide

const nextTmpSuffix = (): string => {
  tmpCounter = (tmpCounter + 1) % 1_000_000
  return `${process.pid}.${tmpCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const isErrCode = (err: unknown, code: string): boolean =>
  typeof err === 'object' &&
  err !== null &&
  'code' in err &&
  (err as { readonly code?: unknown }).code === code

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const usageError = (detail: string): CliUsageError => new CliUsageError({ detail })

const isOutsideRoot = (realRoot: string, realTarget: string): boolean => {
  const rel = path.relative(realRoot, realTarget)
  return (
    rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../') || path.isAbsolute(rel)
  )
}

const checkExtension = (filePath: string, kind: 'entry' | 'manifest'): string | undefined => {
  const ext = path.extname(filePath).toLowerCase()
  if (kind === 'manifest') {
    return ext === '.json' ? undefined : `manifest path "${filePath}" must have a .json extension`
  }
  return ALLOWED_ENTRY_EXTENSIONS.has(ext)
    ? undefined
    : `entry path "${filePath}" has unsupported extension "${ext || '(none)'}" (allowed: ${[...ALLOWED_ENTRY_EXTENSIONS].join(', ')})`
}

const resolveNearestDirRealpath = async (
  candidate: string,
): Promise<{ readonly realTarget: string; readonly existed: boolean }> => {
  const remaining: Array<string> = []
  let current = candidate
  while (true) {
    try {
      const real = await fs.realpath(current)
      return {
        realTarget: remaining.length === 0 ? real : path.join(real, ...remaining.reverse()),
        existed: remaining.length === 0,
      }
    } catch (err) {
      if (!isErrCode(err, 'ENOENT')) throw err
      try {
        const lst = await fs.lstat(current)
        if (lst.isSymbolicLink()) {
          throw new Error(`refusing dangling symbolic link "${current}"`)
        }
      } catch (lstatErr) {
        if (!isErrCode(lstatErr, 'ENOENT')) throw lstatErr
      }
      const parent = path.dirname(current)
      if (parent === current) throw err
      remaining.push(path.basename(current))
      current = parent
    }
  }
}

/**
 * Resolve and validate a CLI path against `root` (`process.cwd()`):
 * - validates raw path (no control chars, UNC paths, or URI schemes)
 * - checks allowlisted file extensions (on both logical and `realpath` targets)
 * - resolves symlinks via `lstat`/`realpath`
 * - enforces `path.relative(realRoot, realTarget)` containment unless `allowOutsideRoot` is set.
 */
export const resolveContainedPath = (
  raw: string,
  root: string,
  options: {
    readonly kind: 'entry' | 'manifest' | 'dir'
    readonly allowOutsideRoot: boolean
  },
): Effect.Effect<string, CliUsageError> =>
  Effect.gen(function* () {
    const validated = yield* validateRawPath(raw, options.kind)

    return yield* Effect.tryPromise({
      try: async () => {
        const realRoot = await fs.realpath(root)
        const candidate = path.resolve(realRoot, validated)

        if (options.kind === 'dir') {
          const { realTarget, existed } = await resolveNearestDirRealpath(candidate)
          if (existed) {
            const st = await fs.stat(realTarget)
            if (!st.isDirectory()) {
              throw new Error(`evidence-dir "${raw}" exists and is not a directory`)
            }
          }
          if (!options.allowOutsideRoot && isOutsideRoot(realRoot, realTarget)) {
            throw new Error(
              `evidence-dir "${raw}" resolves outside workspace root (pass --allow-outside-root to override)`,
            )
          }
          return realTarget
        }

        const candidateExtErr = checkExtension(candidate, options.kind)
        if (candidateExtErr !== undefined) throw new Error(candidateExtErr)

        // Probe lstat before realpath so broken symlinks report a clear error.
        await fs.lstat(candidate)
        const realTarget = await fs.realpath(candidate)

        const realExtErr = checkExtension(realTarget, options.kind)
        if (realExtErr !== undefined) throw new Error(realExtErr)

        const st = await fs.stat(realTarget)
        if (!st.isFile()) {
          throw new Error(`${options.kind} path "${raw}" is not a regular file`)
        }
        if (!options.allowOutsideRoot && isOutsideRoot(realRoot, realTarget)) {
          throw new Error(
            `${options.kind} path "${raw}" resolves outside workspace root (pass --allow-outside-root to override)`,
          )
        }
        return realTarget
      },
      catch: err => usageError(errMessage(err)),
    })
  })

/**
 * Linear single-pass JSON nesting-depth scanner (outside string literals).
 * Rejects payloads nested deeper than `maxDepth` before `JSON.parse` runs.
 */
export const scanJsonDepth = (
  text: string,
  maxDepth: number = MAX_JSON_DEPTH,
): Effect.Effect<void, CliUsageError> => {
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === 92 /* \ */) {
        escaped = true
      } else if (ch === 34 /* " */) {
        inString = false
      }
      continue
    }
    if (ch === 34 /* " */) {
      inString = true
      continue
    }
    if (ch === 123 /* { */ || ch === 91 /* [ */) {
      depth++
      if (depth > maxDepth) {
        return Effect.fail(usageError(`manifest JSON exceeds maximum nesting depth (${maxDepth})`))
      }
    } else if (ch === 125 /* } */ || ch === 93 /* ] */) {
      if (depth > 0) depth--
    }
  }
  return Effect.void
}

/**
 * Parse untrusted JSON with a pre-parse depth scan (`<= 64`) and a reviver that
 * rejects `__proto__`, `constructor`, and `prototype` keys at every level.
 */
export const parseSafeJson = (text: string): Effect.Effect<unknown, CliUsageError> =>
  Effect.gen(function* () {
    yield* scanJsonDepth(text, MAX_JSON_DEPTH)
    return yield* Effect.try({
      try: () =>
        JSON.parse(text, (key, value: unknown) => {
          if (FORBIDDEN_JSON_KEYS.has(key)) {
            throw new Error(`forbidden JSON key "${key}"`)
          }
          return value
        }),
      catch: err => usageError(`invalid JSON: ${errMessage(err)}`),
    })
  })

const readRegularFileCapped = async (filePath: string, maxBytes: number): Promise<string> => {
  const fh = await fs.open(filePath, 'r')
  try {
    const st = await fh.stat()
    if (!st.isFile()) {
      throw new Error(`refusing non-file "${filePath}"`)
    }
    if (st.size > maxBytes) {
      throw new Error(`file exceeds ${maxBytes} byte limit`)
    }
    const cap = maxBytes + 1
    const chunks: Array<Buffer> = []
    let total = 0
    const chunkSize = 64 * 1024
    while (total < cap) {
      const toRead = Math.min(chunkSize, cap - total)
      const buf = Buffer.allocUnsafe(toRead)
      const { bytesRead } = await fh.read(buf, 0, toRead, null)
      if (bytesRead === 0) break
      chunks.push(bytesRead === toRead ? buf : buf.subarray(0, bytesRead))
      total += bytesRead
      if (total > maxBytes) {
        throw new Error(`file exceeds ${maxBytes} byte limit`)
      }
    }
    return Buffer.concat(chunks, total).toString('utf8')
  } finally {
    await fh.close()
  }
}

/**
 * Hardened untrusted manifest file reader:
 * - opens via `fs.open` + `fh.stat().isFile()` + hard `16 MiB + 1` byte read cap
 * - scans JSON nesting depth `<= 64`
 * - rejects `__proto__`, `constructor`, and `prototype` keys
 * - validates strict `metakit/manifest@2` Schema and referential integrity via `decodeManifest`.
 */
export const readManifestFile = (
  filePath: string,
): Effect.Effect<Manifest, CliUsageError | ManifestDecodeError> =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      try: () => readRegularFileCapped(filePath, MAX_FILE_BYTES),
      catch: err => usageError(`failed to read manifest "${filePath}": ${errMessage(err)}`),
    })
    const parsed = yield* parseSafeJson(text)
    return yield* decodeManifest(parsed)
  })

const isDefinitionEntry = (value: unknown): value is DefinitionEntry => {
  if (typeof value !== 'object' || value === null) return false
  const rec = value as Readonly<Record<string, unknown>>
  return typeof rec['_tag'] === 'string' && typeof rec['id'] === 'string' && isRef(rec['ref'])
}

/**
 * Dynamically import a validated local entry module and extract its
 * `ReadonlyArray<DefinitionEntry>` export (`exportName`, or `definitions` / `default`).
 */
export const loadDefinitionsFromModule = (
  realTarget: string,
  exportName: Option.Option<string>,
): Effect.Effect<ReadonlyArray<DefinitionEntry>, CliUsageError> =>
  Effect.tryPromise({
    try: async () => {
      const mod = (await import(pathToFileURL(realTarget).href)) as Readonly<
        Record<string, unknown>
      >
      const selected: unknown = Option.isSome(exportName)
        ? mod[exportName.value]
        : (mod['definitions'] ?? mod['default'])

      if (selected === undefined) {
        const expected = Option.isSome(exportName)
          ? `named export "${exportName.value}"`
          : 'export "definitions" or "default"'
        throw new Error(`entry module "${realTarget}" is missing ${expected}`)
      }
      if (!Array.isArray(selected) || !selected.every(isDefinitionEntry)) {
        throw new Error(
          `entry module "${realTarget}" export must be an array of Tooling.Definition entries`,
        )
      }
      return selected
    },
    catch: err => usageError(`failed to load entry module: ${errMessage(err)}`),
  })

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

const evidenceFileName = (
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

const inspectEvidenceEntry = (
  filePath: string,
  method: string,
  key: string,
): Effect.Effect<Option.Option<number>, KeyValueStore.KeyValueStoreError> =>
  Effect.tryPromise({
    try: async () => {
      try {
        const st = await fs.lstat(filePath)
        if (st.isSymbolicLink()) {
          throw storeError(method, 'refusing symbolic link in evidence store', key)
        }
        if (!st.isFile()) {
          throw storeError(method, 'refusing non-file entry in evidence store', key)
        }
        return Option.some(st.size)
      } catch (err) {
        if (isErrCode(err, 'ENOENT')) return Option.none<number>()
        throw err
      }
    },
    catch: err =>
      err instanceof KeyValueStore.KeyValueStoreError
        ? err
        : storeError(method, errMessage(err), key, err),
  })

const makeNodeFsKeyValueStore = (
  directory: string,
): Effect.Effect<KeyValueStore.KeyValueStore, KeyValueStore.KeyValueStoreError> =>
  Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => fs.mkdir(directory, { recursive: true }),
      catch: err => storeError('init', errMessage(err), undefined, err),
    })

    const readEntryNames = (method: string) =>
      Effect.tryPromise({
        try: async () => {
          const names = await fs.readdir(directory)
          return names.flatMap(name => {
            const m = ENTRY_FILE_RE.exec(name)
            return m === null ? [] : [{ name, key: `ev:sha256:${m[1]!}` }]
          })
        },
        catch: err => storeError(method, errMessage(err), undefined, err),
      })

    const keys = readEntryNames('keys').pipe(Effect.map(list => list.map(e => e.key)))

    return KeyValueStore.makeStringOnly({
      get: key =>
        Effect.gen(function* () {
          const name = yield* evidenceFileName(key, 'get')
          const filePath = path.join(directory, name)
          const size = yield* inspectEvidenceEntry(filePath, 'get', key)
          if (Option.isNone(size)) return undefined
          if (size.value > MAX_FILE_BYTES) {
            return yield* Effect.fail(
              storeError('get', `evidence entry exceeds ${MAX_FILE_BYTES} byte limit`, key),
            )
          }
          return yield* Effect.tryPromise({
            try: async () => {
              try {
                return await readRegularFileCapped(filePath, MAX_FILE_BYTES)
              } catch (err) {
                if (isErrCode(err, 'ENOENT')) return undefined
                throw err
              }
            },
            catch: err => storeError('get', errMessage(err), key, err),
          })
        }),

      set: (key, value) =>
        Effect.gen(function* () {
          const name = yield* evidenceFileName(key, 'set')
          if (Buffer.byteLength(value, 'utf8') > MAX_FILE_BYTES) {
            return yield* Effect.fail(
              storeError('set', `evidence entry exceeds ${MAX_FILE_BYTES} byte limit`, key),
            )
          }
          const filePath = path.join(directory, name)
          yield* inspectEvidenceEntry(filePath, 'set', key)
          const tmpPath = path.join(directory, `${name}.${nextTmpSuffix()}.tmp`)
          yield* Effect.tryPromise({
            try: async () => {
              try {
                await fs.writeFile(tmpPath, value, { encoding: 'utf8', flag: 'wx' })
                await fs.rename(tmpPath, filePath)
              } catch (err) {
                await fs.unlink(tmpPath).catch(() => undefined)
                throw err
              }
            },
            catch: err => storeError('set', errMessage(err), key, err),
          })
        }),

      remove: key =>
        Effect.gen(function* () {
          const name = yield* evidenceFileName(key, 'remove')
          const filePath = path.join(directory, name)
          const size = yield* inspectEvidenceEntry(filePath, 'remove', key)
          if (Option.isNone(size)) return
          yield* Effect.tryPromise({
            try: async () => {
              try {
                await fs.unlink(filePath)
              } catch (err) {
                if (!isErrCode(err, 'ENOENT')) throw err
              }
            },
            catch: err => storeError('remove', errMessage(err), key, err),
          })
        }),

      has: key =>
        Effect.gen(function* () {
          const name = yield* evidenceFileName(key, 'has')
          const filePath = path.join(directory, name)
          const size = yield* inspectEvidenceEntry(filePath, 'has', key)
          return Option.isSome(size)
        }),

      clear: Effect.gen(function* () {
        const entries = yield* readEntryNames('clear')
        for (const entry of entries) {
          yield* Effect.tryPromise({
            try: async () => {
              try {
                await fs.unlink(path.join(directory, entry.name))
              } catch (err) {
                if (!isErrCode(err, 'ENOENT')) throw err
              }
            },
            catch: err => storeError('clear', errMessage(err), entry.key, err),
          })
        }
      }),

      size: keys.pipe(Effect.map(list => list.length)),

      keys,
    })
  })

/**
 * Zero-dependency Node `EvidenceStore` layer backed by `node:fs/promises`:
 * enforces `ev-sha256-<64-hex>.json` allowlist, `lstat` symlink refusal,
 * 16 MiB cap, and atomic `wx` temp-file + `rename` writes.
 */
export const makeNodeFsEvidenceLayer = (
  directory: string,
): Layer.Layer<EvidenceStore, KeyValueStore.KeyValueStoreError> =>
  Layer.provide(
    EvidenceStore.layer,
    Layer.effect(KeyValueStore.KeyValueStore, makeNodeFsKeyValueStore(directory)),
  )
