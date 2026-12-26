#!/usr/bin/env node
/**
 * Hardened zero-dependency Node CLI (`metakit`) over `@doeixd/metakit/tooling`
 * and `@doeixd/metakit/tooling/verify`.
 *
 * Commands: `context`, `obligations`, `verify`, `diff`.
 * Exit codes: `0` pass, `1` verification/refutation failure, `2` usage/path/load/infra error.
 */
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Cause, Effect, Exit, Fiber, Option } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import type { ReadinessTarget } from './languageReadiness.js'
import { PACKAGE_VERSION } from './packageVersion.js'
import * as Tooling from './tooling.js'
import {
  loadDefinitionsFromModule,
  makeNodeFsEvidenceLayer,
  readManifestFile,
  resolveContainedPath,
} from './toolingCliFs.js'
import { CliCommand, cliUsageText, parseArgv, type TargetName } from './toolingCliParse.js'
import { diffDirection, verify } from './toolingVerify.js'

/** I/O hooks for in-process CLI invocation and testing. */
interface CliIo {
  readonly cwd?: string
  readonly stdout?: (text: string) => void
  readonly stderr?: (text: string) => void
}

const toReadinessTarget = (name: TargetName): ReadinessTarget => {
  switch (name) {
    case 'portable':
      return { _tag: 'portable' }
    case 'js':
      return { _tag: 'js' }
    case 'sqlite':
      return { _tag: 'sql', dialect: 'sqlite' }
    case 'postgres':
      return { _tag: 'sql', dialect: 'postgres' }
    case 'z3':
      return { _tag: 'z3' }
  }
}

const wantsJsonFlag = (argv: ReadonlyArray<string>): boolean => {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!
    if (token === '--') break
    if (token === '--json' || token === '--format=json') return true
    if (token === '--format' && argv[i + 1] === 'json') return true
  }
  return false
}

// A secret, as the error or its detail, is printed through the one printer, which writes the marker.
const extractErrorInfo = (err: unknown): { readonly tag: string; readonly message: string } => {
  if (isEffectRedacted(err)) {
    return { tag: 'RedactedError', message: Tooling.safeJsonStringify(err, 0) }
  }
  if (typeof err === 'object' && err !== null) {
    const rec = err as Readonly<Record<string, unknown>>
    const tag =
      typeof rec['_tag'] === 'string' ? rec['_tag'] : err instanceof Error ? err.name : 'CliError'
    const rawDetail = rec['detail'] ?? rec['message']
    if (typeof rawDetail === 'string' && rawDetail.length > 0) {
      return { tag, message: rawDetail }
    }
    return {
      tag,
      message: Tooling.safeJsonStringify(isEffectRedacted(rawDetail) ? rawDetail : err, 0),
    }
  }
  return { tag: 'CliError', message: String(err) }
}

/** The line the CLI writes to stderr for a failure: text, or JSON where `--json` was asked. */
export const formatCliError = (err: unknown, json: boolean): string => {
  const { tag, message } = extractErrorInfo(err)
  if (json) {
    return Tooling.safeJsonStringify({ ok: false, error: { _tag: tag, message } })
  }
  return `error [${tag}]: ${message}`
}

const executeCommand = (
  command: CliCommand,
  cwd: string,
  writeOut: (text: string) => void,
): Effect.Effect<0 | 1, unknown> =>
  CliCommand.$match(command, {
    Help: ({ topic }) =>
      Effect.sync(() => {
        writeOut(cliUsageText(topic))
        return 0 as const
      }),

    Version: () =>
      Effect.sync(() => {
        writeOut(`metakit ${PACKAGE_VERSION}`)
        return 0 as const
      }),

    Context: ({ definition, entry, exportName, allowOutsideRoot, json }) =>
      Effect.gen(function* () {
        const realEntry = yield* resolveContainedPath(entry, cwd, {
          kind: 'entry',
          allowOutsideRoot,
        })
        const entries = yield* loadDefinitionsFromModule(realEntry, exportName)
        const index = yield* Tooling.makeIndex(entries)
        const id = yield* index.resolveId(definition)
        const report = yield* index.contextById(id)
        writeOut(Tooling.formatContext(report, { json }))
        return 0 as const
      }),

    Obligations: ({
      definition,
      entry,
      exportName,
      targets,
      evidenceDir,
      allowOutsideRoot,
      json,
    }) =>
      Effect.gen(function* () {
        const realEntry = yield* resolveContainedPath(entry, cwd, {
          kind: 'entry',
          allowOutsideRoot,
        })
        const realEvidenceDir = Option.isSome(evidenceDir)
          ? Option.some(
              yield* resolveContainedPath(evidenceDir.value, cwd, {
                kind: 'dir',
                allowOutsideRoot,
              }),
            )
          : Option.none<string>()
        const entries = yield* loadDefinitionsFromModule(realEntry, exportName)
        const index = yield* Tooling.makeIndex(entries)
        const resolvedId = Option.isSome(definition)
          ? Option.some(yield* index.resolveId(definition.value))
          : Option.none<string>()
        const readinessTargets = targets.map(toReadinessTarget)
        const obligationsEffect = index.obligations({
          ...(Option.isSome(resolvedId) ? { id: resolvedId.value } : {}),
          ...(readinessTargets.length > 0 ? { targets: readinessTargets } : {}),
        })
        const report = Option.isSome(realEvidenceDir)
          ? yield* obligationsEffect.pipe(
              Effect.provide(makeNodeFsEvidenceLayer(realEvidenceDir.value)),
            )
          : yield* obligationsEffect
        writeOut(Tooling.formatObligations(report, { json }))
        return 0 as const
      }),

    Verify: ({
      definition,
      entry,
      exportName,
      targets,
      timeoutMs,
      totalTimeoutMs,
      evidenceDir,
      strict,
      strictWalks,
      allowOutsideRoot,
      json,
    }) =>
      Effect.gen(function* () {
        const realEntry = yield* resolveContainedPath(entry, cwd, {
          kind: 'entry',
          allowOutsideRoot,
        })
        const realEvidenceDir = Option.isSome(evidenceDir)
          ? Option.some(
              yield* resolveContainedPath(evidenceDir.value, cwd, {
                kind: 'dir',
                allowOutsideRoot,
              }),
            )
          : Option.none<string>()

        const entries = yield* loadDefinitionsFromModule(realEntry, exportName)
        const index = yield* Tooling.makeIndex(entries)
        const resolvedId = Option.isSome(definition)
          ? Option.some(yield* index.resolveId(definition.value))
          : Option.none<string>()
        const readinessTargets = targets.map(toReadinessTarget)

        const verifyEffect = verify(index, {
          ...(Option.isSome(resolvedId) ? { id: resolvedId.value } : {}),
          ...(readinessTargets.length > 0 ? { targets: readinessTargets } : {}),
          timeoutMs,
          totalTimeoutMs,
          strict,
          strictWalks,
        })

        const report = Option.isSome(realEvidenceDir)
          ? yield* verifyEffect.pipe(Effect.provide(makeNodeFsEvidenceLayer(realEvidenceDir.value)))
          : yield* verifyEffect

        writeOut(Tooling.formatVerify(report, { json }))
        return report.exitCode
      }),

    Diff: ({
      before,
      after,
      exportName,
      prove,
      timeoutMs,
      totalTimeoutMs,
      allowOutsideRoot,
      json,
    }) =>
      Effect.gen(function* () {
        if (before.toLowerCase().endsWith('.json')) {
          const realBefore = yield* resolveContainedPath(before, cwd, {
            kind: 'manifest',
            allowOutsideRoot,
          })
          const realAfter = yield* resolveContainedPath(after, cwd, {
            kind: 'manifest',
            allowOutsideRoot,
          })
          const beforeManifest = yield* readManifestFile(realBefore)
          const afterManifest = yield* readManifestFile(realAfter)
          const diff = Tooling.semanticDiff(beforeManifest, afterManifest)
          writeOut(Tooling.formatDiff(diff, { json }))
          return 0 as const
        }

        const realBefore = yield* resolveContainedPath(before, cwd, {
          kind: 'entry',
          allowOutsideRoot,
        })
        const realAfter = yield* resolveContainedPath(after, cwd, {
          kind: 'entry',
          allowOutsideRoot,
        })
        const beforeEntries = yield* loadDefinitionsFromModule(realBefore, exportName)
        const afterEntries = yield* loadDefinitionsFromModule(realAfter, exportName)

        if (!prove) {
          const beforeManifest = yield* Tooling.manifest(beforeEntries)
          const afterManifest = yield* Tooling.manifest(afterEntries)
          const diff = Tooling.semanticDiff(beforeManifest, afterManifest)
          writeOut(Tooling.formatDiff(diff, { json }))
          return 0 as const
        }

        const report = yield* diffDirection(beforeEntries, afterEntries, {
          timeoutMs,
          totalTimeoutMs,
        })
        writeOut(Tooling.formatDiff(report, { json }))
        return 0 as const
      }),
  })

const buildCliEffect = (
  argv: ReadonlyArray<string>,
  io?: CliIo,
): Effect.Effect<0 | 1 | 2, never> => {
  const cwd = io?.cwd ?? process.cwd()
  const writeOut = io?.stdout ?? ((text: string) => process.stdout.write(`${text}\n`))
  const writeErr = io?.stderr ?? ((text: string) => process.stderr.write(`${text}\n`))
  const jsonOnError = wantsJsonFlag(argv)

  return parseArgv(argv).pipe(
    Effect.flatMap(command => executeCommand(command, cwd, writeOut)),
    Effect.catchCause(cause =>
      Effect.sync(() => {
        const failure = Cause.squash(cause)
        writeErr(formatCliError(failure, jsonOnError))
        return 2 as const
      }),
    ),
  )
}

/**
 * Run the `metakit` CLI in-process and resolve to its deterministic exit code:
 * `0` pass, `1` verification failure, `2` usage / path / load / infra error.
 */
export const runCli = (argv: ReadonlyArray<string>, io?: CliIo): Promise<0 | 1 | 2> =>
  Effect.runPromise(buildCliEffect(argv, io))

const runMain = async (): Promise<void> => {
  const fiber = Effect.runFork(buildCliEffect(process.argv.slice(2)))
  let interrupted = false
  const onSignal = (): void => {
    interrupted = true
    void Effect.runPromise(Fiber.interrupt(fiber))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  try {
    const exit = await Effect.runPromise(Fiber.await(fiber))
    if (Exit.isSuccess(exit)) {
      process.exitCode = exit.value
    } else {
      process.exitCode = interrupted ? 130 : 2
    }
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }
}

const isMainModule = (): boolean => {
  const arg1 = process.argv[1]
  if (arg1 === undefined) return false
  try {
    return realpathSync(arg1) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMainModule()) {
  void runMain()
}
