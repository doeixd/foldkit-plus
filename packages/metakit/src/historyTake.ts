/**
 * The way a history's and a journal's data comes in: text within its caller's
 * limits (`takeText`), or a value a program holds (`takeHistory`). Each gives
 * the one copy `takeWire` makes, which every reader after it reads.
 */
import { Option, Result } from 'effect'
import { givenBound } from './givenBound.js'
import { MAX_WIRE_DEPTH, notSaidIn } from './historyEscape.js'
import {
  HistoryDecodeError,
  isReadFormat,
  readFormats,
  type DecodeOptions,
} from './historyTypes.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import {
  describeRefusal,
  openTaken,
  readVersion,
  takeWire,
  type WireLimits,
  type WireRefusal,
} from './wireTake.js'

const textEncoder = new TextEncoder()

const refuse = (phase: HistoryDecodeError['phase'], detail: string) =>
  Result.fail(new HistoryDecodeError({ phase, detail }))

const refused = (refusal: WireRefusal) =>
  refuse(refusal.kind === 'maxDepth' ? 'depth' : 'schema', describeRefusal(refusal))

/** Whether `text` is past a limit, its bytes and its nesting counted before anything of it is parsed. */
const withinLimits = (
  text: string,
  { maxBytes, maxDepth }: DecodeOptions,
): Result.Result<void, HistoryDecodeError> => {
  if (text.length > maxBytes) {
    return refuse('bytes', `input length exceeds maxBytes (${maxBytes})`)
  }
  const bytes = textEncoder.encode(text).byteLength
  if (bytes > maxBytes) {
    return refuse('bytes', `input is ${bytes} bytes, exceeding maxBytes (${maxBytes})`)
  }
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (ch === 92) escaped = true
      else if (ch === 34) inString = false
      continue
    }
    if (ch === 34) {
      inString = true
    } else if (ch === 123 || ch === 91) {
      depth++
      if (depth > maxDepth) {
        return refuse('depth', `JSON nesting depth exceeds maxDepth (${maxDepth})`)
      }
    } else if (ch === 125 || ch === 93) {
      if (depth > 0) depth--
    }
  }
  return Result.void
}

/** The limits a caller states, each read once; one that bounds nothing throws. */
const statedLimits = (limits: DecodeOptions): DecodeOptions => ({
  maxBytes: givenBound('maxBytes', limits.maxBytes),
  maxDepth: givenBound('maxDepth', limits.maxDepth),
})

const taken = (
  raw: unknown,
  limits: WireLimits,
  first?: Parameters<typeof takeWire>[3],
): Result.Result<unknown, HistoryDecodeError> => {
  const got = takeWire(raw, limits, 0, first)
  return 'taken' in got ? Result.succeed(openTaken(got.taken)) : refused(got.refusal)
}

/**
 * What `text` holds, within its caller's limits and no other: a log that was
 * written can be read back however many entries it has. Text cannot hold one
 * object twice, so its length bounds its count. A limit that bounds nothing is
 * a mistake of the program, not of the text, and throws.
 */
export const takeText = (
  text: string,
  limits: DecodeOptions,
): Result.Result<unknown, HistoryDecodeError> => {
  const { maxBytes, maxDepth } = statedLimits(limits)
  const within = withinLimits(text, { maxBytes, maxDepth })
  if (Result.isFailure(within)) return Result.fail(within.failure)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return refuse('json', 'invalid JSON syntax')
  }
  return taken(parsed, { maxDepth, maxValues: Infinity, maxString: Infinity })
}

/**
 * A history a program holds goes as deep as one its encoder writes, and holds
 * a million values, about 20,000 steps: a live object held twice at each level
 * can stand for more than any reader finishes. Text has no such count.
 */
const HISTORY_VALUE_LIMITS: WireLimits = {
  maxDepth: MAX_WIRE_DEPTH,
  maxValues: 1_000_000,
  maxString: Infinity,
}

const FORMAT_FIELD = 'history must be a JSON object with a string "format" field'

const formatOf = (format: unknown): Result.Result<void, HistoryDecodeError> => {
  if (typeof format !== 'string') return refuse('format', FORMAT_FIELD)
  return isReadFormat(format)
    ? Result.void
    : refuse(
        'format',
        `unsupported history format; expected ${readFormats.map(each => `"${each}"`).join(' or ')}`,
      )
}

/** `copy`, held to the format it names. */
const saidIn = (copy: unknown): Result.Result<unknown, HistoryDecodeError> => {
  const format = isPlainRecord(copy) ? copy['format'] : undefined
  return Option.match(typeof format === 'string' ? notSaidIn(format, [copy]) : Option.none(), {
    onNone: () => Result.succeed(copy),
    onSome: detail => refuse('envelope', detail),
  })
}

/** The history `text` holds, its format checked; no reader after it goes deeper than `MAX_WIRE_DEPTH` (text counts its root as a level). */
export const takeHistoryText = (
  text: string,
  limits: DecodeOptions,
): Result.Result<unknown, HistoryDecodeError> => {
  const { maxBytes, maxDepth } = statedLimits(limits)
  return Result.flatMap(
    takeText(text, { maxBytes, maxDepth: Math.min(maxDepth, MAX_WIRE_DEPTH + 1) }),
    raw => Result.flatMap(formatOf(isPlainRecord(raw) ? raw.format : undefined), () => saidIn(raw)),
  )
}

/** A history a program holds, its format read before the rest: another format is refused as one. */
export const takeHistory = (raw: unknown): Result.Result<unknown, HistoryDecodeError> => {
  const version = readVersion(raw, 'format')
  if ('refusal' in version) return refused(version.refusal)
  return Result.flatMap(formatOf(version.first?.value), () =>
    Result.flatMap(taken(raw, HISTORY_VALUE_LIMITS, version.first), saidIn),
  )
}
