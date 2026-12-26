/**
 * The comparison every agreement on small inputs makes (W12 item 74 (b)):
 * what a reader answered, the referee that says whether two answers are one,
 * the disagreements a sweep found, the known ones keyed by their issue, and
 * the verdict a sweep gives, "complete within scope" or the first unknown
 * disagreements, smallest first. `small-agreement.test.ts` (absence and the
 * step's stages, refusal order and portability as steps) and
 * `small-agreement-terms.test.ts` (read forms, refusal order and portability
 * as terms) ask their readers through it.
 */
import { Option, Result } from 'effect'
import { expect } from 'vitest'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { isRefusal } from '../../src/node.js'
import { sameAnswer } from '../../src/ops/sameAnswer.js'
import { show } from './holdLaw.js'

/** How far the enumerators go: the largest Schema or term, and the largest value. */
export interface Scope {
  readonly name: string
  readonly schemaSize: number
  readonly valueSize: number
}

/**
 * What a reader answered: a value (a term's value or its `Node.Refusal`, a
 * step's state and emitted records), a refusal a step's reader named
 * (`Why`, as text), or a decline by name (rule 33), which is no answer.
 */
export type Answer =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'refused'; readonly why: string }
  | { readonly kind: 'declined'; readonly why: string }

/** A refusal MetaKit names by throwing: a lowering it has no code for, or an error it prefixes. */
export const named = (error: unknown): Option.Option<string> => {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof LowerUnsupportedError || message.startsWith('[metakit')
    ? Option.some(message)
    : Option.none()
}

/** A reader's answer, a decline where it threw a named refusal, or a crash, which agrees with nothing. */
export const answered = (thunk: () => Answer): Answer => {
  try {
    return thunk()
  } catch (error) {
    return Option.match(named(error), {
      onNone: () => ({ kind: 'refused', why: `crashed: ${String(error)}` }),
      onSome: why => ({ kind: 'declined', why }),
    })
  }
}

/** `make`'s value, or the name of the refusal it threw; anything else it throws is rethrown. */
export const attempt = <A>(make: () => A): Result.Result<A, string> => {
  try {
    return Result.succeed(make())
  } catch (error) {
    return Option.match(named(error), {
      onNone: () => {
        throw error
      },
      onSome: Result.fail,
    })
  }
}

/** Two answers the referee calls one: values (refusals among them) `sameAnswer` equates, or step refusals by one name. */
export const agrees = (want: Answer, got: Answer): boolean => {
  if (want.kind === 'value' && got.kind === 'value') return sameAnswer(want.value, got.value)
  return want.kind === 'refused' && got.kind === 'refused' && want.why === got.why
}

/** One disagreement, as a line that replays. */
export interface Found {
  readonly reader: string
  readonly label: string
  /** The start and input of a step, or the environment of a term. */
  readonly at: unknown
  /** Whether the Schema admits it. */
  readonly admitted: boolean
  readonly want: Answer
  readonly got: Answer
}

/** A case of a known disagreement, told apart by where it started and what each side answered. */
export interface KnownCase {
  readonly name: string
  readonly is: (found: Found) => boolean
}

/** A disagreement the code still gives, keyed by the issue of its class; each case must still be found, so the fix shows here. */
export interface Known {
  readonly issue: number
  readonly readers: ReadonlyArray<string>
  readonly cases: ReadonlyArray<KnownCase>
}

const knownCase = (known: ReadonlyArray<Known>, found: Found): Option.Option<KnownCase> =>
  Option.fromUndefinedOr(
    known
      .filter(k => k.readers.includes(found.reader))
      .flatMap(k => k.cases)
      .find(c => c.is(found)),
  )

/** The least count of each kind of answer (`kindOf`) a reader gives, by reader. */
export type Floors = Readonly<Record<string, Readonly<Record<string, number>>>>

/** What a sweep found and counted. */
export interface Tally {
  readonly found: Array<Found>
  /** Cases each reader answered (agreeing or not). */
  readonly answers: Map<string, number>
  /** What each compared reader answered, by kind (`kindOf`), so a refusal is not read as a value. */
  readonly gave: Map<string, Map<string, number>>
  /** Definitions or cases each reader declined by name (rule 33). */
  readonly declines: Map<string, number>
  /** Cases outside the domain of an answer the reference did not refuse, which no reader is held to. */
  excluded: number
  /** Values no caller can pass, being of no type the definition takes, or that no column holds. */
  untyped: number
  /** Definitions (steps or terms) asked. */
  steps: number
  runs: number
}

export const tally = (): Tally => ({
  found: [],
  answers: new Map(),
  gave: new Map(),
  declines: new Map(),
  excluded: 0,
  untyped: 0,
  steps: 0,
  runs: 0,
})

export const bump = (counts: Map<string, number>, reader: string, by = 1): void => {
  counts.set(reader, (counts.get(reader) ?? 0) + by)
}

/**
 * Beside its kind, an answer compared at a value outside the domain: there a
 * reader is held only where evaluation refuses at a read.
 */
export const outsideDomain = 'outside the domain'

/**
 * The kind of an answer: a value, a null, or a refusal by its reason. A step's
 * refusal (`whyOf`: its tag, place, stage and reason) is named by its tag and
 * its reason, not by its place.
 */
const kindOf = (answer: Answer): string => {
  if (answer.kind === 'value') {
    if (isRefusal(answer.value)) return `refused ${answer.value.reason}`
    return answer.value === null ? 'null' : 'value'
  }
  if (!answer.why.startsWith('["')) return answer.kind
  const [tag, , , reason]: ReadonlyArray<unknown> = JSON.parse(answer.why)
  return reason === null ? `refused ${String(tag)}` : `refused ${String(tag)} ${String(reason)}`
}

/** Counts `each` as answered or declined, and keeps it where it disagrees. */
export const compare = (result: Tally, each: Found, outside = false): void => {
  if (each.got.kind === 'declined') {
    bump(result.declines, each.reader)
    return
  }
  bump(result.answers, each.reader)
  const gave = result.gave.get(each.reader) ?? new Map<string, number>()
  result.gave.set(each.reader, gave)
  bump(gave, kindOf(each.got))
  if (outside) bump(gave, outsideDomain)
  if (!agrees(each.want, each.got)) result.found.push(each)
}

export const line = ({ reader, label, at, want, got }: Found): string =>
  `${reader} | ${label} | at ${show(at)} | want ${show(want)} | got ${show(got)}`

/** What a sweep counted, for the report and for the scope's record. */
export const report = (row: string, scope: Scope, result: Tally, ms: number): string =>
  [
    `${row}: complete within scope ${scope.name} (definitions up to size ${scope.schemaSize}, values up to size ${scope.valueSize}): ${result.steps} definitions, ${result.runs} runs, ${Math.round(ms)} ms`,
    `answered ${JSON.stringify(Object.fromEntries(result.answers))}`,
    `gave ${JSON.stringify(Object.fromEntries([...result.gave].map(([reader, gave]) => [reader, Object.fromEntries(gave)])))}`,
    `declined ${JSON.stringify(Object.fromEntries(result.declines))}`,
    `outside the domain and not refused (excluded): ${result.excluded}; of no type taken or held: ${result.untyped}`,
  ].join('\n')

/** Each class of disagreement once, with its count, first case and definitions: `MEASURE_SMALL=1`. */
const classes = (known: ReadonlyArray<Known>, result: Tally): string => {
  const kinds = new Map<string, { first: Found; count: number; labels: Set<string> }>()
  const side = (answer: Answer) =>
    answer.kind === 'value'
      ? show(answer.value).slice(0, 60)
      : answer.kind === 'refused'
        ? answer.why
        : answer.kind
  for (const each of result.found) {
    const key = `${each.reader} | ${Option.match(knownCase(known, each), { onNone: () => 'UNKNOWN', onSome: c => c.name })} | want ${side(each.want)} | got ${side(each.got)}`
    const seen = kinds.get(key)
    if (seen === undefined) kinds.set(key, { first: each, count: 1, labels: new Set([each.label]) })
    else {
      seen.count++
      seen.labels.add(each.label)
    }
  }
  return [...kinds]
    .map(
      ([key, { first, count, labels }]) =>
        `${count} x ${key}\n   ${line(first)}\n   ${labels.size} definitions: ${[...labels].slice(0, 6).join(' ; ')}`,
    )
    .join('\n')
}

/**
 * The verdict of a sweep: no disagreement outside `known`, each known case
 * still found, every reader answered something, and each
 * reader gave each kind of answer in `floors` at least that often.
 */
export const expectAgreement = (
  row: string,
  scope: Scope,
  result: Tally,
  ms: number,
  known: ReadonlyArray<Known>,
  readers: ReadonlyArray<string>,
  floors: Floors = {},
): void => {
  console.log(report(row, scope, result, ms))
  if (process.env['MEASURE_SMALL']) console.log(classes(known, result))
  const unknown = result.found.filter(each => Option.isNone(knownCase(known, each)))
  expect(unknown.slice(0, 3).map(line), `${unknown.length} disagreements`).toEqual([])
  for (const k of known)
    for (const c of k.cases)
      expect(
        result.found.some(each => Option.contains(knownCase(known, each), c)),
        `#${k.issue} "${c.name}" no longer reproduces: the fix landed, so drop the case`,
      ).toBe(true)
  for (const reader of readers)
    expect(result.answers.get(reader) ?? 0, `${reader} answered nothing`).toBeGreaterThan(0)
  for (const [reader, kinds] of Object.entries(floors))
    for (const [kind, least] of Object.entries(kinds))
      expect(result.gave.get(reader)?.get(kind) ?? 0, `${reader}: ${kind}`).toBeGreaterThanOrEqual(
        least,
      )
}

/**
 * Replaces Effect `Option`s inside a runtime test value with their plain JSON
 * tagged form (`{ _tag: 'None' } | { _tag: 'Some', value }`) while leaving
 * non-plain held values (`Set`, `KeyedTable`, `Date`, etc.) untouched and
 * preserving object identity when no `Option` is converted.
 */
export const toHeldOptions = (value: unknown, seen: Set<object> = new Set()): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: toHeldOptions(inner, seen) }),
    })
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) continue
      const next = toHeldOptions(value[i], seen)
      if (next !== value[i] && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    return out ?? value
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  let out: Record<string, unknown> | undefined
  for (const [k, v] of Object.entries(value)) {
    const next = toHeldOptions(v, seen)
    if (next !== v && out === undefined) out = { ...value }
    if (out !== undefined) out[k] = next
  }
  return out ?? value
}
