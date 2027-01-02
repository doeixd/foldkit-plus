/**
 * The one way MetaKit prints a runtime value for a person: through the value's
 * own Schema (`redactedJson`), with every place at or under a
 * `Schema.Redacted` written as `REDACTED_MARKER`. It fails closed: a value
 * with no Schema in scope is withheld whole, never printed raw, because a
 * secret held as a plain string (an undecoded payload, a value derived from a
 * secret) is visible only to its Schema.
 */
import { Option, Schema, type SchemaAST } from 'effect'
import { holdsRedacted, scrubValue as scrubBy } from './guardExplainRedact.js'
import { collectRedactedPaths } from './redactedFlow.js'
import { redactedJson } from './redactedJson.js'
import { REDACTED_MARKER } from './redactedMarker.js'
import { resolveRawSegments } from './schemaAt.js'
import { safeJsonStringify, sanitizeForJson } from './valueJson.js'

/** Printed in place of a whole value the printer cannot show safely. */
export const withheld = (reason: string): string => `(withheld: ${reason})`

/** The reason a printer given no machine withholds every value. */
export const NO_MACHINE = 'pass the machine to print values'

const isAtOrUnderRedacted = (
  segments: ReadonlyArray<string>,
  prefix: ReadonlyArray<string>,
): boolean =>
  segments.length >= prefix.length &&
  prefix.every((seg, i) => seg === '*' || segments[i] === '*' || segments[i] === seg)

/** A value its Schema may refuse, as JSON, each secret in it hidden as an explanation hides it. */
const shownBy = (value: unknown, ast: SchemaAST.AST): unknown =>
  sanitizeForJson(scrubBy(value, Option.some(ast), REDACTED_MARKER))

// A value with no own data (no input, an empty record) holds no secret to hide.
const holdsNothing = (value: unknown): boolean =>
  value === undefined ||
  (typeof value === 'object' &&
    value !== null &&
    (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) &&
    Object.keys(value).length === 0)

/**
 * A value as JSON through `redactedJson(schema)`. A value the Schema refuses
 * (a counterexample's `after` state) keeps its shape with every
 * `Schema.Redacted` place hidden, by the walk an explanation is hidden by. With no Schema, the value is withheld as
 * `REDACTED_MARKER` unless it holds nothing.
 */
export const scrubValue = (value: unknown, schema: Option.Option<Schema.Top>): unknown => {
  if (Option.isNone(schema)) return holdsNothing(value) ? sanitizeForJson(value) : REDACTED_MARKER
  const encoded = Schema.encodeUnknownOption(redactedJson(schema.value))(value)
  if (Option.isSome(encoded)) return sanitizeForJson(encoded.value)
  return shownBy(value, schema.value.ast)
}

/**
 * Scrub a flat `path -> value` prover witness against the slice Schemas in
 * scope (`state`, `input`, …): a whole slice is encoded through its Schema, a
 * path at or under a `Schema.Redacted` is masked, and a path whose slice has
 * no Schema here is withheld.
 */
export const scrubFlatWitness = (
  flat: Readonly<Record<string, unknown>>,
  sliceSchemas: Readonly<Record<string, Schema.Top>>,
): Readonly<Record<string, unknown>> => {
  const redactedPaths: Array<ReadonlyArray<string>> = []
  for (const [slice, schema] of Object.entries(sliceSchemas)) {
    const prefix = slice === '' ? [] : [slice]
    redactedPaths.push(...collectRedactedPaths(schema.ast, prefix))
  }
  const known = (segments: ReadonlyArray<string>): boolean =>
    Object.hasOwn(sliceSchemas, '') ||
    (segments.length > 0 && Object.hasOwn(sliceSchemas, segments[0]!))
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(flat)) {
    const segments = key === '' ? [] : key.split('.')
    if (!known(segments)) {
      out[key] = REDACTED_MARKER
      continue
    }
    if (segments.length === 1 && Object.hasOwn(sliceSchemas, segments[0]!)) {
      out[key] = scrubValue(value, Option.some(sliceSchemas[segments[0]!]!))
      continue
    }
    if (redactedPaths.some(prefix => isAtOrUnderRedacted(segments, prefix))) {
      out[key] = REDACTED_MARKER
      continue
    }
    const [root, rest] = Object.hasOwn(sliceSchemas, '')
      ? [sliceSchemas['']!, segments]
      : [sliceSchemas[segments[0]!]!, segments.slice(1)]
    out[key] = Option.match(resolveRawSegments(root.ast, rest), {
      // Nothing says what the value holds, so it is shown only where no part of its slice is secret.
      onNone: () => (holdsRedacted(root.ast) ? REDACTED_MARKER : sanitizeForJson(value)),
      onSome: ast => shownBy(value, ast),
    })
  }
  return out
}

/** A prover's replayed counterexample, its values scrubbed. */
interface ScrubbedWitness {
  readonly witness: { readonly before: unknown; readonly input: unknown; readonly after: unknown }
  /** Rebuilt from the scrubbed values; a raw `reproducer` is never forwarded. */
  readonly reproducer: string
  readonly violated: ReadonlyArray<string>
}

/**
 * Scrub a replayed counterexample (`before`, `input`, `after`) through the
 * state and input Schemas and rebuild its reproducer from the scrubbed JSON.
 */
export const scrubWitnessReport = (
  tag: string,
  report: {
    readonly before: unknown
    readonly input: unknown
    readonly after: unknown
    readonly violated: ReadonlyArray<string>
    /** Raw; never forwarded. */
    readonly reproducer: string
  },
  stateSchema: Schema.Top,
  inputSchema: Option.Option<Schema.Top>,
): ScrubbedWitness => {
  const before = scrubValue(report.before, Option.some(stateSchema))
  const input = scrubValue(report.input, inputSchema)
  const after = scrubValue(report.after, Option.some(stateSchema))
  return {
    witness: { before, input, after },
    reproducer: `Transition.run(${tag}, ${safeJsonStringify(before, 0)}, ${safeJsonStringify(input, 0)})`,
    violated: report.violated,
  }
}
