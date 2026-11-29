/** Group typed custom operations into families. */
import { Effect, Schema } from 'effect'
import * as Node from './node.js'
import {
  describe as describeOp,
  implementationsMeta,
  type AnyOperation,
  type OperationDescription,
  type OperationImplementations,
} from './operation.js'
import type { ForeignLowerings, SqlDialect, SqlLowering } from './operationSql.js'

export {
  readiness,
  type ReadinessReport,
  type ReadinessTarget,
  type UnsupportedReason,
} from './languageReadiness.js'

type FamilyMap = Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>
type LoweringEntries = Pick<ForeignLowerings, 'entries'>

export interface Language<F extends FamilyMap = FamilyMap> {
  /** The declared operation families, callable directly as expression constructors. */
  readonly families: F
  /** Flat list of every operation declared in `families`. */
  readonly operations: ReadonlyArray<AnyOperation>
  /** Default SQL lowering entries, preserved through composition, restriction, and shallow copies. */
  readonly lowerings?: LoweringEntries | undefined
}

export interface LanguageOptions {
  /** Default SQL lowerings used by `LanguageSql.sql(language, dialect)`. */
  readonly lowerings?: LoweringEntries | undefined
}

/** Define a domain language from named families of operations. */
export const make = <const Families extends FamilyMap>(
  families: Families,
  options?: LanguageOptions,
): Language<Families> => {
  const operations: Array<AnyOperation> = []
  const seen = new Set<string>()

  for (const familyName of Object.keys(families)) {
    const family = families[familyName]!
    for (const opName of Object.keys(family)) {
      const op = family[opName]!
      const key = Node.foreignName(op.descriptor)
      if (seen.has(key)) {
        throw new Error(
          `[metakit/language] Language.make: operation "${key}" appears more than once in the language.`,
        )
      }
      seen.add(key)
      operations.push(op)
    }
  }

  const defaults = options?.lowerings
  return {
    families,
    operations,
    ...(defaults === undefined ? {} : { lowerings: { entries: defaults.entries } }),
  }
}

type OperationKey<Op> = Op extends AnyOperation
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : never

type LanguageKeys<F extends FamilyMap> = {
  [Family in keyof F]: OperationKey<F[Family][keyof F[Family]]>
}[keyof F] &
  string

/** Check that a table implements every operation in the language and return that table. */
export const complete = <
  F extends FamilyMap,
  Table extends OperationImplementations<LanguageKeys<NoInfer<F>>>,
>(
  language: Language<F>,
  table: Table,
): Table => {
  const missing: Array<string> = []
  for (const op of language.operations) {
    const key = Node.foreignName(op.descriptor)
    if (!Object.hasOwn(table, key)) missing.push(key)
  }
  if (missing.length > 0) {
    throw new Error(
      `[metakit/language] Language.complete("${implementationsMeta(table).name}"): missing implementations for ${missing.map(key => `"${key}"`).join(', ')}.`,
    )
  }
  return table
}

/** Describe the operations for a client/server compatibility check. */
export const describe = (language: Language): ReadonlyArray<OperationDescription> =>
  language.operations.map(describeOp)

/** Two composed languages declared conflicting operations or SQL lowerings. */
export class LanguageConflictError extends Schema.TaggedError<LanguageConflictError>()(
  'LanguageConflictError',
  {
    location: Schema.String,
    detail: Schema.String,
  },
) {}

const sqlDialects: ReadonlyArray<SqlDialect> = ['sqlite', 'postgres']

const distinctLowerings = (left: unknown, right: unknown): boolean =>
  left !== undefined && right !== undefined && left !== right

/** Merge two family maps, combining operations within shared family names. */
export type ComposedFamilies<A extends FamilyMap, B extends FamilyMap> = {
  readonly [K in keyof A | keyof B]: K extends keyof A
    ? K extends keyof B
      ? A[K] & B[K]
      : A[K]
    : K extends keyof B
      ? B[K]
      : never
}

/**
 * Compose two `Language`s into one while preserving literal operation IDs and types.
 * Identical `AnyOperation` references are merged idempotently; conflicting
 * operations or distinct default lowerings for the same operation and dialect
 * fail with `LanguageConflictError`.
 */
export const compose = <A extends FamilyMap, B extends FamilyMap>(
  a: Language<A>,
  b: Language<B>,
): Effect.Effect<Language<ComposedFamilies<A, B>>, LanguageConflictError> =>
  Effect.suspend(() => {
    const merged: Record<string, Record<string, AnyOperation>> = {}
    const byOpKey = new Map<string, { readonly slot: string; readonly op: AnyOperation }>()

    const addLanguage = (families: FamilyMap): LanguageConflictError | undefined => {
      for (const familyName of Object.keys(families)) {
        const family = families[familyName]!
        const target = (merged[familyName] ??= {})
        for (const opName of Object.keys(family)) {
          const op = family[opName]!
          const slot = `${familyName}.${opName}`
          const existingSlot = target[opName]
          if (existingSlot !== undefined && existingSlot !== op) {
            return new LanguageConflictError({
              location: slot,
              detail: `slot "${slot}" is defined differently by both languages`,
            })
          }
          const key = Node.foreignName(op.descriptor)
          const existingKey = byOpKey.get(key)
          if (existingKey !== undefined && (existingKey.op !== op || existingKey.slot !== slot)) {
            return new LanguageConflictError({
              location: key,
              detail: `operation "${key}" conflicts between "${existingKey.slot}" and "${slot}"`,
            })
          }
          target[opName] = op
          byOpKey.set(key, { slot, op })
        }
      }
      return undefined
    }

    const errA = addLanguage(a.families)
    if (errA !== undefined) return Effect.fail(errA)
    const errB = addLanguage(b.families)
    if (errB !== undefined) return Effect.fail(errB)

    const families = merged as ComposedFamilies<A, B>
    const left = a.lowerings
    const right = b.lowerings
    if (left === undefined || right === undefined) {
      return Effect.succeed(make(families, { lowerings: left ?? right }))
    }

    const entries = new Map(left.entries)
    for (const [key, entry] of right.entries) {
      const previous = entries.get(key)
      if (previous === undefined) {
        entries.set(key, entry)
        continue
      }
      for (const dialect of sqlDialects) {
        if (
          distinctLowerings(previous[dialect], entry[dialect]) ||
          distinctLowerings(previous.aggregate?.[dialect], entry.aggregate?.[dialect])
        ) {
          return Effect.fail(
            new LanguageConflictError({
              location: key,
              detail: `operation "${key}" has different ${dialect} lowerings in both languages`,
            }),
          )
        }
      }
      entries.set(key, {
        ...previous,
        ...entry,
        ...(previous.aggregate !== undefined || entry.aggregate !== undefined
          ? { aggregate: { ...previous.aggregate, ...entry.aggregate } }
          : {}),
      })
    }
    return Effect.succeed(make(families, { lowerings: { entries } }))
  })

/** Selection map accepted by `Language.restrict`: `true` keeps a whole family, or pick op names. */
export type FamilySelection<F extends FamilyMap> = {
  readonly [K in keyof F]?: true | ReadonlyArray<keyof F[K] & string>
}

export type RestrictedFamilies<F extends FamilyMap, S extends FamilySelection<F>> = {
  readonly [K in keyof S & keyof F]: S[K] extends true
    ? F[K]
    : S[K] extends ReadonlyArray<infer Ops extends keyof F[K] & string>
      ? Pick<F[K], Ops>
      : never
}

/**
 * Derive a smaller host-specific vocabulary (e.g. a browser-safe subset) from
 * `language`, preserving exact operation types and default SQL lowerings for
 * the retained operations.
 */
export const restrict = <F extends FamilyMap, const S extends FamilySelection<F>>(
  language: Language<F>,
  selection: S,
): Language<RestrictedFamilies<F, S>> => {
  const out: Record<string, Record<string, AnyOperation>> = {}
  for (const familyName of Object.keys(selection)) {
    const pick = selection[familyName]
    if (pick === undefined) continue
    if (!Object.hasOwn(language.families, familyName)) {
      throw new Error(`[metakit/language] restrict: unknown family "${familyName}"`)
    }
    const family = language.families[familyName]!
    if (pick === true) {
      out[familyName] = { ...family }
    } else {
      const subset: Record<string, AnyOperation> = {}
      for (const opName of pick) {
        if (!Object.hasOwn(family, opName)) {
          throw new Error(
            `[metakit/language] restrict: unknown operation "${familyName}.${opName}"`,
          )
        }
        subset[opName] = family[opName]!
      }
      out[familyName] = subset
    }
  }
  const families = out as RestrictedFamilies<F, S>
  const defaults = language.lowerings
  if (defaults === undefined) return make(families)

  const entries = new Map<string, SqlLowering>()
  for (const family of Object.values(out)) {
    for (const op of Object.values(family)) {
      const key = Node.foreignName(op.descriptor)
      const entry = defaults.entries.get(key)
      if (entry !== undefined) entries.set(key, entry)
    }
  }
  return make(families, { lowerings: { entries } })
}
