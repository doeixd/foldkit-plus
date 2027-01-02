/** How a host batch comes in and goes out: within its limits, and as a copy where it comes from outside. */
import { Effect, Option, Result, Schema, SchemaIssue, SchemaTransformation } from 'effect'
import type { ArtifactLimits } from './artifactLimits.js'
import { dataOf, dateTime, isPlainObject, put } from './platform.js'
import { visitWireFields, wireOption } from './transitionObserveSchema.js'
import { describeRefusal, openTaken, readVersion, takeWire, type WireLimits } from './wireTake.js'

const ENVELOPE_DEPTH = 6
/** The least text a batch may hold: a reason or a detail is no user's text, and passes under a tiny limit. */
export const MIN_META_STRING = 256

const batchLimits = (limits: ArtifactLimits): WireLimits => ({
  maxDepth: limits.maxDepth + ENVELOPE_DEPTH,
  maxValues: limits.maxNodes * 16,
  maxString: Math.max(limits.maxStringLength, MIN_META_STRING),
})

/**
 * Bound the live envelope before Schema can visit every answer. Unlike
 * `takeWire`, this side still has Sets, Options and other typed payloads.
 * Encode the plain data that spent the budget, never a second observation.
 */
export const boundBatchJson = (
  raw: unknown,
  limits: ArtifactLimits,
  kind: 'request' | 'response',
): Result.Result<unknown, string> => {
  const { maxValues: maxTotal, maxDepth, maxString: maxStr } = batchLimits(limits)
  let visited = 0
  const copies = new Map<object, object>()
  const visit = (at: unknown, depth: number, program = false): Result.Result<unknown, string> => {
    if (++visited > maxTotal)
      return Result.fail(`batch nodes ${visited} exceeds maxNodes budget ${maxTotal}`)
    if (typeof at === 'string' && at.length > maxStr)
      return Result.fail(`batch string (${at.length}) exceeds ${maxStr}`)
    if (at === null || typeof at !== 'object') return Result.succeed(at)
    if (depth > maxDepth)
      return Result.fail(`batch depth ${depth} exceeds maxDepth budget ${maxDepth}`)
    // A repeated subtree still counts at its full depth and size.
    const value = program ? at : (copies.get(at) ?? at)
    if (!program && (Array.isArray(value) || isPlainObject(value))) {
      const out = Array.isArray(value) ? [] : {}
      const issue = visitWireFields(value, (key, part) => {
        if (!Array.isArray(out)) {
          const name = visit(key, depth)
          if (Result.isFailure(name)) return name.failure
        }
        const held = visit(part, depth + 1, kind === 'request' && depth === 0 && key === 'program')
        if (Result.isFailure(held)) return held.failure
        put(out, key, held.success)
        return undefined
      })
      if (issue !== undefined) return Result.fail(issue)
      copies.set(at, out)
      return Result.succeed(out)
    }
    if (!program) {
      const option = wireOption(value)
      if (typeof option === 'string') return Result.fail(option)
      if (option) {
        let out = option
        if (Option.isSome(option)) {
          const name = visit('value', depth)
          if (Result.isFailure(name)) return name
          const held = visit(option.value, depth + 1)
          if (Result.isFailure(held)) return held
          out = Option.some(held.success)
        }
        copies.set(at, out)
        return Result.succeed(out)
      }
      if (value instanceof Date) {
        const time = dateTime(value)
        if (time === undefined) return Result.fail('invalid Date')
        const out = new Date(time)
        copies.set(at, out)
        return Result.succeed(out)
      }
    }
    if (value instanceof Set) {
      const out = program ? undefined : new Set<unknown>()
      for (const item of value) {
        const held = visit(item, depth + 1, program)
        if (Result.isFailure(held)) return held
        out?.add(held.success)
      }
      if (!out) return Result.succeed(value)
      copies.set(at, out)
      return Result.succeed(out)
    }
    // A custom program codec needs the original typed value. Count its data
    // without executing getters or treating private fields as wire fields.
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const held = visit(dataOf(value, i), depth + 1, program)
        if (Result.isFailure(held)) return held
      }
    } else {
      for (const key of Object.keys(value)) {
        const name = visit(key, depth)
        if (Result.isFailure(name)) return name
        const held = visit(dataOf(value, key), depth + 1, program)
        if (Result.isFailure(held)) return held
      }
    }
    return Result.succeed(value)
  }
  return visit(raw, 0)
}

/** A batch as it came, copied once: its `version` is read before the rest, and the copy is what `schema` decodes. */
const takeBatch = (
  raw: unknown,
  limits: ArtifactLimits,
  version: number,
): Effect.Effect<unknown, SchemaIssue.Issue> => {
  const refused = (message: string) =>
    Effect.fail(new SchemaIssue.InvalidValue({ message }, undefined))
  const read = readVersion(raw, 'version')
  if ('refusal' in read) return refused(describeRefusal(read.refusal))
  const { first } = read
  if (first !== undefined && first.value !== version) {
    return refused(`unsupported batch version; expected ${version}`)
  }
  const got = takeWire(raw, batchLimits(limits), 0, first)
  return 'taken' in got
    ? Effect.succeed(openTaken(got.taken))
    : refused(`batch ${describeRefusal(got.refusal)}`)
}

/** `schema` of a batch of protocol `version`, reading a copy within `limits` and never what it was handed. */
export const withBatchBounds = <T extends Schema.Top>(
  schema: T,
  limits: ArtifactLimits,
  version: number,
) => {
  const take = (batch: unknown) => takeBatch(batch, limits, version)
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transformEffect({ decode: take, encode: take }),
    ),
    Schema.decodeTo(schema),
  )
}
