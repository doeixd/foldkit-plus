/**
 * Pure, Node-free argument parser for the `metakit` CLI.
 *
 * Parses `context`, `obligations`, `verify`, and `diff` subcommands, enforces
 * timeout bounds (`1 <= ms <= 3_600_000`, `timeoutMs <= totalTimeoutMs`),
 * refuses mixed `.json` / module `diff` inputs, and rejects control characters,
 * UNC paths, and URI schemes (other than single-letter Windows drive prefixes).
 */
import { Data, Effect, Option, Schema } from 'effect'

/** CLI argument, path-validation, or invocation error (maps to exit code 2). */
export class CliUsageError extends Schema.TaggedError<CliUsageError>()('CliUsageError', {
  detail: Schema.String,
}) {}

/** Named readiness targets accepted by `--target`. */
export type TargetName = 'portable' | 'js' | 'sqlite' | 'postgres' | 'z3'

/** Output formats accepted by `--format`. */
export type CliFormat = 'text' | 'json'

/** Default entry module path when `--entry` is omitted. */
export const DEFAULT_ENTRY = './metakit.definitions.ts'

/** Default per-proof timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000

/** Default total wall-clock timeout in milliseconds. */
export const DEFAULT_TOTAL_TIMEOUT_MS = 60_000

/** Minimum permitted timeout value in milliseconds. */
export const MIN_TIMEOUT_MS = 1

/** Maximum permitted timeout value in milliseconds (1 hour). */
export const MAX_TIMEOUT_MS = 3_600_000

/** Parsed CLI command ready for execution by `toolingCli.ts`. */
export type CliCommand = Data.TaggedEnum<{
  readonly Context: {
    readonly definition: string
    readonly entry: string
    readonly exportName: Option.Option<string>
    readonly allowOutsideRoot: boolean
    readonly json: boolean
  }
  readonly Obligations: {
    readonly definition: Option.Option<string>
    readonly entry: string
    readonly exportName: Option.Option<string>
    readonly targets: ReadonlyArray<TargetName>
    readonly evidenceDir: Option.Option<string>
    readonly allowOutsideRoot: boolean
    readonly json: boolean
  }
  readonly Verify: {
    readonly definition: Option.Option<string>
    readonly entry: string
    readonly exportName: Option.Option<string>
    readonly targets: ReadonlyArray<TargetName>
    readonly timeoutMs: number
    readonly totalTimeoutMs: number
    readonly evidenceDir: Option.Option<string>
    readonly strict: boolean
    readonly strictWalks: boolean
    readonly allowOutsideRoot: boolean
    readonly json: boolean
  }
  readonly Diff: {
    readonly before: string
    readonly after: string
    readonly exportName: Option.Option<string>
    readonly prove: boolean
    readonly timeoutMs: number
    readonly totalTimeoutMs: number
    readonly allowOutsideRoot: boolean
    readonly json: boolean
  }
  readonly Help: {
    readonly topic: Option.Option<string>
  }
  readonly Version: {}
}>
export const CliCommand = /* @__PURE__ */ Data.taggedEnum<CliCommand>()

const VALID_TARGETS: ReadonlySet<string> = new Set<TargetName>([
  'portable',
  'js',
  'sqlite',
  'postgres',
  'z3',
])

const CONTROL_CHAR_RE = /[\0-\x1f]/
const UNC_PATH_RE = /^(?:\\\\|\/\/)/
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/
const POSITIVE_INT_RE = /^\d+$/

const usageFail = (detail: string): Effect.Effect<never, CliUsageError> =>
  Effect.fail(new CliUsageError({ detail }))

/**
 * Validate a raw path string before touching the filesystem:
 * rejects empty strings, ASCII control characters, UNC network paths, and any
 * URI scheme other than a single-letter Windows drive prefix (`C:\...`, `C:/...`).
 */
export const validateRawPath = (
  raw: string,
  label: string,
): Effect.Effect<string, CliUsageError> => {
  if (raw.length === 0) return usageFail(`${label} path must not be empty`)
  if (CONTROL_CHAR_RE.test(raw)) {
    return usageFail(`${label} path must not contain control characters`)
  }
  if (UNC_PATH_RE.test(raw)) {
    return usageFail(`${label} path must not be a UNC network path`)
  }
  if (URI_SCHEME_RE.test(raw) && !WINDOWS_DRIVE_RE.test(raw)) {
    return usageFail(`${label} path must not use a URI scheme`)
  }
  return Effect.succeed(raw)
}

const parseTimeoutMs = (raw: string, flag: string): Effect.Effect<number, CliUsageError> => {
  if (!POSITIVE_INT_RE.test(raw)) {
    return usageFail(
      `${flag} must be a positive integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
    )
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    return usageFail(`${flag} must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS} ms`)
  }
  return Effect.succeed(value)
}

const parseTarget = (raw: string): Effect.Effect<TargetName, CliUsageError> =>
  VALID_TARGETS.has(raw)
    ? Effect.succeed(raw as TargetName)
    : usageFail(`unknown --target "${raw}" (expected one of: portable, js, sqlite, postgres, z3)`)

const parseFormat = (raw: string): Effect.Effect<boolean, CliUsageError> => {
  if (raw === 'json') return Effect.succeed(true)
  if (raw === 'text') return Effect.succeed(false)
  return usageFail(`unknown --format "${raw}" (expected "text" or "json")`)
}

interface ParsedTokens {
  readonly flags: ReadonlyArray<readonly [name: string, value: Option.Option<string>]>
  readonly positionals: ReadonlyArray<string>
}

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--entry',
  '--export',
  '--before',
  '--after',
  '--format',
  '--target',
  '--timeout',
  '--total-timeout',
  '--evidence-dir',
])

const BOOL_FLAGS: ReadonlySet<string> = new Set([
  '--json',
  '--strict',
  '--no-strict',
  '--strict-walks',
  '--prove',
  '--no-prove',
  '--allow-outside-root',
  '--help',
  '-h',
  '--version',
  '-v',
])

const tokenize = (args: ReadonlyArray<string>): Effect.Effect<ParsedTokens, CliUsageError> =>
  Effect.gen(function* () {
    const flags: Array<readonly [string, Option.Option<string>]> = []
    const positionals: Array<string> = []
    let afterDashDash = false

    for (let i = 0; i < args.length; i++) {
      const token = args[i]!
      if (afterDashDash) {
        positionals.push(token)
        continue
      }
      if (token === '--') {
        afterDashDash = true
        continue
      }
      if (!token.startsWith('-') || token === '-') {
        positionals.push(token)
        continue
      }
      const eqIdx = token.indexOf('=')
      if (eqIdx !== -1) {
        const name = token.slice(0, eqIdx)
        const val = token.slice(eqIdx + 1)
        if (!VALUE_FLAGS.has(name)) {
          return yield* usageFail(`flag "${name}" does not take a value or is unknown`)
        }
        flags.push([name, Option.some(val)])
        continue
      }
      if (BOOL_FLAGS.has(token)) {
        flags.push([token, Option.none()])
        continue
      }
      if (VALUE_FLAGS.has(token)) {
        const next = args[i + 1]
        if (next === undefined) {
          return yield* usageFail(`flag "${token}" requires a value`)
        }
        flags.push([token, Option.some(next)])
        i++
        continue
      }
      return yield* usageFail(`unknown flag "${token}"`)
    }

    return { flags, positionals }
  })

const isJsonPath = (p: string): boolean => p.toLowerCase().endsWith('.json')

/** Parse CLI `argv` (excluding `node` and script path) into a typed `CliCommand`. */
export const parseArgv = (argv: ReadonlyArray<string>): Effect.Effect<CliCommand, CliUsageError> =>
  Effect.gen(function* () {
    if (argv.length === 0) return CliCommand.Help({ topic: Option.none() })

    const first = argv[0]!
    if (first === '--help' || first === '-h' || first === 'help') {
      const topic = argv[1] !== undefined ? Option.some(argv[1]) : Option.none()
      return CliCommand.Help({ topic })
    }
    if (first === '--version' || first === '-v') {
      return CliCommand.Version()
    }

    const sub = first
    if (sub !== 'context' && sub !== 'obligations' && sub !== 'verify' && sub !== 'diff') {
      return yield* usageFail(
        `unknown command "${sub}" (expected one of: context, obligations, verify, diff)`,
      )
    }

    const { flags, positionals } = yield* tokenize(argv.slice(1))

    for (const [name] of flags) {
      if (name === '--help' || name === '-h') {
        return CliCommand.Help({ topic: Option.some(sub) })
      }
      if (name === '--version' || name === '-v') {
        return CliCommand.Version()
      }
    }

    let entry = DEFAULT_ENTRY
    let exportName: Option.Option<string> = Option.none()
    let beforeFlag: Option.Option<string> = Option.none()
    let afterFlag: Option.Option<string> = Option.none()
    const targets: Array<TargetName> = []
    let evidenceDir: Option.Option<string> = Option.none()
    let timeoutMs = DEFAULT_TIMEOUT_MS
    let totalTimeoutMs = DEFAULT_TOTAL_TIMEOUT_MS
    let strict = true
    let strictWalks = false
    let prove = true
    let allowOutsideRoot = false
    let json = false

    const disallow = (flag: string): Effect.Effect<never, CliUsageError> =>
      usageFail(`flag "${flag}" is not supported by "${sub}"`)

    for (const [name, maybeValue] of flags) {
      const value = Option.getOrUndefined(maybeValue)
      switch (name) {
        case '--json':
          json = true
          break
        case '--format':
          json = yield* parseFormat(value!)
          break
        case '--allow-outside-root':
          allowOutsideRoot = true
          break
        case '--export':
          if (value!.length === 0) return yield* usageFail('--export must not be empty')
          exportName = Option.some(value!)
          break
        case '--entry':
          if (sub === 'diff') return yield* disallow(name)
          entry = yield* validateRawPath(value!, '--entry')
          break
        case '--before':
          if (sub !== 'diff') return yield* disallow(name)
          beforeFlag = Option.some(yield* validateRawPath(value!, '--before'))
          break
        case '--after':
          if (sub !== 'diff') return yield* disallow(name)
          afterFlag = Option.some(yield* validateRawPath(value!, '--after'))
          break
        case '--target':
          if (sub !== 'obligations' && sub !== 'verify') return yield* disallow(name)
          targets.push(yield* parseTarget(value!))
          break
        case '--evidence-dir':
          if (sub !== 'obligations' && sub !== 'verify') return yield* disallow(name)
          evidenceDir = Option.some(yield* validateRawPath(value!, '--evidence-dir'))
          break
        case '--timeout':
          if (sub !== 'verify' && sub !== 'diff') return yield* disallow(name)
          timeoutMs = yield* parseTimeoutMs(value!, '--timeout')
          break
        case '--total-timeout':
          if (sub !== 'verify' && sub !== 'diff') return yield* disallow(name)
          totalTimeoutMs = yield* parseTimeoutMs(value!, '--total-timeout')
          break
        case '--strict':
          if (sub !== 'verify') return yield* disallow(name)
          strict = true
          break
        case '--no-strict':
          if (sub !== 'verify') return yield* disallow(name)
          strict = false
          break
        case '--strict-walks':
          if (sub !== 'verify') return yield* disallow(name)
          strictWalks = true
          break
        case '--prove':
          if (sub !== 'diff') return yield* disallow(name)
          prove = true
          break
        case '--no-prove':
          if (sub !== 'diff') return yield* disallow(name)
          prove = false
          break
        default:
          return yield* usageFail(`unknown flag "${name}"`)
      }
    }

    const clampedTimeoutMs = Math.min(timeoutMs, totalTimeoutMs)

    if (sub === 'context') {
      if (positionals.length !== 1) {
        return yield* usageFail('context requires exactly one <definition> argument')
      }
      return CliCommand.Context({
        definition: positionals[0]!,
        entry,
        exportName,
        allowOutsideRoot,
        json,
      })
    }

    if (sub === 'obligations') {
      if (positionals.length > 1) {
        return yield* usageFail('obligations accepts at most one [definition] argument')
      }
      return CliCommand.Obligations({
        definition: positionals[0] !== undefined ? Option.some(positionals[0]) : Option.none(),
        entry,
        exportName,
        targets,
        evidenceDir,
        allowOutsideRoot,
        json,
      })
    }

    if (sub === 'verify') {
      if (positionals.length > 1) {
        return yield* usageFail('verify accepts at most one [definition] argument')
      }
      return CliCommand.Verify({
        definition: positionals[0] !== undefined ? Option.some(positionals[0]) : Option.none(),
        entry,
        exportName,
        targets,
        timeoutMs: clampedTimeoutMs,
        totalTimeoutMs,
        evidenceDir,
        strict,
        strictWalks,
        allowOutsideRoot,
        json,
      })
    }

    // diff
    if (Option.isSome(beforeFlag) || Option.isSome(afterFlag)) {
      if (positionals.length > 0) {
        return yield* usageFail('diff cannot mix positional <before> <after> with --before/--after')
      }
      if (Option.isNone(beforeFlag) || Option.isNone(afterFlag)) {
        return yield* usageFail('diff requires both --before <path> and --after <path>')
      }
    } else if (positionals.length !== 2) {
      return yield* usageFail('diff requires <before> <after> (or --before <path> --after <path>)')
    }

    const before = Option.isSome(beforeFlag)
      ? beforeFlag.value
      : yield* validateRawPath(positionals[0]!, '<before>')
    const after = Option.isSome(afterFlag)
      ? afterFlag.value
      : yield* validateRawPath(positionals[1]!, '<after>')

    if (isJsonPath(before) !== isJsonPath(after)) {
      return yield* usageFail(
        'diff cannot mix a .json manifest with a module entry; pass two .json manifests or two entry modules',
      )
    }

    return CliCommand.Diff({
      before,
      after,
      exportName,
      prove,
      timeoutMs: clampedTimeoutMs,
      totalTimeoutMs,
      allowOutsideRoot,
      json,
    })
  })

/** Human-readable CLI help text. */
export const cliUsageText = (topic: Option.Option<string> = Option.none()): string => {
  const header = 'Usage: metakit <command> [options]'
  const topics: Readonly<Record<string, string>> = {
    context:
      'Usage: metakit context <definition> [--entry <path>] [--export <name>] [--format text|json | --json] [--allow-outside-root]',
    obligations:
      'Usage: metakit obligations [definition] [--entry <path>] [--export <name>] [--target <portable|js|sqlite|postgres|z3>...] [--evidence-dir <dir>] [--format text|json | --json] [--allow-outside-root]',
    verify:
      'Usage: metakit verify [definition] [--entry <path>] [--export <name>] [--target <target>...] [--timeout <ms>] [--total-timeout <ms>] [--evidence-dir <dir>] [--strict | --no-strict] [--strict-walks] [--format text|json | --json] [--allow-outside-root]',
    diff: 'Usage: metakit diff <before> <after> [--before <path> --after <path>] [--export <name>] [--no-prove] [--timeout <ms>] [--total-timeout <ms>] [--format text|json | --json] [--allow-outside-root]',
  }
  if (Option.isSome(topic)) {
    const specific = topics[topic.value]
    if (specific !== undefined) return specific
  }
  return [
    header,
    '',
    'Commands:',
    '  context <definition>        Inspect contract, histories, facts, and dependencies',
    '  obligations [definition]    Report unified 7-state verification obligations',
    '  verify [definition]         Run provers, histories, and temporal walk discharge',
    '  diff <before> <after>       Compare two manifests (.json) or two entry modules',
    '',
    'Global options:',
    '  --format <text|json>, --json   Output format (default: text)',
    '  --allow-outside-root           Allow paths resolving outside the current working directory',
    '  -h, --help                     Show help',
    '  -v, --version                  Show version',
  ].join('\n')
}
