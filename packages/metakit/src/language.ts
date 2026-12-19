/** Group typed custom operations into families. */
import { Option, Schema } from 'effect'
import * as Node from './node.js'
import { genericOf } from './operationDefine.js'
import { differenceFrom } from './operationImplementations.js'
import {
  compare,
  describe as describeOp,
  implementationsMeta,
  validate,
  type Top as OperationTop,
  type OperationDescription,
  type OperationImplementations,
} from './operation.js'
import type { ForeignLowerings, SqlDialect, SqlLowering } from './operationSql.js'

export {
  readiness,
  safeIntK3,
  type ProfileNode,
  type ReadinessProfile,
  type ReadinessReport,
  type ReadinessTarget,
  type UnsupportedReason,
} from './languageReadiness.js'

type FamilyMap = Readonly<Record<string, Readonly<Record<string, OperationTop>>>>
type LoweringEntries = Pick<ForeignLowerings, 'entries'>

export interface Language<F extends FamilyMap = FamilyMap> {
  /** The declared operation families, callable directly as expression constructors. */
  readonly families: F
  /** Flat list of every operation declared in `families`. */
  readonly operations: ReadonlyArray<OperationTop>
  /** Default SQL lowering entries, preserved through composition, restriction, and shallow copies. */
  readonly lowerings?: LoweringEntries | undefined
}

export interface LanguageOptions {
  /** Default SQL lowerings used by `LanguageSql.sql(language, dialect)`. */
  readonly lowerings?: LoweringEntries | undefined
}

/**
 * Whether `a` and `b` are two instantiations of one generic operation: one
 * operation at two tuples of Schemas, which a language holds together under
 * its one `id@version`.
 */
const instantiationsOfOne = (a: OperationTop, b: OperationTop): boolean => {
  const generic = genericOf(a.descriptor)
  return a !== b && generic !== undefined && generic === genericOf(b.descriptor)
}

/**
 * Whether `a` and `b` are one operation: the same value, or instantiations of
 * one generic operation at Schemas of one content (two builds of one Schema).
 */
const sameOperation = (a: OperationTop, b: OperationTop): boolean =>
  a === b || (instantiationsOfOne(a, b) && Option.isNone(compare(describeOp(a), describeOp(b))))

/** `op`'s signature as `describe` prints it, to tell two operations of one `id@version` apart. */
const signatureText = (op: OperationTop): string => {
  const { args, result } = describeOp(op)
  return `(${args.join(', ')}) => ${result}`
}

/** `", as <one> and as <other>"` where `a` and `b` are two operations, for a refusal naming both. */
const asBoth = (a: OperationTop, b: OperationTop): string =>
  a === b ? '' : `, as ${signatureText(a)} and as ${signatureText(b)}`

/**
 * Define a domain language from named families of operations, each refused by
 * `Operation.validate` if malformed. An operation appears once, but for the
 * instantiations of one generic operation, which share its `id@version`. A
 * default lowering declared for another operation of an operation's
 * `id@version` is refused.
 */
export const make = <const Families extends FamilyMap>(
  families: Families,
  options?: LanguageOptions,
): Language<Families> => {
  const operations: Array<OperationTop> = []
  const seen = new Map<string, OperationTop>()
  const defaults = options?.lowerings

  for (const familyName of Object.keys(families)) {
    const family = families[familyName]!
    for (const opName of Object.keys(family)) {
      const op = family[opName]!
      const key = Node.foreignName(op.descriptor)
      const previous = seen.get(key)
      if (previous !== undefined && !instantiationsOfOne(previous, op)) {
        throw new Error(
          `[metakit/language] Language.make: operation "${key}" appears more than once in the language${asBoth(previous, op)}.`,
        )
      }
      const lowered = defaults?.entries.get(key)
      const how = lowered === undefined ? Option.none() : differenceFrom(lowered.op, op.descriptor)
      if (Option.isSome(how)) {
        throw new Error(
          `[metakit/language] Language.make: the default lowering of "${key}" was declared for another operation of it (${how.value}), not for ${signatureText(op)}.`,
        )
      }
      seen.set(key, op)
      operations.push(validate(op))
    }
  }

  return {
    families,
    operations,
    ...(defaults === undefined ? {} : { lowerings: { entries: defaults.entries } }),
  }
}

type OperationKey<Op> = Op extends OperationTop
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : never

type LanguageKeys<F extends FamilyMap> = {
  [Family in keyof F]: OperationKey<F[Family][keyof F[Family]]>
}[keyof F] &
  string

/**
 * Check that a table implements every operation in the language and return
 * that table. An implementation bound to another operation of an operation's
 * `id@version`, or carrying no operation binding, does not implement it.
 */
export const complete = <
  F extends FamilyMap,
  Table extends OperationImplementations<LanguageKeys<NoInfer<F>>>,
>(
  language: Language<F>,
  table: Table,
): Table => {
  const missing: Array<string> = []
  const misbound: Array<string> = []
  for (const op of language.operations) {
    const key = Node.foreignName(op.descriptor)
    if (!Object.hasOwn(table, key)) {
      missing.push(`"${key}"`)
      continue
    }
    const entry = table[key]!
    if (entry.mismatch === undefined) {
      misbound.push(
        `"${key}" as ${signatureText(op)} (not bound to an operation; use Operation.implement)`,
      )
      continue
    }
    const how = entry.mismatch(op.descriptor)
    if (Option.isSome(how)) {
      misbound.push(`"${key}" as ${signatureText(op)} (${how.value})`)
    }
  }
  if (missing.length > 0 || misbound.length > 0) {
    const problems = [
      ...(missing.length > 0 ? [`missing implementations for ${missing.join(', ')}`] : []),
      ...(misbound.length > 0
        ? [
            `implementations bound to another operation of one id and version: ${misbound.join(', ')}`,
          ]
        : []),
    ]
    throw new Error(
      `[metakit/language] Language.complete("${implementationsMeta(table).name}"): ${problems.join('; ')}.`,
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
 * Identical `OperationTop` references, and instantiations of one generic
 * operation at Schemas of one content, are merged idempotently; conflicting
 * operations or distinct default lowerings for the same operation and dialect
 * throw `LanguageConflictError`.
 */
export const compose = <A extends FamilyMap, B extends FamilyMap>(
  a: Language<A>,
  b: Language<B>,
): Language<ComposedFamilies<A, B>> => {
  const merged: Record<string, Record<string, OperationTop>> = {}
  const byOpKey = new Map<string, { readonly slot: string; readonly op: OperationTop }>()

  const addLanguage = (families: FamilyMap): void => {
    for (const familyName of Object.keys(families)) {
      const family = families[familyName]!
      const target = (merged[familyName] ??= {})
      for (const opName of Object.keys(family)) {
        const op = family[opName]!
        const slot = `${familyName}.${opName}`
        const existingSlot = target[opName]
        if (existingSlot !== undefined && !sameOperation(existingSlot, op)) {
          throw new LanguageConflictError({
            location: slot,
            detail: `slot "${slot}" is defined differently by both languages`,
          })
        }
        const key = Node.foreignName(op.descriptor)
        const existingKey = byOpKey.get(key)
        if (
          existingKey !== undefined &&
          !(existingKey.slot === slot
            ? sameOperation(existingKey.op, op)
            : instantiationsOfOne(existingKey.op, op))
        ) {
          throw new LanguageConflictError({
            location: key,
            detail: `operation "${key}" conflicts between "${existingKey.slot}" and "${slot}"${asBoth(existingKey.op, op)}`,
          })
        }
        target[opName] = op
        byOpKey.set(key, { slot, op })
      }
    }
  }

  addLanguage(a.families)
  addLanguage(b.families)

  const families = merged as ComposedFamilies<A, B>
  const left = a.lowerings
  const right = b.lowerings
  if (left === undefined || right === undefined) {
    return make(families, { lowerings: left ?? right })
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
        throw new LanguageConflictError({
          location: key,
          detail: `operation "${key}" has different ${dialect} lowerings in both languages`,
        })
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
  return make(families, { lowerings: { entries } })
}

/** The members `Language.restrict` keeps: per family, a record of that family's own operations. */
export type FamilySelection<F extends FamilyMap> = {
  readonly [K in keyof F]?: { readonly [O in keyof F[K]]?: F[K][O] }
}

type RestrictedFamilies<F extends FamilyMap, S extends FamilySelection<F>> = {
  readonly [K in keyof S & keyof F]: {
    readonly [O in keyof NonNullable<S[K]> & keyof F[K]]: F[K][O]
  }
}

/** A selection that names a family `F` does not have is an error at that key. */
type NoUnknownFamilies<F extends FamilyMap, S> = {
  readonly [K in Exclude<keyof S, keyof F>]: never
}

/**
 * Derive a smaller host-specific vocabulary (e.g. a browser-safe subset) from
 * `language`. Each kept operation is passed as the member itself, e.g.
 * `restrict(lang, { billing: { applyFee: lang.families.billing.applyFee } })`;
 * a member that is not one of the named family's own throws. Default SQL
 * lowerings are kept for the retained operations.
 */
export const restrict = <F extends FamilyMap, const S extends FamilySelection<F>>(
  language: Language<F>,
  selection: S & NoUnknownFamilies<F, S>,
): Language<RestrictedFamilies<F, S>> => {
  const out: Record<string, Record<string, OperationTop>> = {}
  for (const familyName of Object.keys(selection)) {
    const picked = (selection as Record<string, Record<string, OperationTop> | undefined>)[
      familyName
    ]
    if (picked === undefined) continue
    if (!Object.hasOwn(language.families, familyName)) {
      throw new Error(`[metakit/language] restrict: unknown family "${familyName}"`)
    }
    const own = language.families[familyName] as Record<string, OperationTop>
    const subset: Record<string, OperationTop> = {}
    for (const opName of Object.keys(picked)) {
      const op = picked[opName]!
      if (!Object.hasOwn(own, opName) || own[opName] !== op) {
        throw new Error(
          `[metakit/language] restrict: "${familyName}.${opName}" is not an operation of the language's family "${familyName}"`,
        )
      }
      subset[opName] = op
    }
    out[familyName] = subset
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
